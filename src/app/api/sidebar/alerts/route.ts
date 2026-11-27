import { buildRefundReadScopeFilter } from "@/lib/refunds/scoping";
import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { and, eq, inArray, isNull, notExists, notInArray, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  dispositionApprovals,
  dispositionItems,
  inboundStockShipments,
  inventoryMovements,
  outboundShipmentItems,
  outboundShipments,
  physicalReceivingSessions,
  rmaRecords,
  shipmentPicks,
  supplierRefunds,
} from "@/lib/db/schema";
import { getSessionTokenFromCookies, validateAndTouchSession } from "@/lib/auth/session-guard";
import { hasAnyPermission, hasPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { buildRmaReadScopeFilter, isLocationScopedOperationalUser } from "@/lib/rbac/scoping";
import { PHYSICAL_RECEIPT_SOURCE_STATUSES } from "@/lib/receiving/states";

async function resolveSession(req: NextRequest) {
  let sessionToken =
    req.headers.get("x-session-token") ||
    await getSessionTokenFromCookies(req.cookies);
  if (!sessionToken) {
    try {
      sessionToken = await getSessionTokenFromCookies(await cookies());
    } catch {
      // Request cookies only fallback
    }
  }
  if (!sessionToken) return null;
  return validateAndTouchSession(sessionToken);
}

export async function GET(req: NextRequest) {
  try {
    const session = await resolveSession(req);
    if (!session) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    const rmaAccountScope = buildRmaReadScopeFilter(session, rmaRecords.ebayAccountId);
    const assignedLocations = session.assignedLocationIds ?? [];
    const locationScoped = isLocationScopedOperationalUser(session);

    const tasks: Array<Promise<[string, number]>> = [];

    // 1. Receiving & Check-in pending action count
    if (hasAnyPermission(session, [PERMISSIONS.RECEIVING_CONFIRM, PERMISSIONS.INSPECTION_EXECUTE])) {
      tasks.push(
        (async (): Promise<[string, number]> => {
          if (locationScoped && assignedLocations.length === 0) {
            return ["/receiving", 0];
          }
          const [row] = await db
            .select({ count: sql<number>`count(*)::int` })
            .from(rmaRecords)
            .where(
              and(
                eq(rmaRecords.isArchived, false),
                or(eq(rmaRecords.intakePath, "WAREHOUSE"), sql`${rmaRecords.intakePath} IS NULL`),
                inArray(rmaRecords.status, [...PHYSICAL_RECEIPT_SOURCE_STATUSES, "INSPECTION_IN_PROGRESS"] as any),
                rmaAccountScope
              )
            );
          return ["/receiving", Number(row?.count ?? 0)];
        })()
      );
    }

    // 2. Processing (Disposition) pending action count for eBay staff / Approvers
    if (hasAnyPermission(session, [PERMISSIONS.DISPOSITION_PROPOSE, PERMISSIONS.DISPOSITION_APPROVE])) {
      tasks.push(
        (async (): Promise<[string, number]> => {
          const rmasWithPendingApproval = db
            .select({ rmaId: dispositionApprovals.rmaId })
            .from(dispositionApprovals)
            .where(eq(dispositionApprovals.status, "PENDING"));

          const queueStage = hasPermission(session, PERMISSIONS.DISPOSITION_APPROVE)
            ? undefined
            : notInArray(rmaRecords.id, rmasWithPendingApproval);

          const locFilter = locationScoped
            ? assignedLocations.length > 0
              ? inArray(
                  rmaRecords.id,
                  db
                    .select({ rmaId: physicalReceivingSessions.rmaId })
                    .from(physicalReceivingSessions)
                    .where(inArray(physicalReceivingSessions.receivingLocationId, assignedLocations))
                )
              : sql`1 = 0`
            : undefined;

          const [row] = await db
            .select({ count: sql<number>`count(*)::int` })
            .from(rmaRecords)
            .where(
              and(
                eq(rmaRecords.isArchived, false),
                eq(rmaRecords.status, "AWAITING_DISPOSITION_APPROVAL"),
                or(eq(rmaRecords.intakePath, "WAREHOUSE"), sql`${rmaRecords.intakePath} IS NULL`),
                queueStage,
                rmaAccountScope,
                locFilter
              )
            );
          return ["/disposition", Number(row?.count ?? 0)];
        })()
      );
    }

    // 3. Shipping pending action count aligned with user's role capabilities
    if (
      hasAnyPermission(session, [
        PERMISSIONS.SHIPPING_PICK,
        PERMISSIONS.SHIPPING_PACK,
        PERMISSIONS.SHIPPING_CREATE_LABEL,
        PERMISSIONS.SHIPPING_DISPATCH,
      ])
    ) {
      tasks.push(
        (async (): Promise<[string, number]> => {
          const targetStatuses: string[] = [];
          if (hasAnyPermission(session, [PERMISSIONS.SHIPPING_PICK, PERMISSIONS.SHIPPING_PACK])) {
            targetStatuses.push("PENDING", "PICKING", "PARTIALLY_PICKED");
          }
          if (hasPermission(session, PERMISSIONS.SHIPPING_CREATE_LABEL)) {
            targetStatuses.push("AWAITING_LABEL");
          }
          if (hasPermission(session, PERMISSIONS.SHIPPING_DISPATCH)) {
            targetStatuses.push("PACKED");
          }
          if (targetStatuses.length === 0) return ["/shipping", 0];

          const conditions = [inArray(outboundShipments.status, targetStatuses as any)];

          if (
            hasPermission(session, PERMISSIONS.EBAY_ACCOUNT_VIEW) &&
            !hasPermission(session, PERMISSIONS.RMA_VIEW_ALL_ACCOUNTS)
          ) {
            const assignedAccounts = session.assignedAccountIds ?? [];
            conditions.push(
              assignedAccounts.length > 0
                ? or(
                    inArray(outboundShipments.ebayAccountId, assignedAccounts),
                    isNull(outboundShipments.ebayAccountId),
                    eq(outboundShipments.purpose, "GIFT")
                  )!
                : eq(outboundShipments.purpose, "GIFT")
            );
          }

          if (locationScoped) {
            if (assignedLocations.length === 0) {
              conditions.push(eq(outboundShipments.purpose, "GIFT"));
            } else {
              const outOfScopeReservations = db
                .select({ id: inventoryMovements.id })
                .from(inventoryMovements)
                .where(
                  and(
                    eq(inventoryMovements.sourceReferenceType, "SHIPMENT"),
                    sql`${inventoryMovements.sourceReferenceId} = ${outboundShipments.id}::text`,
                    eq(inventoryMovements.movementType, "SHIPMENT_RESERVATION"),
                    notInArray(inventoryMovements.sourceLocationId, assignedLocations)
                  )
                );
              const outOfScopePicks = db
                .select({ id: shipmentPicks.id })
                .from(shipmentPicks)
                .innerJoin(outboundShipmentItems, eq(shipmentPicks.shipmentItemId, outboundShipmentItems.id))
                .where(
                  and(
                    eq(outboundShipmentItems.shipmentId, outboundShipments.id),
                    notInArray(shipmentPicks.locationId, assignedLocations)
                  )
                );
              const outOfScopeSupplierLocations = db
                .select({ id: outboundShipmentItems.id })
                .from(outboundShipmentItems)
                .innerJoin(dispositionItems, eq(outboundShipmentItems.sourceDispositionItemId, dispositionItems.id))
                .where(
                  and(
                    eq(outboundShipmentItems.shipmentId, outboundShipments.id),
                    eq(outboundShipments.purpose, "SUPPLIER_RETURN"),
                    notInArray(dispositionItems.targetLocationId, assignedLocations)
                  )
                );
              conditions.push(
                notExists(outOfScopeReservations),
                notExists(outOfScopeSupplierLocations),
                notExists(outOfScopePicks)
              );
            }
          }

          const [row] = await db
            .select({ count: sql<number>`count(*)::int` })
            .from(outboundShipments)
            .where(and(...conditions));
          return ["/shipping", Number(row?.count ?? 0)];
        })()
      );
    }

    // 4. Inventory incoming stock shipments awaiting check-in
    if (hasAnyPermission(session, [PERMISSIONS.RECEIVING_CONFIRM, PERMISSIONS.INVENTORY_ADJUST])) {
      tasks.push(
        (async (): Promise<[string, number]> => {
          const [row] = await db
            .select({ count: sql<number>`count(*)::int` })
            .from(inboundStockShipments)
            .where(inArray(inboundStockShipments.status, ["PENDING", "PARTIALLY_RECEIVED"]));
          return ["/inventory", Number(row?.count ?? 0)];
        })()
      );
    }

    // 5. Supplier returns awaiting resolution
    if (hasAnyPermission(session, [PERMISSIONS.RMA_PROCESS, PERMISSIONS.DISPOSITION_APPROVE])) {
      tasks.push(
        (async (): Promise<[string, number]> => {
          const [row] = await db
            .select({ count: sql<number>`count(*)::int` })
            .from(supplierRefunds)
            .where(and(eq(supplierRefunds.status, "PENDING"), buildRefundReadScopeFilter(session)));
          return ["/refunds", Number(row?.count ?? 0)];
        })()
      );
    }

    const entries = await Promise.all(tasks);
    const counts = Object.fromEntries(entries);

    return NextResponse.json(
      { counts },
      {
        headers: {
          "Cache-Control": "private, max-age=10, stale-while-revalidate=20",
        },
      }
    );
  } catch (error) {
    console.error("[GET /api/sidebar/alerts] Error:", error);
    return NextResponse.json({ error: "Couldn't load pending actions." }, { status: 503 });
  }
}
