import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { runReport, exportReportToCsv, exportReportToXlsx, ReportValidationError, ReportNotFoundError } from "@/lib/reports/builder";
import { assertPermission, ForbiddenError, type UserSessionContext } from "@/lib/rbac/permissions";
import { PERMISSIONS, type Role } from "@/lib/rbac/roles";
import { recordAuditLog } from "@/lib/audit/logger";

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
    await getSessionTokenFromCookies(req.cookies);

  if (!sessionToken) {
    try {
      const cookieStore = await cookies();
      sessionToken =
        await getSessionTokenFromCookies(cookieStore);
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
    permissions: validated.permissions,
  };
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ reportId: string }> }
) {
  try {
    const session = await getSession(req);
    if (!session) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    // Server-Side RBAC Guard: Blocking unauthorized data exfiltration
    assertPermission(session, PERMISSIONS.REPORT_EXPORT);

    const { reportId } = await params;
    const { searchParams } = new URL(req.url);

    const format = (searchParams.get("format") || "csv").toLowerCase();
    if (format !== "csv" && format !== "xlsx") {
      return NextResponse.json({ error: "Choose CSV or Excel as the file type." }, { status: 400 });
    }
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
        filters: { startDate, endDate, accountId, accountIds },
      },
      requestIp: req.headers.get("x-forwarded-for") ?? "unknown",
      userAgent: req.headers.get("user-agent") ?? "unknown",
    });

    const dateStr = new Date().toISOString().split("T")[0];
    const filename = `${definition.id}-${dateStr}.${format}`;

    if (format === "xlsx") {
      const xlsxBuffer = await exportReportToXlsx(definition.title, definition.columns, data);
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
    if (error instanceof ReportValidationError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    if (error instanceof ReportNotFoundError) {
      return NextResponse.json({ error: error.message }, { status: 404 });
    }
    return NextResponse.json(
      { error: error.message || "Couldn't export this report. Try again." },
      { status: 500 }
    );
  }
}
