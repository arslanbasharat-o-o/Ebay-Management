import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { ebayAccounts, inventoryBalances, inventoryMovements, inventoryProducts, notificationPreferences, notifications, outboundShipments, userEbayAccountAssignments, userPermissionOverrides, userWarehouseLocationAssignments, users, warehouseLocations } from "@/lib/db/schema";
import { getPendingActionCounts } from "@/lib/workflow/pending";
import { createShipmentOrder, confirmPickLines, confirmPacking, cancelShipment } from "@/lib/shipping/engine";
import { executeInventoryMovement } from "@/lib/inventory/ledger";
import { createInboundStockShipment, receiveInboundStockShipment } from "@/lib/inventory/incoming";
import { getDefaultLocationId } from "@/lib/warehouse/default-location";
import { getUserNotifications, markAllNotificationsRead, publishWorkflowNotification } from "@/lib/notifications/service";
import { resolvePermissions, type UserSessionContext } from "@/lib/rbac/permissions";
import { type Role } from "@/lib/rbac/roles";

const run = randomUUID();
const ids = { admin: randomUUID(), manager: randomUUID(), warehouse: randomUUID(), other: randomUUID(), label: randomUUID(), secondary: randomUUID(), revoked: randomUUID(), salesA: randomUUID(), salesB: randomUUID() };
const accountA = randomUUID(), accountB = randomUUID(), otherArea = randomUUID();
const skus = [`ALERT-${run}-A`, `ALERT-${run}-B`].map(s => s.toUpperCase());
const shipmentIds: string[] = [], incomingIds: string[] = [];
let stockArea: string;
const context = (key: keyof typeof ids, role: Role, accountIds: string[] = [], locationIds: string[] = [], roles: Role[] = [role]): UserSessionContext => ({ userId: ids[key], email: `${ids[key]}@test.internal`, role, roles, assignedAccountIds: accountIds, assignedLocationIds: locationIds });
const admin = context("admin", "ADMIN");
let warehouse: UserSessionContext, label: UserSessionContext;
let bulk: Awaited<ReturnType<typeof createShipmentOrder>>;
const userNotifications = async (user: UserSessionContext, link: string) => (await getUserNotifications(user, { limit: 100 })).notifications.filter(n => n.linkUrl === link);

