/**
 * Milestone 4 Adversarial Inspection Verification Suite
 *
 * Stress-tests, generators, and adversarial oracles for:
 * 1. Pre-condition bypass across all non-RECEIVED lifecycle states (upstream & downstream)
 * 2. Defect photo metadata and attachments table linkage (entityType: INSPECTION_SESSION, category: DEFECT_PHOTO)
 * 3. Multi-line completion lifecycle transitions (partial line inspections vs full line completion)
 * 4. Downstream Separation of Duties immutability guarantees
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { db, pool } from "@/lib/db";
import {
  rmaRecords,
  rmaLineItems,
  ebayAccounts,
  users,
  physicalReceivingSessions,
  physicalReceivingItems,
  warehouseLocations,
  inspectionSessions,
  attachments,
  serializedUnits,
  inventoryMovementSerializedItems,
  rmaStatusHistory,
} from "@/lib/db/schema";
import {
  startInspectionSession,
  submitInspectionChecklist,
  getRmaInspectionDetails,
  getInspectionSessionById,
  getInspectionQueue,
  RmaNotReadyForInspectionError,
  UnreceivedLineItemInspectionError,
  InspectionEngineError,
} from "@/lib/inspection/engine";
import { createRma, type RmaStatus } from "@/lib/rma/intake";
import { closePhysicalReceiving, confirmPhysicalReceiving } from "@/lib/receiving/session";
import { transitionRmaStatus } from "@/lib/rma/lifecycle";
import { assertInspectorCannotApprove, SoDViolationError } from "@/lib/rbac/sod";
import { PERMISSIONS, ROLES } from "@/lib/rbac/roles";
import { ForbiddenError, resolvePermissions, type UserSessionContext } from "@/lib/rbac/permissions";
import { eq, inArray, and } from "drizzle-orm";

describe("Milestone 4 Adversarial Challenge: Inspection Services Stress Harness", () => {
  let isDbConnected = false;
  let testAccountId: string;
  let dockLocationId: string;
  let inspectionLocationId: string;

  let inspectorUser: UserSessionContext;
  let managerUser: UserSessionContext;
  let receivingUser: UserSessionContext;
  let shippingUser: UserSessionContext;
  let auditorUser: UserSessionContext;
  let ebayOperatorUser: UserSessionContext;
  let unassignedInspector: UserSessionContext;

  const testSuffix = `adv_${Date.now()}_${Math.floor(Math.random() * 10000)}`;

  beforeAll(async () => {
    try {
      const ping = await pool.query("SELECT 1;");
      if (ping.rows.length > 0) isDbConnected = true;

      // 1. Create Test eBay Account
      const [account] = await db
        .insert(ebayAccounts)
        .values({
          accountName: `Adversarial Test Account ${testSuffix}`,
          accountCode: `ADV_ACC_${testSuffix}`,
          sellerUsername: `tx_adv_${testSuffix}`,
          isActive: true,
        })
        .returning();
      testAccountId = account!.id;

      // 2. Create Warehouse Locations
      const [dockLoc] = await db
        .insert(warehouseLocations)
        .values({
          name: `Adv Dock Intake ${testSuffix}`,
          code: `LOC_DOCK_${testSuffix}`,
          barcode: `BC_DOCK_${testSuffix}`,
          zone: "RECEIVING",
          locationType: "RECEIVING",
          isActive: true,
        })
        .returning();
      dockLocationId = dockLoc!.id;

      const [inspLoc] = await db
        .insert(warehouseLocations)
        .values({
          name: `Adv Inspection Bench ${testSuffix}`,
          code: `LOC_INSP_${testSuffix}`,
          barcode: `BC_INSP_${testSuffix}`,
          zone: "INSPECTION",
          locationType: "INSPECTION",
          isActive: true,
        })
        .returning();
      inspectionLocationId = inspLoc!.id;

      // 3. Create Test Users
      const [uInsp] = await db
        .insert(users)
        .values({
          id: `u-adv-insp-${testSuffix}`,
          name: "Adv Inspector Alice",
          email: `adv.inspector.${testSuffix}@txparts.internal`,
          role: ROLES.WAREHOUSE_STAFF,
          status: "ACTIVE",
        })
        .returning();
      inspectorUser = {
        userId: uInsp!.id,
        role: ROLES.WAREHOUSE_STAFF,
        email: uInsp!.email,
        assignedAccountIds: [testAccountId],
        assignedLocationIds: [inspectionLocationId],
      };

      const [uMgr] = await db
        .insert(users)
        .values({
          id: `u-adv-mgr-${testSuffix}`,
          name: "Adv Manager Bob",
          email: `adv.manager.${testSuffix}@txparts.internal`,
          role: ROLES.MANAGER,
          status: "ACTIVE",
        })
        .returning();
      managerUser = {
        userId: uMgr!.id,
        role: ROLES.MANAGER,
        email: uMgr!.email,
        assignedAccountIds: [testAccountId],
        assignedLocationIds: [dockLocationId, inspectionLocationId],
      };

      const [uRcv] = await db
        .insert(users)
        .values({
          id: `u-adv-rcv-${testSuffix}`,
          name: "Adv Receiver Charlie",
          email: `adv.receiver.${testSuffix}@txparts.internal`,
          role: ROLES.WAREHOUSE_STAFF,
          status: "ACTIVE",
        })
        .returning();
      receivingUser = {
        userId: uRcv!.id,
        role: ROLES.WAREHOUSE_STAFF,
        email: uRcv!.email,
        assignedAccountIds: [testAccountId],
        assignedLocationIds: [dockLocationId],
      };

      const [uShip] = await db
        .insert(users)
        .values({
          id: `u-adv-ship-${testSuffix}`,
          name: "Adv Shipper Dave",
          email: `adv.shipper.${testSuffix}@txparts.internal`,
          role: ROLES.WAREHOUSE_STAFF,
          status: "ACTIVE",
        })
        .returning();
      shippingUser = {
        userId: uShip!.id,
        role: ROLES.WAREHOUSE_STAFF,
        email: uShip!.email,
        assignedAccountIds: [testAccountId],
        assignedLocationIds: [],
      };

      const [uAudit] = await db
        .insert(users)
        .values({
          id: `u-adv-audit-${testSuffix}`,
          name: "Adv Auditor Frank",
          email: `adv.auditor.${testSuffix}@txparts.internal`,
          role: ROLES.VIEW_ONLY,
          status: "ACTIVE",
        })
        .returning();
      auditorUser = {
        userId: uAudit!.id,
        role: ROLES.VIEW_ONLY,
        email: uAudit!.email,
        assignedAccountIds: [testAccountId],
        assignedLocationIds: [],
      };

      const [uEbay] = await db
        .insert(users)
        .values({
          id: `u-adv-ebay-${testSuffix}`,
          name: "Adv eBay Operator Grace",
          email: `adv.ebay.${testSuffix}@txparts.internal`,
          role: ROLES.EBAY_STAFF,
          status: "ACTIVE",
        })
        .returning();
      ebayOperatorUser = {
        userId: uEbay!.id,
        role: ROLES.EBAY_STAFF,
        email: uEbay!.email,
        assignedAccountIds: [testAccountId],
        assignedLocationIds: [],
      };

      const [uUnassigned] = await db
        .insert(users)
        .values({
          id: `u-adv-unassigned-${testSuffix}`,
          name: "Adv Unassigned Inspector Eve",
          email: `adv.unassigned.${testSuffix}@txparts.internal`,
          role: ROLES.WAREHOUSE_STAFF,
          status: "ACTIVE",
        })
        .returning();
      unassignedInspector = {
        userId: uUnassigned!.id,
        role: ROLES.WAREHOUSE_STAFF,
        email: uUnassigned!.email,
        assignedAccountIds: ["00000000-0000-0000-0000-000000000000"],
        assignedLocationIds: [],
      };
    } catch (err) {
      console.warn("PostgreSQL not accessible in beforeAll, skipping integration suite:", err);
    }
  });

  afterAll(async () => {
    if (isDbConnected && testAccountId) {
      const rmas = await db
        .select({ id: rmaRecords.id })
        .from(rmaRecords)
        .where(eq(rmaRecords.ebayAccountId, testAccountId));
      const rmaIds = rmas.map((r) => r.id);

      if (rmaIds.length > 0) {
        await db.delete(attachments).where(eq(attachments.uploadedBy, inspectorUser.userId));
        await db.delete(inspectionSessions).where(eq(inspectionSessions.inspectorId, inspectorUser.userId));
        await db.delete(physicalReceivingItems);
        await db.delete(physicalReceivingSessions).where(eq(physicalReceivingSessions.receivedBy, receivingUser.userId));
        await db.delete(inventoryMovementSerializedItems);
        await db.delete(serializedUnits);
        await db.delete(rmaLineItems).where(inArray(rmaLineItems.rmaId, rmaIds));
        await db.delete(rmaStatusHistory).where(inArray(rmaStatusHistory.rmaId, rmaIds));
        await db.delete(rmaRecords).where(eq(rmaRecords.ebayAccountId, testAccountId));
      }

      await pool.query(`DELETE FROM inventory_movement_serialized_items;`);
      await pool.query(`DELETE FROM inventory_movements WHERE actor_id IN ('${receivingUser.userId}', '${managerUser.userId}');`);
      await pool.query(`DELETE FROM inventory_balances WHERE location_id IN ('${dockLocationId}', '${inspectionLocationId}');`);
      await db.delete(warehouseLocations).where(eq(warehouseLocations.id, dockLocationId));
      await db.delete(warehouseLocations).where(eq(warehouseLocations.id, inspectionLocationId));
      await db.delete(ebayAccounts).where(eq(ebayAccounts.id, testAccountId));
      await db.delete(users).where(inArray(users.id, [
        inspectorUser.userId,
        managerUser.userId,
        receivingUser.userId,
        shippingUser.userId,
        auditorUser.userId,
        ebayOperatorUser.userId,
        unassignedInspector.userId,
      ]));
    }
  });

  describe("Suite 1: Pre-condition Bypass & Security Perimeter", () => {
    const upstreamNonReceivedStates: RmaStatus[] = [
      "DRAFT",
      "ACCEPTED",
      "AWAITING_SHIPMENT",
      "IN_TRANSIT",
      "DELIVERED_AWAITING_PHYSICAL_RECEIPT",
    ];

    for (const status of upstreamNonReceivedStates) {
      it(`blocks startInspectionSession on upstream RMA status: '${status}'`, async () => {
        if (!isDbConnected) return;

        const intake = await createRma(
          {
            ebayAccountId: testAccountId,
            returnRequestId: `RET-ADV-PRE-${status}-${testSuffix}`,
            orderId: `ORD-ADV-${status}`,
            buyerUsername: `buyer_${status.toLowerCase()}`,
            reasonCategory: "DEFECTIVE",
            initialStatus: status,
            lineItems: [
              {
                sku: `SKU-${status}`,
                title: `Screen ${status}`,
                itemId: "test-item-001",
                isSerialized: false,
                expectedQuantity: 1,
              },
            ],
          },
          managerUser
        );

        await expect(
          startInspectionSession(intake.rma.id, inspectorUser)
        ).rejects.toThrow(RmaNotReadyForInspectionError);
      });

      it(`blocks submitInspectionChecklist on upstream RMA status: '${status}'`, async () => {
        if (!isDbConnected) return;

        const intake = await createRma(
          {
            ebayAccountId: testAccountId,
            returnRequestId: `RET-ADV-SUB-${status}-${testSuffix}`,
            orderId: `ORD-ADV-SUB-${status}`,
            buyerUsername: `buyer_sub_${status.toLowerCase()}`,
            reasonCategory: "DEFECTIVE",
            initialStatus: status,
            lineItems: [
              {
                sku: `SKU-SUB-${status}`,
                title: `Battery ${status}`,
                itemId: "test-item-001",
                isSerialized: false,
                expectedQuantity: 1,
              },
            ],
          },
          managerUser
        );

        await expect(
          submitInspectionChecklist({
            rmaId: intake.rma.id,
            rmaLineItemId: intake.lineItems[0]!.id,
            actor: inspectorUser,
            skuVerified: true,
            itemIdVerified: true,
            serialVerified: true,
            appearanceGrade: "GRADE_A",
            functionalStatus: "PASS",
            functionalTestPassed: true,
            inspectionDetails: {},
            recommendedDisposition: "RESTOCK",
          })
        ).rejects.toThrow(RmaNotReadyForInspectionError);
      });
    }

    it("blocks inspection on unreceived line item when RMA is RECEIVED (short receipt)", async () => {
      if (!isDbConnected) return;

      const intake = await createRma(
        {
          ebayAccountId: testAccountId,
          returnRequestId: `RET-ADV-SHORT-${testSuffix}`,
          orderId: `ORD-ADV-SHORT`,
          buyerUsername: "buyer_short",
          reasonCategory: "DEFECTIVE",
          initialStatus: "DELIVERED_AWAITING_PHYSICAL_RECEIPT",
          lineItems: [
            {
              sku: "SKU-RCVD-1",
              title: "Received Camera",
              itemId: "test-item-001",
              isSerialized: false,
              expectedQuantity: 1,
            },
            {
              sku: "SKU-SHORT-2",
              title: "Missing Camera",
              itemId: "test-item-001",
              isSerialized: false,
              expectedQuantity: 1,
            },
          ],
        },
        managerUser
      );

      // Confirm receiving for Line 1 only (Line 2 has receivedQuantity = 0)
      await confirmPhysicalReceiving({
        rmaId: intake.rma.id,
        actor: receivingUser,
        packageCount: 1,
        packageCondition: "INTACT",
        receivingLocationId: dockLocationId,
        items: [
          { rmaLineItemId: intake.lineItems[0]!.id, quantityReceived: 1 },
          // Line 2 intentionally omitted
        ],
      });

      // Attempting to inspect unreceived Line 2 MUST throw UnreceivedLineItemInspectionError (400)
      await expect(
        submitInspectionChecklist({
          rmaId: intake.rma.id,
          rmaLineItemId: intake.lineItems[1]!.id,
          actor: inspectorUser,
          skuVerified: true,
          itemIdVerified: true,
          serialVerified: true,
          appearanceGrade: "GRADE_A",
          functionalStatus: "PASS",
          functionalTestPassed: true,
          inspectionDetails: {},
          recommendedDisposition: "RESTOCK",
        })
      ).rejects.toThrow(UnreceivedLineItemInspectionError);
    });

    it("blocks inspection on non-existent RMA ID and line item ID", async () => {
      if (!isDbConnected) return;

      const nonExistentId = "00000000-0000-0000-0000-000000000099";

      await expect(
        startInspectionSession(nonExistentId, inspectorUser)
      ).rejects.toThrow(InspectionEngineError);

      await expect(
        submitInspectionChecklist({
          rmaId: nonExistentId,
          rmaLineItemId: nonExistentId,
          actor: inspectorUser,
          skuVerified: true,
          itemIdVerified: true,
          serialVerified: true,
          appearanceGrade: "GRADE_A",
          functionalStatus: "PASS",
          functionalTestPassed: true,
          inspectionDetails: {},
          recommendedDisposition: "RESTOCK",
        })
      ).rejects.toThrow(InspectionEngineError);
    });

    it("blocks cross-RMA line item injection (submitting line item belonging to RMA A against RMA B)", async () => {
      if (!isDbConnected) return;

      const intakeA = await createRma(
        {
          ebayAccountId: testAccountId,
          returnRequestId: `RET-ADV-CROSS-A-${testSuffix}`,
          orderId: `ORD-ADV-CROSS-A`,
          buyerUsername: "buyer_cross_a",
          reasonCategory: "DEFECTIVE",
          initialStatus: "DELIVERED_AWAITING_PHYSICAL_RECEIPT",
          lineItems: [
            {
              sku: "SKU-CROSS-A",
              title: "Speaker A",
              itemId: "test-item-001",
              isSerialized: false,
              expectedQuantity: 1,
            },
          ],
        },
        managerUser
      );

      const intakeB = await createRma(
        {
          ebayAccountId: testAccountId,
          returnRequestId: `RET-ADV-CROSS-B-${testSuffix}`,
          orderId: `ORD-ADV-CROSS-B`,
          buyerUsername: "buyer_cross_b",
          reasonCategory: "DEFECTIVE",
          initialStatus: "DELIVERED_AWAITING_PHYSICAL_RECEIPT",
          lineItems: [
            {
              sku: "SKU-CROSS-B",
              title: "Speaker B",
              itemId: "test-item-001",
              isSerialized: false,
              expectedQuantity: 1,
            },
          ],
        },
        managerUser
      );

      await confirmPhysicalReceiving({
        rmaId: intakeA.rma.id,
        actor: receivingUser,
        packageCount: 1,
        packageCondition: "INTACT",
        receivingLocationId: dockLocationId,
        items: [{ rmaLineItemId: intakeA.lineItems[0]!.id, quantityReceived: 1 }],
      });

      await confirmPhysicalReceiving({
        rmaId: intakeB.rma.id,
        actor: receivingUser,
        packageCount: 1,
        packageCondition: "INTACT",
        receivingLocationId: dockLocationId,
        items: [{ rmaLineItemId: intakeB.lineItems[0]!.id, quantityReceived: 1 }],
      });

      // Submit Line A against RMA B
      await expect(
        submitInspectionChecklist({
          rmaId: intakeB.rma.id,
          rmaLineItemId: intakeA.lineItems[0]!.id, // From RMA A!
          actor: inspectorUser,
          skuVerified: true,
          itemIdVerified: true,
          serialVerified: true,
          appearanceGrade: "GRADE_A",
          functionalStatus: "PASS",
          functionalTestPassed: true,
          inspectionDetails: {},
          recommendedDisposition: "RESTOCK",
        })
      ).rejects.toThrow(InspectionEngineError);
    });

    it("enforces strict role-based authorization: blocks non-inspector roles", async () => {
      if (!isDbConnected) return;

      const intake = await createRma(
        {
          ebayAccountId: testAccountId,
          returnRequestId: `RET-ADV-ROLES-${testSuffix}`,
          orderId: `ORD-ADV-ROLES`,
          buyerUsername: "buyer_roles",
          reasonCategory: "DEFECTIVE",
          initialStatus: "DELIVERED_AWAITING_PHYSICAL_RECEIPT",
          lineItems: [
            {
              sku: "SKU-ROLE-TEST",
              title: "Flex Cable",
              itemId: "test-item-001",
              isSerialized: false,
              expectedQuantity: 1,
            },
          ],
        },
        managerUser
      );

      await confirmPhysicalReceiving({
        rmaId: intake.rma.id,
        actor: receivingUser,
        packageCount: 1,
        packageCondition: "INTACT",
        receivingLocationId: dockLocationId,
        items: [{ rmaLineItemId: intake.lineItems[0]!.id, quantityReceived: 1 }],
      });

      const warehouseWithoutInspectionPermission: UserSessionContext = {
        ...receivingUser,
        userId: `u-no-inspection-${testSuffix}`,
        permissions: resolvePermissions(ROLES.WAREHOUSE_STAFF, [
          { permission: PERMISSIONS.INSPECTION_EXECUTE, effect: "REVOKE" },
        ]),
      };

      // Warehouse staff with no inspection permission or work-area assignment are blocked.
      await expect(startInspectionSession(intake.rma.id, shippingUser)).rejects.toThrow(ForbiddenError);
      await expect(startInspectionSession(intake.rma.id, warehouseWithoutInspectionPermission)).rejects.toThrow(ForbiddenError);
      // Auditor blocked
      await expect(startInspectionSession(intake.rma.id, auditorUser)).rejects.toThrow(ForbiddenError);
      // eBay operator blocked
      await expect(startInspectionSession(intake.rma.id, ebayOperatorUser)).rejects.toThrow(ForbiddenError);
      // Unassigned inspector blocked (account scoping guard)
      await expect(startInspectionSession(intake.rma.id, unassignedInspector)).rejects.toThrow(ForbiddenError);
    });
  });

  // ============================================================================
  // Defect photo handling and attachment metadata
  // ============================================================================
  describe("Suite 2: Defect Photo Handling & Private S3 Metadata Integrity", () => {
    it("persists defect photos with entityType: 'INSPECTION_SESSION' and category: 'DEFECT_PHOTO'", async () => {
      if (!isDbConnected) return;

      const intake = await createRma(
        {
          ebayAccountId: testAccountId,
          returnRequestId: `RET-ADV-PHOTO-${testSuffix}`,
          orderId: `ORD-ADV-PHOTO`,
          buyerUsername: "buyer_photo",
          reasonCategory: "DEFECTIVE",
          initialStatus: "DELIVERED_AWAITING_PHYSICAL_RECEIPT",
          lineItems: [
            {
              sku: "SKU-GLASS-DEFECT",
              title: "Back Glass Housing",
              itemId: "test-item-001",
              isSerialized: false,
              expectedQuantity: 1,
            },
          ],
        },
        managerUser
      );

      await confirmPhysicalReceiving({
        rmaId: intake.rma.id,
        actor: receivingUser,
        packageCount: 1,
        packageCondition: "INTACT",
        receivingLocationId: dockLocationId,
        items: [{ rmaLineItemId: intake.lineItems[0]!.id, quantityReceived: 1 }],
      });

      const photoInput = [
        {
          fileName: "shattered_back_corner.jpg",
          fileKey: `inspection/${intake.rma.id}/shattered_corner.jpg`,
          mimeType: "image/jpeg",
          fileSizeBytes: 1048576,
        },
        {
          fileName: "magsafe_ring_peeling.png",
          fileKey: `inspection/${intake.rma.id}/magsafe_peeling.png`,
          mimeType: "image/png",
          fileSizeBytes: 524288,
        },
      ];

      const submission = await submitInspectionChecklist({
        rmaId: intake.rma.id,
        rmaLineItemId: intake.lineItems[0]!.id,
        actor: inspectorUser,
        skuVerified: true,
        itemIdVerified: true,
        serialVerified: true,
        appearanceGrade: "GRADE_C",
        functionalStatus: "PASS",
        functionalTestPassed: true,
        inspectionDetails: {},
        recommendedDisposition: "REPAIR",
        photoAttachments: photoInput,
      });

      expect(submission.attachments).toHaveLength(2);

      // Verify records in attachments table
      const dbPhotos = await db
        .select()
        .from(attachments)
        .where(
          and(
            eq(attachments.entityType, "INSPECTION_SESSION"),
            eq(attachments.entityId, submission.session.id)
          )
        );

      expect(dbPhotos).toHaveLength(2);
      for (const photo of dbPhotos) {
        expect(photo.entityType).toBe("INSPECTION_SESSION");
        expect(photo.entityId).toBe(submission.session.id);
        expect(photo.category).toBe("DEFECT_PHOTO");
        expect(photo.uploadedBy).toBe(inspectorUser.userId);
        expect(["image/jpeg", "image/png"]).toContain(photo.mimeType);
      }

      // Verify retrieval through getInspectionSessionById
      const sessionDetails = await getInspectionSessionById(submission.session.id, inspectorUser);
      expect(sessionDetails.photos).toHaveLength(2);
      expect(sessionDetails.inspector.id).toBe(inspectorUser.userId);

      // Verify retrieval through getRmaInspectionDetails
      const rmaDetails = await getRmaInspectionDetails(intake.rma.id, inspectorUser);
      expect(rmaDetails.lineItems[0]!.defectPhotos).toHaveLength(2);
    });

    it("submitting checklist without defect photos succeeds with empty attachments", async () => {
      if (!isDbConnected) return;

      const intake = await createRma(
        {
          ebayAccountId: testAccountId,
          returnRequestId: `RET-ADV-NO-PHOTO-${testSuffix}`,
          orderId: `ORD-ADV-NO-PHOTO`,
          buyerUsername: "buyer_nophoto",
          reasonCategory: "DEFECTIVE",
          initialStatus: "DELIVERED_AWAITING_PHYSICAL_RECEIPT",
          lineItems: [
            {
              sku: "SKU-PARTS-1",
              title: "Taptic Engine Vibrator",
              itemId: "test-item-001",
              isSerialized: false,
              expectedQuantity: 1,
            },
          ],
        },
        managerUser
      );

      await confirmPhysicalReceiving({
        rmaId: intake.rma.id,
        actor: receivingUser,
        packageCount: 1,
        packageCondition: "INTACT",
        receivingLocationId: dockLocationId,
        items: [{ rmaLineItemId: intake.lineItems[0]!.id, quantityReceived: 1 }],
      });

      const submission = await submitInspectionChecklist({
        rmaId: intake.rma.id,
        rmaLineItemId: intake.lineItems[0]!.id,
        actor: inspectorUser,
        skuVerified: true,
        itemIdVerified: true,
        serialVerified: true,
        appearanceGrade: "GRADE_A",
        functionalStatus: "PASS",
        functionalTestPassed: true,
        inspectionDetails: {},
        recommendedDisposition: "RESTOCK",
        photoAttachments: [],
      });

      expect(submission.attachments).toHaveLength(0);
    });
  });

  // ============================================================================
  // SUITE 3: MULTI-LINE COMPLETION LIFECYCLE STATE TRANSITIONS
  // ============================================================================
  describe("Suite 3: Multi-Line Completion Lifecycle State Transitions", () => {
    it("strictly prevents premature transition to AWAITING_DISPOSITION_APPROVAL until ALL lines are inspected", async () => {
      if (!isDbConnected) return;

      // 3 line items
      const intake = await createRma(
        {
          ebayAccountId: testAccountId,
          returnRequestId: `RET-ADV-MULTI3-${testSuffix}`,
          orderId: `ORD-ADV-MULTI3`,
          buyerUsername: "buyer_multi3",
          reasonCategory: "DEFECTIVE",
          initialStatus: "DELIVERED_AWAITING_PHYSICAL_RECEIPT",
          lineItems: [
            {
              sku: "SKU-ML-1",
              title: "iPhone 13 Speaker",
              itemId: "test-item-001",
              isSerialized: false,
              expectedQuantity: 1,
            },
            {
              sku: "SKU-ML-2",
              title: "iPhone 13 Port",
              itemId: "test-item-001",
              isSerialized: false,
              expectedQuantity: 1,
            },
            {
              sku: "SKU-ML-3",
              title: "iPhone 13 Battery",
              itemId: "test-item-001",
              isSerialized: false,
              expectedQuantity: 1,
            },
          ],
        },
        managerUser
      );

      await confirmPhysicalReceiving({
        rmaId: intake.rma.id,
        actor: receivingUser,
        packageCount: 1,
        packageCondition: "INTACT",
        receivingLocationId: dockLocationId,
        items: [
          { rmaLineItemId: intake.lineItems[0]!.id, quantityReceived: 1 },
          { rmaLineItemId: intake.lineItems[1]!.id, quantityReceived: 1 },
          { rmaLineItemId: intake.lineItems[2]!.id, quantityReceived: 1 },
        ],
      });
      await closePhysicalReceiving({ rmaId: intake.rma.id, actor: receivingUser });

      // 1. Inspect Line 1 -> RMA must remain INSPECTION_IN_PROGRESS
      const r1 = await submitInspectionChecklist({
        rmaId: intake.rma.id,
        rmaLineItemId: intake.lineItems[0]!.id,
        actor: inspectorUser,
        skuVerified: true,
        itemIdVerified: true,
        serialVerified: true,
        appearanceGrade: "GRADE_A",
        functionalStatus: "PASS",
        functionalTestPassed: true,
        inspectionDetails: {},
        recommendedDisposition: "RESTOCK",
      });

      expect(r1.allLineItemsInspected).toBe(false);
      expect(r1.rmaStatus).toBe("INSPECTION_IN_PROGRESS");
      expect(r1.totalInspectedItems).toBe(1);

      // Verify DB status
      let [currentRma] = await db.select().from(rmaRecords).where(eq(rmaRecords.id, intake.rma.id));
      expect(currentRma!.status).toBe("INSPECTION_IN_PROGRESS");

      // 2. Inspect Line 2 -> RMA must STILL remain INSPECTION_IN_PROGRESS
      const r2 = await submitInspectionChecklist({
        rmaId: intake.rma.id,
        rmaLineItemId: intake.lineItems[1]!.id,
        actor: inspectorUser,
        skuVerified: true,
        itemIdVerified: true,
        serialVerified: true,
        appearanceGrade: "GRADE_B",
        functionalStatus: "PASS",
        functionalTestPassed: true,
        inspectionDetails: {},
        recommendedDisposition: "RELIST",
      });

      expect(r2.allLineItemsInspected).toBe(false);
      expect(r2.rmaStatus).toBe("INSPECTION_IN_PROGRESS");
      expect(r2.totalInspectedItems).toBe(2);

      [currentRma] = await db.select().from(rmaRecords).where(eq(rmaRecords.id, intake.rma.id));
      expect(currentRma!.status).toBe("INSPECTION_IN_PROGRESS");

      // 3. Inspect Line 3 -> RMA MUST now advance to AWAITING_DISPOSITION_APPROVAL
      const r3 = await submitInspectionChecklist({
        rmaId: intake.rma.id,
        rmaLineItemId: intake.lineItems[2]!.id,
        actor: inspectorUser,
        skuVerified: true,
        itemIdVerified: true,
        serialVerified: true,
        appearanceGrade: "GRADE_A",
        functionalStatus: "PASS",
        functionalTestPassed: true,
        inspectionDetails: {},
        recommendedDisposition: "RESTOCK",
      });

      expect(r3.allLineItemsInspected).toBe(true);
      expect(r3.rmaStatus).toBe("AWAITING_DISPOSITION_APPROVAL");
      expect(r3.totalInspectedItems).toBe(3);

      [currentRma] = await db.select().from(rmaRecords).where(eq(rmaRecords.id, intake.rma.id));
      expect(currentRma!.status).toBe("AWAITING_DISPOSITION_APPROVAL");
    });

    it("respects autoAdvanceRma: false flag when all lines are inspected", async () => {
      if (!isDbConnected) return;

      const intake = await createRma(
        {
          ebayAccountId: testAccountId,
          returnRequestId: `RET-ADV-NO-ADVANCE-${testSuffix}`,
          orderId: `ORD-ADV-NO-ADVANCE`,
          buyerUsername: "buyer_noadv",
          reasonCategory: "DEFECTIVE",
          initialStatus: "DELIVERED_AWAITING_PHYSICAL_RECEIPT",
          lineItems: [
            {
              sku: "SKU-NOADV-1",
              title: "Single Item",
              itemId: "test-item-001",
              isSerialized: false,
              expectedQuantity: 1,
            },
          ],
        },
        managerUser
      );

      await confirmPhysicalReceiving({
        rmaId: intake.rma.id,
        actor: receivingUser,
        packageCount: 1,
        packageCondition: "INTACT",
        receivingLocationId: dockLocationId,
        items: [{ rmaLineItemId: intake.lineItems[0]!.id, quantityReceived: 1 }],
      });

      const res = await submitInspectionChecklist({
        rmaId: intake.rma.id,
        rmaLineItemId: intake.lineItems[0]!.id,
        actor: inspectorUser,
        skuVerified: true,
        itemIdVerified: true,
        serialVerified: true,
        appearanceGrade: "GRADE_A",
        functionalStatus: "PASS",
        functionalTestPassed: true,
        inspectionDetails: {},
        recommendedDisposition: "RESTOCK",
        autoAdvanceRma: false, // Explicitly suppress transition
      });

      expect(res.allLineItemsInspected).toBe(true);
      // Status remains INSPECTION_IN_PROGRESS because autoAdvanceRma = false
      expect(res.rmaStatus).toBe("INSPECTION_IN_PROGRESS");

      const [rma] = await db.select().from(rmaRecords).where(eq(rmaRecords.id, intake.rma.id));
      expect(rma!.status).toBe("INSPECTION_IN_PROGRESS");
    });
  });

  // ============================================================================
  // SUITE 4: DOWNSTREAM SEPARATION OF DUTIES (SoD) GUARANTEES
  // ============================================================================
  describe("Suite 4: Downstream Separation of Duties (SoD) Immutability", () => {
    it("guarantees the physical inspector cannot self-approve split disposition", async () => {
      if (!isDbConnected) return;

      // The inspector who submitted the inspection session is inspectorUser.userId
      expect(() =>
        assertInspectorCannotApprove({
          inspectorId: inspectorUser.userId,
          approverId: inspectorUser.userId,
          rmaNumber: "RMA-2026-000042",
        })
      ).toThrow(SoDViolationError);

      // Separate manager approval succeeds
      expect(() =>
        assertInspectorCannotApprove({
          inspectorId: inspectorUser.userId,
          approverId: managerUser.userId,
          rmaNumber: "RMA-2026-000042",
        })
      ).not.toThrow();
    });
  });
});
