import { buildAccountScopeFilter } from "@/lib/rbac/scoping";
import { hasPermission, resolvePermissions } from "@/lib/rbac/permissions";
import { normalizeUserRoles, PERMISSIONS } from "@/lib/rbac/roles";
import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  ebayAccounts,
  inventoryBalances,
  inventoryListings,
  inventoryProducts,
  notifications,
  notificationPreferences,
  outboundShipmentItems,
  outboundShipments,
  userEbayAccountAssignments,
  users,
} from "@/lib/db/schema";
import type { UserSessionContext } from "@/lib/rbac/permissions";

export interface StaleInventoryItem {
  listingId: string;
  productId: string;
  sku: string;
  title: string;
  ebayAccountId: string;
  accountName: string;
  accountCode: string;
  listedPriceCents: number;
  unitCostCents: number;
  quantityOnHand: number;
  totalValuationCents: number;
  listedAt: string;
  lastOrderAt: string | null;
  daysWithoutOrder: number;
  tier: "WARNING_10_DAYS" | "CRITICAL_15_DAYS";
  assignedUserIds: string[];
}

export interface StaleInventorySummary {
  totalStaleItems: number;
  stale10DaysCount: number; // 10-14 days without order
  stale15DaysCount: number; // 15+ days without order
  totalValuationTiedUpCents: number;
  affectedAccountsCount: number;
}

export interface GetStaleInventoryFilters {
  thresholdDays?: number; // 10 or 15 (default: 10)
  tier?: "ALL" | "WARNING_10" | "CRITICAL_15";
  accountId?: string;
  search?: string;
}

