import type { NextRequest } from "next/server";
import { requireReportingAccess, reportingError, reportingJson, ReportingApiError, auditReportingRead } from "@/lib/reporting/access";
import { parseReportQuery } from "@/lib/reporting/filters";
import { runReport } from "@/lib/reports/builder";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, context: { params: Promise<{ reportId: string }> }) {
  try {
    const access = await requireReportingAccess(request);
    const { reportId } = await context.params;
    if (!access.key.reportIds.includes(reportId)) {
      throw new ReportingApiError(403, "This token cannot access that report.");
    }
    const filters = parseReportQuery(request.nextUrl.searchParams, reportId);
    const result = await runReport(reportId, {
      startDate: filters.startDate,
      endDate: filters.endDate,
      accountId: filters.accountId,
      limit: filters.offset + filters.limit + 1,
    }, access.user);
    const data = result.data.slice(filters.offset, filters.offset + filters.limit);
    const hasMore = result.data.length > filters.offset + filters.limit;
    const next = filters.offset + filters.limit;
    const nextOffset = hasMore && next < 9999 ? next : null;
    await auditReportingRead(access, reportId, data.length);
    return reportingJson({
      definition: result.definition,
      data,
      pagination: {
        offset: filters.offset, limit: filters.limit, hasMore, nextOffset,
        nextLimit: nextOffset === null ? null : Math.min(filters.limit, 9999 - nextOffset),
      },
    });
  } catch (error) {
    return reportingError(error);
  }
}
