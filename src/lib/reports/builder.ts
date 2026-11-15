import { db } from "@/lib/db";
import {
  rmaRecords,
  rmaLineItems,
  ebayAccounts,
  inventoryBalances,
  inventoryMovements,
  warehouseLocations,
  dispositionItems,
  dispositionApprovals,
  externalVendors,
  outboundShipments,
  physicalReceivingItems,
  physicalReceivingSessions,
  users,
} from "@/lib/db/schema";
import { formatReportValue } from "@/lib/ui/display-labels";
import {
  eq,
  and,
  or,
  inArray,
  notInArray,
  gte,
  lte,
  lt,
  sql,
  desc,
  count,
  sum,
} from "drizzle-orm";
import type { UserSessionContext } from "@/lib/rbac/permissions";
import { ForbiddenError, hasPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import {
  RMA_STATUS_CANCELLED,
  RMA_STATUS_COMPLETED,
  TERMINAL_RMA_STATUSES,
} from "@/lib/rma/states";
import * as csv from "fast-csv";
import ExcelJS from "exceljs";

export interface ReportColumn {
  key: string;
  label: string;
}

export interface ReportDefinition {
  id: string;
  title: string;
  description: string;
  category: "RMA" | "INVENTORY" | "SHIPPING" | "DISPOSITION" | "GOVERNANCE";
  columns: ReportColumn[];
  execute: (filters: ReportFilters, user: UserSessionContext) => Promise<Record<string, any>[]>;
}

export interface ReportFilters {
  startDate?: string | Date | null;
  endDate?: string | Date | null;
  accountId?: string | null;
  accountIds?: string[] | null;
  limit?: number;
  offset?: number;
}

export class ReportValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReportValidationError";
  }
}

export class ReportNotFoundError extends Error {
  constructor(reportId: string) {
    super("Couldn't find this report. Choose another report and try again.");
    this.name = "ReportNotFoundError";
  }
}

/**
 * Helper to build date range SQL conditions
 */
function buildDateRangeFilter(column: any, startDate?: string | Date | null, endDate?: string | Date | null) {
  const conditions = [];
  if (startDate) {
    const s = typeof startDate === "string" ? new Date(startDate) : startDate;
    conditions.push(gte(column, s));
  }
  if (endDate) {
    const e = typeof endDate === "string" ? new Date(endDate) : endDate;
    if (typeof endDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
      const endExclusive = new Date(e);
      endExclusive.setUTCDate(endExclusive.getUTCDate() + 1);
      conditions.push(lt(column, endExclusive));
    } else {
      conditions.push(lte(column, e));
    }
  }
  return conditions;
}

function validateReportFilters(filters: ReportFilters): ReportFilters {
  if (filters.limit !== undefined && (!Number.isSafeInteger(filters.limit) || filters.limit < 1 || filters.limit > 10_000)) {
    throw new ReportValidationError("Choose a result limit between 1 and 10,000.");
  }
  if (filters.offset !== undefined && (!Number.isSafeInteger(filters.offset) || filters.offset < 0 || filters.offset > 1_000_000)) {
    throw new ReportValidationError("Choose a starting row from 0 to 1,000,000.");
  }
  const parseDate = (value: string | Date | null | undefined, name: string): Date | null => {
    if (value === null || value === undefined || value === "") return null;
    const parsed = value instanceof Date ? value : new Date(value);
    if (
      Number.isNaN(parsed.getTime()) ||
      (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && parsed.toISOString().slice(0, 10) !== value)
    ) {
      throw new ReportValidationError(`Enter a valid ${name === "startDate" ? "start date" : "end date"}.`);
    }
    return parsed;
  };

  const startDate = parseDate(filters.startDate, "startDate");
  const endDate = parseDate(filters.endDate, "endDate");
  if (startDate && endDate && startDate > endDate) {
    throw new ReportValidationError("The start date must be on or before the end date.");
  }
  const accountId = filters.accountId?.trim() || null;
  const accountIds = filters.accountIds?.map((id) => id.trim());
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (accountId && !uuidPattern.test(accountId)) {
    throw new ReportValidationError("Choose a valid eBay account.");
  }
  if (accountIds?.some((id) => !uuidPattern.test(id))) {
    throw new ReportValidationError("Choose valid eBay accounts.");
  }

  return { ...filters, accountId, accountIds };
}

/**
 * Helper to get effective eBay Account IDs allowed for this user
 */
function getEffectiveAccountFilter(user: UserSessionContext, requestedAccountId?: string | null, requestedAccountIds?: string[] | null): string[] | null {
  const isOperator = hasPermission(user, PERMISSIONS.EBAY_ACCOUNT_VIEW) &&
    !hasPermission(user, PERMISSIONS.RMA_VIEW_ALL_ACCOUNTS);
  const assigned = user.assignedAccountIds || [];

  if (isOperator) {
    if (requestedAccountId && !assigned.includes(requestedAccountId)) {
      throw new ForbiddenError(
        "You don't have access to this eBay account."
      );
    }
    if (requestedAccountIds && requestedAccountIds.length > 0) {
      const unauthorized = requestedAccountIds.filter((id) => !assigned.includes(id));
      if (unauthorized.length > 0) {
        throw new ForbiddenError(
          "You don't have access to one or more selected eBay accounts."
        );
      }
      const requested = [...new Set(requestedAccountIds)];
      return requestedAccountId ? requested.filter((id) => id === requestedAccountId) : requested;
    }
    if (requestedAccountId) return [requestedAccountId];
    return assigned;
  }

  // Global roles (Admin, Ops Manager, Auditor, etc.)
  if (requestedAccountId && requestedAccountIds && requestedAccountIds.length > 0) {
    return requestedAccountIds.includes(requestedAccountId) ? [requestedAccountId] : [];
  }
  if (requestedAccountId) return [requestedAccountId];
  if (requestedAccountIds && requestedAccountIds.length > 0) return [...new Set(requestedAccountIds)];
  return null;
}

// ============================================================================
// THE 19 OPERATIONAL REPORT BUILDERS
// ============================================================================

