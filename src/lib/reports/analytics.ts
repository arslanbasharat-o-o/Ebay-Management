import { z } from "zod";
import { databaseId } from "@/lib/validation";
import { db } from "@/lib/db";
import {
  rmaRecords,
  rmaLineItems,
  ebayAccounts,
  inventoryBalances,
  inventoryProducts,
  dispositionItems,
  dispositionApprovals,
  supplierRefunds,
} from "@/lib/db/schema";
import {
  eq,
  and,
  or,
  gte,
  lte,
  lt,
  sql,
  desc,
  count,
} from "drizzle-orm";
import type { UserSessionContext } from "@/lib/rbac/permissions";
import { buildRefundReadScopeFilter } from "@/lib/refunds/scoping";
import { buildRmaReadScopeFilter } from "@/lib/rbac/scoping";

export interface AnalyticsFilters {
  startDate?: string | null;
  endDate?: string | null;
  accountId?: string | null;
  destination?: "ALL" | "WAREHOUSE" | "SUPPLIER" | "DISPOSED" | null;
  search?: string | null;
}

export interface ReportsAnalyticsData {
  summary: {
    totalInventoryValuationCents: number;
    totalReturnsValueCents: number;
    restockedRecoveryCents: number;
    supplierCreditsCents: number;
    scrapLossCents: number;
    totalStockUnits: number;
    totalReturnsCount: number;
    averageReturnValueCents: number;
    recoveryRatePercent: number;
  };
  trendOverTime: Array<{
    date: string;
    label: string;
    returnValueCents: number;
    returnCount: number;
    restockValueCents: number;
  }>;
  accountBreakdown: Array<{
    accountId: string;
    accountName: string;
    returnCount: number;
    totalValueCents: number;
    share: number;
    color: string;
  }>;
  dispositionBreakdown: Array<{
    channel: string;
    label: string;
    units: number;
    totalValueCents: number;
    share: number;
    color: string;
  }>;
  supplierBreakdown: Array<{
    vendorName: string;
    returnCount: number;
    expectedRefundCents: number;
    actualRefundCents: number;
    pendingCount: number;
    approvedCount: number;
  }>;
  topReturnedItems: Array<{
    sku: string;
    title: string;
    ebayPriceCents: number;
    returnCount: number;
    totalUnits: number;
    totalValueCents: number;
  }>;
  financialAllocation: {
    restockedCents: number;
    supplierRefundsCents: number;
    scrapLossCents: number;
    pendingCents: number;
  };
}

const ACCOUNT_COLORS = [
  "hsl(var(--primary))",
  "hsl(var(--ops-chart-violet))",
  "hsl(var(--ops-chart-cyan))",
  "hsl(var(--ops-chart-green))",
  "hsl(var(--ops-chart-amber))",
  "hsl(var(--muted-foreground))",
];

const DISPOSITION_COLORS: Record<string, string> = {
  RESTOCK: "#10B981", // Success green
  RELIST: "#3B82F6", // Primary blue
  RETURN_TO_VENDOR: "#6366F1", // Indigo
  REPAIR: "#0EA5E9", // Sky
  SCRAP: "#F43F5E", // Destructive rose
  HOLD: "#D97706", // Warning amber
};

const analyticsDate = z.union([z.iso.date(), z.iso.datetime({ offset: true })]).nullish();
const analyticsFiltersSchema = z.object({
  startDate: analyticsDate,
  endDate: analyticsDate,
  accountId: z.union([databaseId, z.literal("ALL")]).nullish(),
  destination: z.enum(["ALL", "WAREHOUSE", "SUPPLIER", "DISPOSED"]).nullish(),
  search: z.string().max(200).nullish(),
}).refine((value) => !value.startDate || !value.endDate || new Date(value.startDate) <= new Date(value.endDate));

export class AnalyticsValidationError extends Error {
  readonly statusCode = 400;
  constructor() { super("Check the report dates and filters."); }
}