describe("pending work and notification handoffs", () => {
  beforeAll(async () => {
    await db.insert(users).values(Object.entries(ids).map(([key,id]) => ({ id, name: key, email: `${id}@test.internal`, role: ({ admin:"ADMIN", manager:"MANAGER", warehouse:"WAREHOUSE_STAFF", other:"WAREHOUSE_STAFF", label:"LABEL_CREATOR", secondary:"EBAY_STAFF", revoked:"LABEL_CREATOR", salesA:"EBAY_STAFF", salesB:"EBAY_STAFF" } as const)[key as keyof typeof ids], roles: key === "secondary" ? ["EBAY_STAFF","LABEL_CREATOR"] : [({ admin:"ADMIN", manager:"MANAGER", warehouse:"WAREHOUSE_STAFF", other:"WAREHOUSE_STAFF", label:"LABEL_CREATOR", revoked:"LABEL_CREATOR", salesA:"EBAY_STAFF", salesB:"EBAY_STAFF" } as Record<string,string>)[key]!] })));
    await db.insert(ebayAccounts).values([accountA,accountB].map(id => ({ id, accountName:id, accountCode:id, sellerUsername:id })));
    stockArea = await getDefaultLocationId("AVAILABLE_STOCK");
    await db.insert(warehouseLocations).values({ id: otherArea, code: `ZZ-ALERT-${run}`, name:"Other stock area", zone:"AVAILABLE_STOCK", locationType:"AVAILABLE_STOCK", barcode:run });
    await db.insert(userWarehouseLocationAssignments).values([{ userId:ids.warehouse, warehouseLocationId:stockArea, assignedBy:ids.admin }, { userId:ids.other, warehouseLocationId:otherArea, assignedBy:ids.admin }]);
    await db.insert(userEbayAccountAssignments).values(["label","secondary","revoked","salesA"].map(key => ({ userId:ids[key as keyof typeof ids], ebayAccountId:accountA, assignedBy:ids.admin })));
    await db.insert(userEbayAccountAssignments).values({ userId:ids.salesB, ebayAccountId:accountB, assignedBy:ids.admin });
    await db.insert(userPermissionOverrides).values({ userId:ids.revoked, permission:"SHIPPING_CREATE_LABEL", effect:"REVOKE", updatedBy:ids.admin });
    await db.insert(inventoryProducts).values(skus.map(sku => ({ sku, name:sku, createdBy:ids.admin })));
    for (const sku of skus) await executeInventoryMovement({ sku, quantity:20, destinationLocationId:stockArea, destinationState:"AVAILABLE", movementType:"MANUAL_RECEIPT", sourceReferenceType:"MANUAL_STOCK_RECEIPT", sourceReferenceId:run, actorId:ids.admin, reason:"Notification fixture stock", idempotencyKey:`alert-seed:${sku}` });
    warehouse = context("warehouse","WAREHOUSE_STAFF",[],[stockArea]);
    label = context("label","LABEL_CREATOR");
    bulk = await createShipmentOrder({ purpose:"ORDER", ebayAccountId:accountA, customerName:run, shippingAddress:{name:run}, actorId:ids.admin, userContext:admin, items:skus.map(sku => ({sku,quantity:2,locationId:stockArea})), idempotencyKey:run });
    shipmentIds.push(bulk.id);
  }, 20_000);
  afterAll(async () => {
    const { inboundStockShipments } = await import("@/lib/db/schema");
    await db.delete(notifications).where(inArray(notifications.linkUrl,[...shipmentIds.map(id=>`/shipping/${id}`), ...incomingIds.map(id=>`/inventory/incoming/${id}`)]));
    if (shipmentIds.length) await db.delete(outboundShipments).where(inArray(outboundShipments.id,shipmentIds));
    if (incomingIds.length) await db.delete(inboundStockShipments).where(inArray(inboundStockShipments.id,incomingIds));
    await db.delete(inventoryMovements).where(inArray(inventoryMovements.sku,skus));
    await db.delete(inventoryBalances).where(inArray(inventoryBalances.sku,skus));
    await db.delete(inventoryProducts).where(inArray(inventoryProducts.sku,skus));
    await db.delete(users).where(inArray(users.id,Object.values(ids)));
    await db.delete(warehouseLocations).where(eq(warehouseLocations.id,otherArea));
    await db.delete(ebayAccounts).where(inArray(ebayAccounts.id,[accountA,accountB]));
  });
  it("notifies managers and the assigned picker, excluding another warehouse area", async () => {
    const link=`/shipping/${bulk.id}`;
    expect((await userNotifications(warehouse,link)).some(n=>n.type==="SHIPMENT_READY_TO_PICK")).toBe(true);
    expect((await userNotifications(context("manager","MANAGER"),link)).some(n=>n.type==="SHIPMENT_READY_TO_PICK")).toBe(true);
    expect(await userNotifications(context("other","WAREHOUSE_STAFF",[],[otherArea]),link)).toHaveLength(0);
    expect(await userNotifications(context("salesB","EBAY_STAFF",[accountB]),link)).toHaveLength(0);
  });
  it("keeps the picking red dot after reading the notification", async () => {
    const before=await getPendingActionCounts(warehouse);
    expect(before["shipping:PENDING"]).toBeGreaterThan(0);
    expect(before["inventory:shipments"]).toBeGreaterThan(0);
    await markAllNotificationsRead(warehouse);
    expect(await getPendingActionCounts(warehouse)).toEqual(before);
  });
  it("counts a bulk order once and moves its action from picking to packing", async () => {
    const before=await getPendingActionCounts(warehouse);
    await confirmPickLines({ shipmentId:bulk.id,actorId:ids.warehouse,userContext:warehouse,picks:bulk.items.map(item=>({itemId:item.id,quantity:2,locationId:stockArea})) });
    const after=await getPendingActionCounts(warehouse);
    expect(after["/shipping"]).toBe(before["/shipping"]);
    expect((await userNotifications(warehouse,`/shipping/${bulk.id}`)).filter(n=>n.type==="SHIPMENT_READY_TO_PACK")).toHaveLength(1);
  });
  it("hands label work to both primary and secondary roles, honoring explicit revocation", async () => {
    const before=await getPendingActionCounts(label);
    await confirmPacking({shipmentId:bulk.id,actorId:ids.warehouse,userContext:warehouse,requestLabel:true,packageWeight:1,dimensions:{length:5,width:4,height:3}});
    expect((await getPendingActionCounts(label))["shipping:AWAITING_LABEL"]).toBe((before["shipping:AWAITING_LABEL"]??0)+1);
    const secondary=context("secondary","EBAY_STAFF",[accountA],[],["EBAY_STAFF","LABEL_CREATOR"]);
    expect((await userNotifications(secondary,`/shipping/${bulk.id}`)).some(n=>n.type==="SHIPPING_NEEDS_LABEL")).toBe(true);
    const revoked={...context("revoked","LABEL_CREATOR"),permissions:resolvePermissions("LABEL_CREATOR",[{permission:"SHIPPING_CREATE_LABEL",effect:"REVOKE"}])};
    expect((await userNotifications(revoked,`/shipping/${bulk.id}`)).some(n=>n.type==="SHIPPING_NEEDS_LABEL")).toBe(false);
  });
  it("respects opted-out preferences and rolls notifications back with their transaction", async () => {
    await db.insert(notificationPreferences).values({userId:ids.label,shipping:false});
    const count=await db.select().from(notifications).where(and(eq(notifications.userId,ids.label),eq(notifications.linkUrl,`/shipping/${bulk.id}`)));
    await publishWorkflowNotification({category:"SHIPPING",type:"SHIPPING_NEEDS_LABEL",title:"Retry label",message:run,linkUrl:`/shipping/${bulk.id}`,roles:["LABEL_CREATOR"]});
    expect(await db.select().from(notifications).where(and(eq(notifications.userId,ids.label),eq(notifications.linkUrl,`/shipping/${bulk.id}`)))).toHaveLength(count.length);
    await expect(db.transaction(async tx=>{await publishWorkflowNotification({category:"SHIPPING",type:"ROLLBACK_ALERT",title:run,message:run,userIds:[ids.manager]},tx);throw Error("rollback");})).rejects.toThrow("rollback");
    expect(await db.select().from(notifications).where(eq(notifications.type,"ROLLBACK_ALERT"))).toHaveLength(0);
  });
  it("clears shipment action dots on cancellation and suppresses duplicate cancellation events", async () => {
    const before=await getPendingActionCounts(label);
    await db.update(outboundShipments).set({createdBy:ids.salesA}).where(eq(outboundShipments.id,bulk.id));
    await cancelShipment({shipmentId:bulk.id,actorId:ids.admin,userContext:admin,reason:"Notification regression complete"});
    expect((await getPendingActionCounts(label))["/shipping"]).toBe((before["/shipping"]??0)-1);
    await cancelShipment({shipmentId:bulk.id,actorId:ids.admin,userContext:admin,reason:"Notification regression complete"});
    expect((await userNotifications(context("salesA","EBAY_STAFF",[accountA]),`/shipping/${bulk.id}`)).filter(n=>n.type==="SHIPMENT_CANCELLED")).toHaveLength(1);
  });
  it("counts partial incoming stock until completion, only in the assigned stock area", async () => {
    const before=await getPendingActionCounts(warehouse),otherBefore=await getPendingActionCounts(context("other","WAREHOUSE_STAFF",[],[otherArea]));
    const incoming=await createInboundStockShipment({supplierName:run,items:[{sku:skus[0]!,title:run,expectedQuantity:4}],actor:admin});incomingIds.push(incoming.id);
    expect((await getPendingActionCounts(warehouse))["/inventory/incoming"]).toBe((before["/inventory/incoming"]??0)+1);
    expect(await getPendingActionCounts(context("other","WAREHOUSE_STAFF",[],[otherArea]))).toEqual(otherBefore);
    await receiveInboundStockShipment({shipmentId:incoming.id,actor:warehouse,idempotencyKey:randomUUID(),items:[{itemId:incoming.items[0]!.id,quantityReceived:1}]});
    expect((await getPendingActionCounts(warehouse))["/inventory/incoming"]).toBe((before["/inventory/incoming"]??0)+1);
    await receiveInboundStockShipment({shipmentId:incoming.id,actor:warehouse,idempotencyKey:randomUUID(),items:[{itemId:incoming.items[0]!.id,quantityReceived:3}]});
    expect((await getPendingActionCounts(warehouse))["/inventory/incoming"]).toBe(before["/inventory/incoming"]??0);
  });
  it("gives read-only users no pending-work dots", async () => {
    const counts=await getPendingActionCounts(context("salesA","VIEW_ONLY"));
    expect(Object.values(counts).every(count=>count===0)).toBe(true);
  });
});
