import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { runReport, ReportValidationError, ReportNotFoundError } from "@/lib/reports/builder";
import { ForbiddenError, type UserSessionContext } from "@/lib/rbac/permissions";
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

    const { reportId } = await params;
    const { searchParams } = new URL(req.url);

    const startDate = searchParams.get("startDate");
    const endDate = searchParams.get("endDate");
    const accountId = searchParams.get("accountId");
    const rawAccountIds = searchParams.get("accountIds");
    const accountIds = rawAccountIds ? rawAccountIds.split(",").map((s) => s.trim()) : null;
    const rawLimit = searchParams.get("limit");
    const rawOffset = searchParams.get("offset");
    const parsedLimit = rawLimit === null ? undefined : Number(rawLimit);
    const parsedOffset = rawOffset === null ? undefined : Number(rawOffset);
    if (
      (parsedLimit !== undefined && (!Number.isSafeInteger(parsedLimit) || parsedLimit < 1)) ||
      (parsedOffset !== undefined &&
        (!Number.isSafeInteger(parsedOffset) || parsedOffset < 0 || parsedOffset > 1_000_000))
    ) {
      return NextResponse.json({ error: "Check the report filters and try again." }, { status: 400 });
    }
    const limit = parsedLimit === undefined ? undefined : Math.min(parsedLimit, 10_000);
    const offset = parsedOffset;

    const result = await runReport(
      reportId,
      { startDate, endDate, accountId, accountIds, limit, offset },
      session
    );

    return NextResponse.json(result);
  } catch (error: any) {
    console.error("Report execution error:", error);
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
      { error: error.message || "Couldn't run this report. Try again." },
      { status: 500 }
    );
  }
}