export async function getReportsAnalytics(
  filters: AnalyticsFilters,
  user: UserSessionContext
): Promise<ReportsAnalyticsData> {
  if (!analyticsFiltersSchema.safeParse(filters).success) throw new AnalyticsValidationError();
  const rmaAccountFilter = buildRmaReadScopeFilter(user, rmaRecords.ebayAccountId);

  // Date filters
  const dateConditions = [];
  if (filters.startDate) {
    dateConditions.push(gte(rmaRecords.createdAt, new Date(filters.startDate)));
  }
  if (filters.endDate) {
    const e = new Date(filters.endDate);
    if (/^\d{4}-\d{2}-\d{2}$/.test(filters.endDate)) {
      e.setUTCDate(e.getUTCDate() + 1);
      dateConditions.push(lt(rmaRecords.createdAt, e));
    } else {
      dateConditions.push(lte(rmaRecords.createdAt, e));
    }
  }

  // Account filter
  const accountConditions = [];
  if (filters.accountId && filters.accountId !== "ALL") {
    accountConditions.push(eq(rmaRecords.ebayAccountId, filters.accountId));
  }

  // Destination filter
  const destinationConditions = [];
  if (filters.destination && filters.destination !== "ALL") {
    destinationConditions.push(eq(rmaRecords.intakePath, filters.destination));
  }

  // Search filter
  const searchConditions = [];
  if (filters.search?.trim()) {
    const q = `%${filters.search.trim().toLowerCase()}%`;
    searchConditions.push(
      or(
        sql`lower(${rmaRecords.orderId}) like ${q}`,
        sql`lower(${rmaRecords.buyerUsername}) like ${q}`,
        sql`lower(${rmaRecords.rmaNumber}) like ${q}`
      )
    );
  }

  const baseRmaWhere = and(
    eq(rmaRecords.isArchived, false),
    rmaAccountFilter,
    ...dateConditions,
    ...accountConditions,
    ...destinationConditions,
    ...searchConditions
  );

  // 1. Inventory Valuation (Active on-hand inventory balances)
  const [invValuationRes] = await db
    .select({
      totalValuationCents: sql<number>`coalesce(sum(${inventoryBalances.quantityOnHand}::bigint * coalesce(${inventoryProducts.ebayPriceCents}, ${inventoryProducts.unitCostCents}, 0)), 0)::bigint`,
      totalUnits: sql<number>`coalesce(sum(${inventoryBalances.quantityOnHand}), 0)::int`,
    })
    .from(inventoryBalances)
    .leftJoin(inventoryProducts, eq(inventoryBalances.sku, inventoryProducts.sku))
    .where(sql`${inventoryBalances.quantityOnHand} > 0`);

  // 2. Return Values & Counts
  const [returnTotalsRes] = await db
    .select({
      totalReturnValCents: sql<number>`coalesce(sum(${rmaLineItems.itemPriceCents}::bigint * ${rmaLineItems.expectedQuantity}), 0)::bigint`,
      returnCount: sql<number>`count(distinct ${rmaRecords.id})::int`,
    })
    .from(rmaRecords)
    .leftJoin(rmaLineItems, eq(rmaRecords.id, rmaLineItems.rmaId))
    .where(baseRmaWhere);

  // 3. Restocked Recovery Value
  const [restockedRes] = await db
    .select({
      restockedValCents: sql<number>`coalesce(sum(${rmaLineItems.itemPriceCents}::bigint * ${rmaLineItems.restockedQuantity}), 0)::bigint`,
    })
    .from(rmaRecords)
    .innerJoin(rmaLineItems, eq(rmaRecords.id, rmaLineItems.rmaId))
    .where(
      and(
        baseRmaWhere,
        sql`${rmaLineItems.restockedQuantity} > 0`
      )
    );

  // 4. Scrapped Loss Value
  const [scrappedRes] = await db
    .select({
      scrapLossCents: sql<number>`coalesce(sum(${rmaLineItems.itemPriceCents}::bigint * ${rmaLineItems.scrappedQuantity}), 0)::bigint`,
    })
    .from(rmaRecords)
    .innerJoin(rmaLineItems, eq(rmaRecords.id, rmaLineItems.rmaId))
    .where(
      and(
        baseRmaWhere,
        sql`${rmaLineItems.scrappedQuantity} > 0`
      )
    );

  // 5. Supplier Refunds & Credits
  const refundAccountFilter = filters.accountId && filters.accountId !== "ALL"
    ? eq(supplierRefunds.ebayAccountId, filters.accountId)
    : undefined;

  const [supplierRefundsRes] = await db
    .select({
      totalCreditsCents: sql<number>`coalesce(sum(case when ${supplierRefunds.actualRefundCents} is not null then ${supplierRefunds.actualRefundCents} else ${supplierRefunds.expectedRefundCents} end), 0)::bigint`,
    })
    .from(supplierRefunds)
    .where(and(refundAccountFilter, buildRefundReadScopeFilter(user)));

  // 6. Trend Over Time (Continuous daily buckets)
  const trendRows = await db
    .select({
      day: sql<string>`to_char(${rmaRecords.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD')`,
      returnCount: sql<number>`count(distinct ${rmaRecords.id})::int`,
      returnValueCents: sql<number>`coalesce(sum(${rmaLineItems.itemPriceCents}::bigint * ${rmaLineItems.expectedQuantity}), 0)::bigint`,
      restockValueCents: sql<number>`coalesce(sum(${rmaLineItems.itemPriceCents}::bigint * ${rmaLineItems.restockedQuantity}), 0)::bigint`,
    })
    .from(rmaRecords)
    .leftJoin(rmaLineItems, eq(rmaRecords.id, rmaLineItems.rmaId))
    .where(baseRmaWhere)
    .groupBy(sql`to_char(${rmaRecords.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD')`)
    .orderBy(sql`to_char(${rmaRecords.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD') asc`)
    .limit(31);

  const rowMap = new Map(trendRows.map((r) => [r.day, r]));

  // Establish continuous date range (defaults to last 14 days up to today)
  const endDateObj = filters.endDate ? new Date(filters.endDate) : new Date();
  let startDateObj = filters.startDate
    ? new Date(filters.startDate)
    : new Date(endDateObj.getTime() - 13 * 24 * 60 * 60 * 1000);

  // If earliest record is within 30 days and before default 14 days, extend start to include it
  if (!filters.startDate && trendRows.length > 0) {
    const earliestDay = new Date(trendRows[0]!.day + "T00:00:00Z");
    if (!Number.isNaN(earliestDay.getTime()) && earliestDay < startDateObj) {
      const maxSpanStart = new Date(endDateObj.getTime() - 30 * 24 * 60 * 60 * 1000);
      startDateObj = earliestDay < maxSpanStart ? maxSpanStart : earliestDay;
    }
  }

  const trendOverTime = [];
  const curr = new Date(startDateObj);
  while (curr <= endDateObj && trendOverTime.length < 31) {
    const yyyy = curr.getUTCFullYear();
    const mm = String(curr.getUTCMonth() + 1).padStart(2, "0");
    const dd = String(curr.getUTCDate()).padStart(2, "0");
    const dayStr = `${yyyy}-${mm}-${dd}`;
    const row = rowMap.get(dayStr);
    const label = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(curr);

    trendOverTime.push({
      date: dayStr,
      label,
      returnCount: row ? Number(row.returnCount || 0) : 0,
      returnValueCents: row ? Number(row.returnValueCents || 0) : 0,
      restockValueCents: row ? Number(row.restockValueCents || 0) : 0,
    });
    curr.setUTCDate(curr.getUTCDate() + 1);
  }

  // 7. Returns by eBay Account
  const accountRows = await db
    .select({
      accountId: ebayAccounts.id,
      accountName: ebayAccounts.accountName,
      returnCount: sql<number>`count(distinct ${rmaRecords.id})::int`,
      totalValueCents: sql<number>`coalesce(sum(${rmaLineItems.itemPriceCents}::bigint * ${rmaLineItems.expectedQuantity}), 0)::bigint`,
    })
    .from(rmaRecords)
    .innerJoin(ebayAccounts, eq(rmaRecords.ebayAccountId, ebayAccounts.id))
    .leftJoin(rmaLineItems, eq(rmaRecords.id, rmaLineItems.rmaId))
    .where(baseRmaWhere)
    .groupBy(ebayAccounts.id, ebayAccounts.accountName)
    .orderBy(desc(sql`count(distinct ${rmaRecords.id})`))
    .limit(7);

  const totalAccountValue = accountRows.reduce((sum, a) => sum + Number(a.totalValueCents || 0), 0);
  const accountBreakdown = accountRows.map((acc, index) => {
    const val = Number(acc.totalValueCents || 0);
    return {
      accountId: acc.accountId,
      accountName: acc.accountName,
      returnCount: Number(acc.returnCount || 0),
      totalValueCents: val,
      share: totalAccountValue > 0 ? val / totalAccountValue : 0,
      color: ACCOUNT_COLORS[index % ACCOUNT_COLORS.length] ?? "#3B82F6",
    };
  });

  // 8. Disposition & Recovery Channels Breakdown
  const dispositionRows = await db
    .select({
      channel: dispositionItems.dispositionChannel,
      units: sql<number>`coalesce(sum(${dispositionItems.quantity}), 0)::int`,
    })
    .from(dispositionItems)
    .innerJoin(dispositionApprovals, eq(dispositionItems.dispositionApprovalId, dispositionApprovals.id))
    .innerJoin(rmaRecords, eq(dispositionApprovals.rmaId, rmaRecords.id))
    .where(baseRmaWhere)
    .groupBy(dispositionItems.dispositionChannel)
    .orderBy(desc(sql`sum(${dispositionItems.quantity})`));

  const totalDispUnits = dispositionRows.reduce((sum, d) => sum + Number(d.units || 0), 0);
  const channelDisplayLabels: Record<string, string> = {
    RESTOCK: "Restock to inventory",
    RELIST: "Relist on eBay",
    RETURN_TO_VENDOR: "Supplier return",
    REPAIR: "Refurbish & test",
    SCRAP: "Scrap & write-off",
    HOLD: "Quarantine hold",
  };

  const dispositionBreakdown = dispositionRows.map((item) => {
    const units = Number(item.units || 0);
    return {
      channel: item.channel,
      label: channelDisplayLabels[item.channel] || item.channel,
      units,
      totalValueCents: 0,
      share: totalDispUnits > 0 ? units / totalDispUnits : 0,
      color: DISPOSITION_COLORS[item.channel] || "#64748B",
    };
  });

  // 9. Top Returned Items & Listing Prices
  const topItemRows = await db
    .select({
      sku: rmaLineItems.sku,
      title: rmaLineItems.title,
      ebayPriceCents: sql<number>`coalesce(max(${rmaLineItems.itemPriceCents}), max(${inventoryProducts.ebayPriceCents}), 0)::int`,
      returnCount: sql<number>`count(distinct ${rmaRecords.id})::int`,
      totalUnits: sql<number>`coalesce(sum(${rmaLineItems.expectedQuantity}), 0)::int`,
      totalValueCents: sql<number>`coalesce(sum(${rmaLineItems.itemPriceCents}::bigint * ${rmaLineItems.expectedQuantity}), 0)::bigint`,
    })
    .from(rmaLineItems)
    .innerJoin(rmaRecords, eq(rmaLineItems.rmaId, rmaRecords.id))
    .leftJoin(inventoryProducts, eq(rmaLineItems.sku, inventoryProducts.sku))
    .where(baseRmaWhere)
    .groupBy(rmaLineItems.sku, rmaLineItems.title)
    .orderBy(desc(sql`coalesce(sum(${rmaLineItems.itemPriceCents}::bigint * ${rmaLineItems.expectedQuantity}), 0)`))
    .limit(8);

  const topReturnedItems = topItemRows.map((item) => ({
    sku: item.sku || "UNASSIGNED",
    title: item.title,
    ebayPriceCents: Number(item.ebayPriceCents || 0),
    returnCount: Number(item.returnCount || 0),
    totalUnits: Number(item.totalUnits || 0),
    totalValueCents: Number(item.totalValueCents || 0),
  }));

  // 10. Supplier Breakdown
  const supplierRows = await db
    .select({
      vendorName: supplierRefunds.vendorName,
      returnCount: count(supplierRefunds.id),
      expectedRefundCents: sql<number>`coalesce(sum(${supplierRefunds.expectedRefundCents}), 0)::bigint`,
      actualRefundCents: sql<number>`coalesce(sum(${supplierRefunds.actualRefundCents}), 0)::bigint`,
      pendingCount: sql<number>`count(case when ${supplierRefunds.status} = 'PENDING' then 1 end)::int`,
      approvedCount: sql<number>`count(case when ${supplierRefunds.status} in ('APPROVED_FULL', 'APPROVED_PARTIAL', 'REPLACEMENT') then 1 end)::int`,
    })
    .from(supplierRefunds)
    .where(and(refundAccountFilter, buildRefundReadScopeFilter(user)))
    .groupBy(supplierRefunds.vendorName)
    .orderBy(desc(count(supplierRefunds.id)))
    .limit(6);

  const supplierBreakdown = supplierRows.map((s) => ({
    vendorName: s.vendorName,
    returnCount: Number(s.returnCount || 0),
    expectedRefundCents: Number(s.expectedRefundCents || 0),
    actualRefundCents: Number(s.actualRefundCents || 0),
    pendingCount: Number(s.pendingCount || 0),
    approvedCount: Number(s.approvedCount || 0),
  }));

  // Compute final aggregates
  const totalInventoryValuationCents = Number(invValuationRes?.totalValuationCents || 0);
  const totalStockUnits = Number(invValuationRes?.totalUnits || 0);
  const totalReturnsValueCents = Number(returnTotalsRes?.totalReturnValCents || 0);
  const totalReturnsCount = Number(returnTotalsRes?.returnCount || 0);
  const restockedRecoveryCents = Number(restockedRes?.restockedValCents || 0);
  const scrapLossCents = Number(scrappedRes?.scrapLossCents || 0);
  const supplierCreditsCents = Number(supplierRefundsRes?.totalCreditsCents || 0);

  const averageReturnValueCents = totalReturnsCount > 0
    ? Math.round(totalReturnsValueCents / totalReturnsCount)
    : 0;

  const totalRecovered = restockedRecoveryCents + supplierCreditsCents;
  const recoveryRatePercent = totalReturnsValueCents > 0
    ? Math.min(100, Math.round((totalRecovered / totalReturnsValueCents) * 100))
    : 0;

  return {
    summary: {
      totalInventoryValuationCents,
      totalReturnsValueCents,
      restockedRecoveryCents,
      supplierCreditsCents,
      scrapLossCents,
      totalStockUnits,
      totalReturnsCount,
      averageReturnValueCents,
      recoveryRatePercent,
    },
    trendOverTime,
    accountBreakdown,
    dispositionBreakdown,
    supplierBreakdown,
    topReturnedItems,
    financialAllocation: {
      restockedCents: restockedRecoveryCents,
      supplierRefundsCents: supplierCreditsCents,
      scrapLossCents,
      pendingCents: Math.max(0, totalReturnsValueCents - totalRecovered - scrapLossCents),
    },
  };
}
