import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { and, asc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import { warehouseLocations } from "@/lib/db/schema";
import { assertPermission, ForbiddenError } from "@/lib/rbac/permissions";
import { PERMISSIONS, ROLES } from "@/lib/rbac/roles";
import { isLocationScopedOperationalRole } from "@/lib/rbac/scoping";

export async function GET(req: NextRequest) {
  try {
    let sessionToken =
      req.headers.get("x-session-token") ||
      await getSessionTokenFromCookies(req.cookies);

    if (!sessionToken) {
      const cookieStore = await cookies();
      sessionToken =
        await getSessionTokenFromCookies(cookieStore);
    }

    if (!sessionToken) {
      return NextResponse.json({ error: "Your session has expired. Sign in again." }, { status: 401 });
    }

    const session = await validateAndTouchSession(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Your session has expired. Sign in again." }, { status: 401 });
    }

    assertPermission(session, PERMISSIONS.LOCATION_VIEW);

    const filters: SQL[] = [eq(warehouseLocations.isActive, true)];
    if (session.role === ROLES.RECEIVING_OPERATOR) {
      filters.push(eq(warehouseLocations.locationType, "RECEIVING"));
    } else if (session.role === ROLES.INSPECTOR) {
      filters.push(eq(warehouseLocations.locationType, "INSPECTION"));
    } else if (session.role === ROLES.SHIPPING_OPERATOR) {
      filters.push(inArray(warehouseLocations.locationType, ["AVAILABLE_STOCK", "SHIPPING_DISPATCH"]));
    }

    if (isLocationScopedOperationalRole(session.role)) {
      filters.push(
        session.assignedLocationIds.length > 0
          ? inArray(warehouseLocations.id, session.assignedLocationIds)
          : sql`1 = 0`
      );
    }

    const locations = await db
      .select({
        id: warehouseLocations.id,
        code: warehouseLocations.code,
        name: warehouseLocations.name,
        zone: warehouseLocations.zone,
        locationType: warehouseLocations.locationType,
      })
      .from(warehouseLocations)
      .where(and(...filters))
      .orderBy(asc(warehouseLocations.code));

    return NextResponse.json({ locations });
  } catch (error: unknown) {
    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    console.error("Locations GET error:", error);
    return NextResponse.json({ error: "We couldn't load warehouse locations. Please try again." }, { status: 500 });
  }
}
