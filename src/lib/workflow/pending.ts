import { and, eq, exists, inArray, isNull, notExists, notInArray, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { dispositionApprovals, inboundStockShipments, inspectionSessions, inventoryBalances, inventoryListings, inventoryProducts, outboundShipmentItems, outboundShipments, physicalReceivingSessions, rmaLineItems, rmaRecords, rmaStatusHistory, supplierRefunds, warehouseLocations } from "@/lib/db/schema";
import { hasAnyPermission, hasFullAccessRole, hasPermission, type UserSessionContext } from "@/lib/rbac/permissions";
import { PERMISSIONS as P } from "@/lib/rbac/roles";
import { buildAccountScopeFilter, buildRmaReadScopeFilter, isLocationScopedOperationalUser } from "@/lib/rbac/scoping";
import { buildShipmentReadScopeFilter } from "@/lib/shipping/scoping";
import { buildRefundReadScopeFilter } from "@/lib/refunds/scoping";
import {
  DELIVERED_AWAITING_RECEIPT_STATUS,
  PHYSICAL_RECEIPT_SOURCE_STATUSES,
} from "@/lib/receiving/states";

export async function getPendingActionCounts(user: UserSessionContext): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  const tasks: Promise<void>[] = [];
  const assigned = user.assignedLocationIds ?? [];
  const locationScoped = isLocationScopedOperationalUser(user);
  const canUseArea = (type: string) => exists(db.select({ id: warehouseLocations.id }).from(warehouseLocations).where(and(
    eq(warehouseLocations.isActive, true), eq(warehouseLocations.locationType, type as typeof warehouseLocations.$inferSelect.locationType),
    hasPermission(user, P.LOCATION_MANAGE) ? undefined : inArray(warehouseLocations.id, assigned)
  )));
  const rmaScope = and(eq(rmaRecords.isArchived, false), buildRmaReadScopeFilter(user, rmaRecords.ebayAccountId));
  const warehouseReturn = or(eq(rmaRecords.intakePath, "WAREHOUSE"), isNull(rmaRecords.intakePath));
  const receiptScope = locationScoped ? exists(db.select({ id: physicalReceivingSessions.id }).from(physicalReceivingSessions).where(and(
    eq(physicalReceivingSessions.rmaId, rmaRecords.id), inArray(physicalReceivingSessions.receivingLocationId, assigned)
  ))) : undefined;
  const pendingApproval = () => exists(db.select({ id: dispositionApprovals.id }).from(dispositionApprovals).where(and(
    eq(dispositionApprovals.rmaId, rmaRecords.id), eq(dispositionApprovals.status, "PENDING")
  )));
  const receivingClosed = () => exists(db.select({ id: rmaStatusHistory.id }).from(rmaStatusHistory).where(and(
    eq(rmaStatusHistory.rmaId, rmaRecords.id), eq(rmaStatusHistory.oldStatus, "RECEIVED"),
    inArray(rmaStatusHistory.newStatus, ["INSPECTION_IN_PROGRESS", "AWAITING_DISPOSITION_APPROVAL"]),
    or(sql`${rmaStatusHistory.metadata}->>'receivingClosed' = 'true'`, sql`${rmaStatusHistory.reason} LIKE 'Receiving closed:%'`)
  )));
  const countRmas = (key: string, condition: ReturnType<typeof and>) => tasks.push((async () => {
    const [row] = await db.select({ count: sql<number>`count(*)::int` }).from(rmaRecords).where(and(rmaScope, condition));
    counts[key] = Number(row?.count ?? 0);
  })());

  if (hasPermission(user, P.RMA_VIEW)) {
    const actions = [];
    if (hasPermission(user, P.RMA_ACCEPT)) actions.push(and(warehouseReturn, eq(rmaRecords.status, "DRAFT")));
    if (hasFullAccessRole(user) && hasPermission(user, P.DISPOSITION_APPROVE)) actions.push(eq(rmaRecords.status, "AWAITING_SUPPLIER_APPROVAL"));
    if (actions.length) countRmas("/rma", or(...actions));
  }
  if (hasPermission(user, P.RECEIVING_VIEW) && hasPermission(user, P.RECEIVING_CONFIRM)) {
    countRmas("receiving:checkIn", and(warehouseReturn, canUseArea("RECEIVING"), or(
      eq(rmaRecords.status, DELIVERED_AWAITING_RECEIPT_STATUS),
      and(inArray(rmaRecords.status, [...PHYSICAL_RECEIPT_SOURCE_STATUSES]), eq(rmaRecords.trackingStatus, "DELIVERED")),
      and(eq(rmaRecords.status, "REQUIRE_NEW_CHECKIN_IMAGES"), receiptScope),
      and(eq(rmaRecords.status, "RECEIVED"), notExists(db.select({ id: rmaStatusHistory.id }).from(rmaStatusHistory).where(and(
        eq(rmaStatusHistory.rmaId, rmaRecords.id), eq(rmaStatusHistory.oldStatus, "RECEIVED"), sql`${rmaStatusHistory.metadata}->>'receivingClosed' = 'true'`
      ))), receiptScope)
    )));
  }
  if (hasPermission(user, P.INSPECTION_VIEW) && hasPermission(user, P.INSPECTION_EXECUTE)) {
    const unfinishedLine = exists(db.select({ id: rmaLineItems.id }).from(rmaLineItems).where(and(
      eq(rmaLineItems.rmaId, rmaRecords.id), sql`${rmaLineItems.receivedQuantity} > 0`,
      notExists(db.select({ id: inspectionSessions.id }).from(inspectionSessions).where(and(
        eq(inspectionSessions.rmaLineItemId, rmaLineItems.id), sql`${inspectionSessions.completedAt} IS NOT NULL`
      )))
    )));
    countRmas("/inspection", and(warehouseReturn, hasPermission(user, P.LOCATION_MANAGE) || assigned.length > 0 ? undefined : sql`false`, unfinishedLine,
      inArray(rmaRecords.status, ["RECEIVED", "INSPECTION_IN_PROGRESS"]),
      or(receivingClosed(), notExists(db.select({ id: rmaLineItems.id }).from(rmaLineItems).where(and(
        eq(rmaLineItems.rmaId, rmaRecords.id), sql`${rmaLineItems.receivedQuantity} < ${rmaLineItems.expectedQuantity}`
      ))))
    ));
  }
  if (hasPermission(user, P.DISPOSITION_VIEW)) {
    const actions = [];
    if (hasFullAccessRole(user) && hasPermission(user, P.DISPOSITION_APPROVE)) actions.push(pendingApproval());
    if (hasPermission(user, P.DISPOSITION_PROPOSE)) actions.push(sql`NOT (${pendingApproval()})`);
    if (actions.length) countRmas("/disposition", and(warehouseReturn, receiptScope, eq(rmaRecords.status, "AWAITING_DISPOSITION_APPROVAL"), or(...actions)));
  }
  if (hasPermission(user, P.SHIPPING_VIEW)) tasks.push((async () => {
    const needsPick = exists(db.select({ id: outboundShipmentItems.id }).from(outboundShipmentItems).where(and(
      eq(outboundShipmentItems.shipmentId, outboundShipments.id), sql`${outboundShipmentItems.pickedQuantity} < ${outboundShipmentItems.requestedQuantity}`
    )));
    const hasItems = exists(db.select({ id: outboundShipmentItems.id }).from(outboundShipmentItems).where(eq(outboundShipmentItems.shipmentId, outboundShipments.id)));
    const phases = [];
    if (hasAnyPermission(user, [P.DISPOSITION_PROPOSE])) phases.push(and(eq(outboundShipments.status, "DRAFT"), eq(outboundShipments.purpose, "SUPPLIER_RETURN"), isNull(outboundShipments.shippingLabelAttachmentId)));
    if (hasPermission(user, P.SHIPPING_PICK)) phases.push(and(inArray(outboundShipments.status, ["PENDING", "PICKING", "PARTIALLY_PICKED"]), needsPick));
    if (hasPermission(user, P.SHIPPING_PACK)) phases.push(and(inArray(outboundShipments.status, ["PENDING", "PICKING", "PARTIALLY_PICKED"]), hasItems, sql`NOT (${needsPick})`));
    if (hasPermission(user, P.SHIPPING_CREATE_LABEL)) phases.push(eq(outboundShipments.status, "AWAITING_LABEL"));
    if (hasPermission(user, P.SHIPPING_DISPATCH)) phases.push(eq(outboundShipments.status, "PACKED"));
    if (!phases.length) return;
    const rows = await db.select({ status: outboundShipments.status, purpose: outboundShipments.purpose, count: sql<number>`count(*)::int` }).from(outboundShipments)
      .where(and(buildShipmentReadScopeFilter(user), or(...phases))).groupBy(outboundShipments.status, outboundShipments.purpose);
    counts["/shipping"] = 0;
    for (const row of rows) {
      counts[`shipping:${row.status}`] = (counts[`shipping:${row.status}`] ?? 0) + Number(row.count);
      counts["/shipping"]! += Number(row.count);
      if (row.purpose === "ORDER") counts["inventory:shipments"] = (counts["inventory:shipments"] ?? 0) + Number(row.count);
    }
  })());
  if (hasAnyPermission(user, [P.INVENTORY_VIEW, P.RECEIVING_VIEW]) && hasAnyPermission(user, [P.RECEIVING_CONFIRM, P.INVENTORY_ADJUST])) tasks.push((async () => {
    if (!hasPermission(user, P.LOCATION_MANAGE) && !hasAnyPermission(user, [P.INVENTORY_VIEW_STOCK, P.SHIPPING_PICK])) return;
    // Incoming receipts use the first active stock area, just like the write path.
    const [area] = await db.select({ id: warehouseLocations.id }).from(warehouseLocations).where(and(eq(warehouseLocations.isActive, true), eq(warehouseLocations.locationType, "AVAILABLE_STOCK"))).orderBy(warehouseLocations.code).limit(1);
    if (area && !hasPermission(user, P.LOCATION_MANAGE) && !assigned.includes(area.id)) return;
    if (!area && !hasPermission(user, P.LOCATION_MANAGE)) return;
    const [row] = await db.select({ count: sql<number>`count(*)::int` }).from(inboundStockShipments).where(inArray(inboundStockShipments.status, ["PENDING", "PARTIALLY_RECEIVED"]));
    counts["/inventory/incoming"] = Number(row?.count ?? 0);
  })());
  if (hasPermission(user, P.INVENTORY_VIEW) && hasPermission(user, P.INVENTORY_MARK_ITEM_ID)) tasks.push((async () => {
    const hasEbayScope = hasPermission(user, P.EBAY_ACCOUNT_VIEW);
    const hasAccessibleStock = exists(
      db.select({ id: inventoryBalances.id })
        .from(inventoryBalances)
        .innerJoin(warehouseLocations, eq(inventoryBalances.locationId, warehouseLocations.id))
        .where(and(
          eq(inventoryBalances.sku, inventoryProducts.sku),
          sql`${inventoryBalances.quantityOnHand} > 0`,
          notInArray(inventoryBalances.state, ["SHIPPED", "SCRAPPED", "REMOVED"]),
          hasPermission(user, P.LOCATION_MANAGE)
            ? undefined
            : assigned.length > 0
              ? inArray(warehouseLocations.id, assigned)
              : sql`false`
        ))
    );
    const [row] = await db
      .select({ count: sql<number>`count(distinct ${inventoryProducts.id})::int` })
      .from(inventoryListings)
      .innerJoin(inventoryProducts, eq(inventoryListings.inventoryProductId, inventoryProducts.id))
      .where(and(
        eq(inventoryListings.itemIdMarkingPending, true),
        sql`length(trim(coalesce(${inventoryListings.ebayItemId}, ''))) > 0`,
        hasEbayScope ? buildAccountScopeFilter(user, inventoryListings.ebayAccountId) : hasAccessibleStock
      ));
    counts["/inventory/mark-ids"] = Number(row?.count ?? 0);
  })());
  if (hasPermission(user, P.RMA_VIEW) && hasPermission(user, P.RMA_UPDATE)) tasks.push((async () => {
    const [row] = await db.select({ count: sql<number>`count(*)::int` }).from(supplierRefunds).where(and(eq(supplierRefunds.status, "PENDING"), buildRefundReadScopeFilter(user)));
    counts["/refunds"] = Number(row?.count ?? 0);
  })());
  await Promise.all(tasks);
  counts["/receiving"] = (counts["receiving:checkIn"] ?? 0) + (counts["/inspection"] ?? 0);
  counts["/inventory"] = (counts["/inventory/incoming"] ?? 0) + (counts["inventory:shipments"] ?? 0) + (counts["/inventory/mark-ids"] ?? 0);
  return counts;
}
