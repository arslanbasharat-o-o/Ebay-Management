import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getReportsAnalytics, type AnalyticsFilters } from "@/lib/reports/analytics";
import type { UserSessionContext } from "@/lib/rbac/permissions";
import { hasPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS, type Role } from "@/lib/rbac/roles";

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
      sessionToken = await getSessionTokenFromCookies(cookieStore);
    } catch {
      // Test environment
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

export async function GET(req: NextRequest) {
  try {
    const session = await getSession(req);
    if (!session) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    if (
      !hasPermission(session, PERMISSIONS.REPORT_VIEW_ALL) &&
      !hasPermission(session, PERMISSIONS.REPORT_VIEW_SCOPED)
    ) {
      return NextResponse.json({ error: "You need permission to view reports." }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const filters: AnalyticsFilters = {
      startDate: searchParams.get("startDate"),
      endDate: searchParams.get("endDate"),
      accountId: searchParams.get("accountId"),
      destination: (searchParams.get("destination") as AnalyticsFilters["destination"]) || "ALL",
      search: searchParams.get("search"),
    };

    const analytics = await getReportsAnalytics(filters, session);
    return NextResponse.json({ success: true, analytics });
  } catch (error: any) {
    console.error("Reports analytics error:", error);
    return NextResponse.json(
      { error: error.message || "Couldn't load report analytics. Try again." },
      { status: error.statusCode || 500 }
    );
  }
}
