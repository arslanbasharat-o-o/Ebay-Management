import { randomUUID } from "node:crypto";
import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { attachments, ebayAccounts, physicalReceivingItems, physicalReceivingSessions, rmaLineItems, rmaRecords, rmaStatusHistory, users, warehouseLocations, inspectionSessions, inventoryBalances, inventoryMovements, integrationSettings, rmaTrackingEvents } from "@/lib/db/schema";
import { getNextRmaNumber } from "@/lib/db/sequences";
import { PATCH, DELETE as deleteReturn } from "@/app/api/rma/[id]/route";
import { POST as receive } from "@/app/api/receiving/route";
import { GET as attachment } from "@/app/api/storage/attachment/[id]/route";
import { refreshRmaTracking } from "@/lib/tracking/carrier-tracker";
import { encryptIntegrationSecret } from "@/lib/settings/integration-secret";
import { type UserSessionContext } from "@/lib/rbac/permissions";

let actor: UserSessionContext;
vi.mock("@/lib/auth/session-guard", () => ({
  getSessionTokenFromCookies: vi.fn(async () => "release-test"), validateAndTouchSession: vi.fn(async () => actor),
}));
vi.mock("next/headers", () => ({ cookies: vi.fn(async () => ({ get: () => undefined })) }));
vi.mock("@/lib/storage/s3", () => ({
  verifyUploadedObject: vi.fn(async () => true), getStorageObject: vi.fn(), resolveBucketName: vi.fn(), generatePresignedViewUrl: vi.fn(),
}));
const userId = randomUUID(), accountA = randomUUID(), accountB = randomUUID(), locationId = randomUUID();
const rmaId = randomUUID(), lineId = randomUUID(), fileId = randomUUID();
const sku = `RELEASE-${randomUUID()}`.toUpperCase();
const admin = (): UserSessionContext => ({ userId, role: "ADMIN", email: "release@test.internal", assignedAccountIds: [], assignedLocationIds: [] });
const patch = (body: unknown) => PATCH(new NextRequest(`http://localhost/api/rma/${rmaId}`, { method: "PATCH", body: JSON.stringify(body) }), { params: Promise.resolve({ id: rmaId }) });