export const REPORT_DEFINITIONS: Record<string, ReportDefinition> = {
  // --------------------------------------------------------------------------
  // 1. RMA Master Summary Report
  // --------------------------------------------------------------------------
  "rma-master": {
    id: "rma-master",
    title: "Returns overview",
    description: "See each return's status, eBay account, tracking details, and items.",
    category: "RMA",
    columns: [
      { key: "rmaNumber", label: "Return number" },
      { key: "accountName", label: "eBay account" },
      { key: "returnRequestId", label: "eBay return request number" },
      { key: "orderId", label: "eBay order number" },
      { key: "buyerUsername", label: "Buyer's eBay name" },
      { key: "status", label: "Status" },
      { key: "reasonCategory", label: "Return reason" },
      { key: "carrier", label: "Delivery company" },
      { key: "trackingNumber", label: "Tracking number" },
      { key: "totalLines", label: "Items" },
      { key: "totalQuantity", label: "Total items" },
      { key: "createdAt", label: "Date created" },
    ],
    async execute(filters, user) {
      const allowedAccounts = getEffectiveAccountFilter(user, filters.accountId, filters.accountIds);
      const conditions = [
        eq(rmaRecords.isArchived, false),
        ...buildDateRangeFilter(rmaRecords.createdAt, filters.startDate, filters.endDate),
      ];
      if (allowedAccounts !== null) {
        if (allowedAccounts.length === 0) return [];
        conditions.push(inArray(rmaRecords.ebayAccountId, allowedAccounts));
      }

      const rows = await db
        .select({
          rmaNumber: rmaRecords.rmaNumber,
          accountName: ebayAccounts.accountName,
          returnRequestId: rmaRecords.returnRequestId,
          orderId: rmaRecords.orderId,
          buyerUsername: rmaRecords.buyerUsername,
          status: rmaRecords.status,
          reasonCategory: rmaRecords.reasonCategory,
          carrier: rmaRecords.carrier,
          trackingNumber: rmaRecords.trackingNumber,
          totalLines: count(rmaLineItems.id),
          totalQuantity: sql<number>`coalesce(sum(${rmaLineItems.expectedQuantity}), 0)::int`,
          createdAt: rmaRecords.createdAt,
        })
        .from(rmaRecords)
        .leftJoin(ebayAccounts, eq(rmaRecords.ebayAccountId, ebayAccounts.id))
        .leftJoin(rmaLineItems, eq(rmaRecords.id, rmaLineItems.rmaId))
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .groupBy(rmaRecords.id, ebayAccounts.accountName)
        .orderBy(desc(rmaRecords.createdAt))
        .limit(filters.limit || 500)
        .offset(filters.offset || 0);

      return rows;
    },
  },

  // --------------------------------------------------------------------------
  // 2. Account Return Rate & Summary Report
  // --------------------------------------------------------------------------
  "account-summary": {
    id: "account-summary",
    title: "Returns by eBay account",
    description: "Compare return counts and expected items by eBay account.",
    category: "RMA",
    columns: [
      { key: "accountName", label: "eBay account" },
      { key: "accountCode", label: "Account code" },
      { key: "sellerUsername", label: "eBay username" },
      { key: "totalRmas", label: "Total returns" },
      { key: "activeRmas", label: "Open returns" },
      { key: "completedRmas", label: "Completed returns" },
      { key: "cancelledRmas", label: "Canceled returns" },
      { key: "totalUnitsReturned", label: "Items expected" },
    ],
    async execute(filters, user) {
      const allowedAccounts = getEffectiveAccountFilter(user, filters.accountId, filters.accountIds);
      const conditions = [
        ...buildDateRangeFilter(rmaRecords.createdAt, filters.startDate, filters.endDate),
      ];
      if (allowedAccounts !== null) {
        if (allowedAccounts.length === 0) return [];
        conditions.push(inArray(rmaRecords.ebayAccountId, allowedAccounts));
      }

      const rows = await db
        .select({
          accountName: ebayAccounts.accountName,
          accountCode: ebayAccounts.accountCode,
          sellerUsername: ebayAccounts.sellerUsername,
          totalRmas: sql<number>`count(distinct ${rmaRecords.id})::int`,
          activeRmas: sql<number>`count(distinct case when ${notInArray(rmaRecords.status, [...TERMINAL_RMA_STATUSES])} then ${rmaRecords.id} end)::int`,
          completedRmas: sql<number>`count(distinct case when ${eq(rmaRecords.status, RMA_STATUS_COMPLETED)} then ${rmaRecords.id} end)::int`,
          cancelledRmas: sql<number>`count(distinct case when ${eq(rmaRecords.status, RMA_STATUS_CANCELLED)} then ${rmaRecords.id} end)::int`,
          totalUnitsReturned: sql<number>`coalesce(sum(${rmaLineItems.expectedQuantity}), 0)::int`,
        })
        .from(ebayAccounts)
        .leftJoin(rmaRecords, and(eq(ebayAccounts.id, rmaRecords.ebayAccountId), eq(rmaRecords.isArchived, false)))
        .leftJoin(rmaLineItems, eq(rmaRecords.id, rmaLineItems.rmaId))
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .groupBy(ebayAccounts.id)
        .orderBy(desc(sql`count(distinct ${rmaRecords.id})`));

      return rows;
    },
  },

  // --------------------------------------------------------------------------
  // 3. Monthly Operations Volume & Trend Report
  // --------------------------------------------------------------------------
  "monthly-trend": {
    id: "monthly-trend",
    title: "Monthly returns",
    description: "See returns opened, completed, and canceled each month, along with expected items.",
    category: "RMA",
    columns: [
      { key: "month", label: "Month" },
      { key: "totalCreated", label: "Returns opened" },
      { key: "completedCount", label: "Returns completed" },
      { key: "cancelledCount", label: "Returns canceled" },
      { key: "activeCount", label: "Open returns" },
      { key: "totalUnits", label: "Items expected" },
    ],
    async execute(filters, user) {
      const allowedAccounts = getEffectiveAccountFilter(user, filters.accountId, filters.accountIds);
      const conditions = [
        eq(rmaRecords.isArchived, false),
        ...buildDateRangeFilter(rmaRecords.createdAt, filters.startDate, filters.endDate),
      ];
      if (allowedAccounts !== null) {
        if (allowedAccounts.length === 0) return [];
        conditions.push(inArray(rmaRecords.ebayAccountId, allowedAccounts));
      }

      const rows = await db
        .select({
          month: sql<string>`to_char(${rmaRecords.createdAt}, 'YYYY-MM')`,
          totalCreated: sql<number>`count(distinct ${rmaRecords.id})::int`,
          completedCount: sql<number>`count(distinct case when ${eq(rmaRecords.status, RMA_STATUS_COMPLETED)} then ${rmaRecords.id} end)::int`,
          cancelledCount: sql<number>`count(distinct case when ${eq(rmaRecords.status, RMA_STATUS_CANCELLED)} then ${rmaRecords.id} end)::int`,
          activeCount: sql<number>`count(distinct case when ${notInArray(rmaRecords.status, [...TERMINAL_RMA_STATUSES])} then ${rmaRecords.id} end)::int`,
          totalUnits: sql<number>`coalesce(sum(${rmaLineItems.expectedQuantity}), 0)::int`,
        })
        .from(rmaRecords)
        .leftJoin(rmaLineItems, eq(rmaRecords.id, rmaLineItems.rmaId))
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .groupBy(sql`to_char(${rmaRecords.createdAt}, 'YYYY-MM')`)
        .orderBy(desc(sql`to_char(${rmaRecords.createdAt}, 'YYYY-MM')`));

      return rows;
    },
  },

  // --------------------------------------------------------------------------
  // 4. SKU Return Frequency & Defect Analysis Report
  // --------------------------------------------------------------------------
  "sku-returns": {
    id: "sku-returns",
    title: "Returns by product",
    description: "See which eBay items and item codes are returned most often.",
    category: "RMA",
    columns: [
      { key: "itemId", label: "eBay item number" },
      { key: "sku", label: "Item code" },
      { key: "title", label: "Item name" },
      { key: "returnCount", label: "Returns" },
      { key: "unitsExpected", label: "Items expected" },
      { key: "unitsReceived", label: "Items checked in" },
    ],
    async execute(filters, user) {
      const allowedAccounts = getEffectiveAccountFilter(user, filters.accountId, filters.accountIds);
      const conditions = [
        eq(rmaRecords.isArchived, false),
        ...buildDateRangeFilter(rmaLineItems.createdAt, filters.startDate, filters.endDate),
      ];
      if (allowedAccounts !== null) {
        if (allowedAccounts.length === 0) return [];
        conditions.push(inArray(rmaRecords.ebayAccountId, allowedAccounts));
      }

      const rows = await db
        .select({
          itemId: rmaLineItems.itemId,
          sku: rmaLineItems.sku,
          title: rmaLineItems.title,
          returnCount: count(rmaLineItems.id),
          unitsExpected: sql<number>`coalesce(sum(${rmaLineItems.expectedQuantity}), 0)::int`,
          unitsReceived: sql<number>`coalesce(sum(${rmaLineItems.receivedQuantity}), 0)::int`,
        })
        .from(rmaLineItems)
        .innerJoin(rmaRecords, eq(rmaLineItems.rmaId, rmaRecords.id))
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .groupBy(rmaLineItems.itemId, rmaLineItems.sku, rmaLineItems.title)
        .orderBy(desc(count(rmaLineItems.id)))
        .limit(filters.limit || 500);

      return rows;
    },
  },

  // --------------------------------------------------------------------------
  // 5. Return Reasons Breakdown Report
  // --------------------------------------------------------------------------
  "return-reasons": {
    id: "return-reasons",
    title: "Return reasons",
    description: "See how often each return reason is selected.",
    category: "RMA",
    columns: [
      { key: "reasonCategory", label: "Return reason" },
      { key: "rmaCount", label: "Total returns" },
      { key: "totalQuantity", label: "Items affected" },
    ],
    async execute(filters, user) {
      const allowedAccounts = getEffectiveAccountFilter(user, filters.accountId, filters.accountIds);
      const conditions = [
        eq(rmaRecords.isArchived, false),
        ...buildDateRangeFilter(rmaRecords.createdAt, filters.startDate, filters.endDate),
      ];
      if (allowedAccounts !== null) {
        if (allowedAccounts.length === 0) return [];
        conditions.push(inArray(rmaRecords.ebayAccountId, allowedAccounts));
      }

      const rows = await db
        .select({
          reasonCategory: rmaRecords.reasonCategory,
          rmaCount: sql<number>`count(distinct ${rmaRecords.id})::int`,
          totalQuantity: sql<number>`coalesce(sum(${rmaLineItems.expectedQuantity}), 0)::int`,
        })
        .from(rmaRecords)
        .leftJoin(rmaLineItems, eq(rmaRecords.id, rmaLineItems.rmaId))
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .groupBy(rmaRecords.reasonCategory)
        .orderBy(desc(count(rmaRecords.id)));

      return rows;
    },
  },

  // --------------------------------------------------------------------------
  // 6. Item Triage & Yield Performance Report
  // --------------------------------------------------------------------------
  "item-performance": {
    id: "item-performance",
    title: "Item check results",
    description: "Compare items checked in, returned to stock, discarded, and listed again by eBay item number and item code.",
    category: "DISPOSITION",
    columns: [
      { key: "itemId", label: "eBay item number" },
      { key: "sku", label: "Item code" },
      { key: "title", label: "Item name" },
      { key: "lineItemsCount", label: "Items" },
      { key: "unitsExpected", label: "Items expected" },
      { key: "unitsReceived", label: "Items checked in" },
      { key: "unitsRestocked", label: "Items returned to stock" },
      { key: "unitsScrapped", label: "Items discarded" },
      { key: "unitsRelisted", label: "Items listed again" },
    ],
    async execute(filters, user) {
      const allowedAccounts = getEffectiveAccountFilter(user, filters.accountId, filters.accountIds);
      const conditions = [
        eq(rmaRecords.isArchived, false),
        ...buildDateRangeFilter(rmaLineItems.createdAt, filters.startDate, filters.endDate),
      ];
      if (allowedAccounts !== null) {
        if (allowedAccounts.length === 0) return [];
        conditions.push(inArray(rmaRecords.ebayAccountId, allowedAccounts));
      }

      const rows = await db
        .select({
          itemId: rmaLineItems.itemId,
          sku: rmaLineItems.sku,
          title: rmaLineItems.title,
          lineItemsCount: count(rmaLineItems.id),
          unitsExpected: sql<number>`coalesce(sum(${rmaLineItems.expectedQuantity}), 0)::int`,
          unitsReceived: sql<number>`coalesce(sum(${rmaLineItems.receivedQuantity}), 0)::int`,
          unitsRestocked: sql<number>`coalesce(sum(${rmaLineItems.restockedQuantity}), 0)::int`,
          unitsScrapped: sql<number>`coalesce(sum(${rmaLineItems.scrappedQuantity}), 0)::int`,
          unitsRelisted: sql<number>`coalesce(sum(${rmaLineItems.relistedQuantity}), 0)::int`,
        })
        .from(rmaLineItems)
        .innerJoin(rmaRecords, eq(rmaLineItems.rmaId, rmaRecords.id))
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .groupBy(rmaLineItems.itemId, rmaLineItems.sku, rmaLineItems.title)
        .orderBy(desc(count(rmaLineItems.id)));

      return rows;
    },
  },

  // --------------------------------------------------------------------------
  // 7. Split Disposition Channel Distribution Report
  // --------------------------------------------------------------------------
  "disposition-summary": {
    id: "disposition-summary",
    title: "Next steps for items",
    description: "See what happens to returned items: back to stock, listed again, sent to suppliers, repaired, discarded, or held.",
    category: "DISPOSITION",
    columns: [
      { key: "dispositionChannel", label: "Next step" },
      { key: "totalDecisions", label: "Decisions" },
      { key: "totalQuantity", label: "Total items" },
      { key: "executedQuantity", label: "Items completed" },
    ],
    async execute(filters, user) {
      const allowedAccounts = getEffectiveAccountFilter(user, filters.accountId, filters.accountIds);
      const conditions = [
        eq(rmaRecords.isArchived, false),
        ...buildDateRangeFilter(dispositionItems.createdAt, filters.startDate, filters.endDate),
      ];
      if (allowedAccounts !== null) {
        if (allowedAccounts.length === 0) return [];
        conditions.push(inArray(rmaRecords.ebayAccountId, allowedAccounts));
      }

      const rows = await db
        .select({
          dispositionChannel: dispositionItems.dispositionChannel,
          totalDecisions: sql<number>`count(distinct ${dispositionItems.dispositionApprovalId})::int`,
          totalQuantity: sql<number>`coalesce(sum(${dispositionItems.quantity}), 0)::int`,
          executedQuantity: sql<number>`coalesce(sum(case when ${dispositionItems.isExecuted} then ${dispositionItems.quantity} else 0 end), 0)::int`,
        })
        .from(dispositionItems)
        .innerJoin(rmaLineItems, eq(dispositionItems.rmaLineItemId, rmaLineItems.id))
        .innerJoin(rmaRecords, eq(rmaLineItems.rmaId, rmaRecords.id))
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .groupBy(dispositionItems.dispositionChannel)
        .orderBy(desc(sql`sum(${dispositionItems.quantity})`));

      return rows;
    },
  },

  // --------------------------------------------------------------------------
  // 8. Restock Execution Log Report
  // --------------------------------------------------------------------------
  "restock-log": {
    id: "restock-log",
    title: "Items returned to stock",
    description: "See which items returned to stock and where they were placed.",
    category: "DISPOSITION",
    columns: [
      { key: "rmaNumber", label: "Return number" },
      { key: "sku", label: "Item code" },
      { key: "quantity", label: "Items returned to stock" },
      { key: "conditionGrade", label: "Condition" },
      { key: "locationCode", label: "Work area" },
      { key: "isExecuted", label: "Completed" },
      { key: "executedAt", label: "Completed" },
    ],
    async execute(filters, user) {
      const allowedAccounts = getEffectiveAccountFilter(user, filters.accountId, filters.accountIds);
      const conditions = [
        eq(rmaRecords.isArchived, false),
        eq(dispositionItems.dispositionChannel, "RESTOCK"),
        ...buildDateRangeFilter(dispositionItems.createdAt, filters.startDate, filters.endDate),
      ];
      if (allowedAccounts !== null) {
        if (allowedAccounts.length === 0) return [];
        conditions.push(inArray(rmaRecords.ebayAccountId, allowedAccounts));
      }

      const rows = await db
        .select({
          rmaNumber: rmaRecords.rmaNumber,
          sku: rmaLineItems.sku,
          quantity: dispositionItems.quantity,
          conditionGrade: dispositionItems.conditionGrade,
          locationCode: warehouseLocations.code,
          isExecuted: dispositionItems.isExecuted,
          executedAt: dispositionItems.executedAt,
        })
        .from(dispositionItems)
        .innerJoin(rmaLineItems, eq(dispositionItems.rmaLineItemId, rmaLineItems.id))
        .innerJoin(rmaRecords, eq(rmaLineItems.rmaId, rmaRecords.id))
        .leftJoin(warehouseLocations, eq(dispositionItems.targetLocationId, warehouseLocations.id))
        .where(and(...conditions))
        .orderBy(desc(dispositionItems.createdAt))
        .limit(filters.limit || 500);

      return rows;
    },
  },

  // --------------------------------------------------------------------------
  // 9. Scrap Inventory & Destruction Approvals Report
  // --------------------------------------------------------------------------
  "scrap-log": {
    id: "scrap-log",
    title: "Items approved for disposal",
    description: "Review items approved for disposal, reasons, and approvers.",
    category: "DISPOSITION",
    columns: [
      { key: "rmaNumber", label: "Return number" },
      { key: "sku", label: "Item code" },
      { key: "quantity", label: "Items discarded" },
      { key: "scrapReason", label: "Disposal reason" },
      { key: "approverEmail", label: "Approved by" },
      { key: "isExecuted", label: "Completed" },
      { key: "executedAt", label: "Completed" },
    ],
    async execute(filters, user) {
      const allowedAccounts = getEffectiveAccountFilter(user, filters.accountId, filters.accountIds);
      const conditions = [
        eq(rmaRecords.isArchived, false),
        eq(dispositionItems.dispositionChannel, "SCRAP"),
        ...buildDateRangeFilter(dispositionItems.createdAt, filters.startDate, filters.endDate),
      ];
      if (allowedAccounts !== null) {
        if (allowedAccounts.length === 0) return [];
        conditions.push(inArray(rmaRecords.ebayAccountId, allowedAccounts));
      }

      const rows = await db
        .select({
          rmaNumber: rmaRecords.rmaNumber,
          sku: rmaLineItems.sku,
          quantity: dispositionItems.quantity,
          scrapReason: dispositionItems.scrapReason,
          approverEmail: users.email,
          isExecuted: dispositionItems.isExecuted,
          executedAt: dispositionItems.executedAt,
        })
        .from(dispositionItems)
        .innerJoin(rmaLineItems, eq(dispositionItems.rmaLineItemId, rmaLineItems.id))
        .innerJoin(rmaRecords, eq(rmaLineItems.rmaId, rmaRecords.id))
        .leftJoin(users, eq(dispositionItems.scrapAuthorizedBy, users.id))
        .where(and(...conditions))
        .orderBy(desc(dispositionItems.createdAt))
        .limit(filters.limit || 500);

      return rows;
    },
  },

  // --------------------------------------------------------------------------
  // 10. External Vendor Returns Log Report
  // --------------------------------------------------------------------------
  "vendor-returns": {
    id: "vendor-returns",
    title: "Returns to suppliers",
    description: "Track items returned to suppliers and their return numbers.",
    category: "DISPOSITION",
    columns: [
      { key: "vendorName", label: "Supplier name" },
      { key: "vendorRmaNumber", label: "Supplier return number" },
      { key: "vendorTrackingNumber", label: "Tracking number" },
      { key: "sku", label: "Item code" },
      { key: "quantity", label: "Number of items" },
      { key: "isExecuted", label: "Shipped" },
      { key: "createdAt", label: "Date created" },
    ],
    async execute(filters, user) {
      const allowedAccounts = getEffectiveAccountFilter(user, filters.accountId, filters.accountIds);
      const conditions = [
        eq(rmaRecords.isArchived, false),
        eq(dispositionItems.dispositionChannel, "RETURN_TO_VENDOR"),
        ...buildDateRangeFilter(dispositionItems.createdAt, filters.startDate, filters.endDate),
      ];
      if (allowedAccounts !== null) {
        if (allowedAccounts.length === 0) return [];
        conditions.push(inArray(rmaRecords.ebayAccountId, allowedAccounts));
      }

      const rows = await db
        .select({
          vendorName: externalVendors.vendorName,
          vendorRmaNumber: dispositionItems.vendorRmaNumber,
          vendorTrackingNumber: dispositionItems.vendorTrackingNumber,
          sku: rmaLineItems.sku,
          quantity: dispositionItems.quantity,
          isExecuted: dispositionItems.isExecuted,
          createdAt: dispositionItems.createdAt,
        })
        .from(dispositionItems)
        .innerJoin(rmaLineItems, eq(dispositionItems.rmaLineItemId, rmaLineItems.id))
        .innerJoin(rmaRecords, eq(rmaLineItems.rmaId, rmaRecords.id))
        .leftJoin(externalVendors, eq(dispositionItems.vendorId, externalVendors.id))
        .where(and(...conditions))
        .orderBy(desc(dispositionItems.createdAt))
        .limit(filters.limit || 500);

      return rows;
    },
  },

  // --------------------------------------------------------------------------
  // 11. Vendor Credits & Supplier Recovery Report
  // --------------------------------------------------------------------------
  "vendor-credits": {
    id: "vendor-credits",
    title: "Returns by supplier",
    description: "Compare return counts and items still owed by supplier.",
    category: "DISPOSITION",
    columns: [
      { key: "vendorName", label: "Supplier name" },
      { key: "vendorCode", label: "Supplier code" },
      { key: "totalRmas", label: "Supplier returns" },
      { key: "unitsReturned", label: "Items returned" },
      { key: "activeReturns", label: "Open returns" },
    ],
    async execute(filters, user) {
      const allowedAccounts = getEffectiveAccountFilter(user, filters.accountId, filters.accountIds);
      const conditions = [
        eq(rmaRecords.isArchived, false),
        eq(dispositionItems.dispositionChannel, "RETURN_TO_VENDOR"),
        ...buildDateRangeFilter(dispositionItems.createdAt, filters.startDate, filters.endDate),
      ];
      if (allowedAccounts !== null) {
        if (allowedAccounts.length === 0) return [];
        conditions.push(inArray(rmaRecords.ebayAccountId, allowedAccounts));
      }

      const rows = await db
        .select({
          vendorName: externalVendors.vendorName,
          vendorCode: externalVendors.vendorCode,
          totalRmas: sql<number>`count(distinct ${rmaRecords.id})::int`,
          unitsReturned: sql<number>`coalesce(sum(${dispositionItems.quantity}), 0)::int`,
          activeReturns: sql<number>`count(case when not ${dispositionItems.isExecuted} then 1 end)::int`,
        })
        .from(externalVendors)
        .leftJoin(dispositionItems, eq(externalVendors.id, dispositionItems.vendorId))
        .leftJoin(rmaLineItems, eq(dispositionItems.rmaLineItemId, rmaLineItems.id))
        .leftJoin(rmaRecords, eq(rmaLineItems.rmaId, rmaRecords.id))
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .groupBy(externalVendors.id)
        .orderBy(desc(sql`count(distinct ${rmaRecords.id})`));

      return rows;
    },
  },

  // --------------------------------------------------------------------------
  // 12. eBay Relisting & Reserved Stock Log Report
  // --------------------------------------------------------------------------
  "relisting-log": {
    id: "relisting-log",
    title: "Items listed again on eBay",
    description: "See which items were approved to list again, the eBay account, and new item numbers.",
    category: "DISPOSITION",
    columns: [
      { key: "rmaNumber", label: "Return number" },
      { key: "sku", label: "Item code" },
      { key: "targetAccount", label: "eBay account" },
      { key: "relistNewItemId", label: "New eBay item number" },
      { key: "quantity", label: "Items listed again" },
      { key: "isExecuted", label: "Set aside in stock" },
      { key: "createdAt", label: "Date" },
    ],
    async execute(filters, user) {
      const allowedAccounts = getEffectiveAccountFilter(user, filters.accountId, filters.accountIds);
      const conditions = [
        eq(rmaRecords.isArchived, false),
        eq(dispositionItems.dispositionChannel, "RELIST"),
        ...buildDateRangeFilter(dispositionItems.createdAt, filters.startDate, filters.endDate),
      ];
      if (allowedAccounts !== null) {
        if (allowedAccounts.length === 0) return [];
        conditions.push(inArray(rmaRecords.ebayAccountId, allowedAccounts));
      }

      const rows = await db
        .select({
          rmaNumber: rmaRecords.rmaNumber,
          sku: rmaLineItems.sku,
          targetAccount: ebayAccounts.accountName,
          relistNewItemId: dispositionItems.relistNewItemId,
          quantity: dispositionItems.quantity,
          isExecuted: dispositionItems.isExecuted,
          createdAt: dispositionItems.createdAt,
        })
        .from(dispositionItems)
        .innerJoin(rmaLineItems, eq(dispositionItems.rmaLineItemId, rmaLineItems.id))
        .innerJoin(rmaRecords, eq(rmaLineItems.rmaId, rmaRecords.id))
        .leftJoin(ebayAccounts, eq(dispositionItems.relistEbayAccountId, ebayAccounts.id))
        .where(and(...conditions))
        .orderBy(desc(dispositionItems.createdAt))
        .limit(filters.limit || 500);

      return rows;
    },
  },

  // --------------------------------------------------------------------------
  // 13. Authoritative Inventory Movement Ledger Report
  // --------------------------------------------------------------------------
  "movement-ledger": {
    id: "movement-ledger",
    title: "Stock changes",
    description: "Review stock changes across work areas and item statuses.",
    category: "INVENTORY",
    columns: [
      { key: "movementNumber", label: "Stock change" },
      { key: "sku", label: "Item code" },
      { key: "quantity", label: "Number of items" },
      { key: "movementType", label: "Change" },
      { key: "sourceState", label: "From" },
      { key: "destinationState", label: "To" },
      { key: "actorId", label: "Team member ID" },
      { key: "sourceReferenceType", label: "Related item type" },
      { key: "sourceReferenceId", label: "Related item ID" },
      { key: "reason", label: "Reason" },
      { key: "createdAt", label: "Date" },
    ],
    async execute(filters) {
      const conditions = [
        ...buildDateRangeFilter(inventoryMovements.createdAt, filters.startDate, filters.endDate),
      ];

      const rows = await db
        .select({
          movementNumber: inventoryMovements.movementNumber,
          sku: inventoryMovements.sku,
          quantity: inventoryMovements.quantity,
          movementType: inventoryMovements.movementType,
          sourceState: inventoryMovements.sourceState,
          destinationState: inventoryMovements.destinationState,
          actorId: inventoryMovements.actorId,
          sourceReferenceType: inventoryMovements.sourceReferenceType,
          sourceReferenceId: inventoryMovements.sourceReferenceId,
          reason: inventoryMovements.reason,
          createdAt: inventoryMovements.createdAt,
        })
        .from(inventoryMovements)
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(desc(inventoryMovements.createdAt))
        .limit(filters.limit || 500);

      return rows;
    },
  },

  // --------------------------------------------------------------------------
  // 14. Real-Time Stock Balances by Location & State Report
  // --------------------------------------------------------------------------
  "current-balances": {
    id: "current-balances",
    title: "Current stock",
    description: "See items in stock, set aside, and available by item code and work area.",
    category: "INVENTORY",
    columns: [
      { key: "sku", label: "Item code" },
      { key: "locationCode", label: "Work area code" },
      { key: "locationType", label: "Work area type" },
      { key: "state", label: "Item status" },
      { key: "quantityOnHand", label: "On hand" },
      { key: "quantityAllocated", label: "Set aside" },
      { key: "availableForPick", label: "Available" },
      { key: "updatedAt", label: "Last updated" },
    ],
    async execute(filters) {
      const rows = await db
        .select({
          sku: inventoryBalances.sku,
          locationCode: warehouseLocations.code,
          locationType: warehouseLocations.locationType,
          state: inventoryBalances.state,
          quantityOnHand: inventoryBalances.quantityOnHand,
          quantityAllocated: inventoryBalances.quantityAllocated,
          availableForPick: sql<number>`(${inventoryBalances.quantityOnHand} - ${inventoryBalances.quantityAllocated})::int`,
          updatedAt: inventoryBalances.updatedAt,
        })
        .from(inventoryBalances)
        .innerJoin(warehouseLocations, eq(inventoryBalances.locationId, warehouseLocations.id))
        .where(sql`${inventoryBalances.quantityOnHand} > 0`)
        .orderBy(inventoryBalances.sku, inventoryBalances.state)
        .limit(filters.limit || 500);

      return rows;
    },
  },

  // --------------------------------------------------------------------------
  // 15. RMA Return & Quarantine Aging Ledger Report
  // --------------------------------------------------------------------------
  "aging-report": {
    id: "aging-report",
    title: "Returns by waiting time",
    description: "See how long each return has been in its current status.",
    category: "RMA",
    columns: [
      { key: "rmaNumber", label: "Return number" },
      { key: "accountName", label: "eBay account" },
      { key: "status", label: "Status" },
      { key: "buyerUsername", label: "Buyer" },
      { key: "hoursInState", label: "Hours in this step" },
      { key: "agingTier", label: "Wait time" },
      { key: "createdAt", label: "Date received" },
    ],
    async execute(filters, user) {
      const allowedAccounts = getEffectiveAccountFilter(user, filters.accountId, filters.accountIds);
      const conditions = [
        eq(rmaRecords.isArchived, false),
        ...buildDateRangeFilter(rmaRecords.createdAt, filters.startDate, filters.endDate),
      ];
      if (allowedAccounts !== null) {
        if (allowedAccounts.length === 0) return [];
        conditions.push(inArray(rmaRecords.ebayAccountId, allowedAccounts));
      }

      const rows = await db
        .select({
          rmaNumber: rmaRecords.rmaNumber,
          accountName: ebayAccounts.accountName,
          status: rmaRecords.status,
          buyerUsername: rmaRecords.buyerUsername,
          hoursInState: sql<number>`round(extract(epoch from (now() - ${rmaRecords.updatedAt})) / 3600)::int`,
          agingTier: sql<string>`case
            when extract(epoch from (now() - ${rmaRecords.updatedAt})) / 3600 <= 24 then '0-24h Normal'
            when extract(epoch from (now() - ${rmaRecords.updatedAt})) / 3600 <= 48 then '24-48h Warning'
            when extract(epoch from (now() - ${rmaRecords.updatedAt})) / 3600 <= 72 then '48-72h Urgent'
            else '>72h Critical SLA'
          end`,
          createdAt: rmaRecords.createdAt,
        })
        .from(rmaRecords)
        .leftJoin(ebayAccounts, eq(rmaRecords.ebayAccountId, ebayAccounts.id))
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(desc(sql`extract(epoch from (now() - ${rmaRecords.updatedAt}))`))
        .limit(filters.limit || 500);

      return rows;
    },
  },

  // --------------------------------------------------------------------------
  // 16. Operator Workload & Productivity Report
  // --------------------------------------------------------------------------
  "workload-report": {
    id: "workload-report",
    title: "Team activity",
    description: "See returns created and shipments sent by each team member.",
    category: "GOVERNANCE",
    columns: [
      { key: "name", label: "Team member" },
      { key: "email", label: "Email" },
      { key: "role", label: "Role" },
      { key: "rmasCreated", label: "Returns opened" },
      { key: "shipmentsDispatched", label: "Shipments sent" },
    ],
    async execute() {
      const rows = await db
        .select({
          name: users.name,
          email: users.email,
          role: users.role,
          rmasCreated: sql<number>`count(distinct ${rmaRecords.id})::int`,
          shipmentsDispatched: sql<number>`count(distinct ${outboundShipments.id})::int`,
        })
        .from(users)
        .leftJoin(rmaRecords, and(eq(users.id, rmaRecords.createdBy), eq(rmaRecords.isArchived, false)))
        .leftJoin(outboundShipments, eq(users.id, outboundShipments.dispatchedBy))
        .groupBy(users.id)
        .orderBy(users.role, users.name);

      return rows;
    },
  },

  // --------------------------------------------------------------------------
  // 17. Outbound Shipping Dispatch Log Report
  // --------------------------------------------------------------------------
  "dispatch-log": {
    id: "dispatch-log",
    title: "Shipments sent",
    description: "Track shipments sent, delivery companies, tracking numbers, and dates.",
    category: "SHIPPING",
    columns: [
      { key: "shipmentNumber", label: "Shipment number" },
      { key: "customerName", label: "Recipient" },
      { key: "carrier", label: "Delivery company" },
      { key: "trackingNumber", label: "Tracking number" },
      { key: "packageCount", label: "Packages" },
      { key: "dispatchedBy", label: "Sent by" },
      { key: "dispatchedAt", label: "Shipped" },
    ],
    async execute(filters) {
      const conditions = [
        eq(outboundShipments.status, "DISPATCHED"),
        ...buildDateRangeFilter(outboundShipments.dispatchedAt, filters.startDate, filters.endDate),
      ];

      const rows = await db
        .select({
          shipmentNumber: outboundShipments.shipmentNumber,
          customerName: outboundShipments.customerName,
          carrier: outboundShipments.carrier,
          trackingNumber: outboundShipments.trackingNumber,
          packageCount: outboundShipments.packageCount,
          dispatchedBy: outboundShipments.dispatchedBy,
          dispatchedAt: outboundShipments.dispatchedAt,
        })
        .from(outboundShipments)
        .where(and(...conditions))
        .orderBy(desc(outboundShipments.dispatchedAt))
        .limit(filters.limit || 500);

      return rows;
    },
  },

  // --------------------------------------------------------------------------
  // 18. Warehouse Dock & Line Discrepancies Report
  // --------------------------------------------------------------------------
  "discrepancies": {
    id: "discrepancies",
    title: "Check-in issues",
    description: "Review items missing, damaged, or incorrect when checked in.",
    category: "RMA",
    columns: [
      { key: "rmaNumber", label: "Return number" },
      { key: "accountName", label: "eBay account" },
      { key: "sku", label: "Expected item code" },
      { key: "quantityExpected", label: "Items expected" },
      { key: "quantityReceived", label: "Items checked in" },
      { key: "discrepancyType", label: "Issue" },
      { key: "conditionNotes", label: "Condition notes" },
      { key: "createdAt", label: "Reported on" },
    ],
    async execute(filters, user) {
      const allowedAccounts = getEffectiveAccountFilter(user, filters.accountId, filters.accountIds);
      const conditions = [
        sql`${physicalReceivingItems.discrepancyType} != 'NONE'`,
        eq(rmaRecords.isArchived, false),
        ...buildDateRangeFilter(physicalReceivingItems.createdAt, filters.startDate, filters.endDate),
      ];
      if (allowedAccounts !== null) {
        if (allowedAccounts.length === 0) return [];
        conditions.push(inArray(rmaRecords.ebayAccountId, allowedAccounts));
      }

      const rows = await db
        .select({
          rmaNumber: rmaRecords.rmaNumber,
          accountName: ebayAccounts.accountName,
          sku: rmaLineItems.sku,
          quantityExpected: physicalReceivingItems.quantityExpected,
          quantityReceived: physicalReceivingItems.quantityReceived,
          discrepancyType: physicalReceivingItems.discrepancyType,
          conditionNotes: physicalReceivingItems.conditionNotes,
          createdAt: physicalReceivingItems.createdAt,
        })
        .from(physicalReceivingItems)
        .innerJoin(rmaLineItems, eq(physicalReceivingItems.rmaLineItemId, rmaLineItems.id))
        .innerJoin(rmaRecords, eq(rmaLineItems.rmaId, rmaRecords.id))
        .leftJoin(ebayAccounts, eq(rmaRecords.ebayAccountId, ebayAccounts.id))
        .where(and(...conditions))
        .orderBy(desc(physicalReceivingItems.createdAt))
        .limit(filters.limit || 500);

      return rows;
    },
  },

  // --------------------------------------------------------------------------
  // 19. Outbound Fulfillment & Shipment History Report
  // --------------------------------------------------------------------------
  "shipment-history": {
    id: "shipment-history",
    title: "Shipment history",
    description: "Review orders, gathered items, and packages over time.",
    category: "SHIPPING",
    columns: [
      { key: "shipmentNumber", label: "Shipment number" },
      { key: "customerName", label: "Customer name" },
      { key: "carrier", label: "Delivery company" },
      { key: "trackingNumber", label: "Tracking number" },
      { key: "status", label: "Status" },
      { key: "packageCount", label: "Packages" },
      { key: "createdAt", label: "Order date" },
      { key: "dispatchedAt", label: "Date sent" },
    ],
    async execute(filters) {
      const conditions = [
        ...buildDateRangeFilter(outboundShipments.createdAt, filters.startDate, filters.endDate),
      ];

      const rows = await db
        .select({
          shipmentNumber: outboundShipments.shipmentNumber,
          customerName: outboundShipments.customerName,
          carrier: outboundShipments.carrier,
          trackingNumber: outboundShipments.trackingNumber,
          status: outboundShipments.status,
          packageCount: outboundShipments.packageCount,
          createdAt: outboundShipments.createdAt,
          dispatchedAt: outboundShipments.dispatchedAt,
        })
        .from(outboundShipments)
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(desc(outboundShipments.createdAt))
        .limit(filters.limit || 500);

      return rows;
    },
  },
};

