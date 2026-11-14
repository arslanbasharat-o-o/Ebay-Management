import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { validateAndTouchSession } from "@/lib/auth/session-guard";
import { executeGlobalSearch, type SearchEntityType } from "@/lib/search/service";
import type { UserSessionContext } from "@/lib/rbac/permissions";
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
      // In test runner outside request scope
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

export async function GET(req: NextRequest) {
  try {
    const session = await getSession(req);
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const query = searchParams.get("q") || "";
    const rawType = (searchParams.get("type") || "ALL").toUpperCase();
    const entityTypes = ["ALL", "RMA", "SHIPMENT", "INVENTORY", "VENDOR"] as const;
    if (!entityTypes.includes(rawType as (typeof entityTypes)[number])) {
      return NextResponse.json({ error: "Invalid search type" }, { status: 400 });
    }
    const type = rawType as (typeof entityTypes)[number];
    const parsePositiveInteger = (value: string | null, fallback: number, max: number) => {
      if (value === null) return fallback;
      const parsed = Number(value);
      return Number.isSafeInteger(parsed) && parsed > 0 ? Math.min(parsed, max) : fallback;
    };
    const page = parsePositiveInteger(searchParams.get("page"), 1, Number.MAX_SAFE_INTEGER);
    const limit = parsePositiveInteger(searchParams.get("limit"), 20, 100);

    const result = await executeGlobalSearch({
      query,
      user: session,
      entityType: type,
      page,
      limit,
    });

    return NextResponse.json(result);
  } catch (error: any) {
    console.error("Global search error:", error);
    return NextResponse.json(
      { error: error.message || "Failed to execute search" },
      { status: 500 }
    );
  }
}
