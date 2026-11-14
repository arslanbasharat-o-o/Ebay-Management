import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { validateAndTouchSession } from "@/lib/auth/session-guard";
import {
  runReport,
  exportReportToCsv,
  exportReportToXlsx,
} from "@/lib/reports/builder";
import type { UserSessionContext } from "@/lib/rbac/permissions";
import { assertPermission, ForbiddenError } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { recordAuditLog } from "@/lib/audit/logger";
import type { Role } from "@/lib/rbac/roles";

async function getSession(req: NextRequest): Promise<UserSessionContext | null> {
  const testUserId = req.headers.get("x-user-id");
  const testUserRole = req.headers.get("x-user-role");
  if (process.env.NODE_ENV === "test" && testUserId && testUserRole) {
    const rawAccounts = req.headers.get("x-assigned-accounts");
    const assignedAccounts = rawAccounts
      ? rawAccounts.split(",").map((s) => s.trim()).filter(Boolean)
      : [];

    return {
      userId: testUserId,
      role: testUserRole as Role,
      email: `${testUserId}@txparts.internal`,
      assignedAccountIds: assignedAccounts,
      assignedLocationIds: [],
    };
  }

  let sessionToken =
    req.headers.get("x-session-token") ||
    req.cookies.get("txparts_session")?.value ||
    req.cookies.get("better-auth.session_token")?.value;

  if (!sessionToken) {
    try {
      const cookieStore = await cookies();
      sessionToken =
        cookieStore.get("txparts_session")?.value ||
        cookieStore.get("better-auth.session_token")?.value;
    } catch {
      // Test runner
    }
  }

  if (!sessionToken) return null;
  const validated = await validateAndTouchSession(sessionToken);
  if (!validated) return null;

  return {
    userId: validated.userId,
    role: validated.role,
    email: validated.email,
    assignedAccountIds: validated.assignedAccountIds,
    assignedLocationIds: validated.assignedLocationIds,
  };
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ reportId: string }> }
) {
  try {
    const session = await getSession(req);
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Server-Side RBAC Guard: Blocking unauthorized data exfiltration
    assertPermission(session, PERMISSIONS.REPORT_EXPORT);

    const { reportId } = await params;
    const { searchParams } = new URL(req.url);

    const format = (searchParams.get("format") || "csv").toLowerCase();
    const startDate = searchParams.get("startDate");
    const endDate = searchParams.get("endDate");
    const accountId = searchParams.get("accountId");
    const rawAccountIds = searchParams.get("accountIds");
    const accountIds = rawAccountIds ? rawAccountIds.split(",").map((s) => s.trim()) : null;

    const { definition, data } = await runReport(
      reportId,
      { startDate, endDate, accountId, accountIds, limit: 10000 },
      session
    );

    // Record immutable audit log entry for report data exfiltration
    await recordAuditLog({
      actorId: session.userId,
      actorEmail: session.email,
      actorRole: session.role,
      action: "REPORT_EXPORT",
      entityType: "REPORT",
      entityId: reportId,
      metadata: {
        format,
        reportId,
        rowCount: data.length,
        filters: { startDate, endDate, accountId },
      },
      requestIp: req.headers.get("x-forwarded-for") || "127.0.0.1",
      userAgent: req.headers.get("user-agent") || "txparts-export-client",
    });

    const dateStr = new Date().toISOString().split("T")[0];
    const filename = `${reportId}-${dateStr}.${format === "xlsx" ? "xlsx" : "csv"}`;

    if (format === "xlsx") {
      const xlsxBuffer = exportReportToXlsx(definition.title, definition.columns, data);
      return new NextResponse(new Uint8Array(xlsxBuffer), {
        status: 200,
        headers: {
          "Content-Type":
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="${filename}"`,
          "Content-Length": String(xlsxBuffer.length),
        },
      });
    }

    // Default: CSV export
    const csvContent = await exportReportToCsv(definition.columns, data);
    return new NextResponse(csvContent, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
  } catch (error: any) {
    console.error("Report export error:", error);
    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    return NextResponse.json(
      { error: error.message || "Failed to export report" },
      { status: 500 }
    );
  }
}
