import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { eq, inArray } from "drizzle-orm";
import { db, pool } from "@/lib/db";
import { ebayAccounts, rmaRecords, users } from "@/lib/db/schema";
import { GET } from "@/app/api/rma/route";
import { ROLES } from "@/lib/rbac/roles";
import type { UserSessionContext } from "@/lib/rbac/permissions";

let session: UserSessionContext | null = null;
vi.mock("@/lib/auth/session-guard", () => ({
  getSessionTokenFromCookies: vi.fn(async () => "test-session"),
  validateAndTouchSession: vi.fn(async () => session),
}));
vi.mock("next/headers", () => ({ cookies: vi.fn(async () => ({ get: () => ({ value: "test-session" }) })) }));

describe("scoped return label lookup", () => {
  const run = randomUUID();
  const userId = `label-test-${run}`;
  const accounts: string[] = [];
  const records: string[] = [];
  const tracking = "9400999988887777666655";

  beforeAll(async () => {
    await db.insert(users).values({ id: userId, name: "Label test", email: `${run}@example.test`, role: ROLES.EBAY_STAFF, status: "ACTIVE" });
    for (let i = 0; i < 2; i++) {
      const [account] = await db.insert(ebayAccounts).values({
        accountName: `Label test ${run} ${i}`, accountCode: `LT-${run}-${i}`, sellerUsername: `label-${run}-${i}`,
      }).returning();
      accounts.push(account!.id);
    }
    for (let i = 0; i < 3; i++) {
      const [record] = await db.insert(rmaRecords).values({
        rmaNumber: `RMA-2099-${String(Date.now()).padStart(13, "0")}${i}`,
        ebayAccountId: accounts[i === 2 ? 1 : 0]!,
        returnRequestId: `RETURN-${run}-${i}`,
        orderId: i === 0 ? "24-15367-37868" : `ORDER-${run}-${i}`,
        buyerUsername: "label-test",
        trackingNumber: i === 1 ? "9400 9999 8888 7777 6666 55" : tracking,
        reasonCategory: "OTHER", createdBy: userId, isArchived: i === 1,
      }).returning();
      records.push(record!.id);
    }
    session = { userId, role: ROLES.EBAY_STAFF, email: `${run}@example.test`, assignedAccountIds: [accounts[0]!], assignedLocationIds: [] };
  });

  afterAll(async () => {
    if (records.length) await db.delete(rmaRecords).where(inArray(rmaRecords.id, records));
    if (accounts.length) await db.delete(ebayAccounts).where(inArray(ebayAccounts.id, accounts));
    await db.delete(users).where(eq(users.id, userId));
    await pool.end();
  });

  it("returns active and archived matches with normalized tracking, within account scope", async () => {
    const response = await GET(new NextRequest(`http://localhost/api/rma?labelIds=${tracking}&limit=1&page=1`));
    expect(response.status).toBe(200);
    const first = await response.json();
    expect(first.pagination.total).toBe(2);
    const secondResponse = await GET(new NextRequest(`http://localhost/api/rma?labelIds=${tracking}&limit=1&page=2`));
    const second = await secondResponse.json();
    const ids = [...first.data, ...second.data].map((r: { id: string }) => r.id);
    expect(ids.sort()).toEqual(records.slice(0, 2).sort());
  });

  it("finds a return using only its order number", async () => {
    const response = await GET(new NextRequest("http://localhost/api/rma?labelIds=24-15367-37868"));
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result.data.map((record: { id: string }) => record.id)).toEqual([records[0]]);
  });

  it("rejects invalid identifiers and excludes archived records from ordinary listings", async () => {
    const invalid = await GET(new NextRequest("http://localhost/api/rma?labelIds=bad%25value"));
    expect(invalid.status).toBe(400);
    const ordinary = await GET(new NextRequest("http://localhost/api/rma?limit=100"));
    const data = await ordinary.json();
    expect(data.data.some((r: { id: string }) => r.id === records[1])).toBe(false);
  });
});
