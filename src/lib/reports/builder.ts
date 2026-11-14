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
import {
  eq,
  and,
  or,
  inArray,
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
import { PERMISSIONS, ROLES } from "@/lib/rbac/roles";
import * as csv from "fast-csv";
import * as XLSX from "xlsx";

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
    super("We couldn't find this report. Choose another report and try again.");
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
  const isOperator = user.role === ROLES.EBAY_ACCOUNT_OPERATOR;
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
      { key: "rmaNumber", label: "RMA Number" },
      { key: "accountName", label: "eBay Account" },
      { key: "returnRequestId", label: "Return Request ID" },
      { key: "orderId", label: "Order ID" },
      { key: "buyerUsername", label: "Buyer Username" },
      { key: "status", label: "Current Status" },
      { key: "reasonCategory", label: "Return Reason" },
      { key: "carrier", label: "Carrier" },
      { key: "trackingNumber", label: "Tracking Number" },
      { key: "totalLines", label: "Line Items" },
      { key: "totalQuantity", label: "Total Units" },
      { key: "createdAt", label: "Created" },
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
    description: "Compare return volume, status, and expected units across your eBay accounts.",
    category: "RMA",
    columns: [
      { key: "accountName", label: "Account Name" },
      { key: "accountCode", label: "Account Code" },
      { key: "sellerUsername", label: "Seller Username" },
      { key: "totalRmas", label: "Total RMAs" },
      { key: "activeRmas", label: "Active Returns" },
      { key: "completedRmas", label: "Completed RMAs" },
      { key: "cancelledRmas", label: "Cancelled RMAs" },
      { key: "totalUnitsReturned", label: "Units Expected" },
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
          activeRmas: sql<number>`count(distinct case when ${rmaRecords.status} not in ('COMPLETED', 'CANCELLED') then ${rmaRecords.id} end)::int`,
          completedRmas: sql<number>`count(distinct case when ${rmaRecords.status} = 'COMPLETED' then ${rmaRecords.id} end)::int`,
          cancelledRmas: sql<number>`count(distinct case when ${rmaRecords.status} = 'CANCELLED' then ${rmaRecords.id} end)::int`,
          totalUnitsReturned: sql<number>`coalesce(sum(${rmaLineItems.expectedQuantity}), 0)::int`,
        })
        .from(ebayAccounts)
        .leftJoin(rmaRecords, eq(ebayAccounts.id, rmaRecords.ebayAccountId))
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
    description: "Track returns created, completed, and canceled each month, along with expected units.",
    category: "RMA",
    columns: [
      { key: "month", label: "Month" },
      { key: "totalCreated", label: "RMAs Created" },
      { key: "completedCount", label: "RMAs Completed" },
      { key: "cancelledCount", label: "RMAs Cancelled" },
      { key: "activeCount", label: "Active Returns" },
      { key: "totalUnits", label: "Units Expected" },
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
          month: sql<string>`to_char(${rmaRecords.createdAt}, 'YYYY-MM')`,
          totalCreated: sql<number>`count(distinct ${rmaRecords.id})::int`,
          completedCount: sql<number>`count(distinct case when ${rmaRecords.status} = 'COMPLETED' then ${rmaRecords.id} end)::int`,
          cancelledCount: sql<number>`count(distinct case when ${rmaRecords.status} = 'CANCELLED' then ${rmaRecords.id} end)::int`,
          activeCount: sql<number>`count(distinct case when ${rmaRecords.status} not in ('COMPLETED', 'CANCELLED') then ${rmaRecords.id} end)::int`,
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
    description: "See which eBay item IDs and SKUs are returned most often.",
    category: "RMA",
    columns: [
      { key: "itemId", label: "eBay Item ID" },
      { key: "sku", label: "SKU" },
      { key: "title", label: "Product Title" },
      { key: "returnCount", label: "Returns" },
      { key: "unitsExpected", label: "Units Expected" },
      { key: "unitsReceived", label: "Units Received" },
    ],
    async execute(filters, user) {
      const allowedAccounts = getEffectiveAccountFilter(user, filters.accountId, filters.accountIds);
      const conditions = [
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
      { key: "reasonCategory", label: "Return Reason Category" },
      { key: "rmaCount", label: "Total Returns" },
      { key: "totalQuantity", label: "Total Units Impacted" },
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
    title: "Results by item",
    description: "Compare received, restocked, scrapped, and relisted units by eBay item ID and SKU.",
    category: "DISPOSITION",
    columns: [
      { key: "itemId", label: "eBay Item ID" },
      { key: "sku", label: "SKU" },
      { key: "title", label: "Product Title" },
      { key: "lineItemsCount", label: "Line Items" },
      { key: "unitsExpected", label: "Units Expected" },
      { key: "unitsReceived", label: "Units Received" },
      { key: "unitsRestocked", label: "Units Restocked" },
      { key: "unitsScrapped", label: "Units Scrapped" },
      { key: "unitsRelisted", label: "Units Relisted" },
    ],
    async execute(filters, user) {
      const allowedAccounts = getEffectiveAccountFilter(user, filters.accountId, filters.accountIds);
      const conditions = [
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
    title: "Disposition by channel",
    description: "See how units are split across restock, relisting, vendor returns, repairs, scrap, and hold.",
    category: "DISPOSITION",
    columns: [
      { key: "dispositionChannel", label: "Disposition Channel" },
      { key: "totalDecisions", label: "Decisions Count" },
      { key: "totalQuantity", label: "Total Units" },
      { key: "executedQuantity", label: "Executed Units" },
    ],
    async execute(filters, user) {
      const allowedAccounts = getEffectiveAccountFilter(user, filters.accountId, filters.accountIds);
      const conditions = [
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
    title: "Restock activity",
    description: "See which units were restocked and where they were placed.",
    category: "DISPOSITION",
    columns: [
      { key: "rmaNumber", label: "RMA Number" },
      { key: "sku", label: "SKU" },
      { key: "quantity", label: "Units Restocked" },
      { key: "conditionGrade", label: "Condition Grade" },
      { key: "locationCode", label: "Destination Bin" },
      { key: "isExecuted", label: "Executed" },
      { key: "executedAt", label: "Completed" },
    ],
    async execute(filters, user) {
      const allowedAccounts = getEffectiveAccountFilter(user, filters.accountId, filters.accountIds);
      const conditions = [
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
    title: "Scrap approvals",
    description: "Review approved scrap items, reasons, and approvers.",
    category: "DISPOSITION",
    columns: [
      { key: "rmaNumber", label: "RMA Number" },
      { key: "sku", label: "SKU" },
      { key: "quantity", label: "Units Scrapped" },
      { key: "scrapReason", label: "Scrap Reason" },
      { key: "approverEmail", label: "Approved By" },
      { key: "isExecuted", label: "Executed" },
      { key: "executedAt", label: "Completed" },
    ],
    async execute(filters, user) {
      const allowedAccounts = getEffectiveAccountFilter(user, filters.accountId, filters.accountIds);
      const conditions = [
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
    title: "Vendor returns",
    description: "Track defective items returned to vendors and their vendor RMA numbers.",
    category: "DISPOSITION",
    columns: [
      { key: "vendorName", label: "Vendor Name" },
      { key: "vendorRmaNumber", label: "Vendor RMA" },
      { key: "vendorTrackingNumber", label: "Tracking Number" },
      { key: "sku", label: "SKU" },
      { key: "quantity", label: "Quantity" },
      { key: "isExecuted", label: "Dispatched" },
      { key: "createdAt", label: "Created" },
    ],
    async execute(filters, user) {
      const allowedAccounts = getEffectiveAccountFilter(user, filters.accountId, filters.accountIds);
      const conditions = [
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
    title: "Returns by vendor",
    description: "Compare return volume and outstanding units by vendor.",
    category: "DISPOSITION",
    columns: [
      { key: "vendorName", label: "Vendor Name" },
      { key: "vendorCode", label: "Vendor Code" },
      { key: "totalRmas", label: "Vendor RMAs" },
      { key: "unitsReturned", label: "Units Returned" },
      { key: "activeReturns", label: "Pending Returns" },
    ],
    async execute(filters, user) {
      const allowedAccounts = getEffectiveAccountFilter(user, filters.accountId, filters.accountIds);
      const conditions = [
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
    title: "eBay relisting activity",
    description: "See which items were approved for relisting, the target account, and new listing IDs.",
    category: "DISPOSITION",
    columns: [
      { key: "rmaNumber", label: "RMA" },
      { key: "sku", label: "SKU" },
      { key: "targetAccount", label: "Target eBay Account" },
      { key: "relistNewItemId", label: "New eBay Item ID" },
      { key: "quantity", label: "Units Relisted" },
      { key: "isExecuted", label: "Reserved in Stock" },
      { key: "createdAt", label: "Date" },
    ],
    async execute(filters, user) {
      const allowedAccounts = getEffectiveAccountFilter(user, filters.accountId, filters.accountIds);
      const conditions = [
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
    title: "Inventory movements",
    description: "Review stock movement history across locations and inventory states.",
    category: "INVENTORY",
    columns: [
      { key: "movementNumber", label: "Movement" },
      { key: "sku", label: "SKU" },
      { key: "quantity", label: "Quantity" },
      { key: "movementType", label: "Movement Type" },
      { key: "sourceState", label: "Source State" },
      { key: "destinationState", label: "Destination State" },
      { key: "actorId", label: "User ID" },
      { key: "sourceReferenceType", label: "Reference Type" },
      { key: "sourceReferenceId", label: "Reference ID" },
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
    description: "See stock on hand, allocated stock, and available units by SKU and location.",
    category: "INVENTORY",
    columns: [
      { key: "sku", label: "SKU" },
      { key: "locationCode", label: "Location Code" },
      { key: "locationType", label: "Location Type" },
      { key: "state", label: "Inventory State" },
      { key: "quantityOnHand", label: "On Hand" },
      { key: "quantityAllocated", label: "Allocated" },
      { key: "availableForPick", label: "Available to Pick" },
      { key: "updatedAt", label: "Last Updated" },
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
    title: "Returns by time in status",
    description: "See how long each return has been in its current status.",
    category: "RMA",
    columns: [
      { key: "rmaNumber", label: "RMA Number" },
      { key: "accountName", label: "eBay Account" },
      { key: "status", label: "Status" },
      { key: "buyerUsername", label: "Buyer" },
      { key: "hoursInState", label: "Hours in Current Status" },
      { key: "agingTier", label: "Age Group" },
      { key: "createdAt", label: "Intake Date" },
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
    description: "See returns created and shipments dispatched by each team member.",
    category: "GOVERNANCE",
    columns: [
      { key: "name", label: "Operator Name" },
      { key: "email", label: "Email" },
      { key: "role", label: "Role" },
      { key: "rmasCreated", label: "RMAs Created" },
      { key: "shipmentsDispatched", label: "Shipments Dispatched" },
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
        .leftJoin(rmaRecords, eq(users.id, rmaRecords.createdBy))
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
    title: "Outbound shipments",
    description: "Track dispatched shipments, carriers, tracking numbers, and dates.",
    category: "SHIPPING",
    columns: [
      { key: "shipmentNumber", label: "Shipment #" },
      { key: "customerName", label: "Recipient" },
      { key: "carrier", label: "Carrier" },
      { key: "trackingNumber", label: "Tracking Number" },
      { key: "packageCount", label: "Packages" },
      { key: "dispatchedBy", label: "Dispatcher ID" },
      { key: "dispatchedAt", label: "Dispatched" },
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
    title: "Receiving discrepancies",
    description: "Review short shipments, damaged items, and incorrect products reported at receiving.",
    category: "RMA",
    columns: [
      { key: "rmaNumber", label: "RMA Number" },
      { key: "accountName", label: "eBay Account" },
      { key: "sku", label: "Expected SKU" },
      { key: "quantityExpected", label: "Units Expected" },
      { key: "quantityReceived", label: "Units Received" },
      { key: "discrepancyType", label: "Discrepancy Type" },
      { key: "conditionNotes", label: "Condition Notes" },
      { key: "createdAt", label: "Reported On" },
    ],
    async execute(filters, user) {
      const allowedAccounts = getEffectiveAccountFilter(user, filters.accountId, filters.accountIds);
      const conditions = [
        sql`${physicalReceivingItems.discrepancyType} != 'NONE'`,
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
    description: "Review customer orders, picking activity, and packages over time.",
    category: "SHIPPING",
    columns: [
      { key: "shipmentNumber", label: "Shipment #" },
      { key: "customerName", label: "Customer Name" },
      { key: "carrier", label: "Carrier" },
      { key: "trackingNumber", label: "Tracking Number" },
      { key: "status", label: "Status" },
      { key: "packageCount", label: "Packages" },
      { key: "createdAt", label: "Order Created" },
      { key: "dispatchedAt", label: "Dispatched Date" },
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
  if (hasPermission(user.role, PERMISSIONS.REPORT_VIEW_ALL)) return true;
  return hasPermission(user.role, PERMISSIONS.REPORT_VIEW_SCOPED) && ACCOUNT_SCOPED_REPORT_IDS.has(reportId);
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
  const hasViewAll = hasPermission(user.role, PERMISSIONS.REPORT_VIEW_ALL);
  const hasViewScoped = hasPermission(user.role, PERMISSIONS.REPORT_VIEW_SCOPED);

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
      const val = row[col.key];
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
 * Format report rows to XLSX Buffer using xlsx
 */
export function exportReportToXlsx(
  sheetName: string,
  columns: ReportColumn[],
  data: Record<string, any>[]
): Buffer {
  const formattedRows = data.map((row) => {
    const formatted: Record<string, any> = {};
    for (const col of columns) {
      const val = row[col.key];
      if (val instanceof Date) {
        formatted[col.label] = val.toISOString();
      } else if (val === null || val === undefined) {
        formatted[col.label] = "";
      } else {
        formatted[col.label] = val;
      }
    }
    return formatted;
  });

  const worksheet = XLSX.utils.json_to_sheet(formattedRows);
  const workbook = XLSX.utils.book_new();
  const safeSheetName = sheetName.replace(/[\\/?*[\]]/g, "_").slice(0, 31);
  XLSX.utils.book_append_sheet(workbook, worksheet, safeSheetName || "Report");

  return XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer;
}
