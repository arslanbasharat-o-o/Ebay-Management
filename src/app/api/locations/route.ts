import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { and, asc, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import { db, isUniqueViolation } from "@/lib/db";
import { warehouseLocations, warehouseZoneEnum, locationTypeEnum } from "@/lib/db/schema";
import { assertPermission, hasAnyPermission, hasPermission, ForbiddenError } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { isLocationScopedOperationalUser } from "@/lib/rbac/scoping";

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
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    const session = await validateAndTouchSession(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    assertPermission(session, PERMISSIONS.LOCATION_VIEW);

    const filters: SQL[] = [eq(warehouseLocations.isActive, true)];
    const requestedType = new URL(req.url).searchParams.get("type")?.trim().toUpperCase();
    if (requestedType && ["RECEIVING", "INSPECTION", "AVAILABLE_STOCK", "REPAIR", "VENDOR_RETURNS", "SCRAP", "HOLD", "SHIPPING_DISPATCH"].includes(requestedType)) {
      filters.push(eq(warehouseLocations.locationType, requestedType as typeof warehouseLocations.locationType.enumValues[number]));
    }
    if (!hasPermission(session, PERMISSIONS.LOCATION_MANAGE) && isLocationScopedOperationalUser(session)) {
      const permittedTypes: string[] = [];
      if (hasAnyPermission(session, [PERMISSIONS.RECEIVING_VIEW, PERMISSIONS.RECEIVING_CONFIRM])) permittedTypes.push("RECEIVING");
      if (hasAnyPermission(session, [PERMISSIONS.INSPECTION_VIEW, PERMISSIONS.INSPECTION_EXECUTE])) permittedTypes.push("INSPECTION");
      if (hasAnyPermission(session, [PERMISSIONS.SHIPPING_VIEW, PERMISSIONS.SHIPPING_PICK, PERMISSIONS.INVENTORY_VIEW])) {
        permittedTypes.push("AVAILABLE_STOCK", "SHIPPING_DISPATCH");
      }
      filters.push(permittedTypes.length ? inArray(warehouseLocations.locationType, permittedTypes) : sql`1 = 0`);
    }

    if (isLocationScopedOperationalUser(session)) {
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
      .orderBy(asc(warehouseLocations.name));

    return NextResponse.json({ locations });
  } catch (error: unknown) {
    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    console.error("Locations GET error:", error);
    return NextResponse.json({ error: "Couldn't load work areas. Try again." }, { status: 500 });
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
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    const session = await validateAndTouchSession(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    assertPermission(session, PERMISSIONS.LOCATION_MANAGE);

    const body = await req.json().catch(() => null);
    if (!body) {
      return NextResponse.json({ error: "Couldn't read these details. Check the form and try again." }, { status: 400 });
    }

    const name = typeof body.name === "string" ? body.name.trim() : "";
    const zone = typeof body.zone === "string" ? body.zone.trim().toUpperCase() : "";
    const locationType = typeof body.locationType === "string" ? body.locationType.trim().toUpperCase() : "";

    if (!name) {
      return NextResponse.json({ error: "Enter a name for this work area." }, { status: 400 });
    }
    if (!zone) {
      return NextResponse.json({ error: "Choose an area." }, { status: 400 });
    }
    if (!locationType) {
      return NextResponse.json({ error: "Choose a type." }, { status: 400 });
    }
    if (!locationTypeEnum.enumValues.includes(locationType as (typeof locationTypeEnum.enumValues)[number])) {
      return NextResponse.json({ error: "Choose a valid work-area type." }, { status: 400 });
    }
    if (!warehouseZoneEnum.enumValues.includes(zone as (typeof warehouseZoneEnum.enumValues)[number])) {
      return NextResponse.json({ error: "Choose a valid area." }, { status: 400 });
    }

    let code = typeof body.code === "string" ? body.code.trim().toUpperCase() : "";
    if (!code) {
      const slug = name.toUpperCase().replace(/[^A-Z0-9]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 16);
      const suffix = Math.random().toString(36).substring(2, 6).toUpperCase();
      code = slug ? `${slug}-${suffix}` : `LOC-${suffix}`;
    }
    const barcode =
      typeof body.barcode === "string" && body.barcode.trim() !== ""
        ? body.barcode.trim().toUpperCase()
        : `LOC-${code}`;

    // Check duplicate code or barcode
    const [existing] = await db
      .select({ id: warehouseLocations.id })
      .from(warehouseLocations)
      .where(or(eq(warehouseLocations.code, code), eq(warehouseLocations.barcode, barcode)))
      .limit(1);

    if (existing) {
      return NextResponse.json({ error: `A work area with code '${code}' or barcode '${barcode}' already exists.` }, { status: 409 });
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
  } catch (error: any) {
    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    if (isUniqueViolation(error)) {
      return NextResponse.json({ error: "A work area with that code or barcode already exists." }, { status: 409 });
    }
    console.error("Locations POST error:", error);
    return NextResponse.json({ error: "Couldn't save this work area. Try again." }, { status: 500 });
  }
}
