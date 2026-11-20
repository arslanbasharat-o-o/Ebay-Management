import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { ROLES } from "@/lib/rbac/roles";

const mockAdminSession = {
  userId: "user-1",
  sessionId: "sess-1",
  role: ROLES.ADMIN,
  email: "admin@facility.com",
  assignedAccountIds: ["acc-1"],
  assignedLocationIds: ["loc-1"],
};

let currentMockSession: any = mockAdminSession;

vi.mock("@/lib/auth/session-guard", () => ({
  validateAndTouchSession: vi.fn().mockImplementation(() => Promise.resolve(currentMockSession)),
  getSessionTokenFromCookies: vi.fn().mockImplementation(() => Promise.resolve("mock-token")),
}));

vi.mock("next/headers", () => ({
  cookies: vi.fn().mockImplementation(() =>
    Promise.resolve({
      get: vi.fn().mockReturnValue({ value: "mock-token" }),
    })
  ),
}));

const mockRefund = {
  id: "ref-1",
  rmaId: "rma-1",
  dispositionItemId: null,
  ebayAccountId: "acc-1",
  orderId: "14-09823-11293",
  vendorId: "v-1",
  vendorName: "Keystone Automotive",
  vendorRmaNumber: "VRMA-991",
  carrier: "UPS",
  trackingNumber: "1Z9999999999999999",
  status: "PENDING",
  expectedRefundCents: 15000,
  actualRefundCents: null,
  deductionCents: 0,
  deductionReason: null,
  refundReference: null,
  itemTitle: "Front Brake Caliper",
  sku: "BRK-CAL-01",
  quantity: 1,
  notes: null,
  sentAt: new Date(),
  decisionAt: null,
  refundReceivedAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};

vi.mock("@/lib/db", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => ({
          orderBy: () => ({
            limit: () => ({
              offset: () => Promise.resolve([mockRefund]),
            }),
          }),
          limit: () => Promise.resolve([mockRefund]),
        }),
      }),
    }),
    insert: () => ({
      values: () => ({
        returning: () => Promise.resolve([mockRefund]),
      }),
    }),
    transaction: vi.fn(async (cb) => {
      const tx = {
        update: () => ({
          set: () => ({
            where: () => ({
              returning: () => Promise.resolve([{ ...mockRefund, status: "APPROVED_FULL", actualRefundCents: 15000 }]),
            }),
          }),
        }),
        select: () => ({
          from: () => ({
            where: () => ({
              limit: () => Promise.resolve([{ id: "rma-1", status: "AWAITING_SUPPLIER_APPROVAL" }]),
            }),
          }),
        }),
        insert: () => ({
          values: () => Promise.resolve([]),
        }),
      };
      return cb(tx);
    }),
  },
}));

describe("Supplier Refunds API Routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    currentMockSession = mockAdminSession;
  });

  it("GET /api/refunds returns 401 when unauthenticated", async () => {
    currentMockSession = null;
    const { GET } = await import("@/app/api/refunds/route");
    const req = new NextRequest("http://localhost:3000/api/refunds");
    const res = await GET(req);
    expect(res.status).toBe(401);
  });

  it("POST /api/refunds validates required fields and creates a refund record", async () => {
    const { POST } = await import("@/app/api/refunds/route");
    const req = new NextRequest("http://localhost:3000/api/refunds", {
      method: "POST",
      body: JSON.stringify({
        orderId: "14-09823-11293",
        vendorName: "Keystone Automotive",
        expectedRefundCents: 15000,
        sku: "BRK-CAL-01",
      }),
    });
    const res = await POST(req);
    expect(res.status).toBe(201);
    const json = await res.json();
    expect(json.success).toBe(true);
  });

  it("PATCH /api/refunds/[id] records decision and updates status", async () => {
    const { PATCH } = await import("@/app/api/refunds/[id]/route");
    const req = new NextRequest("http://localhost:3000/api/refunds/ref-1", {
      method: "PATCH",
      body: JSON.stringify({
        status: "APPROVED_FULL",
        actualRefundCents: 15000,
        refundReference: "CM-2026-001",
      }),
    });
    const res = await PATCH(req, { params: Promise.resolve({ id: "ref-1" }) });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.data.status).toBe("APPROVED_FULL");
  });
});
