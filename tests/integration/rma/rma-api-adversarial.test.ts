import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { NextRequest } from "next/server";
import { pool, db } from "@/lib/db";
import {
  POST as createRmaHandler,
} from "@/app/api/rma/route";
import { POST as transitionRmaHandler } from "@/app/api/rma/[id]/status/route";
import {
  ebayAccounts,
  users,
  rmaRecords,
  rmaLineItems,
  rmaStatusHistory,
} from "@/lib/db/schema";
import { ROLES } from "@/lib/rbac/roles";
import { type UserSessionContext } from "@/lib/rbac/permissions";
import { eq, inArray } from "drizzle-orm";

// Mock session guard and next/headers cookies
let mockSession: UserSessionContext | null = null;

vi.mock("@/lib/auth/session-guard", () => ({
  validateAndTouchSession: vi.fn(async () => mockSession),
  getSessionTokenFromCookies: vi.fn(async (cookies: any) => cookies?.get?.("txparts_session")?.value || "valid-test-session-token"),
}));

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    get: (name: string) => ({ value: "valid-test-session-token" }),
  })),
}));

describe("HTTP API Layer Adversarial Stress & Status Code Verification", () => {
  let isDbConnected = false;
  const RUN_ID = `api${Date.now()}`;

  let accountAId: string;
  let accountBId: string;
  let testUserId: string;

  beforeAll(async () => {
    const ping = await pool.query("SELECT 1;");
    if (ping.rows.length > 0) isDbConnected = true;

    // Seed test accounts
    const [accA] = await db
      .insert(ebayAccounts)
      .values({
        accountName: `API Account A ${RUN_ID}`,
        accountCode: `API_A_${RUN_ID}`,
        sellerUsername: `api_a_${RUN_ID}`,
        isActive: true,
      })
      .returning();

    const [accB] = await db
      .insert(ebayAccounts)
      .values({
        accountName: `API Account B ${RUN_ID}`,
        accountCode: `API_B_${RUN_ID}`,
        sellerUsername: `api_b_${RUN_ID}`,
        isActive: true,
      })
      .returning();

    accountAId = accA!.id;
    accountBId = accB!.id;

    testUserId = `u-api-user-${RUN_ID}`;
    await db.insert(users).values({
      id: testUserId,
      name: "API Tester",
      email: `api-tester-${RUN_ID}@adv.internal`,
      role: ROLES.MANAGER,
      status: "ACTIVE",
    });
  });

  afterAll(async () => {
    if (isDbConnected && accountAId && accountBId) {
      const rmas = await db
        .select({ id: rmaRecords.id })
        .from(rmaRecords)
        .where(inArray(rmaRecords.ebayAccountId, [accountAId, accountBId]));

      const ids = rmas.map((r) => r.id);
      if (ids.length > 0) {
        await db.delete(rmaStatusHistory).where(inArray(rmaStatusHistory.rmaId, ids));
        await db.delete(rmaLineItems).where(inArray(rmaLineItems.rmaId, ids));
        await db.delete(rmaRecords).where(inArray(rmaRecords.id, ids));
      }

      await db.delete(ebayAccounts).where(inArray(ebayAccounts.id, [accountAId, accountBId]));
      await db.delete(users).where(eq(users.id, testUserId));
    }
  });

  it("POST /api/rma: returns HTTP 409 Conflict when duplicate (ebayAccountId, returnRequestId) is submitted", async () => {
    mockSession = {
      userId: testUserId,
      role: ROLES.MANAGER,
      email: `api-tester-${RUN_ID}@adv.internal`,
      assignedAccountIds: [],
      assignedLocationIds: [],
    };

    const duplicateReturnId = `RET-API-DUP-${RUN_ID}`;
    const payload = {
      ebayAccountId: accountAId,
      returnRequestId: duplicateReturnId,
      orderId: `ORD-API-1-${RUN_ID}`,
      buyerUsername: "api_buyer_1",
      carrier: "USPS",
      trackingNumber: `940011189922319${RUN_ID.slice(-7)}`,
      reasonCategory: "DEFECTIVE",
      lineItems: [
        {
          sku: "API-SKU-1",
          title: "API Test Item",
          itemId: "test-item-001",
          expectedQuantity: 1,
        },
      ],
    };

    // First request -> HTTP 201 Created
    const req1 = new NextRequest("http://localhost/api/rma", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const res1 = await createRmaHandler(req1);
    expect(res1.status).toBe(201);
    const data1 = await res1.json();
    expect(data1.success).toBe(true);

    // Second request with SAME returnRequestId -> HTTP 409 Conflict
    const req2 = new NextRequest("http://localhost/api/rma", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const res2 = await createRmaHandler(req2);
    expect(res2.status).toBe(409);
    const data2 = await res2.json();
    expect(data2.code).toBe("DUPLICATE_RETURN_REQUEST_ID");
  });

  it("POST /api/rma: returns HTTP 409 Conflict when duplicate tracking is submitted without override", async () => {
    mockSession = {
      userId: testUserId,
      role: ROLES.MANAGER,
      email: `api-tester-${RUN_ID}@adv.internal`,
      assignedAccountIds: [],
      assignedLocationIds: [],
    };

    const trackingNumber = `TRACK-API-${RUN_ID}`;

    // Create RMA with tracking
    const req1 = new NextRequest("http://localhost/api/rma", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ebayAccountId: accountAId,
        returnRequestId: `RET-API-TRK1-${RUN_ID}`,
        orderId: `ORD-API-TRK1-${RUN_ID}`,
        buyerUsername: "api_buyer_trk",
        reasonCategory: "DEFECTIVE",
        carrier: "USPS",
        trackingNumber,
        lineItems: [
          {
            sku: "API-SKU-TRK",
            title: "API Trk Item",
            itemId: "test-item-001",
            expectedQuantity: 1,
          },
        ],
      }),
    });
    const res1 = await createRmaHandler(req1);
    expect(res1.status).toBe(201);

    // Attempt second RMA with same tracking without override -> HTTP 409
    const req2 = new NextRequest("http://localhost/api/rma", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ebayAccountId: accountBId,
        returnRequestId: `RET-API-TRK2-${RUN_ID}`,
        orderId: `ORD-API-TRK2-${RUN_ID}`,
        buyerUsername: "api_buyer_trk2",
        reasonCategory: "DEFECTIVE",
        carrier: "USPS",
        trackingNumber,
        lineItems: [
          {
            sku: "API-SKU-TRK",
            title: "API Trk Item",
            itemId: "test-item-001",
            expectedQuantity: 1,
          },
        ],
      }),
    });
    const res2 = await createRmaHandler(req2);
    expect(res2.status).toBe(409);
    const data2 = await res2.json();
    expect(data2.code).toBe("DUPLICATE_TRACKING_WARNING");
    expect(data2.requiresOverride).toBe(true);
  });

  it("POST /api/rma: returns HTTP 403 Forbidden when operator creates RMA for unassigned account", async () => {
    // Session is operator assigned only to accountAId
    mockSession = {
      userId: "u-operator-scoped",
      role: ROLES.EBAY_STAFF,
      email: "operator@txparts.internal",
      assignedAccountIds: [accountAId],
      assignedLocationIds: [],
    };

    const req = new NextRequest("http://localhost/api/rma", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ebayAccountId: accountBId, // Unassigned!
        returnRequestId: `RET-API-UNAUTH-${RUN_ID}`,
        orderId: `ORD-API-UNAUTH-${RUN_ID}`,
        buyerUsername: "unauth_buyer",
        carrier: "USPS",
        trackingNumber: `940011189922329${RUN_ID.slice(-7)}`,
        reasonCategory: "DEFECTIVE",
        lineItems: [
          {
            sku: "API-SKU-UNAUTH",
            title: "Unauth Item",
            itemId: "test-item-001",
            expectedQuantity: 1,
          },
        ],
      }),
    });

    const res = await createRmaHandler(req);
    expect(res.status).toBe(403);
    const data = await res.json();
    expect(data.code).toBe("FORBIDDEN");
  });

  it("POST /api/rma/[id]/status: returns HTTP 400 when attempting direct manual jump to RECEIVED", async () => {
    mockSession = {
      userId: testUserId,
      role: ROLES.MANAGER,
      email: `api-tester-${RUN_ID}@adv.internal`,
      assignedAccountIds: [],
      assignedLocationIds: [],
    };

    // Create RMA
    const [rma] = await db
      .insert(rmaRecords)
      .values({
        rmaNumber: `RMA-2026-999${RUN_ID.slice(-5)}`,
        ebayAccountId: accountAId,
        returnRequestId: `RET-API-RECV-GUARD-${RUN_ID}`,
        orderId: `ORD-RECV-${RUN_ID}`,
        buyerUsername: "recv_buyer",
        reasonCategory: "DEFECTIVE",
        status: "DELIVERED_AWAITING_PHYSICAL_RECEIPT",
        createdBy: testUserId,
      })
      .returning();

    // Attempt direct jump to RECEIVED via status endpoint
    const req = new NextRequest(`http://localhost/api/rma/${rma!.id}/status`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        toStatus: "RECEIVED",
        reason: "Manual attempt to mark as received",
      }),
    });

    const res = await transitionRmaHandler(req, {
      params: Promise.resolve({ id: rma!.id }),
    });

    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.code).toBe("PHYSICAL_RECEIPT_REQUIRED");
  });

  it("POST /api/rma/[id]/status: returns HTTP 422 when attempting illegal transition (DRAFT -> COMPLETED)", async () => {
    mockSession = {
      userId: testUserId,
      role: ROLES.MANAGER,
      email: `api-tester-${RUN_ID}@adv.internal`,
      assignedAccountIds: [],
      assignedLocationIds: [],
    };

    const [rma] = await db
      .insert(rmaRecords)
      .values({
        rmaNumber: `RMA-2026-888${RUN_ID.slice(-5)}`,
        ebayAccountId: accountAId,
        returnRequestId: `RET-API-ILLEGAL-${RUN_ID}`,
        orderId: `ORD-ILLEGAL-${RUN_ID}`,
        buyerUsername: "illegal_buyer",
        reasonCategory: "DEFECTIVE",
        status: "DRAFT",
        createdBy: testUserId,
      })
      .returning();

    const req = new NextRequest(`http://localhost/api/rma/${rma!.id}/status`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        toStatus: "COMPLETED",
        reason: "Illegal leap",
      }),
    });

    const res = await transitionRmaHandler(req, {
      params: Promise.resolve({ id: rma!.id }),
    });

    expect(res.status).toBe(422);
    const data = await res.json();
    expect(data.code).toBe("INVALID_RMA_TRANSITION");
  });
});