export async function getStaleInventoryData(
  filters: GetStaleInventoryFilters = {},
  session?: UserSessionContext | null
): Promise<{ staleItems: StaleInventoryItem[]; summary: StaleInventorySummary }> {
  const minThreshold = filters.thresholdDays && filters.thresholdDays >= 15 ? 15 : 10;
  const now = new Date();

  // 1. Fetch active listings joined with products and eBay accounts
  const listingsQuery = db
    .select({
      listingId: inventoryListings.id,
      productId: inventoryProducts.id,
      sku: inventoryProducts.sku,
      title: inventoryProducts.name,
      ebayAccountId: inventoryListings.ebayAccountId,
      accountName: ebayAccounts.accountName,
      accountCode: ebayAccounts.accountCode,
      listedPriceCents: sql<number>`coalesce(${inventoryListings.listedPriceCents}, ${inventoryProducts.ebayPriceCents}, 0)`,
      unitCostCents: sql<number>`coalesce(${inventoryProducts.unitCostCents}, 0)`,
      listedAt: inventoryListings.createdAt,
      productCreatedAt: inventoryProducts.createdAt,
    })
    .from(inventoryListings)
    .innerJoin(inventoryProducts, eq(inventoryListings.inventoryProductId, inventoryProducts.id))
    .innerJoin(ebayAccounts, eq(inventoryListings.ebayAccountId, ebayAccounts.id))
    .where(
      and(
        eq(inventoryListings.isActive, true),
        filters.accountId && filters.accountId !== "ALL"
          ? eq(inventoryListings.ebayAccountId, filters.accountId)
          : undefined,
        session ? buildAccountScopeFilter(session, inventoryListings.ebayAccountId) : undefined
      )
    );

  const rawListings = await listingsQuery;

  if (rawListings.length === 0) {
    return {
      staleItems: [],
      summary: {
        totalStaleItems: 0,
        stale10DaysCount: 0,
        stale15DaysCount: 0,
        totalValuationTiedUpCents: 0,
        affectedAccountsCount: 0,
      },
    };
  }

  // 2. Fetch inventory stock balances for listed SKUs
  const skus = Array.from(new Set(rawListings.map((l) => l.sku)));
  const balances = await db
    .select({
      sku: inventoryBalances.sku,
      totalOnHand: sql<number>`coalesce(sum(${inventoryBalances.quantityOnHand}), 0)`,
    })
    .from(inventoryBalances)
    .where(
      and(
        eq(inventoryBalances.state, "AVAILABLE"),
        inArray(inventoryBalances.sku, skus)
      )
    )
    .groupBy(inventoryBalances.sku);

  const balanceMap = new Map<string, number>();
  for (const b of balances) {
    balanceMap.set(b.sku, Number(b.totalOnHand) || 0);
  }

  // 3. Fetch latest outbound shipment/order date per (SKU, eBay account)
  const lastOrders = await db
    .select({
      sku: outboundShipmentItems.sku,
      ebayAccountId: outboundShipments.ebayAccountId,
      lastOrderAt: sql<Date>`max(${outboundShipments.createdAt})`,
    })
    .from(outboundShipments)
    .innerJoin(outboundShipmentItems, eq(outboundShipments.id, outboundShipmentItems.shipmentId))
    .where(
      and(
        sql`${outboundShipments.status} != 'CANCELLED'`,
        isNotNull(outboundShipments.ebayAccountId),
        inArray(outboundShipmentItems.sku, skus)
      )
    )
    .groupBy(outboundShipmentItems.sku, outboundShipments.ebayAccountId);

  const orderMap = new Map<string, Date>();
  for (const o of lastOrders) {
    if (o.ebayAccountId && o.sku) {
      orderMap.set(`${o.sku}:${o.ebayAccountId}`, new Date(o.lastOrderAt));
    }
  }

  // 4. Fetch account assignments for user notifications
  const assignments = await db
    .select({
      accountId: userEbayAccountAssignments.ebayAccountId,
      userId: userEbayAccountAssignments.userId,
    })
    .from(userEbayAccountAssignments);

  const accountUsersMap = new Map<string, string[]>();
  for (const a of assignments) {
    const list = accountUsersMap.get(a.accountId) || [];
    list.push(a.userId);
    accountUsersMap.set(a.accountId, list);
  }

  // 5. Evaluate stale status
  const matchedStaleItems: StaleInventoryItem[] = [];
  let stale10DaysCount = 0;
  let stale15DaysCount = 0;
  let totalValuationTiedUpCents = 0;
  const affectedAccountSet = new Set<string>();

  const searchQuery = filters.search?.trim().toLowerCase() || "";

  for (const item of rawListings) {
    const qty = balanceMap.get(item.sku) ?? 0;
    const orderKey = `${item.sku}:${item.ebayAccountId}`;
    const lastOrderDate = orderMap.get(orderKey) || null;

    // Baseline date: last order date, or listing creation, or product creation
    const baseline = lastOrderDate || item.listedAt || item.productCreatedAt || now;
    const diffMs = now.getTime() - new Date(baseline).getTime();
    const daysWithoutOrder = Math.max(0, Math.floor(diffMs / (1000 * 60 * 60 * 24)));

    // Check if item meets stale criteria
    if (daysWithoutOrder < minThreshold) {
      continue;
    }

    const tier: "WARNING_10_DAYS" | "CRITICAL_15_DAYS" =
      daysWithoutOrder >= 15 ? "CRITICAL_15_DAYS" : "WARNING_10_DAYS";

    // Filter by tier if requested
    if (filters.tier === "WARNING_10" && tier !== "WARNING_10_DAYS") continue;
    if (filters.tier === "CRITICAL_15" && tier !== "CRITICAL_15_DAYS") continue;

    // Search filter
    if (
      searchQuery &&
      !item.sku.toLowerCase().includes(searchQuery) &&
      !item.title.toLowerCase().includes(searchQuery) &&
      !item.accountName.toLowerCase().includes(searchQuery)
    ) {
      continue;
    }

    const valuationCents = qty * (item.listedPriceCents || 0);

    if (tier === "CRITICAL_15_DAYS") {
      stale15DaysCount++;
    } else {
      stale10DaysCount++;
    }

    totalValuationTiedUpCents += valuationCents;
    affectedAccountSet.add(item.ebayAccountId);

    matchedStaleItems.push({
      listingId: item.listingId,
      productId: item.productId,
      sku: item.sku,
      title: item.title,
      ebayAccountId: item.ebayAccountId,
      accountName: item.accountName,
      accountCode: item.accountCode,
      listedPriceCents: item.listedPriceCents,
      unitCostCents: item.unitCostCents,
      quantityOnHand: qty,
      totalValuationCents: valuationCents,
      listedAt: new Date(item.listedAt).toISOString(),
      lastOrderAt: lastOrderDate ? lastOrderDate.toISOString() : null,
      daysWithoutOrder,
      tier,
      assignedUserIds: accountUsersMap.get(item.ebayAccountId) || [],
    });
  }

  // Sort descending by days without order (longest unsold first)
  matchedStaleItems.sort((a, b) => b.daysWithoutOrder - a.daysWithoutOrder);

  return {
    staleItems: matchedStaleItems,
    summary: {
      totalStaleItems: matchedStaleItems.length,
      stale10DaysCount,
      stale15DaysCount,
      totalValuationTiedUpCents,
      affectedAccountsCount: affectedAccountSet.size,
    },
  };
}

export interface DispatchStaleAlertsResult {
  success: boolean;
  dispatchedCount: number;
  skippedCount: number;
  totalStaleItems: number;
  affectedAccountsCount: number;
  message: string;
}

/**
 * Dispatches in-app notifications to assigned account users (or admins/managers)
 * for items with no orders in 10 or 15 days. Deduplicates against notifications sent in the last 24h.
 */
