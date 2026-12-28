import type { NextRequest } from "next/server";
import { requireReportingAccess, reportingError, reportingJson } from "@/lib/reporting/access";
import { hasPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { listReports } from "@/lib/reports/builder";
import { reportFilterSupport } from "@/lib/reporting/filters";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const { key, user } = await requireReportingAccess(request);
    const reports = listReports(user).filter(report => key.reportIds.includes(report.id))
      .map(report => ({ ...report, filters: reportFilterSupport(report.id), path: "/api/reporting/reports/" + report.id }));
    const analytics = key.allowAnalytics && hasPermission(user, PERMISSIONS.REPORT_VIEW_ALL);
    return reportingJson({
      reports,
      analytics: analytics ? { path: "/api/reporting/analytics" } : null,
      openapi: "/api/reporting/openapi",
      limits: { default: 100, maximum: 1000, maximumWindow: 9999 },
    });
  } catch (error) {
    return reportingError(error);
  }
}
