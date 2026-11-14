import { db } from "@/lib/db";
import {
  rmaRecords,
  rmaLineItems,
  inventoryBalances,
  serializedUnits,
  dispositionApprovals,
  dispositionItems,
  outboundShipments,
  outboundShipmentItems,
  shipmentPicks,
  physicalReceivingSessions,
  physicalReceivingItems,
  inventoryMovements,
  ebayAccounts,
  rmaStatusHistory,
} from "@/lib/db/schema";
import { eq, and, or, inArray, notInArray, sql, count, desc, gte, exists, notExists, like } from "drizzle-orm";
import type { UserSessionContext } from "@/lib/rbac/permissions";
import { hasPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS, ROLES } from "@/lib/rbac/roles";
import { isLocationScopedOperationalRole } from "@/lib/rbac/scoping";
import { PHYSICAL_RECEIPT_SOURCE_STATUSES } from "@/lib/receiving/states";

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
  ebayOperator?: {
    draftRmas: any[];
    inTransitRmas: any[];
    completedRmas: any[];
  };
  receiving?: {
    expectedInbound: any[];
    unprocessedDock: any[];
    discrepantPackages: any[];
  };
  inspector?: {
    readyForInspection: any[];
  };
  inventoryController?: {
    approvedRestock: any[];
    relistReserved: any[];
    scrapPending: any[];
  };
  shippingOperator?: {
    openShipments: any[];
    activePicks: any[];
    readyForDispatch: any[];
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

function canViewRoleQueue(
  user: UserSessionContext,
  queueRole: UserSessionContext["role"],
  permission: (typeof PERMISSIONS)[keyof typeof PERMISSIONS]
): boolean {
  return hasPermission(user.role, permission) &&
    (user.role === queueRole || isQueueSupervisor(user.role));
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

function getShipmentLocationConditions(user: UserSessionContext) {
  if (user.role !== ROLES.SHIPPING_OPERATOR) return [];
  const assigned = user.assignedLocationIds;
  if (assigned.length === 0) return [sql`1 = 0`];

  const reservationRows = db
    .select({ id: inventoryMovements.id })
    .from(inventoryMovements)
    .where(and(
      eq(inventoryMovements.sourceReferenceType, "SHIPMENT"),
      eq(inventoryMovements.sourceReferenceId, outboundShipments.id),
      eq(inventoryMovements.movementType, "SHIPMENT_RESERVATION")
    ));
  const outOfScopeReservationRows = db
    .select({ id: inventoryMovements.id })
    .from(inventoryMovements)
    .where(and(
      eq(inventoryMovements.sourceReferenceType, "SHIPMENT"),
      eq(inventoryMovements.sourceReferenceId, outboundShipments.id),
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

  return [exists(reservationRows), notExists(outOfScopeReservationRows), notExists(outOfScopePicks)];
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
        notInArray(rmaRecords.status, ["COMPLETED", "CANCELLED"]),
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
        notInArray(rmaRecords.status, ["COMPLETED", "CANCELLED"]),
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
  const isOperator = user.role === ROLES.EBAY_ACCOUNT_OPERATOR;
  const assigned = user.assignedAccountIds || [];
  const accountShipmentFilter = getShipmentAccountFilter(user);

  let rmaFilter = undefined;
  if (isOperator) {
    if (assigned.length === 0) {
      rmaFilter = sql`1 = 0`;
    } else {
      rmaFilter = inArray(rmaRecords.ebayAccountId, assigned);
    }
  }

  const queues: WorkQueuesData = {};

  // RMA queues are visible to roles that can view RMAs. eBay operators stay
  // restricted to their assigned accounts by rmaFilter.
  if (canViewRoleQueue(user, ROLES.EBAY_ACCOUNT_OPERATOR, PERMISSIONS.RMA_VIEW)) {
  const [draftRmas, inTransitRmas, completedRmas] = await Promise.all([
    db
      .select({
        id: rmaRecords.id,
        rmaNumber: rmaRecords.rmaNumber,
        accountName: ebayAccounts.accountName,
        buyerUsername: rmaRecords.buyerUsername,
        reasonCategory: rmaRecords.reasonCategory,
        createdAt: rmaRecords.createdAt,
      })
      .from(rmaRecords)
      .leftJoin(ebayAccounts, eq(rmaRecords.ebayAccountId, ebayAccounts.id))
      .where(and(eq(rmaRecords.status, "DRAFT"), rmaFilter))
      .orderBy(desc(rmaRecords.createdAt))
      .limit(10),
    db
      .select({
        id: rmaRecords.id,
        rmaNumber: rmaRecords.rmaNumber,
        accountName: ebayAccounts.accountName,
        trackingNumber: rmaRecords.trackingNumber,
        carrier: rmaRecords.carrier,
        status: rmaRecords.status,
        createdAt: rmaRecords.createdAt,
      })
      .from(rmaRecords)
      .leftJoin(ebayAccounts, eq(rmaRecords.ebayAccountId, ebayAccounts.id))
      .where(
        and(
          inArray(rmaRecords.status, ["IN_TRANSIT", "AWAITING_SHIPMENT", "DELIVERED_AWAITING_PHYSICAL_RECEIPT"]),
          rmaFilter
        )
      )
      .orderBy(desc(rmaRecords.createdAt))
      .limit(10),
    db
      .select({
        id: rmaRecords.id,
        rmaNumber: rmaRecords.rmaNumber,
        accountName: ebayAccounts.accountName,
        buyerUsername: rmaRecords.buyerUsername,
        updatedAt: rmaRecords.updatedAt,
      })
      .from(rmaRecords)
      .leftJoin(ebayAccounts, eq(rmaRecords.ebayAccountId, ebayAccounts.id))
      .where(and(eq(rmaRecords.status, "COMPLETED"), rmaFilter))
      .orderBy(desc(rmaRecords.updatedAt))
      .limit(10),
  ]);

  queues.ebayOperator = { draftRmas, inTransitRmas, completedRmas };
  }

  // 2. Receiving Operator Queues
  if (canViewRoleQueue(user, ROLES.RECEIVING_OPERATOR, PERMISSIONS.RECEIVING_VIEW)) {
  const receivingLocationFilter = user.assignedLocationIds.length > 0
    ? undefined
    : sql`1 = 0`;
  const assignedReceivingSessions = user.assignedLocationIds.length > 0
    ? exists(db
        .select({ id: physicalReceivingSessions.id })
        .from(physicalReceivingSessions)
        .where(and(
          eq(physicalReceivingSessions.rmaId, rmaRecords.id),
          inArray(physicalReceivingSessions.receivingLocationId, user.assignedLocationIds)
        )))
    : sql`1 = 0`;
  const [expectedInbound, unprocessedDock, discrepantPackages] = await Promise.all([
    db
      .select({
        id: rmaRecords.id,
        rmaNumber: rmaRecords.rmaNumber,
        accountName: ebayAccounts.accountName,
        carrier: rmaRecords.carrier,
        trackingNumber: rmaRecords.trackingNumber,
        status: rmaRecords.status,
      })
      .from(rmaRecords)
      .leftJoin(ebayAccounts, eq(rmaRecords.ebayAccountId, ebayAccounts.id))
      .where(
        and(
          inArray(rmaRecords.status, [...PHYSICAL_RECEIPT_SOURCE_STATUSES]),
          receivingLocationFilter
        )
      )
      .limit(10),
    db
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
      .where(and(eq(rmaRecords.status, "RECEIVED"), assignedReceivingSessions))
      .limit(10),
    db
      .select({
        id: physicalReceivingItems.id,
        sessionId: physicalReceivingItems.receivingSessionId,
        sku: rmaLineItems.sku,
        expectedQuantity: physicalReceivingItems.quantityExpected,
        receivedQuantity: physicalReceivingItems.quantityReceived,
        discrepancyType: physicalReceivingItems.discrepancyType,
        notes: physicalReceivingItems.conditionNotes,
        createdAt: physicalReceivingItems.createdAt,
      })
      .from(physicalReceivingItems)
      .innerJoin(rmaLineItems, eq(physicalReceivingItems.rmaLineItemId, rmaLineItems.id))
      .innerJoin(physicalReceivingSessions, eq(physicalReceivingItems.receivingSessionId, physicalReceivingSessions.id))
      .where(and(
        notInArray(physicalReceivingItems.discrepancyType, ["NONE"]),
        user.assignedLocationIds.length > 0 && !isGlobalLocationRole(user.role)
          ? inArray(physicalReceivingSessions.receivingLocationId, user.assignedLocationIds)
          : isLocationScopedOperationalRole(user.role)
            ? sql`1 = 0`
            : undefined
      ))
      .orderBy(desc(physicalReceivingItems.createdAt))
      .limit(10),
  ]);

  queues.receiving = { expectedInbound, unprocessedDock, discrepantPackages };
  }

  // 3. Inspector Queues
  if (canViewRoleQueue(user, ROLES.INSPECTOR, PERMISSIONS.INSPECTION_VIEW)) {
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

  // 4. Inventory Controller Queues
  if (canViewRoleQueue(user, ROLES.INVENTORY_CONTROLLER, PERMISSIONS.INVENTORY_VIEW)) {
  const [approvedRestock, relistReserved, scrapPending] = await Promise.all([
    db
      .select({
        id: dispositionItems.id,
        approvalId: dispositionItems.dispositionApprovalId,
        quantity: dispositionItems.quantity,
        conditionGrade: dispositionItems.conditionGrade,
        createdAt: dispositionItems.createdAt,
      })
      .from(dispositionItems)
      .innerJoin(dispositionApprovals, eq(dispositionItems.dispositionApprovalId, dispositionApprovals.id))
      .where(and(
          eq(dispositionItems.dispositionChannel, "RESTOCK"),
          eq(dispositionItems.isExecuted, false),
          eq(dispositionApprovals.status, "APPROVED"),
          user.assignedLocationIds.length > 0 && !isGlobalLocationRole(user.role)
            ? inArray(dispositionItems.targetLocationId, user.assignedLocationIds)
            : undefined
        ))
      .limit(10),
    db
      .select({
        id: serializedUnits.id,
        sku: serializedUnits.sku,
        serialNumber: serializedUnits.serialNumber,
        currentState: serializedUnits.currentState,
      })
      .from(serializedUnits)
      .innerJoin(rmaLineItems, eq(serializedUnits.rmaLineItemId, rmaLineItems.id))
      .innerJoin(rmaRecords, eq(rmaLineItems.rmaId, rmaRecords.id))
      .where(and(
        eq(serializedUnits.currentState, "RESERVED_FOR_LISTING"),
        rmaFilter,
        user.assignedLocationIds.length > 0 && !isGlobalLocationRole(user.role)
          ? inArray(serializedUnits.currentLocationId, user.assignedLocationIds)
          : undefined
      ))
      .limit(10),
    db
      .select({
        id: dispositionItems.id,
        approvalId: dispositionItems.dispositionApprovalId,
        quantity: dispositionItems.quantity,
        scrapReason: dispositionItems.scrapReason,
        createdAt: dispositionItems.createdAt,
      })
      .from(dispositionItems)
      .innerJoin(dispositionApprovals, eq(dispositionItems.dispositionApprovalId, dispositionApprovals.id))
      .where(and(
        eq(dispositionItems.dispositionChannel, "SCRAP"),
        eq(dispositionApprovals.status, "APPROVED"),
        eq(dispositionItems.isExecuted, true),
        user.assignedLocationIds.length > 0 && !isGlobalLocationRole(user.role)
          ? inArray(dispositionItems.targetLocationId, user.assignedLocationIds)
          : undefined
      ))
      .limit(10),
  ]);

  queues.inventoryController = { approvedRestock, relistReserved, scrapPending };
  }

  // 5. Shipping Operator Queues
  if (canViewRoleQueue(user, ROLES.SHIPPING_OPERATOR, PERMISSIONS.SHIPPING_VIEW)) {
  const shipmentLocationConditions = getShipmentLocationConditions(user);
  const [openShipments, activePicks, readyForDispatch] = await Promise.all([
    db
      .select({
        id: outboundShipments.id,
        shipmentNumber: outboundShipments.shipmentNumber,
        customerName: outboundShipments.customerName,
        carrier: outboundShipments.carrier,
        status: outboundShipments.status,
        createdAt: outboundShipments.createdAt,
      })
      .from(outboundShipments)
      .where(and(inArray(outboundShipments.status, ["PENDING", "DRAFT"]), accountShipmentFilter, ...shipmentLocationConditions))
      .orderBy(desc(outboundShipments.createdAt))
      .limit(10),
    db
      .select({
        id: outboundShipments.id,
        shipmentNumber: outboundShipments.shipmentNumber,
        customerName: outboundShipments.customerName,
        status: outboundShipments.status,
      })
      .from(outboundShipments)
      .where(and(inArray(outboundShipments.status, ["PICKING", "PARTIALLY_PICKED"]), accountShipmentFilter, ...shipmentLocationConditions))
      .limit(10),
    db
      .select({
        id: outboundShipments.id,
        shipmentNumber: outboundShipments.shipmentNumber,
        customerName: outboundShipments.customerName,
        carrier: outboundShipments.carrier,
        trackingNumber: outboundShipments.trackingNumber,
        status: outboundShipments.status,
      })
      .from(outboundShipments)
      .where(and(eq(outboundShipments.status, "PACKED"), accountShipmentFilter, ...shipmentLocationConditions))
      .limit(10),
  ]);

  queues.shippingOperator = { openShipments, activePicks, readyForDispatch };
  }

  return queues;
}
