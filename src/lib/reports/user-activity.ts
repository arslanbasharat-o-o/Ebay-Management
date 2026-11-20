import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  ebayAccounts,
  inspectionSessions,
  outboundShipments,
  physicalReceivingSessions,
  rmaRecords,
  userEbayAccountAssignments,
  users,
} from "@/lib/db/schema";
import type { UserSessionContext } from "@/lib/rbac/permissions";

export interface UserActivityRecord {
  userId: string;
  name: string;
  email: string;
  role: string;
  status: string;
  assignedAccountsCount: number;
  assignedAccountNames: string[];
  rmaIntakeCount: number;
  receivingCount: number;
  inspectionsCount: number;
  shipmentsCount: number;
  totalWorkloadCount: number;
  lastActiveAt: string | null;
}

export interface UserActivitySummary {
  totalTeamMembers: number;
  activeMembers: number;
  totalRMAsHandled: number;
  totalInspections: number;
  totalShipments: number;
  totalWorkloadActions: number;
}

export interface UserActivityFilters {
  search?: string;
  role?: string;
  accountId?: string;
}

export async function getUserActivityReport(
  filters: UserActivityFilters = {},
  session?: UserSessionContext | null
): Promise<{ users: UserActivityRecord[]; summary: UserActivitySummary }> {
  // 1. Fetch all active or all users
  const userList = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      role: users.role,
      status: users.status,
    })
    .from(users)
    .where(filters.role && filters.role !== "ALL" ? eq(users.role, filters.role) : undefined)
    .orderBy(users.name);

  if (userList.length === 0) {
    return {
      users: [],
      summary: {
        totalTeamMembers: 0,
        activeMembers: 0,
        totalRMAsHandled: 0,
        totalInspections: 0,
        totalShipments: 0,
        totalWorkloadActions: 0,
      },
    };
  }

  const userIds = userList.map((u) => u.id);

  // 2. Fetch assigned eBay accounts per user
  const assignments = await db
    .select({
      userId: userEbayAccountAssignments.userId,
      accountId: ebayAccounts.id,
      accountName: ebayAccounts.accountName,
      accountCode: ebayAccounts.accountCode,
    })
    .from(userEbayAccountAssignments)
    .innerJoin(ebayAccounts, eq(userEbayAccountAssignments.ebayAccountId, ebayAccounts.id))
    .where(inArray(userEbayAccountAssignments.userId, userIds));

  const userAccountsMap = new Map<string, string[]>();
  for (const a of assignments) {
    const list = userAccountsMap.get(a.userId) || [];
    list.push(a.accountName);
    userAccountsMap.set(a.userId, list);
  }

  // 3. Workload metrics: RMAs created
  const rmaCounts = await db
    .select({
      userId: rmaRecords.createdBy,
      count: sql<number>`count(*)::int`,
      lastActive: sql<Date>`max(${rmaRecords.createdAt})`,
    })
    .from(rmaRecords)
    .where(inArray(rmaRecords.createdBy, userIds))
    .groupBy(rmaRecords.createdBy);

  const rmaMap = new Map(rmaCounts.map((r) => [r.userId, { count: r.count, last: r.lastActive ? new Date(r.lastActive) : null }]));

  // 4. Workload metrics: Physical check-ins
  const receivingCounts = await db
    .select({
      userId: physicalReceivingSessions.receivedBy,
      count: sql<number>`count(*)::int`,
      lastActive: sql<Date>`max(${physicalReceivingSessions.createdAt})`,
    })
    .from(physicalReceivingSessions)
    .where(inArray(physicalReceivingSessions.receivedBy, userIds))
    .groupBy(physicalReceivingSessions.receivedBy);

  const receivingMap = new Map(receivingCounts.map((r) => [r.userId, { count: r.count, last: r.lastActive ? new Date(r.lastActive) : null }]));

  // 5. Workload metrics: Inspections performed
  const inspectionCounts = await db
    .select({
      userId: inspectionSessions.inspectorId,
      count: sql<number>`count(*)::int`,
      lastActive: sql<Date>`max(${inspectionSessions.completedAt})`,
    })
    .from(inspectionSessions)
    .where(inArray(inspectionSessions.inspectorId, userIds))
    .groupBy(inspectionSessions.inspectorId);

  const inspectionMap = new Map(inspectionCounts.map((i) => [i.userId, { count: i.count, last: i.lastActive ? new Date(i.lastActive) : null }]));

  // 6. Workload metrics: Shipments handled
  const shipmentCounts = await db
    .select({
      userId: outboundShipments.createdBy,
      count: sql<number>`count(*)::int`,
      lastActive: sql<Date>`max(${outboundShipments.createdAt})`,
    })
    .from(outboundShipments)
    .where(inArray(outboundShipments.createdBy, userIds))
    .groupBy(outboundShipments.createdBy);

  const shipmentMap = new Map(shipmentCounts.map((s) => [s.userId, { count: s.count, last: s.lastActive ? new Date(s.lastActive) : null }]));

  // 7. Compile records
  const searchQuery = filters.search?.trim().toLowerCase() || "";
  const records: UserActivityRecord[] = [];

  let totalRMAsHandled = 0;
  let totalInspections = 0;
  let totalShipments = 0;
  let totalWorkloadActions = 0;
  let activeMembersCount = 0;

  for (const user of userList) {
    const assignedAccounts = userAccountsMap.get(user.id) || [];

    // Filter by account if requested
    if (filters.accountId && filters.accountId !== "ALL") {
      const matchAcc = assignments.some(
        (a) => a.userId === user.id && a.accountId === filters.accountId
      );
      if (!matchAcc) continue;
    }

    // Filter by search query
    if (
      searchQuery &&
      !user.name.toLowerCase().includes(searchQuery) &&
      !user.email.toLowerCase().includes(searchQuery) &&
      !user.role.toLowerCase().includes(searchQuery)
    ) {
      continue;
    }

    const rma = rmaMap.get(user.id) || { count: 0, last: null };
    const receiving = receivingMap.get(user.id) || { count: 0, last: null };
    const insp = inspectionMap.get(user.id) || { count: 0, last: null };
    const ship = shipmentMap.get(user.id) || { count: 0, last: null };

    const totalActions = rma.count + receiving.count + insp.count + ship.count;

    // Find most recent timestamp across activities
    const timestamps = [rma.last, receiving.last, insp.last, ship.last]
      .filter((d): d is Date => d instanceof Date && !isNaN(d.getTime()))
      .map((d) => d.getTime());

    const maxTs = timestamps.length > 0 ? Math.max(...timestamps) : null;
    const lastActiveAt = maxTs ? new Date(maxTs).toISOString() : null;

    if (totalActions > 0 || user.status === "ACTIVE") {
      activeMembersCount++;
    }

    totalRMAsHandled += rma.count;
    totalInspections += insp.count;
    totalShipments += ship.count;
    totalWorkloadActions += totalActions;

    records.push({
      userId: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      status: user.status,
      assignedAccountsCount: assignedAccounts.length,
      assignedAccountNames: assignedAccounts,
      rmaIntakeCount: rma.count,
      receivingCount: receiving.count,
      inspectionsCount: insp.count,
      shipmentsCount: ship.count,
      totalWorkloadCount: totalActions,
      lastActiveAt,
    });
  }

  // Sort by total workload descending
  records.sort((a, b) => b.totalWorkloadCount - a.totalWorkloadCount);

  return {
    users: records,
    summary: {
      totalTeamMembers: records.length,
      activeMembers: activeMembersCount,
      totalRMAsHandled,
      totalInspections,
      totalShipments,
      totalWorkloadActions,
    },
  };
}
