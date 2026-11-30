import { buildRefundReadScopeFilter } from "@/lib/refunds/scoping";
import { db } from "@/lib/db";
import {
  rmaRecords,
  inventoryBalances,
  dispositionApprovals,
  dispositionItems,
  outboundShipments,
  outboundShipmentItems,
  shipmentPicks,
  physicalReceivingSessions,
  ebayAccounts,
  rmaStatusHistory,
  supplierRefunds,
} from "@/lib/db/schema";
import { eq, and, or, inArray, notInArray, sql, count, desc, gte, exists, like } from "drizzle-orm";
import type { UserSessionContext } from "@/lib/rbac/permissions";
import { hasPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { buildRmaReadScopeFilter, isLocationScopedOperationalUser } from "@/lib/rbac/scoping";
import { TERMINAL_RMA_STATUSES } from "@/lib/rma/states";

export interface SupplierReturnsSummary {
  totalPending: number;
  pendingCount: number;
  approvedCount: number;
  rejectedCount: number;
  totalExpectedCents: number;
  totalRefundedCents: number;
  recent: Array<{
    id: string;
    orderId: string;
    vendorName: string;
    status: string;
    expectedRefundCents: number;
    actualRefundCents?: number | null;
    createdAt: Date | string;
  }>;
}

export interface ManagementDashboardMetrics {
  totalActiveRmas: number;
  quarantineUnits: number;
  pendingDispositions: number;
  availableStockUnits: number;
  dispatchedToday: number;
  intakeToday: number;
  completedToday?: number;
  supplierReturnsSummary?: SupplierReturnsSummary;
  accountDistribution: Array<{ accountName: string; count: number }>;
  dispositionSplits: Array<{ channel: string; totalUnits: number }>;
  recentActiveRmas: Array<{
    id: string;
    rmaNumber: string;
    orderId?: string | null;
    accountName: string | null;
    buyerUsername: string;
    status: string;
    createdAt: Date | string;
  }>;
}

export interface WorkQueuesData {
  inspector?: {
    readyForInspection: any[];
  };
}

function canViewInspectionQueue(user: UserSessionContext): boolean {
  return hasPermission(user, PERMISSIONS.INSPECTION_VIEW) && hasPermission(user, PERMISSIONS.RMA_VIEW);
}

function getShipmentAccountFilter(user: UserSessionContext) {
  if (!hasPermission(user, PERMISSIONS.EBAY_ACCOUNT_VIEW) || hasPermission(user, PERMISSIONS.RMA_VIEW_ALL_ACCOUNTS)) return undefined;
  const assigned = user.assignedAccountIds || [];
  return assigned.length > 0
    ? inArray(outboundShipments.ebayAccountId, assigned)
    : sql`1 = 0`;
}

function getInventoryLocationFilter(user: UserSessionContext) {
  if (hasPermission(user, PERMISSIONS.LOCATION_MANAGE)) {
    return undefined;
  }
  if (isLocationScopedOperationalUser(user) && user.assignedLocationIds.length === 0) {
    return sql`1 = 0`;
  }
  if (user.assignedLocationIds.length === 0) return undefined;
  return inArray(inventoryBalances.locationId, user.assignedLocationIds);
}

function getShipmentLocationFilter(user: UserSessionContext) {
  if (!isLocationScopedOperationalUser(user)) return undefined;
  if (user.assignedLocationIds.length === 0) return sql`1 = 0`;
  return exists(
    db
      .select({ id: shipmentPicks.id })
      .from(shipmentPicks)
      .innerJoin(outboundShipmentItems, eq(shipmentPicks.shipmentItemId, outboundShipmentItems.id))
      .where(and(
        eq(outboundShipmentItems.shipmentId, outboundShipments.id),
        inArray(shipmentPicks.locationId, user.assignedLocationIds)
      ))
  );
}

export async function getManagementDashboardMetrics(
  user: UserSessionContext
): Promise<ManagementDashboardMetrics> {
  const canViewRmas = hasPermission(user, PERMISSIONS.RMA_VIEW);
  const canViewInventory = hasPermission(user, PERMISSIONS.INVENTORY_VIEW);
  const canViewDispositions = hasPermission(user, PERMISSIONS.DISPOSITION_VIEW);
  const canViewShipping = hasPermission(user, PERMISSIONS.SHIPPING_VIEW);
  const isOperator = hasPermission(user, PERMISSIONS.EBAY_ACCOUNT_VIEW) && !hasPermission(user, PERMISSIONS.RMA_VIEW_ALL_ACCOUNTS);
  const assigned = user.assignedAccountIds || [];
  const accountShipmentFilter = getShipmentAccountFilter(user);
  const shipmentLocationFilter = getShipmentLocationFilter(user);
  const inventoryLocationFilter = getInventoryLocationFilter(user);
  const rmaAccountFilter = buildRmaReadScopeFilter(user, rmaRecords.ebayAccountId);
  const dispositionRmaLocationFilter = isLocationScopedOperationalUser(user)
    ? user.assignedLocationIds.length > 0
      ? exists(db.select({ id: physicalReceivingSessions.id }).from(physicalReceivingSessions)
          .where(and(
            eq(physicalReceivingSessions.rmaId, rmaRecords.id),
            inArray(physicalReceivingSessions.receivingLocationId, user.assignedLocationIds)
          )))
      : sql`1 = 0`
    : undefined;

  // Active RMAs
  const [activeRmaCount] = canViewRmas ? await db
    .select({ count: count() })
    .from(rmaRecords)
    .where(
      and(
        notInArray(rmaRecords.status, [...TERMINAL_RMA_STATUSES]),
        eq(rmaRecords.isArchived, false),
        rmaAccountFilter
      )
    ) : [undefined];

  // Quarantine units in inventory balances
  const [quarantineSum] = canViewInventory ? await db
    .select({
      units: sql<number>`coalesce(sum(${inventoryBalances.quantityOnHand}), 0)::int`,
    })
    .from(inventoryBalances)
    .where(and(eq(inventoryBalances.state, "QUARANTINE"), inventoryLocationFilter)) : [undefined];

  // Pending dispositions
  const [pendingDisp] = canViewDispositions ? await db
    .select({ count: count() })
    .from(rmaRecords)
    .where(
      and(
        eq(rmaRecords.status, "AWAITING_DISPOSITION_APPROVAL"),
        eq(rmaRecords.isArchived, false),
        rmaAccountFilter,
        dispositionRmaLocationFilter
      )
    ) : [undefined];

  // Available stock units (including units relisted and active on eBay)
  const [availableSum] = canViewInventory ? await db
    .select({
      units: sql<number>`coalesce(sum(${inventoryBalances.quantityOnHand}), 0)::int`,
    })
    .from(inventoryBalances)
    .where(and(
      inArray(inventoryBalances.state, ["AVAILABLE", "RESERVED_FOR_LISTING"]),
      inventoryLocationFilter
    )) : [undefined];

  // Start of today UTC
  const startOfToday = new Date();
  startOfToday.setUTCHours(0, 0, 0, 0);

  // Dispatched today
  const [dispatchedCount] = canViewShipping ? await db
    .select({ count: count() })
    .from(outboundShipments)
    .where(
      and(
        inArray(outboundShipments.status, ["DISPATCHED", "DELIVERED"]),
        gte(outboundShipments.dispatchedAt, startOfToday),
        accountShipmentFilter,
        shipmentLocationFilter
      )
    ) : [undefined];

  // Intake today
  const [intakeCount] = canViewRmas ? await db
    .select({ count: count() })
    .from(rmaRecords)
    .where(
      and(
        gte(rmaRecords.createdAt, startOfToday),
        rmaAccountFilter
      )
    ) : [undefined];

  // Completed today
  const [completedTodayCount] = canViewRmas ? await db
    .select({ count: count() })
    .from(rmaRecords)
    .where(
      and(
        eq(rmaRecords.status, "COMPLETED"),
        gte(rmaRecords.updatedAt, startOfToday),
        rmaAccountFilter
      )
    ) : [undefined];

  // Account distribution
  const accountDistribution = canViewRmas ? await db
    .select({
      accountName: ebayAccounts.accountName,
      count: count(),
    })
    .from(rmaRecords)
    .innerJoin(ebayAccounts, eq(rmaRecords.ebayAccountId, ebayAccounts.id))
      .where(and(eq(rmaRecords.isArchived, false), rmaAccountFilter))
    .groupBy(ebayAccounts.accountName)
    .orderBy(desc(count()))
    .limit(10) : [];

  // Disposition channel distribution
  const dispositionSplitsQuery = db
    .select({
      channel: dispositionItems.dispositionChannel,
      totalUnits: sql<number>`coalesce(sum(${dispositionItems.quantity}), 0)::int`,
    })
    .from(dispositionItems);
  const dispositionLocationFilter = isLocationScopedOperationalUser(user)
    ? user.assignedLocationIds.length > 0
      ? inArray(dispositionItems.targetLocationId, user.assignedLocationIds)
      : sql`1 = 0`
    : undefined;
  const dispositionSplits = !canViewDispositions
    ? []
    : isOperator
    ? assigned.length === 0
      ? []
      : await dispositionSplitsQuery
          .innerJoin(dispositionApprovals, eq(dispositionItems.dispositionApprovalId, dispositionApprovals.id))
          .innerJoin(rmaRecords, eq(dispositionApprovals.rmaId, rmaRecords.id))
        .where(and(eq(rmaRecords.isArchived, false), inArray(rmaRecords.ebayAccountId, assigned), dispositionLocationFilter))
          .groupBy(dispositionItems.dispositionChannel)
    : await dispositionSplitsQuery
        .innerJoin(dispositionApprovals, eq(dispositionItems.dispositionApprovalId, dispositionApprovals.id))
        .innerJoin(rmaRecords, eq(dispositionApprovals.rmaId, rmaRecords.id))
        .where(and(eq(rmaRecords.isArchived, false), dispositionLocationFilter))
        .groupBy(dispositionItems.dispositionChannel);

  // Recent active RMAs
  const recentActiveRmas = canViewRmas ? await db
    .select({
      id: rmaRecords.id,
      rmaNumber: rmaRecords.rmaNumber,
      orderId: rmaRecords.orderId,
      accountName: ebayAccounts.accountName,
      buyerUsername: rmaRecords.buyerUsername,
      status: rmaRecords.status,
      createdAt: rmaRecords.createdAt,
    })
    .from(rmaRecords)
    .leftJoin(ebayAccounts, eq(rmaRecords.ebayAccountId, ebayAccounts.id))
    .where(
      and(
        notInArray(rmaRecords.status, [...TERMINAL_RMA_STATUSES]),
        eq(rmaRecords.isArchived, false),
        rmaAccountFilter
      )
    )
    .orderBy(desc(rmaRecords.createdAt))
    .limit(8) : [];

  // Supplier returns and refund metrics
  let supplierReturnsSummary: SupplierReturnsSummary | undefined = undefined;
  if (canViewRmas) {
    const refundAccountFilter = buildRefundReadScopeFilter(user);

    const [pendingCountRes] = await db
      .select({ count: count() })
      .from(supplierRefunds)
      .where(and(eq(supplierRefunds.status, "PENDING"), refundAccountFilter));

    const [approvedCountRes] = await db
      .select({
        count: count(),
        refundedCents: sql<number>`coalesce(sum(${supplierRefunds.actualRefundCents}), 0)::bigint`.mapWith(Number),
      })
      .from(supplierRefunds)
      .where(
        and(
          or(
            eq(supplierRefunds.status, "APPROVED_FULL"),
            eq(supplierRefunds.status, "APPROVED_PARTIAL"),
            eq(supplierRefunds.status, "REPLACEMENT")
          ),
          refundAccountFilter
        )
      );

    const [rejectedCountRes] = await db
      .select({ count: count() })
      .from(supplierRefunds)
      .where(and(eq(supplierRefunds.status, "REJECTED"), refundAccountFilter));

    const [totalExpectedRes] = await db
      .select({
        expectedCents: sql<number>`coalesce(sum(${supplierRefunds.expectedRefundCents}), 0)::bigint`.mapWith(Number),
      })
      .from(supplierRefunds)
      .where(and(refundAccountFilter));

    const recentSupplierRefunds = await db
      .select({
        id: supplierRefunds.id,
        orderId: supplierRefunds.orderId,
        vendorName: supplierRefunds.vendorName,
        status: supplierRefunds.status,
        expectedRefundCents: supplierRefunds.expectedRefundCents,
        actualRefundCents: supplierRefunds.actualRefundCents,
        createdAt: supplierRefunds.createdAt,
      })
      .from(supplierRefunds)
      .where(and(refundAccountFilter))
      .orderBy(desc(supplierRefunds.createdAt))
      .limit(5);

    const pendingCount = Number(pendingCountRes?.count ?? 0);
    const approvedCount = Number(approvedCountRes?.count ?? 0);
    const rejectedCount = Number(rejectedCountRes?.count ?? 0);

    supplierReturnsSummary = {
      totalPending: pendingCount,
      pendingCount,
      approvedCount,
      rejectedCount,
      totalExpectedCents: Number(totalExpectedRes?.expectedCents ?? 0),
      totalRefundedCents: Number(approvedCountRes?.refundedCents ?? 0),
      recent: recentSupplierRefunds,
    };
  }

  return {
    totalActiveRmas: Number(activeRmaCount?.count ?? 0),
    quarantineUnits: Number(quarantineSum?.units ?? 0),
    pendingDispositions: Number(pendingDisp?.count ?? 0),
    availableStockUnits: Number(availableSum?.units ?? 0),
    dispatchedToday: Number(dispatchedCount?.count ?? 0),
    intakeToday: Number(intakeCount?.count ?? 0),
    completedToday: Number(completedTodayCount?.count ?? 0),
    supplierReturnsSummary,
    accountDistribution: accountDistribution.map((a) => ({
      accountName: a.accountName,
      count: Number(a.count),
    })),
    dispositionSplits: dispositionSplits.map((d) => ({
      channel: d.channel,
      totalUnits: Number(d.totalUnits),
    })),
    recentActiveRmas,
  };
}

export async function getRoleWorkQueues(user: UserSessionContext): Promise<WorkQueuesData> {
  const queues: WorkQueuesData = {};

  // Inspection queue displayed on the dashboard overview.
  if (canViewInspectionQueue(user)) {
    const readyForInspection = await db
      .select({
        id: rmaRecords.id,
        rmaNumber: rmaRecords.rmaNumber,
        accountName: ebayAccounts.accountName,
        status: rmaRecords.status,
        createdAt: rmaRecords.createdAt,
      })
      .from(rmaRecords)
      .leftJoin(ebayAccounts, eq(rmaRecords.ebayAccountId, ebayAccounts.id))
      .where(and(
        or(
          inArray(rmaRecords.status, [
            "ACCEPTED",
            "AWAITING_SHIPMENT",
            "IN_TRANSIT",
            "DELIVERED_AWAITING_PHYSICAL_RECEIPT",
            "RECEIVED",
          ]),
          and(
            eq(rmaRecords.status, "INSPECTION_IN_PROGRESS"),
            exists(
              db
                .select({ id: rmaStatusHistory.id })
                .from(rmaStatusHistory)
                .where(and(
                  eq(rmaStatusHistory.rmaId, rmaRecords.id),
                  eq(rmaStatusHistory.oldStatus, "RECEIVED"),
                  eq(rmaStatusHistory.newStatus, "INSPECTION_IN_PROGRESS"),
                  or(
                    sql`${rmaStatusHistory.metadata}->>'receivingClosed' = 'true'`,
                    like(rmaStatusHistory.reason, "Receiving closed:%")
                  )
                ))
            )
          )
        ),
        or(eq(rmaRecords.intakePath, "WAREHOUSE"), sql`${rmaRecords.intakePath} IS NULL`),
        eq(rmaRecords.isArchived, false),
        isLocationScopedOperationalUser(user)
          ? user.assignedLocationIds.length === 0
            ? sql`1 = 0`
            : exists(
                db
                  .select({ id: physicalReceivingSessions.id })
                  .from(physicalReceivingSessions)
                  .where(and(
                    eq(physicalReceivingSessions.rmaId, rmaRecords.id),
                    inArray(physicalReceivingSessions.receivingLocationId, user.assignedLocationIds)
                  ))
              )
          : undefined,
        buildRmaReadScopeFilter(user, rmaRecords.ebayAccountId)
      ))
      .orderBy(desc(rmaRecords.createdAt))
      .limit(10);

    queues.inspector = { readyForInspection };
  }

  return queues;
}
