import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { validateAndTouchSession } from "@/lib/auth/session-guard";
import { runReport } from "@/lib/reports/builder";
import type { UserSessionContext } from "@/lib/rbac/permissions";
import { ForbiddenError } from "@/lib/rbac/permissions";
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
    const limit = parsedLimit !== undefined && Number.isSafeInteger(parsedLimit) && parsedLimit > 0
      ? Math.min(parsedLimit, 10_000)
      : undefined;
    const offset = parsedOffset !== undefined && Number.isSafeInteger(parsedOffset) && parsedOffset >= 0
      ? parsedOffset
      : undefined;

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
    return NextResponse.json(
      { error: error.message || "Failed to execute report" },
      { status: 500 }
    );
  }
}
