import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { and, asc, eq, inArray, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import { warehouseLocations } from "@/lib/db/schema";
import { validateAndTouchSession } from "@/lib/auth/session-guard";
import { assertPermission, ForbiddenError } from "@/lib/rbac/permissions";
import { PERMISSIONS, ROLES } from "@/lib/rbac/roles";

export async function GET(req: NextRequest) {
  try {
    let sessionToken =
      req.headers.get("x-session-token") ||
      req.cookies.get("txparts_session")?.value ||
      req.cookies.get("better-auth.session_token")?.value;

    if (!sessionToken) {
      const cookieStore = await cookies();
      sessionToken =
        cookieStore.get("txparts_session")?.value ||
        cookieStore.get("better-auth.session_token")?.value;
    }

    if (!sessionToken) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const session = await validateAndTouchSession(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Invalid session" }, { status: 401 });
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

    if (
      session.assignedLocationIds.length > 0 &&
      session.role !== ROLES.SUPER_ADMIN &&
      session.role !== ROLES.OPERATIONS_MANAGER &&
      session.role !== ROLES.INVENTORY_CONTROLLER
    ) {
      filters.push(inArray(warehouseLocations.id, session.assignedLocationIds));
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
    return NextResponse.json({ error: "Failed to load warehouse locations" }, { status: 500 });
  }
}