const ACCOUNT_SCOPED_REPORT_IDS = new Set([
  "rma-master",
  "account-summary",
  "monthly-trend",
  "sku-returns",
  "return-reasons",
  "item-performance",
  "disposition-summary",
  "restock-log",
  "scrap-log",
  "vendor-returns",
  "vendor-credits",
  "relisting-log",
  "aging-report",
  "discrepancies",
]);

export function canRunReport(reportId: string, user: UserSessionContext): boolean {
  if (!REPORT_DEFINITIONS[reportId]) return false;
  if (hasPermission(user, PERMISSIONS.REPORT_VIEW_ALL)) return true;
  return hasPermission(user, PERMISSIONS.REPORT_VIEW_SCOPED) && ACCOUNT_SCOPED_REPORT_IDS.has(reportId);
}

/**
 * List all available operational reports metadata
 */
export function listReports(user?: UserSessionContext): Array<Omit<ReportDefinition, "execute">> {
  return Object.values(REPORT_DEFINITIONS)
    .filter(({ id }) => user === undefined || canRunReport(id, user))
    .map(({ id, title, description, category, columns }) => ({
      id,
      title,
      description,
      category,
      columns,
    }));
}

/**
 * Execute a specific report by ID enforcing RBAC permissions and account scoping
 */
