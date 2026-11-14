/**
 * EMPIRICAL CHALLENGER ADVERSARIAL TEST SUITE
 * Milestone 3: RMA Intake, Account Scoping, Duplicate Protection & 12-State FSM
 *
 * Scenarios Tested against Live PostgreSQL:
 * 1. 20 concurrent creation requests with duplicate (ebayAccountId, returnRequestId).
 * 2. Duplicate tracking number intake with/without supervisor override, invalid override notes,
 *    unauthorized role override attempts, and cancelled RMA tracking reuse.
 * 3. Illegal state transitions, complete terminal state escape attempts (COMPLETED / CANCELLED),
 *    Separation of Duties (Inspector -> Disposition Approval), and concurrent transition race conditions.
 * 4. Account scope bypass attempts across creation, detail lookup, status transition,
 *    status history, and query listing.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { pool, db } from "@/lib/db";
import {
  createRma,
  getRmaById,
  getRmaByNumber,
  listRmas,
  DuplicateReturnRequestError,
  DuplicateTrackingWarningError,
  RmaValidationError,
  RmaNotFoundError,
  type CreateRmaInput,
  type RmaStatus,
} from "@/lib/rma/intake";
import {
  transitionRmaStatus,
  InvalidRmaTransitionError,
  VALID_RMA_TRANSITIONS,
} from "@/lib/rma/lifecycle";
import {
  ForbiddenError,
  type UserSessionContext,
} from "@/lib/rbac/permissions";
import { PERMISSIONS, ROLES } from "@/lib/rbac/roles";
import {
  rmaRecords,
  rmaLineItems,
  rmaStatusHistory,
  ebayAccounts,
  users,
  auditLogs,
} from "@/lib/db/schema";
import { eq, and, sql, inArray } from "drizzle-orm";

describe("CHALLENGER M3-1: Adversarial RMA Intake, Scoping & FSM Stress Tests", () => {
  let isDbConnected = false;
  const RUN_ID = `adv${Date.now()}`;

  // Test Accounts
  let accountAId: string;
  let accountBId: string;

  // Test Users
  let superAdminUser: { id: string; email: string };
  let opsManagerUser: { id: string; email: string };
  let operatorAUser: { id: string; email: string };
  let operatorBUser: { id: string; email: string };
  let operatorNoneUser: { id: string; email: string };
  let inspectorUser: { id: string; email: string };

  // Contexts
  let superAdminContext: UserSessionContext;
  let opsManagerContext: UserSessionContext;
  let operatorAContext: UserSessionContext;
  let operatorBContext: UserSessionContext;
  let operatorNoneContext: UserSessionContext;
  let inspectorContext: UserSessionContext;

  beforeAll(async () => {
    const ping = await pool.query("SELECT 1;");
    if (ping.rows.length > 0) isDbConnected = true;

    // Create 2 test eBay accounts
    const [accA] = await db
      .insert(ebayAccounts)
      .values({
        accountName: `Challenger Account Alpha ${RUN_ID}`,
        accountCode: `ADV_A_${RUN_ID}`,
        sellerUsername: `seller_a_${RUN_ID}`,
        isActive: true,
      })
      .returning();

    const [accB] = await db
      .insert(ebayAccounts)
      .values({
        accountName: `Challenger Account Beta ${RUN_ID}`,
        accountCode: `ADV_B_${RUN_ID}`,
        sellerUsername: `seller_b_${RUN_ID}`,
        isActive: true,
      })
      .returning();

    accountAId = accA!.id;
    accountBId = accB!.id;

    // Create test users for different roles
    const userSeeds = [
      { id: `u-admin-${RUN_ID}`, name: "Adv Super Admin", email: `admin-${RUN_ID}@adv.internal`, role: ROLES.SUPER_ADMIN },
      { id: `u-ops-${RUN_ID}`, name: "Adv Ops Manager", email: `ops-${RUN_ID}@adv.internal`, role: ROLES.OPERATIONS_MANAGER },
      { id: `u-opA-${RUN_ID}`, name: "Adv Operator A", email: `opA-${RUN_ID}@adv.internal`, role: ROLES.EBAY_ACCOUNT_OPERATOR },
      { id: `u-opB-${RUN_ID}`, name: "Adv Operator B", email: `opB-${RUN_ID}@adv.internal`, role: ROLES.EBAY_ACCOUNT_OPERATOR },
      { id: `u-opNone-${RUN_ID}`, name: "Adv Operator None", email: `opNone-${RUN_ID}@adv.internal`, role: ROLES.EBAY_ACCOUNT_OPERATOR },
      { id: `u-insp-${RUN_ID}`, name: "Adv Inspector", email: `insp-${RUN_ID}@adv.internal`, role: ROLES.INSPECTOR },
    ];

    const insertedUsers = await db.insert(users).values(userSeeds).returning();

    superAdminUser = insertedUsers.find((u) => u.role === ROLES.SUPER_ADMIN)!;
    opsManagerUser = insertedUsers.find((u) => u.role === ROLES.OPERATIONS_MANAGER)!;
    operatorAUser = insertedUsers.find((u) => u.id === `u-opA-${RUN_ID}`)!;
    operatorBUser = insertedUsers.find((u) => u.id === `u-opB-${RUN_ID}`)!;
    operatorNoneUser = insertedUsers.find((u) => u.id === `u-opNone-${RUN_ID}`)!;
    inspectorUser = insertedUsers.find((u) => u.role === ROLES.INSPECTOR)!;

    // Contexts
    superAdminContext = {
      userId: superAdminUser.id,
      role: ROLES.SUPER_ADMIN,
      email: superAdminUser.email,
      assignedAccountIds: [],
      assignedLocationIds: [],
    };

    opsManagerContext = {
      userId: opsManagerUser.id,
      role: ROLES.OPERATIONS_MANAGER,
      email: opsManagerUser.email,
      assignedAccountIds: [],
      assignedLocationIds: [],
    };

    operatorAContext = {
      userId: operatorAUser.id,
      role: ROLES.EBAY_ACCOUNT_OPERATOR,
      email: operatorAUser.email,
      assignedAccountIds: [accountAId],
      assignedLocationIds: [],
    };

    operatorBContext = {
      userId: operatorBUser.id,
      role: ROLES.EBAY_ACCOUNT_OPERATOR,
      email: operatorBUser.email,
      assignedAccountIds: [accountBId],
      assignedLocationIds: [],
    };

    operatorNoneContext = {
      userId: operatorNoneUser.id,
      role: ROLES.EBAY_ACCOUNT_OPERATOR,
      email: operatorNoneUser.email,
      assignedAccountIds: [],
      assignedLocationIds: [],
    };

    inspectorContext = {
      userId: inspectorUser.id,
      role: ROLES.INSPECTOR,
      email: inspectorUser.email,
      assignedAccountIds: [],
      assignedLocationIds: [],
    };
  });

  afterAll(async () => {
    if (isDbConnected && accountAId && accountBId) {
      // Cascade delete RMAs created under these accounts
      const rmasToDelete = await db
        .select({ id: rmaRecords.id })
        .from(rmaRecords)
        .where(inArray(rmaRecords.ebayAccountId, [accountAId, accountBId]));

      const rmaIds = rmasToDelete.map((r) => r.id);

      if (rmaIds.length > 0) {
        // Note: audit_logs is strictly append-only by PostgreSQL trigger, never DELETE from it
        await db.delete(rmaStatusHistory).where(inArray(rmaStatusHistory.rmaId, rmaIds));
        await db.delete(rmaLineItems).where(inArray(rmaLineItems.rmaId, rmaIds));
        await db.delete(rmaRecords).where(inArray(rmaRecords.id, rmaIds));
      }

      await db.delete(ebayAccounts).where(inArray(ebayAccounts.id, [accountAId, accountBId]));

      const userIds = [
        `u-admin-${RUN_ID}`,
        `u-ops-${RUN_ID}`,
        `u-opA-${RUN_ID}`,
        `u-opB-${RUN_ID}`,
        `u-opNone-${RUN_ID}`,
        `u-insp-${RUN_ID}`,
      ];
      await db.delete(users).where(inArray(users.id, userIds));
    }
  });

  // ============================================================================
  // SCENARIO 1: CONCURRENT DUPLICATE RETURN REQUEST IDS (F21)
  // ============================================================================
  describe("1. Concurrent Duplicate Return Request IDs (F21)", () => {
    it("fires 20 concurrent creation requests with identical (ebayAccountId, returnRequestId): exactly 1 succeeds and 19 fail with 409 Conflict", async () => {
      const duplicateReturnId = `RET-CONC-${RUN_ID}`;

      const buildPayload = (index: number): CreateRmaInput => ({
        ebayAccountId: accountAId,
        returnRequestId: duplicateReturnId,
        orderId: `ORD-CONC-${index}-${RUN_ID}`,
        buyerUsername: `buyer_conc_${index}`,
        reasonCategory: "DEFECTIVE",
        lineItems: [
          {
            sku: "ADV-SKU-OLED",
            title: `Adv Test Screen ${index}`,
            category: "LCD_ASSEMBLY",
            deviceModel: "iPhone 14 Pro",
            expectedQuantity: 1,
          },
        ],
      });

      // Fire 20 concurrent creation promises simultaneously
      const promises = Array.from({ length: 20 }, (_, i) =>
        createRma(buildPayload(i), opsManagerContext)
      );

      const results = await Promise.allSettled(promises);

      const fulfilled = results.filter(
        (r): r is PromiseFulfilledResult<any> => r.status === "fulfilled"
      );
      const rejected = results.filter(
        (r): r is PromiseRejectedResult => r.status === "rejected"
      );

      // Invariant 1: Exactly 1 succeeds
      expect(fulfilled).toHaveLength(1);
      expect(fulfilled[0]!.value.rma.returnRequestId).toBe(duplicateReturnId);

      // Invariant 2: Exactly 19 fail with DuplicateReturnRequestError (HTTP 409)
      expect(rejected).toHaveLength(19);
      for (const rej of rejected) {
        expect(rej.reason).toBeInstanceOf(DuplicateReturnRequestError);
        const err = rej.reason as DuplicateReturnRequestError;
        expect(err.statusCode).toBe(409);
        expect(err.code).toBe("DUPLICATE_RETURN_REQUEST");
        expect(err.ebayAccountId).toBe(accountAId);
        expect(err.returnRequestId).toBe(duplicateReturnId);
      }

      // Invariant 3: Verify in database that exactly 1 row exists
      const dbRows = await db
        .select()
        .from(rmaRecords)
        .where(
          and(
            eq(rmaRecords.ebayAccountId, accountAId),
            eq(rmaRecords.returnRequestId, duplicateReturnId)
          )
        );

      expect(dbRows).toHaveLength(1);
    });

    it("permits identical returnRequestId across DIFFERENT ebayAccountId values (account-scoped uniqueness)", async () => {
      const sharedReturnId = `RET-CROSS-${RUN_ID}`;

      const payloadA: CreateRmaInput = {
        ebayAccountId: accountAId,
        returnRequestId: sharedReturnId,
        orderId: `ORD-CROSS-A-${RUN_ID}`,
        buyerUsername: "cross_buyer_a",
        reasonCategory: "DEFECTIVE",
        lineItems: [
          {
            sku: "SKU-CROSS-A",
            title: "Cross Account Test Part A",
            category: "BATTERY",
            deviceModel: "Galaxy S23",
            expectedQuantity: 1,
          },
        ],
      };

      const payloadB: CreateRmaInput = {
        ebayAccountId: accountBId,
        returnRequestId: sharedReturnId,
        orderId: `ORD-CROSS-B-${RUN_ID}`,
        buyerUsername: "cross_buyer_b",
        reasonCategory: "DEFECTIVE",
        lineItems: [
          {
            sku: "SKU-CROSS-B",
            title: "Cross Account Test Part B",
            category: "BATTERY",
            deviceModel: "Galaxy S23",
            expectedQuantity: 1,
          },
        ],
      };

      // Create on Account A
      const rmaA = await createRma(payloadA, opsManagerContext);
      expect(rmaA.rma.ebayAccountId).toBe(accountAId);
      expect(rmaA.rma.returnRequestId).toBe(sharedReturnId);

      // Create with SAME returnRequestId on Account B -> MUST SUCCEED
      const rmaB = await createRma(payloadB, opsManagerContext);
      expect(rmaB.rma.ebayAccountId).toBe(accountBId);
      expect(rmaB.rma.returnRequestId).toBe(sharedReturnId);

      // Verify both RMAs exist in DB
      const rmas = await db
        .select()
        .from(rmaRecords)
        .where(eq(rmaRecords.returnRequestId, sharedReturnId));

      expect(rmas).toHaveLength(2);
      const accountIds = rmas.map((r) => r.ebayAccountId).sort();
      expect(accountIds).toEqual([accountAId, accountBId].sort());
    });
  });

  // ============================================================================
  // SCENARIO 2: DUPLICATE TRACKING NUMBER INJECTION & OVERRIDE (F22)
  // ============================================================================
  describe("2. Duplicate Tracking Number Injection & Supervisor Override (F22)", () => {
    const trackingNumber = `TRACK-ADV-${RUN_ID}`;

    it("rejects RMA creation if tracking matches an active RMA without supervisor override", async () => {
      // 1. Create base RMA with tracking
      const baseRma = await createRma(
        {
          ebayAccountId: accountAId,
          returnRequestId: `RET-TRK-BASE-${RUN_ID}`,
          orderId: `ORD-TRK-BASE-${RUN_ID}`,
          buyerUsername: "trk_buyer_base",
          reasonCategory: "DEFECTIVE",
          carrier: "USPS",
          trackingNumber,
          lineItems: [
            {
              sku: "SKU-TRK-1",
              title: "Tracking Item 1",
              category: "CHARGING_PORT",
              deviceModel: "iPhone 13",
              expectedQuantity: 1,
            },
          ],
        },
        opsManagerContext
      );
      expect(baseRma.rma.trackingNumber).toBe(trackingNumber);

      // 2. Attempt duplicate creation without override -> Must throw DuplicateTrackingWarningError
      await expect(
        createRma(
          {
            ebayAccountId: accountBId,
            returnRequestId: `RET-TRK-DUP-${RUN_ID}`,
            orderId: `ORD-TRK-DUP-${RUN_ID}`,
            buyerUsername: "trk_buyer_dup",
            reasonCategory: "WRONG_ITEM",
            carrier: "USPS",
            trackingNumber,
            lineItems: [
              {
                sku: "SKU-TRK-2",
                title: "Tracking Item 2",
                category: "CHARGING_PORT",
                deviceModel: "iPhone 13",
                expectedQuantity: 1,
              },
            ],
          },
          opsManagerContext
        )
      ).rejects.toThrow(DuplicateTrackingWarningError);
    });

    it("rejects supervisor override if duplicateResolutionNotes is missing or under 5 characters", async () => {
      await expect(
        createRma(
          {
            ebayAccountId: accountBId,
            returnRequestId: `RET-TRK-NOTE-ERR-${RUN_ID}`,
            orderId: `ORD-TRK-NOTE-${RUN_ID}`,
            buyerUsername: "trk_buyer_err",
            reasonCategory: "WRONG_ITEM",
            carrier: "USPS",
            trackingNumber,
            allowDuplicateTracking: true,
            duplicateResolutionNotes: "tiny", // 4 chars (< 5)
            lineItems: [
              {
                sku: "SKU-TRK-2",
                title: "Tracking Item 2",
                category: "CHARGING_PORT",
                deviceModel: "iPhone 13",
                expectedQuantity: 1,
              },
            ],
          },
          opsManagerContext
        )
      ).rejects.toThrow(RmaValidationError);
    });

    it("rejects duplicate tracking override attempted by unauthorized role (EBAY_ACCOUNT_OPERATOR)", async () => {
      await expect(
        createRma(
          {
            ebayAccountId: accountAId,
            returnRequestId: `RET-TRK-UNAUTH-${RUN_ID}`,
            orderId: `ORD-TRK-UNAUTH-${RUN_ID}`,
            buyerUsername: "trk_buyer_unauth",
            reasonCategory: "WRONG_ITEM",
            carrier: "USPS",
            trackingNumber,
            allowDuplicateTracking: true,
            duplicateResolutionNotes: "Valid note text that is long enough",
            lineItems: [
              {
                sku: "SKU-TRK-2",
                title: "Tracking Item 2",
                category: "CHARGING_PORT",
                deviceModel: "iPhone 13",
                expectedQuantity: 1,
              },
            ],
          },
          operatorAContext
        )
      ).rejects.toThrow(ForbiddenError);
    });

    it("accepts duplicate tracking with supervisor override by Operations Manager and captures audit log", async () => {
      const resolutionNotes = "Authorized multi-item return consolidated by buyer into single parcel";

      const result = await createRma(
        {
          ebayAccountId: accountBId,
          returnRequestId: `RET-TRK-OVERRIDE-${RUN_ID}`,
          orderId: `ORD-TRK-OVERRIDE-${RUN_ID}`,
          buyerUsername: "trk_buyer_override",
          reasonCategory: "WRONG_ITEM",
          carrier: "USPS",
          trackingNumber,
          allowDuplicateTracking: true,
          duplicateResolutionNotes: resolutionNotes,
          lineItems: [
            {
              sku: "SKU-TRK-3",
              title: "Tracking Item 3",
              category: "CHARGING_PORT",
              deviceModel: "iPhone 13",
              expectedQuantity: 1,
            },
          ],
        },
        opsManagerContext
      );

      expect(result.duplicateWarningTriggered).toBe(true);
      expect(result.rma.duplicateWarningFlag).toBe(true);
      expect(result.rma.duplicateResolutionNotes).toBe(resolutionNotes);

      // Verify audit log captured
      const auditEntries = await db
        .select()
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.entityId, result.rma.id),
            eq(auditLogs.action, "RMA_DUPLICATE_TRACKING_OVERRIDE")
          )
        );

      expect(auditEntries).toHaveLength(1);
      expect(auditEntries[0]!.actorRole).toBe(ROLES.OPERATIONS_MANAGER);
    });

    it("permits reuse of tracking number from a CANCELLED RMA without needing override", async () => {
      const cancellableTracking = `TRACK-CAN-${RUN_ID}`;

      // Create an RMA and cancel it
      const { rma: cancelledRma } = await createRma(
        {
          ebayAccountId: accountAId,
          returnRequestId: `RET-TRK-CANCEL-1-${RUN_ID}`,
          orderId: `ORD-TRK-CAN-1-${RUN_ID}`,
          buyerUsername: "trk_buyer_can",
          reasonCategory: "DEFECTIVE",
          carrier: "UPS",
          trackingNumber: cancellableTracking,
          lineItems: [
            {
              sku: "SKU-TRK-CAN",
              title: "Cancellable Item",
              category: "FLEX_CABLE",
              deviceModel: "iPad Air",
              expectedQuantity: 1,
            },
          ],
        },
        opsManagerContext
      );

      await transitionRmaStatus({
        rmaId: cancelledRma.id,
        toStatus: "CANCELLED",
        actorId: opsManagerContext.userId,
        reason: "Cancelled by buyer before shipping",
        actorUser: opsManagerContext,
      });

      // Now create a new RMA with the same tracking number -> MUST SUCCEED without override
      const newRma = await createRma(
        {
          ebayAccountId: accountAId,
          returnRequestId: `RET-TRK-CANCEL-2-${RUN_ID}`,
          orderId: `ORD-TRK-CAN-2-${RUN_ID}`,
          buyerUsername: "trk_buyer_can_2",
          reasonCategory: "DEFECTIVE",
          carrier: "UPS",
          trackingNumber: cancellableTracking,
          lineItems: [
            {
              sku: "SKU-TRK-CAN",
              title: "Cancellable Item Reissued",
              category: "FLEX_CABLE",
              deviceModel: "iPad Air",
              expectedQuantity: 1,
            },
          ],
        },
        opsManagerContext
      );

      expect(newRma.rma.trackingNumber).toBe(cancellableTracking);
      expect(newRma.duplicateWarningTriggered).toBe(false);
    });
  });

  // ============================================================================
  // SCENARIO 3: 12-STATE FSM ILLEGAL & TERMINAL STATE TRANSITIONS (F20)
  // ============================================================================
  describe("3. 12-State FSM Boundary Attacks & Terminal States (F20)", () => {
    const ALL_12_STATUSES: RmaStatus[] = [
      "DRAFT",
      "ACCEPTED",
      "AWAITING_SHIPMENT",
      "IN_TRANSIT",
      "DELIVERED_AWAITING_PHYSICAL_RECEIPT",
      "RECEIVED",
      "INSPECTION_IN_PROGRESS",
      "AWAITING_DISPOSITION_APPROVAL",
      "APPROVED_FOR_PROCESSING",
      "PROCESSING",
      "COMPLETED",
      "CANCELLED",
    ];

    it("rejects all illegal forward and skip transitions from DRAFT", async () => {
      const { rma } = await createRma(
        {
          ebayAccountId: accountAId,
          returnRequestId: `RET-FSM-DRAFT-${RUN_ID}`,
          orderId: `ORD-FSM-DRAFT-${RUN_ID}`,
          buyerUsername: "fsm_draft_buyer",
          reasonCategory: "DEFECTIVE",
          lineItems: [
            {
              sku: "SKU-FSM-1",
              title: "FSM Test Screen",
              category: "LCD_ASSEMBLY",
              deviceModel: "iPhone 12",
              expectedQuantity: 1,
            },
          ],
        },
        opsManagerContext
      );

      // Valid from DRAFT are ONLY: ACCEPTED, CANCELLED
      const illegalFromDraft: RmaStatus[] = [
        "AWAITING_SHIPMENT",
        "IN_TRANSIT",
        "DELIVERED_AWAITING_PHYSICAL_RECEIPT",
        "RECEIVED",
        "INSPECTION_IN_PROGRESS",
        "AWAITING_DISPOSITION_APPROVAL",
        "APPROVED_FOR_PROCESSING",
        "PROCESSING",
        "COMPLETED",
      ];

      for (const target of illegalFromDraft) {
        await expect(
          transitionRmaStatus({
            rmaId: rma.id,
            toStatus: target,
            actorId: opsManagerContext.userId,
            reason: `Illegal attempt from DRAFT to ${target}`,
            actorUser: opsManagerContext,
          })
        ).rejects.toThrow(InvalidRmaTransitionError);
      }
    });

    it("rejects all 11 transitions out of terminal state COMPLETED", async () => {
      // 1. Walk an RMA all the way to COMPLETED
      const { rma } = await createRma(
        {
          ebayAccountId: accountAId,
          returnRequestId: `RET-FSM-TERM-COMP-${RUN_ID}`,
          orderId: `ORD-FSM-COMP-${RUN_ID}`,
          buyerUsername: "comp_buyer",
          reasonCategory: "DEFECTIVE",
          lineItems: [
            {
              sku: "SKU-COMP-1",
              title: "Completed Walk Item",
              category: "BATTERY",
              deviceModel: "iPhone 11",
              expectedQuantity: 1,
            },
          ],
        },
        opsManagerContext
      );

      // Walk valid path
      await transitionRmaStatus({ rmaId: rma.id, toStatus: "ACCEPTED", actorId: opsManagerContext.userId, reason: "Accept", actorUser: opsManagerContext });
      await transitionRmaStatus({ rmaId: rma.id, toStatus: "IN_TRANSIT", actorId: opsManagerContext.userId, reason: "Shipped", actorUser: opsManagerContext });
      await transitionRmaStatus({ rmaId: rma.id, toStatus: "DELIVERED_AWAITING_PHYSICAL_RECEIPT", actorId: opsManagerContext.userId, reason: "Delivered", actorUser: opsManagerContext });
      await transitionRmaStatus({ rmaId: rma.id, toStatus: "RECEIVED", actorId: opsManagerContext.userId, reason: "Dock check-in", actorUser: opsManagerContext });
      await transitionRmaStatus({ rmaId: rma.id, toStatus: "INSPECTION_IN_PROGRESS", actorId: opsManagerContext.userId, reason: "Inspection begin", actorUser: opsManagerContext });
      await transitionRmaStatus({ rmaId: rma.id, toStatus: "AWAITING_DISPOSITION_APPROVAL", actorId: opsManagerContext.userId, reason: "Inspection done", actorUser: opsManagerContext });
      await transitionRmaStatus({ rmaId: rma.id, toStatus: "APPROVED_FOR_PROCESSING", actorId: opsManagerContext.userId, reason: "Disposition approved", actorUser: opsManagerContext });
      await transitionRmaStatus({ rmaId: rma.id, toStatus: "PROCESSING", actorId: opsManagerContext.userId, reason: "Processing ledger", actorUser: opsManagerContext });
      const completedRma = await transitionRmaStatus({ rmaId: rma.id, toStatus: "COMPLETED", actorId: opsManagerContext.userId, reason: "Closed", actorUser: opsManagerContext });

      expect(completedRma.status).toBe("COMPLETED");

      // Attempt every other status from COMPLETED -> ALL MUST FAIL
      const otherStatuses = ALL_12_STATUSES.filter((s) => s !== "COMPLETED");
      expect(otherStatuses).toHaveLength(11);

      for (const target of otherStatuses) {
        await expect(
          transitionRmaStatus({
            rmaId: rma.id,
            toStatus: target,
            actorId: opsManagerContext.userId,
            reason: `Attempt to escape terminal COMPLETED to ${target}`,
            actorUser: opsManagerContext,
          })
        ).rejects.toThrow(InvalidRmaTransitionError);
      }
    });

    it("rejects all 11 transitions out of terminal state CANCELLED", async () => {
      const { rma } = await createRma(
        {
          ebayAccountId: accountAId,
          returnRequestId: `RET-FSM-TERM-CANC-${RUN_ID}`,
          orderId: `ORD-FSM-CANC-${RUN_ID}`,
          buyerUsername: "cancel_buyer",
          reasonCategory: "DEFECTIVE",
          lineItems: [
            {
              sku: "SKU-CANC-1",
              title: "Cancelled Walk Item",
              category: "SPEAKER",
              deviceModel: "iPhone 12",
              expectedQuantity: 1,
            },
          ],
        },
        opsManagerContext
      );

      const cancelledRma = await transitionRmaStatus({
        rmaId: rma.id,
        toStatus: "CANCELLED",
        actorId: opsManagerContext.userId,
        reason: "Immediate cancellation",
        actorUser: opsManagerContext,
      });

      expect(cancelledRma.status).toBe("CANCELLED");

      const otherStatuses = ALL_12_STATUSES.filter((s) => s !== "CANCELLED");
      expect(otherStatuses).toHaveLength(11);

      for (const target of otherStatuses) {
        await expect(
          transitionRmaStatus({
            rmaId: rma.id,
            toStatus: target,
            actorId: opsManagerContext.userId,
            reason: `Attempt to escape terminal CANCELLED to ${target}`,
            actorUser: opsManagerContext,
          })
        ).rejects.toThrow(InvalidRmaTransitionError);
      }
    });

    it("enforces Separation of Duties: Inspector is prohibited from approving disposition (APPROVED_FOR_PROCESSING)", async () => {
      const { rma } = await createRma(
        {
          ebayAccountId: accountAId,
          returnRequestId: `RET-SOD-INSP-${RUN_ID}`,
          orderId: `ORD-SOD-INSP-${RUN_ID}`,
          buyerUsername: "sod_buyer",
          reasonCategory: "DEFECTIVE",
          lineItems: [
            {
              sku: "SKU-SOD-1",
              title: "SoD Part",
              category: "CAMERA",
              deviceModel: "iPhone 14",
              expectedQuantity: 1,
            },
          ],
        },
        opsManagerContext
      );

      // Walk to AWAITING_DISPOSITION_APPROVAL
      await transitionRmaStatus({ rmaId: rma.id, toStatus: "ACCEPTED", actorId: opsManagerContext.userId, reason: "Approved", actorUser: opsManagerContext });
      await transitionRmaStatus({ rmaId: rma.id, toStatus: "IN_TRANSIT", actorId: opsManagerContext.userId, reason: "Transit", actorUser: opsManagerContext });
      await transitionRmaStatus({ rmaId: rma.id, toStatus: "DELIVERED_AWAITING_PHYSICAL_RECEIPT", actorId: opsManagerContext.userId, reason: "Delivered", actorUser: opsManagerContext });
      await transitionRmaStatus({ rmaId: rma.id, toStatus: "RECEIVED", actorId: opsManagerContext.userId, reason: "Docked", actorUser: opsManagerContext });
      await transitionRmaStatus({ rmaId: rma.id, toStatus: "INSPECTION_IN_PROGRESS", actorId: opsManagerContext.userId, reason: "Inspecting", actorUser: opsManagerContext });
      await transitionRmaStatus({ rmaId: rma.id, toStatus: "AWAITING_DISPOSITION_APPROVAL", actorId: opsManagerContext.userId, reason: "Submitted", actorUser: opsManagerContext });

      // Inspector attempts to self-approve -> MUST throw ForbiddenError
      await expect(
        transitionRmaStatus({
          rmaId: rma.id,
          toStatus: "APPROVED_FOR_PROCESSING",
          actorId: inspectorContext.userId,
          reason: "Inspector self approval attempt",
          actorUser: inspectorContext,
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it("prevents eBay Operator from cancelling an RMA after goods have been physically received", async () => {
      const { rma } = await createRma(
        {
          ebayAccountId: accountAId,
          returnRequestId: `RET-CANCEL-RCV-${RUN_ID}`,
          orderId: `ORD-CANCEL-RCV-${RUN_ID}`,
          buyerUsername: "cancel_rcv_buyer",
          reasonCategory: "DEFECTIVE",
          lineItems: [
            {
              sku: "SKU-CAN-RCV",
              title: "Received Part",
              category: "BACK_GLASS",
              deviceModel: "iPhone 13",
              expectedQuantity: 1,
            },
          ],
        },
        opsManagerContext
      );

      await transitionRmaStatus({ rmaId: rma.id, toStatus: "ACCEPTED", actorId: opsManagerContext.userId, reason: "Accepted", actorUser: opsManagerContext });
      await transitionRmaStatus({ rmaId: rma.id, toStatus: "IN_TRANSIT", actorId: opsManagerContext.userId, reason: "In transit", actorUser: opsManagerContext });
      await transitionRmaStatus({ rmaId: rma.id, toStatus: "DELIVERED_AWAITING_PHYSICAL_RECEIPT", actorId: opsManagerContext.userId, reason: "Delivered", actorUser: opsManagerContext });
      await transitionRmaStatus({ rmaId: rma.id, toStatus: "RECEIVED", actorId: opsManagerContext.userId, reason: "Received on dock", actorUser: opsManagerContext });

      // Operator A attempts to cancel physically received RMA -> MUST throw ForbiddenError
      await expect(
        transitionRmaStatus({
          rmaId: rma.id,
          toStatus: "CANCELLED",
          actorId: operatorAContext.userId,
          reason: "Unauthorized cancellation after physical receipt",
          actorUser: operatorAContext,
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it("handles concurrent competing transitions with row locking (SELECT ... FOR UPDATE): exactly 1 branch succeeds", async () => {
      const { rma } = await createRma(
        {
          ebayAccountId: accountAId,
          returnRequestId: `RET-CONC-TRANS-${RUN_ID}`,
          orderId: `ORD-CONC-TRANS-${RUN_ID}`,
          buyerUsername: "trans_conc_buyer",
          reasonCategory: "DEFECTIVE",
          lineItems: [
            {
              sku: "SKU-LOCK-TEST",
              title: "Locking Test Part",
              category: "BATTERY",
              deviceModel: "Pixel 7",
              expectedQuantity: 1,
            },
          ],
        },
        opsManagerContext
      );

      // Both transactions attempt to transition to ACCEPTED concurrently
      // Row-level locking (SELECT ... FOR UPDATE) ensures one completes first;
      // the second sees currentStatus === ACCEPTED and rejects because targetStatus === currentStatus
      const t1 = transitionRmaStatus({
        rmaId: rma.id,
        toStatus: "ACCEPTED",
        actorId: opsManagerContext.userId,
        reason: "Branch 1: Accept",
        actorUser: opsManagerContext,
      });

      const t2 = transitionRmaStatus({
        rmaId: rma.id,
        toStatus: "ACCEPTED",
        actorId: opsManagerContext.userId,
        reason: "Branch 2: Accept duplicate",
        actorUser: opsManagerContext,
      });

      const results = await Promise.allSettled([t1, t2]);

      const fulfilled = results.filter((r) => r.status === "fulfilled");
      const rejected = results.filter((r) => r.status === "rejected");

      // Exactly 1 succeeds, 1 fails because status changed under the second transaction
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(rejected[0]!.reason).toBeInstanceOf(InvalidRmaTransitionError);

      // Verify DB state is deterministic and status history has exactly 2 records (Initial DRAFT + 1 transition)
      const finalRma = await db.query.rmaRecords.findFirst({
        where: eq(rmaRecords.id, rma.id),
      });
      expect(finalRma?.status).toBe("ACCEPTED");

      const history = await db
        .select()
        .from(rmaStatusHistory)
        .where(eq(rmaStatusHistory.rmaId, rma.id));
      expect(history).toHaveLength(2);
    });
  });

  // ============================================================================
  // SCENARIO 4: ACCOUNT SCOPE BYPASS ATTACKS (F09)
  // ============================================================================
  describe("4. Account Scope Bypass Attacks (F09)", () => {
    it("strictly blocks eBay Operator from creating an RMA under an unassigned account (HTTP 403)", async () => {
      // operatorA is assigned to accountAId, NOT accountBId
      await expect(
        createRma(
          {
            ebayAccountId: accountBId, // Unauthorized target!
            returnRequestId: `RET-BYPASS-CREATE-${RUN_ID}`,
            orderId: `ORD-BYPASS-${RUN_ID}`,
            buyerUsername: "bypass_buyer",
            reasonCategory: "DEFECTIVE",
            lineItems: [
              {
                sku: "SKU-BYPASS",
                title: "Bypass Screen",
                category: "LCD_ASSEMBLY",
                deviceModel: "iPhone 14",
                expectedQuantity: 1,
              },
            ],
          },
          operatorAContext
        )
      ).rejects.toThrow(ForbiddenError);

      // Verify no record was inserted into DB
      const rows = await db
        .select()
        .from(rmaRecords)
        .where(eq(rmaRecords.returnRequestId, `RET-BYPASS-CREATE-${RUN_ID}`));

      expect(rows).toHaveLength(0);
    });

    it("strictly blocks eBay Operator from viewing an RMA under an unassigned account via getRmaById and getRmaByNumber", async () => {
      // Create RMA under accountB
      const { rma: rmaB } = await createRma(
        {
          ebayAccountId: accountBId,
          returnRequestId: `RET-BYPASS-VIEW-${RUN_ID}`,
          orderId: `ORD-BYPASS-VIEW-${RUN_ID}`,
          buyerUsername: "view_buyer",
          reasonCategory: "DEFECTIVE",
          lineItems: [
            {
              sku: "SKU-VIEW-B",
              title: "View Target Item",
              category: "BATTERY",
              deviceModel: "iPad Pro",
              expectedQuantity: 1,
            },
          ],
        },
        opsManagerContext
      );

      // 1. operatorA attempts getRmaById for rmaB -> MUST throw ForbiddenError
      await expect(getRmaById(rmaB.id, operatorAContext)).rejects.toThrow(
        ForbiddenError
      );

      // 2. operatorA attempts getRmaByNumber for rmaB -> MUST throw ForbiddenError
      await expect(
        getRmaByNumber(rmaB.rmaNumber, operatorAContext)
      ).rejects.toThrow(ForbiddenError);

      // 3. Authorized operatorB CAN view it
      const viewResult = await getRmaById(rmaB.id, operatorBContext);
      expect(viewResult).not.toBeNull();
      expect(viewResult?.id).toBe(rmaB.id);
    });

    it("strictly blocks eBay Operator from transitioning an RMA under an unassigned account", async () => {
      // Create RMA under accountB
      const { rma: rmaB } = await createRma(
        {
          ebayAccountId: accountBId,
          returnRequestId: `RET-BYPASS-TRANS-${RUN_ID}`,
          orderId: `ORD-BYPASS-TRANS-${RUN_ID}`,
          buyerUsername: "trans_buyer_b",
          reasonCategory: "DEFECTIVE",
          lineItems: [
            {
              sku: "SKU-TRANS-B",
              title: "Transition Target",
              category: "CAMERA",
              deviceModel: "Pixel 6",
              expectedQuantity: 1,
            },
          ],
        },
        opsManagerContext
      );

      // operatorA attempts to transition rmaB -> MUST throw ForbiddenError
      await expect(
        transitionRmaStatus({
          rmaId: rmaB.id,
          toStatus: "ACCEPTED",
          actorId: operatorAContext.userId,
          reason: "Bypass attempt",
          actorUser: operatorAContext,
        })
      ).rejects.toThrow(ForbiddenError);
    });

    it("filters listing queries strictly to assigned accounts and returns 0 records from unassigned accounts", async () => {
      // Seed 1 RMA on accountA and 1 RMA on accountB
      await createRma(
        {
          ebayAccountId: accountAId,
          returnRequestId: `RET-LIST-A-${RUN_ID}`,
          orderId: `ORD-LIST-A-${RUN_ID}`,
          buyerUsername: "list_buyer_a",
          reasonCategory: "DEFECTIVE",
          lineItems: [
            {
              sku: "SKU-LIST-A",
              title: "List Part A",
              category: "BATTERY",
              deviceModel: "iPhone 13",
              expectedQuantity: 1,
            },
          ],
        },
        opsManagerContext
      );

      await createRma(
        {
          ebayAccountId: accountBId,
          returnRequestId: `RET-LIST-B-${RUN_ID}`,
          orderId: `ORD-LIST-B-${RUN_ID}`,
          buyerUsername: "list_buyer_b",
          reasonCategory: "DEFECTIVE",
          lineItems: [
            {
              sku: "SKU-LIST-B",
              title: "List Part B",
              category: "BATTERY",
              deviceModel: "iPhone 13",
              expectedQuantity: 1,
            },
          ],
        },
        opsManagerContext
      );

      // operatorA lists all RMAs
      const listA = await listRmas({ limit: 100 }, operatorAContext);
      expect(listA.rmas.length).toBeGreaterThanOrEqual(1);

      // Every returned RMA MUST strictly belong to accountA
      for (const rma of listA.rmas) {
        expect(rma.ebayAccountId).toBe(accountAId);
        expect(rma.ebayAccountId).not.toBe(accountBId);
      }

      // Explicit attempt by operatorA to query accountB -> MUST throw ForbiddenError
      await expect(
        listRmas({ ebayAccountId: accountBId }, operatorAContext)
      ).rejects.toThrow(ForbiddenError);
    });

    it("returns empty result (0 records) when operator has no assigned accounts", async () => {
      // operatorNone has assignedAccountIds: []
      const listNone = await listRmas({ limit: 100 }, operatorNoneContext);
      expect(listNone.rmas).toHaveLength(0);
      expect(listNone.total).toBe(0);
    });
  });
});
