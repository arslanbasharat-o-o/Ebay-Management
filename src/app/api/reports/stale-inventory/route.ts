import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import {
  getStaleInventoryData,
  dispatchStaleInventoryNotifications,
  type GetStaleInventoryFilters,
} from "@/lib/inventory/stale-inventory-monitor";
import type { UserSessionContext } from "@/lib/rbac/permissions";
import { hasFullAccessRole, hasPermission } from "@/lib/rbac/permissions";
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
    (await getSessionTokenFromCookies(req.cookies));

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

    const { searchParams } = new URL(req.url);
    const thresholdDays = searchParams.get("thresholdDays")
      ? parseInt(searchParams.get("thresholdDays")!, 10)
      : 10;
    const tier = (searchParams.get("tier") as GetStaleInventoryFilters["tier"]) || "ALL";
    const accountId = searchParams.get("accountId") || undefined;
    const search = searchParams.get("search") || undefined;

    const data = await getStaleInventoryData(
      {
        thresholdDays,
        tier,
        accountId,
        search,
      },
      session
    );

    return NextResponse.json({
      success: true,
      staleItems: data.staleItems,
      summary: data.summary,
    });
  } catch (error) {
    console.error("GET /api/reports/stale-inventory error:", error);
    return NextResponse.json(
      { error: "Couldn't load stale inventory data. Try again." },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await getSession(req);
    if (!session) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    // Must have permission to manage notifications or be admin/manager
    const canNotify =
      hasFullAccessRole(session) ||
      session.role === "MANAGER" ||
      hasPermission(session, PERMISSIONS.NOTIFICATION_MANAGE);

    if (!canNotify) {
      return NextResponse.json(
        { error: "You don't have permission to dispatch inventory alerts." },
        { status: 403 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const thresholdDays = typeof body.thresholdDays === "number" ? body.thresholdDays : 10;
    const accountId = typeof body.accountId === "string" && body.accountId !== "ALL" ? body.accountId : undefined;

    const result = await dispatchStaleInventoryNotifications({
      thresholdDays,
      accountId,
      actorId: session.userId,
    });

    return NextResponse.json(result);
  } catch (error) {
    console.error("POST /api/reports/stale-inventory error:", error);
    return NextResponse.json(
      { error: "Couldn't dispatch unsold inventory alerts. Try again." },
      { status: 500 }
    );
  }
}
