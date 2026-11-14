import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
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
    await getSessionTokenFromCookies(req.cookies);

  if (!sessionToken) {
    try {
      const cookieStore = await cookies();
      sessionToken =
        await getSessionTokenFromCookies(cookieStore);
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
    permissions: validated.permissions,
  };
}

export async function GET(req: NextRequest) {
  try {
    const session = await getSession(req);
    if (!session) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const query = searchParams.get("q") || "";
    const rawType = (searchParams.get("type") || "ALL").toUpperCase();
    const entityTypes = ["ALL", "RMA", "SHIPMENT", "INVENTORY", "VENDOR"] as const;
    if (!entityTypes.includes(rawType as (typeof entityTypes)[number])) {
      return NextResponse.json({ error: "Choose a valid search type." }, { status: 400 });
    }
    const type = rawType as (typeof entityTypes)[number];
    const rawPage = searchParams.get("page");
    const rawLimit = searchParams.get("limit");
    const parsedPage = rawPage === null ? 1 : Number(rawPage);
    const parsedLimit = rawLimit === null ? 20 : Number(rawLimit);
    if (
      !Number.isSafeInteger(parsedPage) ||
      parsedPage < 1 ||
      !Number.isSafeInteger(parsedLimit) ||
      parsedLimit < 1
    ) {
      return NextResponse.json({ error: "Check your search filters and try again." }, { status: 400 });
    }
    const page = Math.min(parsedPage, 1_000_000);
    const limit = Math.min(parsedLimit, 100);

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
      { error: error.message || "Couldn't run the search. Try again." },
      { status: error.statusCode || 500 }
    );
  }
}