describe("release security and atomic check-in regressions", () => {
  beforeAll(async () => {
    actor = admin();
    await db.insert(users).values({ id: userId, name: "Release test", email: `${userId}@test.internal`, role: "ADMIN", status: "ACTIVE" });
    await db.insert(ebayAccounts).values([accountA, accountB].map((id) => ({ id, accountName: id, accountCode: id, sellerUsername: id })));
    await db.insert(warehouseLocations).values({ id: locationId, code: locationId, name: "Release receiving", zone: "RECEIVING", locationType: "RECEIVING", barcode: locationId });
    await db.insert(rmaRecords).values({ id: rmaId, rmaNumber: await db.transaction((tx) => getNextRmaNumber(tx)), ebayAccountId: accountA, orderId: rmaId, returnRequestId: rmaId, buyerUsername: "release-buyer", reasonCategory: "OTHER", createdBy: userId, status: "DRAFT" });
    await db.insert(rmaLineItems).values({ id: lineId, rmaId, lineNumber: 1, sku, title: "Release regression item", expectedQuantity: 2, isSerialized: false });
    await db.insert(attachments).values({ id: fileId, entityType: "RMA_RECORD", entityId: rmaId, fileName: "label.pdf", fileKey: "release-test", mimeType: "application/pdf", fileSizeBytes: 1, category: "RETURN_LABEL", uploadedBy: userId });
  });
  afterAll(async () => {
    await db.delete(attachments).where(eq(attachments.id, fileId));
    const receipts = await db.select({ id: physicalReceivingSessions.id }).from(physicalReceivingSessions).where(eq(physicalReceivingSessions.rmaId, rmaId));
    if (receipts.length) {
      await db.delete(physicalReceivingItems).where(inArray(physicalReceivingItems.receivingSessionId, receipts.map((r) => r.id)));
    }
    await db.delete(inventoryMovements).where(eq(inventoryMovements.sku, sku));
    await db.delete(inventoryBalances).where(eq(inventoryBalances.sku, sku));
    await db.delete(physicalReceivingSessions).where(eq(physicalReceivingSessions.rmaId, rmaId));
    await db.delete(inspectionSessions).where(eq(inspectionSessions.rmaLineItemId, lineId));
    await db.delete(rmaStatusHistory).where(eq(rmaStatusHistory.rmaId, rmaId));
    await db.delete(rmaLineItems).where(eq(rmaLineItems.id, lineId));
    await db.delete(rmaRecords).where(eq(rmaRecords.id, rmaId));
    await db.delete(warehouseLocations).where(eq(warehouseLocations.id, locationId));
    await db.delete(ebayAccounts).where(inArray(ebayAccounts.id, [accountA, accountB]));
    await db.delete(users).where(eq(users.id, userId));
  });
  it("blocks bypassing receipt, approval and stock execution through ordinary PATCH", async () => {
    for (const status of ["RECEIVED", "APPROVED_FOR_PROCESSING", "COMPLETED"]) expect((await patch({ status })).status).toBe(400);
    expect((await db.query.rmaRecords.findFirst({ where: eq(rmaRecords.id, rmaId) }))?.status).toBe("DRAFT");
  });
  it("blocks moving a return into an unassigned account", async () => {
    actor = { ...admin(), role: "EBAY_STAFF", assignedAccountIds: [accountA] };
    expect((await patch({ ebayAccountId: accountB })).status).toBe(403);
    expect((await db.query.rmaRecords.findFirst({ where: eq(rmaRecords.id, rmaId) }))?.ebayAccountId).toBe(accountA);
    actor = admin();
  });
  it("blocks private attachment access with no permissions or no account assignments", async () => {
    for (const restricted of [{ ...admin(), permissions: [] }, { ...admin(), role: "EBAY_STAFF" as const, assignedAccountIds: [] }]) {
      actor = restricted;
      const result = await attachment(new NextRequest(`http://localhost/api/storage/attachment/${fileId}`), { params: Promise.resolve({ id: fileId }) });
      expect(result.status).toBe(403);
    }
    actor = admin();
  });
  it("rolls back physical receipt and inventory when finishing check-in fails", async () => {
    await db.update(rmaRecords).set({ status: "ACCEPTED" }).where(eq(rmaRecords.id, rmaId));
    const result = await receive(new NextRequest("http://localhost/api/receiving", { method: "POST", body: JSON.stringify({
      rmaId, receivingLocationId: locationId, packageCount: 1, packageCondition: "INTACT", finishReceiving: true,
      items: [{ rmaLineItemId: lineId, quantityReceived: 1 }],
    }) }));
    expect(result.status).toBe(400);
    expect((await db.query.rmaLineItems.findFirst({ where: eq(rmaLineItems.id, lineId) }))?.receivedQuantity).toBe(0);
    const sessions = await db.select().from(physicalReceivingSessions).where(eq(physicalReceivingSessions.rmaId, rmaId));
    expect(sessions).toHaveLength(0);
    expect((await db.select().from(inventoryBalances).where(eq(inventoryBalances.sku, sku)))).toHaveLength(0);
  });
  it("commits receipt, stock and the review handoff together", async () => {
    const result = await receive(new NextRequest("http://localhost/api/receiving", { method: "POST", body: JSON.stringify({
      rmaId, receivingLocationId: locationId, packageCount: 1, packageCondition: "INTACT", finishReceiving: true,
      items: [{ rmaLineItemId: lineId, quantityReceived: 2 }],
    }) }));
    expect(result.status).toBe(201);
    expect((await db.query.rmaRecords.findFirst({ where: eq(rmaRecords.id, rmaId) }))?.status).toBe("AWAITING_DISPOSITION_APPROVAL");
    const [balance] = await db.select().from(inventoryBalances).where(and(eq(inventoryBalances.sku, sku), eq(inventoryBalances.state, "QUARANTINE")));
    expect(balance?.quantityOnHand).toBe(2);
  });
  it("protects received stock identity and quantity from subsequent edits", async () => {
    expect((await patch({ lineItems: [{ id: lineId, sku: "DIFFERENT-SKU" }] })).status).toBe(400);
    expect((await patch({ lineItems: [{ id: lineId, expectedQuantity: 1 }] })).status).toBe(400);
    expect((await patch({ internalNotes: "Verified release edit" })).status).toBe(200);
  });
  it("rejects deleting a return that has received stock", async () => {
    const response = await deleteReturn(new NextRequest(`http://localhost/api/rma/${rmaId}`, { method: "DELETE" }), { params: Promise.resolve({ id: rmaId }) });
    expect(response.status).toBe(400);
    expect((await db.query.rmaLineItems.findFirst({ where: eq(rmaLineItems.id, lineId) }))?.receivedQuantity).toBe(2);
  });
  it("rejects clearing the required return reason before reaching the database", async () => {
    expect((await patch({ reasonCategory: null })).status).toBe(400);
    expect((await patch({ reasonCategory: " " })).status).toBe(400);
  });

  it("retains distinct carrier scans, ignores stale snapshots, and keeps supplier deliveries out of warehouse check-in", async () => {
    const supplierId = randomUUID();
    const key = "17track.api_key";
    const previousKey = await db.query.integrationSettings.findFirst({ where: eq(integrationSettings.settingKey, key) });
    try {
      const encryptedValue = encryptIntegrationSecret("isolated-test-key");
      await db.insert(integrationSettings).values({ settingKey: key, encryptedValue, updatedBy: userId }).onConflictDoUpdate({ target: integrationSettings.settingKey, set: { encryptedValue } });
      await db.insert(rmaRecords).values({ id: supplierId, rmaNumber: await db.transaction((tx) => getNextRmaNumber(tx)), ebayAccountId: accountA, orderId: supplierId, returnRequestId: supplierId, buyerUsername: "release-buyer", reasonCategory: "OTHER", createdBy: userId, status: "AWAITING_SUPPLIER_APPROVAL", intakePath: "SUPPLIER", trackingNumber: "9400111899223190001234", carrier: "USPS" });
      const scan = { stage: "InTransit", description: "Arrived at facility", location: "TX", time_utc: "2026-11-20T12:00:00Z" };
      const fetchMock = vi.fn(async () => new Response(JSON.stringify({ code: 0, data: { accepted: [{ number: "9400111899223190001234", carrier: 21051, track_info: {
        latest_status: { status: "Delivered" }, latest_event: { ...scan, stage: "Delivered", description: "Delivered", time_utc: "2026-11-21T12:00:00Z" },
        tracking: { providers: [{ events: [scan, { ...scan, location: "CA", time_utc: "2026-11-19T12:00:00Z" }] }] },
      } }], rejected: [] } })));
      vi.stubGlobal("fetch", fetchMock);
      await refreshRmaTracking(supplierId, userId);
      await refreshRmaTracking(supplierId, userId);
      expect(await db.select().from(rmaTrackingEvents).where(eq(rmaTrackingEvents.rmaId, supplierId))).toHaveLength(3);
      const saved = await db.query.rmaRecords.findFirst({ where: eq(rmaRecords.id, supplierId) });
      expect(saved?.status).toBe("AWAITING_SUPPLIER_APPROVAL");
      expect(saved?.trackingStatus).toBe("DELIVERED");
      fetchMock.mockImplementationOnce(async () => new Response(JSON.stringify({ code: 0, data: { accepted: [{ number: "9400111899223190001234", track_info: { latest_status: { status: "InTransit" }, latest_event: scan } }], rejected: [] } })));
      await refreshRmaTracking(supplierId, userId);
      expect((await db.query.rmaRecords.findFirst({ where: eq(rmaRecords.id, supplierId) }))?.trackingStatus).toBe("DELIVERED");
      fetchMock.mockImplementationOnce(async () => new Response("unavailable", { status: 500 }));
      await expect(refreshRmaTracking(supplierId, userId)).rejects.toThrow("17TRACK");
      expect((await db.query.rmaRecords.findFirst({ where: eq(rmaRecords.id, supplierId) }))?.trackingStatus).toBe("DELIVERED");
    } finally {
      vi.unstubAllGlobals();
      if (previousKey) await db.update(integrationSettings).set(previousKey).where(eq(integrationSettings.settingKey, key));
      else await db.delete(integrationSettings).where(eq(integrationSettings.settingKey, key));
      await db.delete(rmaTrackingEvents).where(eq(rmaTrackingEvents.rmaId, supplierId));
      await db.delete(rmaStatusHistory).where(eq(rmaStatusHistory.rmaId, supplierId));
      await db.delete(rmaRecords).where(eq(rmaRecords.id, supplierId));
    }
  });

});
