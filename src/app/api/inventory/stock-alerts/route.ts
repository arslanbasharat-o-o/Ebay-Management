import { hasAnyPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import {
  getStaleInventoryData,
  dispatchStaleInventoryNotifications,
} from "@/lib/inventory/stale-inventory-monitor";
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
    (await getSessionTokenFromCookies(req.cookies));

  if (!sessionToken) {
    try {
      const cookieStore = await cookies();
      sessionToken = await getSessionTokenFromCookies(cookieStore);
    } catch {
      // Test environment outside request scope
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

    if (!hasAnyPermission(session, [PERMISSIONS.INVENTORY_VIEW, PERMISSIONS.REPORT_VIEW_ALL, PERMISSIONS.REPORT_VIEW_SCOPED])) return NextResponse.json({ error: "You don't have access to stock alerts." }, { status: 403 });
    const data = await getStaleInventoryData(
      {
        thresholdDays: 10,
        tier: "ALL",
      },
      session
    );

    return NextResponse.json({
      success: true,
      totalAlerts: data.summary.totalStaleItems,
      summary: data.summary,
      alerts: data.staleItems.map((item) => ({
        id: `${item.listingId}-${item.sku}`,
        sku: item.sku,
        title: item.title,
        accountName: item.accountName,
        accountCode: item.accountCode,
        daysWithoutOrder: item.daysWithoutOrder,
        quantityOnHand: item.quantityOnHand,
        listedPriceCents: item.listedPriceCents,
        totalValuationCents: item.totalValuationCents,
        tier: item.tier,
        linkUrl: `/reports?tab=stale&search=${encodeURIComponent(item.sku)}`,
      })),
    });
  } catch (error) {
    console.error("GET /api/inventory/stock-alerts error:", error);
    return NextResponse.json(
      { error: "Couldn't load stock alerts." },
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

    if (!hasAnyPermission(session, [PERMISSIONS.NOTIFICATION_MANAGE, PERMISSIONS.LOCATION_MANAGE])) return NextResponse.json({ error: "You do not have permission to dispatch stock alerts." }, { status: 403 });
    const result = await dispatchStaleInventoryNotifications({
      actorId: session.userId,
      thresholdDays: 10,
    });

    return NextResponse.json(result);
  } catch (error) {
    console.error("POST /api/inventory/stock-alerts error:", error);
    return NextResponse.json(
      { error: "Couldn't dispatch stock alert notifications." },
      { status: 500 }
    );
  }
}
