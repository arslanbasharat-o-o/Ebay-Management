import { NextRequest } from "next/server";
import { GET as incomingDetail } from "@/app/api/inventory/incoming/[id]/route";
import { POST as createIncoming } from "@/app/api/inventory/incoming/route";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { users, inboundStockShipments, inventoryProducts, inventoryBalances, inventoryMovements } from "@/lib/db/schema";
import { createInboundStockShipment, receiveInboundStockShipment, serializeInboundStockShipment } from "@/lib/inventory/incoming";
import { getDefaultLocationId } from "@/lib/warehouse/default-location";
import type { UserSessionContext } from "@/lib/rbac/permissions";

const userId = randomUUID();
const sku = `AUDIT-INCOMING-${randomUUID()}`.toUpperCase();
const admin: UserSessionContext = { userId, email: `${userId}@test.internal`, role: "ADMIN", assignedAccountIds: [], assignedLocationIds: [] };
const warehouse: UserSessionContext = { ...admin, role: "WAREHOUSE_STAFF", assignedLocationIds: [] };
let shipmentId: string;
let itemId: string;
let locationId: string;

describe("incoming stock authorization and durable retry safety", () => {
  beforeAll(async () => {
    await db.insert(users).values({ id: userId, email: admin.email, name: "Incoming audit", role: "ADMIN" });
    locationId = await getDefaultLocationId("AVAILABLE_STOCK");
    const shipment = await createInboundStockShipment({ supplierName: "Audit supplier", items: [{ sku, title: "Audit item", expectedQuantity: 10, unitCostCents: 250 }], actor: admin });
    shipmentId = shipment.id;
    itemId = shipment.items[0]!.id;
  });
  afterAll(async () => {
    await db.delete(inventoryMovements).where(eq(inventoryMovements.sku, sku));
    await db.delete(inventoryBalances).where(eq(inventoryBalances.sku, sku));
    if (shipmentId) await db.delete(inboundStockShipments).where(eq(inboundStockShipments.id, shipmentId));
    await db.delete(inventoryProducts).where(eq(inventoryProducts.sku, sku));
    await db.delete(users).where(eq(users.id, userId));
  });
  const receipt = (actor: UserSessionContext, key = randomUUID(), quantity = 2) => receiveInboundStockShipment({
    shipmentId, actor, idempotencyKey: key, items: [{ itemId, quantityReceived: quantity }],
  });
  it("rejects unassigned warehouse staff without changing stock", async () => {
    await expect(receipt(warehouse)).rejects.toMatchObject({ statusCode: 403 });
    expect(await db.select().from(inventoryBalances).where(eq(inventoryBalances.sku, sku))).toHaveLength(0);
  });
  it("rejects duplicate submitted lines atomically", async () => {
    await expect(receiveInboundStockShipment({ shipmentId, actor: admin, items: [{ itemId, quantityReceived: 1 }, { itemId, quantityReceived: 1 }] })).rejects.toThrow("only once");
  });
  it("checks in a partial receipt once under concurrent retries and accepts a new receipt", async () => {
    const actor = { ...warehouse, assignedLocationIds: [locationId] };
    const key = randomUUID();
    const results = await Promise.all([receipt(actor, key), receipt(actor, key)]);
    expect(results.every((result) => result.items[0]?.receivedQuantity === 2)).toBe(true);
    const next = await receipt(actor);
    expect(next.items[0]?.receivedQuantity).toBe(4);
    const [balance] = await db.select().from(inventoryBalances).where(eq(inventoryBalances.sku, sku));
    expect(balance?.quantityOnHand).toBe(4);
    expect(await db.select().from(inventoryMovements).where(eq(inventoryMovements.sku, sku))).toHaveLength(2);
  });
  it("hides costs from operational users without mutating the source", () => {
    const source = { items: [{ unitCostCents: 250, sku }] };
    expect(serializeInboundStockShipment(source, warehouse).items[0]?.unitCostCents).toBeNull();
    expect(serializeInboundStockShipment(source, admin).items[0]?.unitCostCents).toBe(250);
    expect(source.items[0]?.unitCostCents).toBe(250);
  });
  it("rejects catalog cost writes by eBay staff without pricing permission", async () => {
    await expect(createInboundStockShipment({ supplierName: "Audit", items: [{ sku, title: "Audit", expectedQuantity: 1, unitCostCents: 99 }], actor: { ...admin, role: "EBAY_STAFF" } })).rejects.toMatchObject({ statusCode: 403 });
  });
  it("returns 400 for malformed shipment IDs and impossible expected dates", async () => {
    const headers = { "x-user-id": userId, "x-user-role": "ADMIN" };
    expect((await incomingDetail(new NextRequest("http://localhost/api/inventory/incoming/invalid", { headers }), { params: Promise.resolve({ id: "invalid" }) })).status).toBe(400);
    expect((await createIncoming(new NextRequest("http://localhost/api/inventory/incoming", {
      method: "POST", headers, body: JSON.stringify({ supplierName: "Audit", carrier: "USPS", trackingNumber: "9400111899223190001234", expectedDate: "2026-02-30", items: [{ sku, title: "Audit", expectedQuantity: 1 }] }),
    }))).status).toBe(400);
  });

});
