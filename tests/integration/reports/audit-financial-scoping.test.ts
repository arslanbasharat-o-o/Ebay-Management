import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { users, ebayAccounts, rmaRecords, rmaLineItems, supplierRefunds } from "@/lib/db/schema";
import { getNextRmaNumber } from "@/lib/db/sequences";
import { getReportsAnalytics } from "@/lib/reports/analytics";
import { runReport } from "@/lib/reports/builder";
import { GET as listRefunds } from "@/app/api/refunds/route";
import { GET as refundDetail, PATCH as updateRefund } from "@/app/api/refunds/[id]/route";
import type { UserSessionContext } from "@/lib/rbac/permissions";

let actor: UserSessionContext;
vi.mock("@/lib/auth/session-guard", () => ({ getSessionTokenFromCookies: vi.fn(async () => "audit"), validateAndTouchSession: vi.fn(async () => actor) }));
vi.mock("next/headers", () => ({ cookies: vi.fn(async () => ({ get: () => undefined })) }));
const userId = randomUUID(), otherUserId = randomUUID(), accountA = randomUUID(), accountB = randomUUID();
const rmaId = randomUUID(), refundA = randomUUID(), refundB = randomUUID(), legacyRefund = randomUUID();
const prefix = `AUDIT-${randomUUID()}`;
const admin: UserSessionContext = { userId, email: `${userId}@test.internal`, role: "ADMIN", assignedAccountIds: [], assignedLocationIds: [] };
const operator: UserSessionContext = { ...admin, role: "EBAY_STAFF", assignedAccountIds: [accountA] };

describe("financial overflow and supplier-refund account boundaries", () => {
  beforeAll(async () => {
    actor = operator;
    await db.insert(users).values([userId, otherUserId].map(id => ({ id, name: "Audit finance", email: `${id}@test.internal`, role: "ADMIN" as const })));
    await db.insert(ebayAccounts).values([accountA, accountB].map(id => ({ id, accountName: id, accountCode: id, sellerUsername: id })));
    await db.insert(rmaRecords).values({ id: rmaId, rmaNumber: await db.transaction(tx => getNextRmaNumber(tx)), ebayAccountId: accountA, orderId: prefix, returnRequestId: prefix, buyerUsername: prefix, reasonCategory: "OTHER", createdBy: userId });
    await db.insert(rmaLineItems).values({ rmaId, lineNumber: 1, sku: prefix, title: prefix, expectedQuantity: 100_000, itemPriceCents: 100_000_000 });
    await db.insert(supplierRefunds).values([
      { id: refundA, ebayAccountId: accountA, orderId: `${prefix}-A`, vendorName: `${prefix}-A`, expectedRefundCents: 500, createdBy: userId },
      { id: refundB, ebayAccountId: accountB, orderId: `${prefix}-B`, vendorName: `${prefix}-B`, expectedRefundCents: 900, createdBy: otherUserId },
      { id: legacyRefund, rmaId, orderId: `${prefix}-legacy`, vendorName: `${prefix}-legacy`, expectedRefundCents: 100, createdBy: otherUserId },
    ]);
  });
  afterAll(async () => {
    await db.delete(supplierRefunds).where(inArray(supplierRefunds.id, [refundA, refundB, legacyRefund]));
    await db.delete(rmaLineItems).where(eq(rmaLineItems.rmaId, rmaId));
    await db.delete(rmaRecords).where(eq(rmaRecords.id, rmaId));
    await db.delete(ebayAccounts).where(inArray(ebayAccounts.id, [accountA, accountB]));
    await db.delete(users).where(inArray(users.id, [userId, otherUserId]));
  });
  it("scopes refund lists and summary totals, including legacy rows linked through an RMA", async () => {
    const res = await listRefunds(new NextRequest(`http://localhost/api/refunds?q=${prefix}`));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.map((r: { id: string }) => r.id).sort()).toEqual([refundA, legacyRefund].sort());
    expect(body.stats.totalExpectedCents).toBe(600);
  });
  it("denies detail reads and updates outside assigned accounts", async () => {
    const context = { params: Promise.resolve({ id: refundB }) };
    expect((await refundDetail(new NextRequest(`http://localhost/api/refunds/${refundB}`), context)).status).toBe(404);
    expect((await updateRefund(new NextRequest(`http://localhost/api/refunds/${refundB}`, { method: "PATCH", body: JSON.stringify({ status: "REJECTED" }) }), context)).status).toBe(404);
  });
  it("calculates large return values without PostgreSQL integer overflow and scopes credits", async () => {
    const result = await getReportsAnalytics({ accountId: accountA }, operator);
    expect(result.summary.totalReturnsValueCents).toBe(10_000_000_000_000);
    expect(result.supplierBreakdown.some(row => row.vendorName === `${prefix}-B`)).toBe(false);
    const report = await runReport("sku-returns", { accountId: accountA }, admin);
    expect(report.data.find(row => row.sku === prefix)?.totalReturnValue).toBe(10_000_000_000_000);
  });
  it("does not expose unassigned credits when no account filter is supplied", async () => {
    const result = await getReportsAnalytics({}, { ...operator, assignedAccountIds: [] });
    expect(result.summary.supplierCreditsCents).toBe(0);
    expect(result.supplierBreakdown).toEqual([]);
  });
});
