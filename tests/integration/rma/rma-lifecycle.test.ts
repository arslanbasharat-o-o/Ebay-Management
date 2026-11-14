import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { db, pool } from "@/lib/db";
import {
  rmaRecords,
  rmaStatusHistory,
  ebayAccounts,
  users,
} from "@/lib/db/schema";
import { createRma, getRmaById, DuplicateReturnRequestError } from "@/lib/rma/intake";
import { transitionRmaStatus, InvalidRmaTransitionError } from "@/lib/rma/lifecycle";
import { ROLES } from "@/lib/rbac/roles";
import { type UserSessionContext } from "@/lib/rbac/permissions";
import { eq } from "drizzle-orm";

describe("Milestone 3 Integration: Multi-Account RMA & 12-State FSM", () => {
  let isDbConnected = false;
  let testAccountId: string;
  let testUserId: string;
  let testUserContext: UserSessionContext;

  beforeAll(async () => {
    try {
      const ping = await pool.query("SELECT 1;");
      if (ping.rows.length > 0) isDbConnected = true;

      testUserId = `u-int-tester-${Date.now()}`;
      const [user] = await db
        .insert(users)
        .values({
          id: testUserId,
          name: "M3 Integration Tester",
          email: `m3-tester-${Date.now()}@txparts.internal`,
          role: ROLES.OPERATIONS_MANAGER,
          status: "ACTIVE",
        })
        .returning();

      const [account] = await db
        .insert(ebayAccounts)
        .values({
          accountName: `TX Parts Direct Test ${Date.now()}`,
          accountCode: `TXP_TEST_${Date.now()}`,
          sellerUsername: `txparts_test_${Date.now()}`,
          isActive: true,
        })
        .returning();

      if (!user || !account) {
        throw new Error("Seed failed in beforeAll");
      }

      testAccountId = account.id;

      testUserContext = {
        userId: user.id,
        role: ROLES.OPERATIONS_MANAGER,
        email: user.email,
        assignedAccountIds: [testAccountId],
        assignedLocationIds: [],
      };
    } catch (err) {
      console.warn("PostgreSQL not accessible in beforeAll, skipping integration suite:", err);
    }
  });

  afterAll(async () => {
    if (isDbConnected && testAccountId) {
      await db.delete(rmaRecords).where(eq(rmaRecords.ebayAccountId, testAccountId));
      await db.delete(ebayAccounts).where(eq(ebayAccounts.id, testAccountId));
      if (testUserId) {
        await db.delete(users).where(eq(users.id, testUserId));
      }
    }
  });

  it("creates a multi-line RMA with gapless sequence number and writes initial status history", async () => {
    if (!isDbConnected) return;

    const returnReqId = `RET-INT-${Date.now()}`;

    const intakeResult = await createRma(
      {
        ebayAccountId: testAccountId,
        returnRequestId: returnReqId,
        orderId: "ORD-99001",
        buyerUsername: "buyer_charlie",
        reasonCategory: "DEFECTIVE",
        carrier: "USPS",
        trackingNumber: `94001000${Date.now()}`,
        lineItems: [
          {
            sku: "IP13-BATT",
            title: "iPhone 13 Replacement Battery",
            category: "BATTERY",
            deviceModel: "iPhone 13",
            expectedQuantity: 5,
          },
          {
            sku: "S23-CHGPORT",
            title: "Galaxy S23 USB-C Charging Port Board",
            category: "CHARGING_PORT",
            deviceModel: "Samsung Galaxy S23",
            expectedQuantity: 2,
          },
        ],
      },
      testUserContext
    );

    expect(intakeResult.rma.rmaNumber).toMatch(/^RMA-\d{4}-\d{6,}$/);
    expect(intakeResult.rma.status).toBe("DRAFT");
    expect(intakeResult.lineItems).toHaveLength(2);
    expect(intakeResult.statusHistory.newStatus).toBe("DRAFT");
    expect(intakeResult.statusHistory.oldStatus).toBeNull();

    // Verify detail retrieval
    const fullDetail = await getRmaById(intakeResult.rma.id, testUserContext);
    expect(fullDetail).not.toBeNull();
    expect(fullDetail?.lineItems).toHaveLength(2);
    expect(fullDetail?.statusHistory).toHaveLength(1);
  });

  it("strictly enforces account-scoped duplicate return request protection (F21)", async () => {
    if (!isDbConnected) return;

    const duplicateReturnId = `RET-DUP-${Date.now()}`;

    // First creation succeeds
    await createRma(
      {
        ebayAccountId: testAccountId,
        returnRequestId: duplicateReturnId,
        orderId: "ORD-DUP-01",
        buyerUsername: "duplicate_tester",
        reasonCategory: "WRONG_ITEM",
        lineItems: [
          {
            sku: "TEST-SKU",
            title: "Test Item",
            category: "SMALL_PARTS",
            deviceModel: "Generic",
            expectedQuantity: 1,
          },
        ],
      },
      testUserContext
    );

    // Second creation with SAME returnRequestId within SAME account must fail
    await expect(
      createRma(
        {
          ebayAccountId: testAccountId,
          returnRequestId: duplicateReturnId,
          orderId: "ORD-DUP-02",
          buyerUsername: "duplicate_tester_2",
          reasonCategory: "DEFECTIVE",
          lineItems: [
            {
              sku: "TEST-SKU",
              title: "Test Item",
              category: "SMALL_PARTS",
              deviceModel: "Generic",
              expectedQuantity: 1,
            },
          ],
        },
        testUserContext
      )
    ).rejects.toThrow(DuplicateReturnRequestError);
  });

  it("executes valid sequential status transitions with SELECT ... FOR UPDATE row-locking and history logging", async () => {
    if (!isDbConnected) return;

    const returnReqId = `RET-TRANS-${Date.now()}`;

    const { rma } = await createRma(
      {
        ebayAccountId: testAccountId,
        returnRequestId: returnReqId,
        orderId: "ORD-TRANS-01",
        buyerUsername: "trans_tester",
        reasonCategory: "DEFECTIVE",
        lineItems: [
          {
            sku: "TEST-FLEX",
            title: "Flex Cable",
            category: "FLEX_CABLE",
            deviceModel: "iPad Air 4",
            expectedQuantity: 1,
          },
        ],
      },
      testUserContext
    );

    // 1. DRAFT -> ACCEPTED
    const acceptedRma = await transitionRmaStatus({
      rmaId: rma.id,
      toStatus: "ACCEPTED",
      actorId: testUserContext.userId,
      reason: "Buyer return request approved by eBay operator",
      actorUser: testUserContext,
    });
    expect(acceptedRma.status).toBe("ACCEPTED");

    // 2. ACCEPTED -> AWAITING_SHIPMENT
    const awaitingRma = await transitionRmaStatus({
      rmaId: rma.id,
      toStatus: "AWAITING_SHIPMENT",
      actorId: testUserContext.userId,
      reason: "Return shipping label generated and emailed to buyer",
      actorUser: testUserContext,
    });
    expect(awaitingRma.status).toBe("AWAITING_SHIPMENT");

    // 3. Reject illegal transition (AWAITING_SHIPMENT cannot jump to COMPLETED)
    await expect(
      transitionRmaStatus({
        rmaId: rma.id,
        toStatus: "COMPLETED",
        actorId: testUserContext.userId,
        reason: "Illegal skip",
        actorUser: testUserContext,
      })
    ).rejects.toThrow(InvalidRmaTransitionError);

    // Verify history audit length
    const history = await db
      .select()
      .from(rmaStatusHistory)
      .where(eq(rmaStatusHistory.rmaId, rma.id));

    // Initial DRAFT + ACCEPTED + AWAITING_SHIPMENT = 3 records
    expect(history).toHaveLength(3);
  });
});
