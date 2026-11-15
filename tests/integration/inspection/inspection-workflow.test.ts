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
  getInspectionQueue,
  assignInspectionLocation,
  RmaNotReadyForInspectionError,
  UnreceivedLineItemInspectionError,
} from "@/lib/inspection/engine";
import { createRma } from "@/lib/rma/intake";
import { closePhysicalReceiving, confirmPhysicalReceiving, hasReceivingClosure } from "@/lib/receiving/session";
import { assertInspectorCannotApprove, SoDViolationError } from "@/lib/rbac/sod";
import { ROLES } from "@/lib/rbac/roles";
import { ForbiddenError, type UserSessionContext } from "@/lib/rbac/permissions";
import { eq } from "drizzle-orm";

describe("Milestone 4 Integration: Item Inspection Workflow", () => {
  let isDbConnected = false;
  let testAccountId: string;
  let dockLocationId: string;
  let inspectionLocationId: string;
  let inspectorUser: UserSessionContext;
  let managerUser: UserSessionContext;
  let receivingUser: UserSessionContext;
  let shippingUser: UserSessionContext;
  let unassignedInspector: UserSessionContext;

  const testSuffix = Date.now().toString();

  beforeAll(async () => {
    try {
      const ping = await pool.query("SELECT 1;");
      if (ping.rows.length > 0) isDbConnected = true;

      // 1. Create Test eBay Account
      const [account] = await db
        .insert(ebayAccounts)
        .values({
          accountName: `M4 Inspection Test Account ${testSuffix}`,
          accountCode: `M4_ACC_${testSuffix}`,
          sellerUsername: `txparts_m4_${testSuffix}`,
          isActive: true,
        })
        .returning();
      testAccountId = account!.id;

      // 2. Create Warehouse Locations
      const [dockLoc] = await db
        .insert(warehouseLocations)
        .values({
          name: `M4 Dock Intake ${testSuffix}`,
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
          name: `M4 Inspection Bench ${testSuffix}`,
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
          id: `u-insp-${testSuffix}`,
          name: "M4 Inspector Alice",
          email: `inspector.alice.${testSuffix}@txparts.internal`,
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
          id: `u-mgr-${testSuffix}`,
          name: "M4 Manager Bob",
          email: `manager.bob.${testSuffix}@txparts.internal`,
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
          id: `u-rcv-${testSuffix}`,
          name: "M4 Receiver Charlie",
          email: `receiver.charlie.${testSuffix}@txparts.internal`,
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
          id: `u-ship-${testSuffix}`,
          name: "M4 Shipper Dave",
          email: `shipper.dave.${testSuffix}@txparts.internal`,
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

      const [uUnassigned] = await db
        .insert(users)
        .values({
          id: `u-unassigned-${testSuffix}`,
          name: "M4 Unassigned Inspector Eve",
          email: `eve.${testSuffix}@txparts.internal`,
          role: ROLES.WAREHOUSE_STAFF,
          status: "ACTIVE",
        })
        .returning();
      unassignedInspector = {
        userId: uUnassigned!.id,
        role: ROLES.WAREHOUSE_STAFF,
        email: uUnassigned!.email,
        assignedAccountIds: ["some-other-account-id"],
        assignedLocationIds: [],
      };
    } catch (err) {
      console.warn("PostgreSQL not accessible in beforeAll, skipping integration suite:", err);
    }
  });

  afterAll(async () => {
    if (isDbConnected && testAccountId) {
      // Clean up in reverse foreign key order
      const rmas = await db
        .select({ id: rmaRecords.id })
        .from(rmaRecords)
        .where(eq(rmaRecords.ebayAccountId, testAccountId));
      const rmaIds = rmas.map((r) => r.id);

      if (rmaIds.length > 0) {
        await pool.query(`DELETE FROM disposition_items WHERE rma_line_item_id IN (SELECT id FROM rma_line_items WHERE rma_id = ANY($1::uuid[]))`, [rmaIds]);
        await pool.query(`DELETE FROM disposition_approvals WHERE rma_id = ANY($1::uuid[])`, [rmaIds]);
        await db.delete(attachments).where(eq(attachments.uploadedBy, inspectorUser.userId));
        await pool.query(`DELETE FROM inspection_sessions WHERE rma_line_item_id IN (SELECT id FROM rma_line_items WHERE rma_id = ANY($1::uuid[]))`, [rmaIds]);
        await pool.query(`DELETE FROM physical_receiving_items WHERE rma_line_item_id IN (SELECT id FROM rma_line_items WHERE rma_id = ANY($1::uuid[]))`, [rmaIds]);
        await db.delete(physicalReceivingSessions).where(eq(physicalReceivingSessions.receivedBy, receivingUser.userId));
        await pool.query(`DELETE FROM inventory_movement_serialized_items WHERE serialized_unit_id IN (SELECT id FROM serialized_units WHERE rma_line_item_id IN (SELECT id FROM rma_line_items WHERE rma_id = ANY($1::uuid[])))`, [rmaIds]);
        await pool.query(`DELETE FROM serialized_units WHERE rma_line_item_id IN (SELECT id FROM rma_line_items WHERE rma_id = ANY($1::uuid[]))`, [rmaIds]);
        await pool.query(`DELETE FROM rma_line_items WHERE rma_id = ANY($1::uuid[])`, [rmaIds]);
        await pool.query(`DELETE FROM rma_status_history WHERE rma_id = ANY($1::uuid[])`, [rmaIds]);
        await pool.query(`DELETE FROM rma_records WHERE id = ANY($1::uuid[])`, [rmaIds]);
      }

      await pool.query(`DELETE FROM inventory_movement_serialized_items;`);
      await pool.query(`DELETE FROM inventory_movements WHERE actor_id IN ('${receivingUser.userId}', '${managerUser.userId}');`);
      await pool.query(`DELETE FROM inventory_balances WHERE location_id IN ('${dockLocationId}', '${inspectionLocationId}');`);
      await db.delete(warehouseLocations).where(eq(warehouseLocations.id, dockLocationId));
      await db.delete(warehouseLocations).where(eq(warehouseLocations.id, inspectionLocationId));
      await db.delete(ebayAccounts).where(eq(ebayAccounts.id, testAccountId));
      await db.delete(users).where(eq(users.id, inspectorUser.userId));
      await db.delete(users).where(eq(users.id, managerUser.userId));
      await db.delete(users).where(eq(users.id, receivingUser.userId));
      await db.delete(users).where(eq(users.id, shippingUser.userId));
      await db.delete(users).where(eq(users.id, unassignedInspector.userId));
    }
  });

  it("RULE 1: Inspection queue blocks inspection until physical receiving is completed (pre-condition)", async () => {
    if (!isDbConnected) return;

    const intakeResult = await createRma(
      {
        ebayAccountId: testAccountId,
        returnRequestId: `RET-M4-PRE-${testSuffix}`,
        orderId: `ORD-M4-001`,
        buyerUsername: "buyer_m4_test",
        reasonCategory: "DEFECTIVE",
        lineItems: [
          {
            sku: "IP14-LCD",
            title: "iPhone 14 Replacement Screen",
            itemId: "test-item-001",
            isSerialized: false,
            expectedQuantity: 1,
          },
        ],
      },
      managerUser
    );
    const rma = { ...intakeResult.rma, lineItems: intakeResult.lineItems };

    // Attempting to start inspection MUST fail with 422 RmaNotReadyForInspectionError
    await expect(startInspectionSession(rma.id, inspectorUser)).rejects.toThrow(
      RmaNotReadyForInspectionError
    );

    // Attempting to submit inspection checklist directly MUST also fail
    await expect(
      submitInspectionChecklist({
        rmaId: rma.id,
        rmaLineItemId: rma.lineItems![0]!.id,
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

  it("RULE 2: Starting inspection transitions RMA status from RECEIVED to INSPECTION_IN_PROGRESS", async () => {
    if (!isDbConnected) return;

    // Create RMA
    const intakeResult = await createRma(
      {
        ebayAccountId: testAccountId,
        returnRequestId: `RET-M4-START-${testSuffix}`,
        orderId: `ORD-M4-002`,
        buyerUsername: "buyer_m4_start",
        reasonCategory: "DEFECTIVE",
        initialStatus: "DELIVERED_AWAITING_PHYSICAL_RECEIPT" as any,
        lineItems: [
          {
            sku: "IP13-BATT",
            title: "iPhone 13 Battery Cell",
            itemId: "test-item-001",
            isSerialized: false,
            expectedQuantity: 1,
          },
        ],
      },
      managerUser
    );
    const rma = { ...intakeResult.rma, lineItems: intakeResult.lineItems };

    // Confirm physical dock intake (moves RMA to RECEIVED)
    await confirmPhysicalReceiving({
      rmaId: rma.id,
      actor: receivingUser,
      packageCount: 1,
      packageCondition: "INTACT",
      receivingLocationId: dockLocationId,
      items: [{ rmaLineItemId: rma.lineItems![0]!.id, quantityReceived: 1 }],
    });

    await assignInspectionLocation({
      rmaId: rma.id,
      locationId: inspectionLocationId,
      actor: inspectorUser,
    });

    // Start inspection session
    const inProgressRma = await startInspectionSession(rma.id, inspectorUser);
    expect(inProgressRma.status).toBe("INSPECTION_IN_PROGRESS");

    // Verify queue displays RMA in progress
    const { queue } = await getInspectionQueue(inspectorUser, { ebayAccountId: testAccountId });
    const queueItem = queue.find((q) => q.rmaId === rma.id);
    expect(queueItem).toBeDefined();
    expect(queueItem?.status).toBe("INSPECTION_IN_PROGRESS");
    expect(queueItem?.inspectionLocationId).toBe(inspectionLocationId);
  });

  it("RULE 3: Recording inspection session writes checklist details, defect photos, and updates serialized units", async () => {
    if (!isDbConnected) return;

    const intakeResult = await createRma(
      {
        ebayAccountId: testAccountId,
        returnRequestId: `RET-M4-RECORD-${testSuffix}`,
        orderId: `ORD-M4-003`,
        buyerUsername: "buyer_m4_record",
        reasonCategory: "DEFECTIVE",
        initialStatus: "DELIVERED_AWAITING_PHYSICAL_RECEIPT" as any,
        lineItems: [
          {
            sku: "IP14-SER-CAM",
            isSerialized: true,
            title: "iPhone 14 Rear Camera Module",
            itemId: "test-item-001",
            expectedQuantity: 1,
          },
        ],
      },
      managerUser
    );
    const rma = { ...intakeResult.rma, lineItems: intakeResult.lineItems };

    // Confirm physical receiving with serial unit
    const serialNum = `SN-CAM-${testSuffix}`;
    await confirmPhysicalReceiving({
      rmaId: rma.id,
      actor: receivingUser,
      packageCount: 1,
      packageCondition: "INTACT",
      receivingLocationId: dockLocationId,
      items: [
        {
          rmaLineItemId: rma.lineItems![0]!.id,
          quantityReceived: 1,
          serializedUnits: [{ serialNumber: serialNum }],
        },
      ],
    });

    // Submit inspection with defect photos
    const inspectionResult = await submitInspectionChecklist({
      rmaId: rma.id,
      rmaLineItemId: rma.lineItems![0]!.id,
      actor: inspectorUser,
      skuVerified: true,
      itemIdVerified: true,
      serialVerified: true,
      appearanceGrade: "GRADE_B",
      functionalStatus: "PASS",
      functionalTestPassed: true,
      inspectionDetails: {},
      recommendedDisposition: "RELIST",
      inspectorNotes: "Minor micro-scratches on camera outer bezel. Glass pristine, AF sharp.",
      photoAttachments: [
        {
          fileName: "camera_bezel_microscratch.jpg",
          fileKey: `photos/${rma.id}/bezel_scratch.jpg`,
          mimeType: "image/jpeg",
          fileSizeBytes: 204800,
        },
      ],
    });

    expect(inspectionResult.session.id).toBeDefined();
    expect(inspectionResult.session.inspectorId).toBe(inspectorUser.userId);
    expect(inspectionResult.session.appearanceGrade).toBe("GRADE_B");
    expect(inspectionResult.session.functionalStatus).toBe("PASS");
    expect(inspectionResult.session.recommendedDisposition).toBe("RELIST");
    expect(inspectionResult.attachments).toHaveLength(1);
    expect(inspectionResult.attachments![0]!.category).toBe("DEFECT_PHOTO");

    // Verify Serialized Unit was updated
    const [updatedUnit] = await db
      .select()
      .from(serializedUnits)
      .where(eq(serializedUnits.serialNumber, serialNum));
    expect(updatedUnit).toBeDefined();
    expect(updatedUnit!.conditionGrade).toBe("GRADE_B");
    expect(updatedUnit!.functionalStatus).toBe("PASS");
  });

  it("RULE 4: Automatic transition to AWAITING_DISPOSITION_APPROVAL when all line items are inspected", async () => {
    if (!isDbConnected) return;

    // Create multi-line RMA (2 items)
    const intakeResult = await createRma(
      {
        ebayAccountId: testAccountId,
        returnRequestId: `RET-M4-ADVANCE-${testSuffix}`,
        orderId: `ORD-M4-004`,
        buyerUsername: "buyer_m4_multi",
        reasonCategory: "DEFECTIVE",
        initialStatus: "DELIVERED_AWAITING_PHYSICAL_RECEIPT" as any,
        lineItems: [
          {
            sku: "LINE-1-SPK",
            title: "iPhone 13 Earpiece Speaker",
            itemId: "test-item-001",
            isSerialized: false,
            expectedQuantity: 1,
          },
          {
            sku: "LINE-2-PRT",
            title: "iPhone 13 Charging Port",
            itemId: "test-item-001",
            isSerialized: false,
            expectedQuantity: 1,
          },
        ],
      },
      managerUser
    );
    const rma = { ...intakeResult.rma, lineItems: intakeResult.lineItems };

    await confirmPhysicalReceiving({
      rmaId: rma.id,
      actor: receivingUser,
      packageCount: 1,
      packageCondition: "INTACT",
      receivingLocationId: dockLocationId,
      items: [
        { rmaLineItemId: rma.lineItems![0]!.id, quantityReceived: 1 },
        { rmaLineItemId: rma.lineItems![1]!.id, quantityReceived: 1 },
      ],
    });
    await closePhysicalReceiving({ rmaId: rma.id, actor: receivingUser });
    expect(await hasReceivingClosure(rma.id)).toBe(true);

    // Inspect first item: RMA should remain INSPECTION_IN_PROGRESS
    const firstResult = await submitInspectionChecklist({
      rmaId: rma.id,
      rmaLineItemId: rma.lineItems![0]!.id,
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

    expect(firstResult.allLineItemsInspected).toBe(false);
    expect(firstResult.rmaStatus).toBe("INSPECTION_IN_PROGRESS");

    // Inspect second item: RMA should now advance to AWAITING_DISPOSITION_APPROVAL
    const secondResult = await submitInspectionChecklist({
      rmaId: rma.id,
      rmaLineItemId: rma.lineItems![1]!.id,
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

    expect(secondResult.allLineItemsInspected).toBe(true);
    expect(secondResult.rmaStatus).toBe("AWAITING_DISPOSITION_APPROVAL");

    // Verify database record status
    const [finalRma] = await db
      .select()
      .from(rmaRecords)
      .where(eq(rmaRecords.id, rma.id));
    expect(finalRma).toBeDefined();
    expect(finalRma!.status).toBe("AWAITING_DISPOSITION_APPROVAL");
  });

  it("RULE 5: Downstream SoD Guarantee: Inspector cannot self-approve disposition", async () => {
    if (!isDbConnected) return;

    // Ensure the recorded inspector cannot self-approve disposition
    expect(() =>
      assertInspectorCannotApprove({
        inspectorId: inspectorUser.userId,
        approverId: inspectorUser.userId,
        rmaNumber: "RMA-2026-000001",
      })
    ).toThrow(SoDViolationError);

    // Distinct manager approval must pass
    expect(() =>
      assertInspectorCannotApprove({
        inspectorId: inspectorUser.userId,
        approverId: managerUser.userId,
        rmaNumber: "RMA-2026-000001",
      })
    ).not.toThrow();
  });

  it("RULE 6: Role & Account Scoping Authorization Guards", async () => {
    if (!isDbConnected) return;

    const intakeResult = await createRma(
      {
        ebayAccountId: testAccountId,
        returnRequestId: `RET-M4-AUTH-${testSuffix}`,
        orderId: `ORD-M4-005`,
        buyerUsername: "buyer_m4_auth",
        reasonCategory: "DEFECTIVE",
        initialStatus: "DELIVERED_AWAITING_PHYSICAL_RECEIPT" as any,
        lineItems: [
          {
            sku: "IP13-FLX",
            title: "iPhone 13 Volume Flex",
            itemId: "test-item-001",
            isSerialized: false,
            expectedQuantity: 1,
          },
        ],
      },
      managerUser
    );
    const rma = { ...intakeResult.rma, lineItems: intakeResult.lineItems };

    await confirmPhysicalReceiving({
      rmaId: rma.id,
      actor: receivingUser,
      packageCount: 1,
      packageCondition: "INTACT",
      receivingLocationId: dockLocationId,
      items: [{ rmaLineItemId: rma.lineItems![0]!.id, quantityReceived: 1 }],
    });

    // Shipper role cannot execute inspection (403 ForbiddenError)
    await expect(startInspectionSession(rma.id, shippingUser)).rejects.toThrow(ForbiddenError);

    // Inspector not assigned to account cannot inspect (403 ForbiddenError)
    await expect(startInspectionSession(rma.id, unassignedInspector)).rejects.toThrow(ForbiddenError);
  });
});