export async function runReport(
  reportId: string,
  filters: ReportFilters,
  user: UserSessionContext
): Promise<{ definition: Omit<ReportDefinition, "execute">; data: Record<string, any>[] }> {
  const validatedFilters = validateReportFilters(filters);
  const def = REPORT_DEFINITIONS[reportId];
  if (!def) {
    throw new ReportNotFoundError(reportId);
  }

  // RBAC Permission Check for Report Viewing
  const hasViewAll = hasPermission(user, PERMISSIONS.REPORT_VIEW_ALL);
  const hasViewScoped = hasPermission(user, PERMISSIONS.REPORT_VIEW_SCOPED);

  if (!hasViewAll && !hasViewScoped) {
    throw new ForbiddenError(
      "You don't have access to view reports."
    );
  }

  // Account operators may only use reports whose underlying rows are tied to an RMA
  // and filtered by that RMA's assigned eBay account. Other reports aggregate or
  // expose warehouse-wide, workforce, or outbound customer data.
  if (hasViewScoped && !hasViewAll && !ACCOUNT_SCOPED_REPORT_IDS.has(reportId)) {
    throw new ForbiddenError(
      "This report includes information you don't have access to. Choose another report."
    );
  }

  const data = await def.execute(validatedFilters, user);
  const { id, title, description, category, columns } = def;

  return {
    definition: { id, title, description, category, columns },
    data,
  };
}