export async function dispatchStaleInventoryNotifications(
  options: { thresholdDays?: number; accountId?: string; actorId?: string } = {}
): Promise<DispatchStaleAlertsResult> {
  const { staleItems, summary } = await getStaleInventoryData({
    thresholdDays: options.thresholdDays ?? 10,
    accountId: options.accountId,
  });

  if (staleItems.length === 0) {
    return {
      success: true,
      dispatchedCount: 0,
      skippedCount: 0,
      totalStaleItems: 0,
      affectedAccountsCount: 0,
      message: "No unsold items exceed the notification threshold.",
    };
  }

  return db.transaction(async (tx) => {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('stale-inventory-notifications'))`);
  // Fallback admins and managers if account has no specific users assigned
  const candidateUsers = await tx.query.users.findMany({ where: eq(users.status, "ACTIVE"), with: { permissionOverrides: true } });
  const preferences = await tx.select().from(notificationPreferences);
  const preferencesById = new Map(preferences.map(preference => [preference.userId, preference]));
  const allowedUsers = candidateUsers.filter(user => {
    const preference = preferencesById.get(user.id);
    const permissions = resolvePermissions(normalizeUserRoles(user.role, user.roles), user.permissionOverrides);
    return (preference?.inAppEnabled ?? true) && (preference?.discrepancy ?? true) &&
      permissions.includes(PERMISSIONS.INVENTORY_VIEW) && permissions.includes(PERMISSIONS.EBAY_ACCOUNT_VIEW);
  });
  const allowedIds = new Set(allowedUsers.map(user => user.id));
  const fallbackUserIds = allowedUsers.filter(user => hasPermission({ role: normalizeUserRoles(user.role, user.roles)[0] ?? "VIEW_ONLY", permissions: resolvePermissions(normalizeUserRoles(user.role, user.roles), user.permissionOverrides) }, PERMISSIONS.RMA_VIEW_ALL_ACCOUNTS)).map(user => user.id);

  // Check recent notifications sent in last 24 hours to deduplicate
  const recentNotifs = await tx
    .select({
      userId: notifications.userId,
      linkUrl: notifications.linkUrl,
    })
    .from(notifications)
    .where(
      and(
        eq(notifications.type, "STALE_INVENTORY_WARNING"),
        sql`${notifications.createdAt} >= NOW() - INTERVAL '24 hours'`
      )
    );

  const notifiedSet = new Set<string>();
  for (const n of recentNotifs) {
    if (n.userId && n.linkUrl) {
      notifiedSet.add(`${n.userId}:${n.linkUrl}`);
    }
  }

  const notificationsToInsert: Array<{
    userId: string;
    category: string;
    type: string;
    title: string;
    message: string;
    linkUrl: string;
    createdAt: Date;
  }> = [];

  let skippedCount = 0;

  for (const item of staleItems) {
    const recipients = item.assignedUserIds.length > 0 ? item.assignedUserIds.filter(id => allowedIds.has(id)) : fallbackUserIds;
    const linkUrl = `/inventory?search=${encodeURIComponent(item.sku)}&accountId=${item.ebayAccountId}`;
    const urgency = item.daysWithoutOrder >= 15 ? "CRITICAL: " : "";
    const title = `${urgency}Unsold item: ${item.sku} (${item.daysWithoutOrder} days)`;
    const message = `Item "${item.title}" on eBay account ${item.accountName} (${item.accountCode}) has received no orders in ${item.daysWithoutOrder} days. Available stock: ${item.quantityOnHand} units.`;

    for (const recipientId of recipients) {
      const dedupKey = `${recipientId}:${linkUrl}`;
      if (notifiedSet.has(dedupKey)) {
        skippedCount++;
        continue;
      }

      notificationsToInsert.push({
        userId: recipientId,
        category: "DISCREPANCY",
        type: "STALE_INVENTORY_WARNING",
        title,
        message,
        linkUrl,
        createdAt: new Date(),
      });

      notifiedSet.add(dedupKey);
    }
  }

  let dispatchedCount = 0;
  if (notificationsToInsert.length > 0) {
    // Insert in batches of 50
    for (let i = 0; i < notificationsToInsert.length; i += 50) {
      const batch = notificationsToInsert.slice(i, i + 50);
      await tx.insert(notifications).values(batch);
      dispatchedCount += batch.length;
    }
  }

  const message =
    dispatchedCount > 0
      ? `Dispatched ${dispatchedCount} unsold item notification(s) across ${summary.affectedAccountsCount} eBay account(s). (${skippedCount} recently alerted items skipped).`
      : `All ${staleItems.length} unsold item alerts were already sent to account users within the last 24 hours.`;

  return {
    success: true,
    dispatchedCount,
    skippedCount,
    totalStaleItems: staleItems.length,
    affectedAccountsCount: summary.affectedAccountsCount,
    message,
  };
  });
}
