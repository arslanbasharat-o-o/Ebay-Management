import type { NextRequest } from "next/server";
import { requireReportingAccess, reportingError, reportingJson, ReportingApiError, auditReportingRead } from "@/lib/reporting/access";
import { parseAnalyticsQuery } from "@/lib/reporting/filters";
import { getReportsAnalytics } from "@/lib/reports/analytics";
import { hasPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const access = await requireReportingAccess(request);
    if (!access.key.allowAnalytics || !hasPermission(access.user, PERMISSIONS.REPORT_VIEW_ALL)) {
      throw new ReportingApiError(403, "This token cannot access analytics.");
    }
    const filters = parseAnalyticsQuery(request.nextUrl.searchParams);
    const analytics = await getReportsAnalytics(filters, access.user);
    await auditReportingRead(access, "analytics");
    return reportingJson({ analytics });
  } catch (error) {
    return reportingError(error);
  }
}