/**
 * Format report rows to CSV buffer/string using fast-csv
 */
export async function exportReportToCsv(
  columns: ReportColumn[],
  data: Record<string, any>[]
): Promise<string> {
  const formattedRows = data.map((row) => {
    const formatted: Record<string, any> = {};
    for (const col of columns) {
      const val = formatReportValue(col.key, row[col.key]);
      if (val instanceof Date) {
        formatted[col.label] = val.toISOString();
      } else if (val === null || val === undefined) {
        formatted[col.label] = "";
      } else if (typeof val === "string" && /^\s*[=+\-@]/.test(val)) {
        // Prefix spreadsheet formula triggers so user-controlled text is not
        // evaluated when a CSV is opened in Excel or similar software.
        formatted[col.label] = `'${val}`;
      } else {
        formatted[col.label] = val;
      }
    }
    return formatted;
  });

  return csv.writeToString(formattedRows, { headers: true });
}

/**
 * Format report rows to an XLSX buffer using ExcelJS.
 */
export async function exportReportToXlsx(
  sheetName: string,
  columns: ReportColumn[],
  data: Record<string, any>[]
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const safeSheetName = sheetName.replace(/[\\/?*[\]]/g, "_").slice(0, 31);
  const worksheet = workbook.addWorksheet(safeSheetName || "Report");
  worksheet.addRow(columns.map((column) => column.label));

  for (const row of data) {
    worksheet.addRow(columns.map((column) => {
      const value = formatReportValue(column.key, row[column.key]);
      if (value instanceof Date) return value.toISOString();
      return value ?? "";
    }));
  }

  return Buffer.from(await workbook.xlsx.writeBuffer());
}
