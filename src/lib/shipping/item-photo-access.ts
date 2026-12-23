import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { outboundShipmentItems, outboundShipments } from "@/lib/db/schema";
import { ForbiddenError, hasPermission, type UserSessionContext } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { assertShipmentLocationAccess } from "@/lib/shipping/engine";
import { buildShipmentReadScopeFilter } from "@/lib/shipping/scoping";

/**
 * Checks whether a user with SHIPPING_VIEW can access a shipment that includes
 * any of the supplied SKUs (respecting account and warehouse-area scoping).
 */
export async function hasAccessibleShipmentWithSku(
  session: UserSessionContext,
  skus: readonly string[]
): Promise<boolean> {
  if (!hasPermission(session, PERMISSIONS.SHIPPING_VIEW)) return false;

  const upperSkus = [...new Set(skus.map((sku) => sku.trim().toUpperCase()).filter(Boolean))];
  if (upperSkus.length === 0) return false;

  const matches = await db
    .selectDistinct({ id: outboundShipments.id })
    .from(outboundShipments)
    .innerJoin(outboundShipmentItems, eq(outboundShipmentItems.shipmentId, outboundShipments.id))
    .where(
      and(
        buildShipmentReadScopeFilter(session),
        inArray(sql`UPPER(${outboundShipmentItems.sku})`, upperSkus)
      )
    )
    .limit(20);

  for (const shipment of matches) {
    try {
      await assertShipmentLocationAccess(shipment.id, session);
      return true;
    } catch (error) {
      if (!(error instanceof ForbiddenError)) throw error;
    }
  }

  return false;
}
