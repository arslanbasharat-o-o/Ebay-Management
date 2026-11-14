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
      (await getSessionTokenFromCookies(req.cookies));

    if (!sessionToken) {
      const cookieStore = await cookies();
      sessionToken = await getSessionTokenFromCookies(cookieStore);
    }

    if (!sessionToken) {
      return NextResponse.json({ error: "Please sign in again to continue." }, { status: 401 });
    }

    const session = await validateAndTouchSession(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Please sign in again to continue." }, { status: 401 });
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
        barcode: warehouseLocations.barcode,
        isActive: warehouseLocations.isActive,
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
    return NextResponse.json({ error: "We couldn't load work areas. Please try again." }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    let sessionToken =
      req.headers.get("x-session-token") ||
      (await getSessionTokenFromCookies(req.cookies));

    if (!sessionToken) {
      const cookieStore = await cookies();
      sessionToken = await getSessionTokenFromCookies(cookieStore);
    }

    if (!sessionToken) {
      return NextResponse.json({ error: "Please sign in again to continue." }, { status: 401 });
    }

    const session = await validateAndTouchSession(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Please sign in again to continue." }, { status: 401 });
    }

    assertPermission(session, PERMISSIONS.LOCATION_MANAGE);

    const body = await req.json().catch(() => null);
    if (!body) {
      return NextResponse.json({ error: "We couldn't read these details. Check the form and try again." }, { status: 400 });
    }

    const code = typeof body.code === "string" ? body.code.trim().toUpperCase() : "";
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const zone = typeof body.zone === "string" ? body.zone.trim().toUpperCase() : "";
    const locationType = typeof body.locationType === "string" ? body.locationType.trim().toUpperCase() : "";
    const barcode =
      typeof body.barcode === "string" && body.barcode.trim() !== ""
        ? body.barcode.trim().toUpperCase()
        : `LOC-${code}`;

    if (!code) {
      return NextResponse.json({ error: "Enter a code for this work area." }, { status: 400 });
    }
    if (!name) {
      return NextResponse.json({ error: "Enter a name for this work area." }, { status: 400 });
    }
    if (!zone) {
      return NextResponse.json({ error: "Choose an area." }, { status: 400 });
    }
    if (!locationType) {
      return NextResponse.json({ error: "Choose a type." }, { status: 400 });
    }

    // Check duplicate code or barcode
    const [existing] = await db
      .select({ id: warehouseLocations.id })
      .from(warehouseLocations)
      .where(eq(warehouseLocations.code, code))
      .limit(1);

    if (existing) {
      return NextResponse.json({ error: `A work area with code '${code}' already exists.` }, { status: 409 });
    }

    const [created] = await db
      .insert(warehouseLocations)
      .values({
        code,
        name,
        zone,
        locationType,
        barcode,
        isActive: true,
      })
      .returning({
        id: warehouseLocations.id,
        code: warehouseLocations.code,
        name: warehouseLocations.name,
        zone: warehouseLocations.zone,
        locationType: warehouseLocations.locationType,
        barcode: warehouseLocations.barcode,
        isActive: warehouseLocations.isActive,
      });

    return NextResponse.json({ success: true, location: created }, { status: 201 });
  } catch (error: unknown) {
    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    console.error("Locations POST error:", error);
    return NextResponse.json({ error: "We couldn't save this work area. Please try again." }, { status: 500 });
  }
}
