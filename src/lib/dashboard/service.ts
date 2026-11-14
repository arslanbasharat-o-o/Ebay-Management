import { db } from "@/lib/db";
import {
  rmaRecords,
  inventoryBalances,
  dispositionApprovals,
  dispositionItems,
  outboundShipments,
  ebayAccounts,
  rmaStatusHistory,
} from "@/lib/db/schema";
import { eq, and, or, inArray, notInArray, sql, count, desc, gte, exists, like } from "drizzle-orm";
import type { UserSessionContext } from "@/lib/rbac/permissions";
import { hasPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS, ROLES } from "@/lib/rbac/roles";
import { isLocationScopedOperationalRole } from "@/lib/rbac/scoping";
import { TERMINAL_RMA_STATUSES } from "@/lib/rma/states";

export interface ManagementDashboardMetrics {
  totalActiveRmas: number;
  quarantineUnits: number;
  pendingDispositions: number;
  availableStockUnits: number;
  dispatchedToday: number;
  intakeToday: number;
  accountDistribution: Array<{ accountName: string; count: number }>;
  dispositionSplits: Array<{ channel: string; totalUnits: number }>;
  recentActiveRmas: Array<{
    id: string;
    rmaNumber: string;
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

function isGlobalLocationRole(role: UserSessionContext["role"]): boolean {
  return role === ROLES.SUPER_ADMIN ||
    role === ROLES.OPERATIONS_MANAGER ||
    role === ROLES.INVENTORY_CONTROLLER;
}

function isQueueSupervisor(role: UserSessionContext["role"]): boolean {
  return role === ROLES.SUPER_ADMIN ||
    role === ROLES.OPERATIONS_MANAGER ||
    role === ROLES.VIEWER_AUDITOR;
}

function canViewInspectionQueue(user: UserSessionContext): boolean {
  return hasPermission(user.role, PERMISSIONS.INSPECTION_VIEW) &&
    (user.role === ROLES.INSPECTOR || isQueueSupervisor(user.role));
}

function getShipmentAccountFilter(user: UserSessionContext) {
  if (user.role !== ROLES.EBAY_ACCOUNT_OPERATOR) return undefined;
  const assigned = user.assignedAccountIds || [];
  return assigned.length > 0
    ? inArray(outboundShipments.ebayAccountId, assigned)
    : sql`1 = 0`;
}

function getInventoryLocationFilter(user: UserSessionContext) {
  if (isGlobalLocationRole(user.role)) {
    return undefined;
  }
  if (isLocationScopedOperationalRole(user.role) && user.assignedLocationIds.length === 0) {
    return sql`1 = 0`;
  }
  if (user.assignedLocationIds.length === 0) return undefined;
  return inArray(inventoryBalances.locationId, user.assignedLocationIds);
}

export async function getManagementDashboardMetrics(
  user: UserSessionContext
): Promise<ManagementDashboardMetrics> {
  const isOperator = user.role === ROLES.EBAY_ACCOUNT_OPERATOR;
  const assigned = user.assignedAccountIds || [];
  const accountShipmentFilter = getShipmentAccountFilter(user);
  const inventoryLocationFilter = getInventoryLocationFilter(user);

  let rmaAccountFilter = undefined;
  if (isOperator) {
    if (assigned.length === 0) {
      rmaAccountFilter = sql`1 = 0`;
    } else {
      rmaAccountFilter = inArray(rmaRecords.ebayAccountId, assigned);
    }
  }

  // Active RMAs
  const [activeRmaCount] = await db
    .select({ count: count() })
    .from(rmaRecords)
    .where(
      and(
        notInArray(rmaRecords.status, [...TERMINAL_RMA_STATUSES]),
        rmaAccountFilter
      )
    );

  // Quarantine units in inventory balances
  const [quarantineSum] = await db
    .select({
      units: sql<number>`coalesce(sum(${inventoryBalances.quantityOnHand}), 0)::int`,
    })
    .from(inventoryBalances)
    .where(and(eq(inventoryBalances.state, "QUARANTINE"), inventoryLocationFilter));

  // Pending dispositions
  const [pendingDisp] = await db
    .select({ count: count() })
    .from(rmaRecords)
    .where(
      and(
        eq(rmaRecords.status, "AWAITING_DISPOSITION_APPROVAL"),
        rmaAccountFilter
      )
    );

  // Available stock units
  const [availableSum] = await db
    .select({
      units: sql<number>`coalesce(sum(${inventoryBalances.quantityOnHand}), 0)::int`,
    })
    .from(inventoryBalances)
    .where(and(eq(inventoryBalances.state, "AVAILABLE"), inventoryLocationFilter));

  // Start of today UTC
  const startOfToday = new Date();
  startOfToday.setUTCHours(0, 0, 0, 0);

  // Dispatched today
  const [dispatchedCount] = await db
    .select({ count: count() })
    .from(outboundShipments)
    .where(
      and(
        eq(outboundShipments.status, "DISPATCHED"),
        gte(outboundShipments.dispatchedAt, startOfToday),
        accountShipmentFilter
      )
    );

  // Intake today
  const [intakeCount] = await db
    .select({ count: count() })
    .from(rmaRecords)
    .where(
      and(
        gte(rmaRecords.createdAt, startOfToday),
        rmaAccountFilter
      )
    );

  // Account distribution
  const accountDistribution = await db
    .select({
      accountName: ebayAccounts.accountName,
      count: count(),
    })
    .from(rmaRecords)
    .innerJoin(ebayAccounts, eq(rmaRecords.ebayAccountId, ebayAccounts.id))
    .where(rmaAccountFilter)
    .groupBy(ebayAccounts.accountName)
    .orderBy(desc(count()))
    .limit(10);

  // Disposition channel distribution
  const dispositionSplitsQuery = db
    .select({
      channel: dispositionItems.dispositionChannel,
      totalUnits: sql<number>`coalesce(sum(${dispositionItems.quantity}), 0)::int`,
    })
    .from(dispositionItems);
  const dispositionSplits = isOperator
    ? assigned.length === 0
      ? []
      : await dispositionSplitsQuery
          .innerJoin(dispositionApprovals, eq(dispositionItems.dispositionApprovalId, dispositionApprovals.id))
          .innerJoin(rmaRecords, eq(dispositionApprovals.rmaId, rmaRecords.id))
          .where(inArray(rmaRecords.ebayAccountId, assigned))
          .groupBy(dispositionItems.dispositionChannel)
    : await dispositionSplitsQuery.groupBy(dispositionItems.dispositionChannel);

  // Recent active RMAs
  const recentActiveRmas = await db
    .select({
      id: rmaRecords.id,
      rmaNumber: rmaRecords.rmaNumber,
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
        rmaAccountFilter
      )
    )
    .orderBy(desc(rmaRecords.createdAt))
    .limit(8);

  return {
    totalActiveRmas: Number(activeRmaCount?.count ?? 0),
    quarantineUnits: Number(quarantineSum?.units ?? 0),
    pendingDispositions: hasPermission(user.role, PERMISSIONS.DISPOSITION_VIEW)
      ? Number(pendingDisp?.count ?? 0)
      : 0,
    availableStockUnits: Number(availableSum?.units ?? 0),
    dispatchedToday: hasPermission(user.role, PERMISSIONS.SHIPPING_VIEW)
      ? Number(dispatchedCount?.count ?? 0)
      : 0,
    intakeToday: Number(intakeCount?.count ?? 0),
    accountDistribution: accountDistribution.map((a) => ({
      accountName: a.accountName,
      count: Number(a.count),
    })),
    dispositionSplits: hasPermission(user.role, PERMISSIONS.DISPOSITION_VIEW)
      ? dispositionSplits.map((d) => ({
          channel: d.channel,
          totalUnits: Number(d.totalUnits),
        }))
      : [],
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
        ),
        user.assignedLocationIds.length === 0 ? sql`1 = 0` : undefined
      ))
      .orderBy(desc(rmaRecords.createdAt))
      .limit(10);

    queues.inspector = { readyForInspection };
  }

  return queues;
}
