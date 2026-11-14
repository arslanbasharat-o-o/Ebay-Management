import { db } from "@/lib/db";
import {
  rmaRecords,
  rmaLineItems,
  inventoryBalances,
  serializedUnits,
  dispositionApprovals,
  dispositionItems,
  outboundShipments,
  physicalReceivingSessions,
  physicalReceivingItems,
  inspectionSessions,
  ebayAccounts,
} from "@/lib/db/schema";
import { eq, and, or, inArray, notInArray, sql, count, desc, gte } from "drizzle-orm";
import type { UserSessionContext } from "@/lib/rbac/permissions";
import { ROLES } from "@/lib/rbac/roles";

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
    highValueUnits: any[];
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

export async function getManagementDashboardMetrics(
  user: UserSessionContext
): Promise<ManagementDashboardMetrics> {
  const isOperator = user.role === ROLES.EBAY_ACCOUNT_OPERATOR;
  const assigned = user.assignedAccountIds || [];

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
    .where(eq(inventoryBalances.state, "QUARANTINE"));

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
    .where(eq(inventoryBalances.state, "AVAILABLE"));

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
        gte(outboundShipments.dispatchedAt, startOfToday)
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
  const dispositionSplits = await db
    .select({
      channel: dispositionItems.dispositionChannel,
      totalUnits: sql<number>`coalesce(sum(${dispositionItems.quantity}), 0)::int`,
    })
    .from(dispositionItems)
    .groupBy(dispositionItems.dispositionChannel);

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
    pendingDispositions: Number(pendingDisp?.count ?? 0),
    availableStockUnits: Number(availableSum?.units ?? 0),
    dispatchedToday: Number(dispatchedCount?.count ?? 0),
    intakeToday: Number(intakeCount?.count ?? 0),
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
  const isOperator = user.role === ROLES.EBAY_ACCOUNT_OPERATOR;
  const assigned = user.assignedAccountIds || [];

  let rmaFilter = undefined;
  if (isOperator) {
    if (assigned.length === 0) {
      rmaFilter = sql`1 = 0`;
    } else {
      rmaFilter = inArray(rmaRecords.ebayAccountId, assigned);
    }
  }

  // 1. eBay Operator Queues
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

  // 2. Receiving Operator Queues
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
        inArray(rmaRecords.status, ["IN_TRANSIT", "DELIVERED_AWAITING_PHYSICAL_RECEIPT"])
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
      .where(eq(rmaRecords.status, "RECEIVED"))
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
      .where(notInArray(physicalReceivingItems.discrepancyType, ["NONE"]))
      .orderBy(desc(physicalReceivingItems.createdAt))
      .limit(10),
  ]);

  // 3. Inspector Queues
  const [readyForInspection, highValueUnits] = await Promise.all([
    db
      .select({
        id: rmaRecords.id,
        rmaNumber: rmaRecords.rmaNumber,
        accountName: ebayAccounts.accountName,
        status: rmaRecords.status,
        createdAt: rmaRecords.createdAt,
      })
      .from(rmaRecords)
      .leftJoin(ebayAccounts, eq(rmaRecords.ebayAccountId, ebayAccounts.id))
      .where(inArray(rmaRecords.status, ["RECEIVED", "INSPECTION_IN_PROGRESS"]))
      .orderBy(desc(rmaRecords.createdAt))
      .limit(10),
    db
      .select({
        id: rmaLineItems.id,
        rmaId: rmaLineItems.rmaId,
        sku: rmaLineItems.sku,
        title: rmaLineItems.title,
        category: rmaLineItems.category,
        expectedQuantity: rmaLineItems.expectedQuantity,
        rmaNumber: rmaRecords.rmaNumber,
      })
      .from(rmaLineItems)
      .innerJoin(rmaRecords, eq(rmaLineItems.rmaId, rmaRecords.id))
      .where(
        inArray(rmaLineItems.category, ["COMPLETE_DEVICE", "LCD_ASSEMBLY"])
      )
      .limit(10),
  ]);

  // 4. Inventory Controller Queues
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
      .where(
        and(
          eq(dispositionItems.dispositionChannel, "RESTOCK"),
          eq(dispositionItems.isExecuted, false)
        )
      )
      .limit(10),
    db
      .select({
        id: serializedUnits.id,
        sku: serializedUnits.sku,
        serialNumber: serializedUnits.serialNumber,
        currentState: serializedUnits.currentState,
      })
      .from(serializedUnits)
      .where(eq(serializedUnits.currentState, "RESERVED_FOR_LISTING"))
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
      .where(eq(dispositionItems.dispositionChannel, "SCRAP"))
      .limit(10),
  ]);

  // 5. Shipping Operator Queues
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
      .where(inArray(outboundShipments.status, ["PENDING", "DRAFT"]))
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
      .where(inArray(outboundShipments.status, ["PICKING", "PARTIALLY_PICKED"]))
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
      .where(eq(outboundShipments.status, "PACKED"))
      .limit(10),
  ]);

  return {
    ebayOperator: {
      draftRmas,
      inTransitRmas,
      completedRmas,
    },
    receiving: {
      expectedInbound,
      unprocessedDock,
      discrepantPackages,
    },
    inspector: {
      readyForInspection,
      highValueUnits,
    },
    inventoryController: {
      approvedRestock,
      relistReserved,
      scrapPending,
    },
    shippingOperator: {
      openShipments,
      activePicks,
      readyForDispatch,
    },
  };
}
