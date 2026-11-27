import { and, eq, or, sql, inArray, notInArray, exists, notExists, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { outboundShipments, outboundShipmentItems, dispositionItems, inventoryMovements, shipmentPicks } from "@/lib/db/schema";
import { hasPermission, type UserSessionContext } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { isLocationScopedOperationalUser } from "@/lib/rbac/scoping";

export function buildShipmentReadScopeFilter(user: UserSessionContext) {
  const conditions = [];
    if (
      hasPermission(user, PERMISSIONS.EBAY_ACCOUNT_VIEW) &&
      !hasPermission(user, PERMISSIONS.RMA_VIEW_ALL_ACCOUNTS)
    ) {
      const assignedAccountIds = user.assignedAccountIds || [];
      conditions.push(
        assignedAccountIds.length > 0
          ? or(
              inArray(outboundShipments.ebayAccountId, assignedAccountIds),
              isNull(outboundShipments.ebayAccountId),
              eq(outboundShipments.purpose, "GIFT")
            )!
          : eq(outboundShipments.purpose, "GIFT")
      );
    }
    if (isLocationScopedOperationalUser(user)) {
      const assigned = user.assignedLocationIds || [];
      if (assigned.length === 0) {
        conditions.push(eq(outboundShipments.purpose, "GIFT"));
      } else {
        const reservations = db
          .select({ id: inventoryMovements.id })
          .from(inventoryMovements)
          .where(and(
            eq(inventoryMovements.sourceReferenceType, "SHIPMENT"),
            sql`${inventoryMovements.sourceReferenceId} = ${outboundShipments.id}::text`,
            eq(inventoryMovements.movementType, "SHIPMENT_RESERVATION")
          ));
        const supplierReturnLocations = db
          .select({ id: outboundShipmentItems.id })
          .from(outboundShipmentItems)
          .innerJoin(dispositionItems, eq(outboundShipmentItems.sourceDispositionItemId, dispositionItems.id))
          .where(and(
            eq(outboundShipmentItems.shipmentId, outboundShipments.id),
            eq(outboundShipments.purpose, "SUPPLIER_RETURN"),
            inArray(dispositionItems.targetLocationId, assigned)
          ));
        const outOfScopeReservations = db
          .select({ id: inventoryMovements.id })
          .from(inventoryMovements)
          .where(and(
            eq(inventoryMovements.sourceReferenceType, "SHIPMENT"),
            sql`${inventoryMovements.sourceReferenceId} = ${outboundShipments.id}::text`,
            eq(inventoryMovements.movementType, "SHIPMENT_RESERVATION"),
            notInArray(inventoryMovements.sourceLocationId, assigned)
          ));
        const outOfScopePicks = db
          .select({ id: shipmentPicks.id })
          .from(shipmentPicks)
          .innerJoin(outboundShipmentItems, eq(shipmentPicks.shipmentItemId, outboundShipmentItems.id))
          .where(and(
            eq(outboundShipmentItems.shipmentId, outboundShipments.id),
            notInArray(shipmentPicks.locationId, assigned)
          ));
        const outOfScopeSupplierLocations = db
          .select({ id: outboundShipmentItems.id })
          .from(outboundShipmentItems)
          .innerJoin(dispositionItems, eq(outboundShipmentItems.sourceDispositionItemId, dispositionItems.id))
          .where(and(
            eq(outboundShipmentItems.shipmentId, outboundShipments.id),
            eq(outboundShipments.purpose, "SUPPLIER_RETURN"),
            notInArray(dispositionItems.targetLocationId, assigned)
          ));
        conditions.push(
          or(exists(reservations), exists(supplierReturnLocations), eq(outboundShipments.purpose, "GIFT"))!,
          notExists(outOfScopeReservations),
          notExists(outOfScopeSupplierLocations),
          notExists(outOfScopePicks)
        );
      }
    }

  return and(...conditions);
}

