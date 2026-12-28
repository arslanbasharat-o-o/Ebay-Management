import { z } from "zod";
import { ReportingApiError } from "./access";

const date = z.iso.date();
const common = {
  startDate: date.optional(),
  endDate: date.optional(),
  accountId: z.string().uuid().optional(),
};

const reportQuery = z.object({
  ...common,
  limit: z.coerce.number().int().min(1).max(1000).default(100),
  offset: z.coerce.number().int().min(0).max(9998).default(0),
}).strict().refine(value => value.offset + value.limit < 10_000);
const analyticsQuery = z.object({
  ...common,
  destination: z.enum(["ALL", "WAREHOUSE", "SUPPLIER", "DISPOSED"]).optional(),
  search: z.string().trim().max(200).optional(),
}).strict();

function queryObject(params: URLSearchParams) {
  const result: Record<string, string> = {};
  for (const [key, value] of params) {
    if (Object.hasOwn(result, key)) throw new ReportingApiError(400, "Duplicate query parameter.");
    result[key] = value;
  }
  return result;
}

function validateDates(value: { startDate?: string; endDate?: string }) {
  if (value.startDate && value.endDate && value.startDate > value.endDate) {
    throw new ReportingApiError(400, "The start date must be on or before the end date.");
  }
}

export function reportFilterSupport(reportId: string) {
  return {
    dates: reportId !== "current-balances",
    accountId: reportId !== "current-balances" && reportId !== "movement-ledger",
  };
}

export function parseReportQuery(params: URLSearchParams, reportId: string) {
  const parsed = reportQuery.safeParse(queryObject(params));
  if (!parsed.success) throw new ReportingApiError(400, "Check the report filters, limit and offset.");
  validateDates(parsed.data);
  const support = reportFilterSupport(reportId);
  if ((!support.dates && (parsed.data.startDate || parsed.data.endDate)) ||
      (!support.accountId && parsed.data.accountId)) {
    throw new ReportingApiError(400, "This report does not support the requested filter.");
  }
  return parsed.data;
}

export function parseAnalyticsQuery(params: URLSearchParams) {
  const parsed = analyticsQuery.safeParse(queryObject(params));
  if (!parsed.success) throw new ReportingApiError(400, "Check the analytics filters.");
  validateDates(parsed.data);
  return parsed.data;
}
