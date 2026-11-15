import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { and, eq, ne, or } from "drizzle-orm";
import { z } from "zod";
import { db, isUniqueViolation } from "@/lib/db";
import { warehouseLocations } from "@/lib/db/schema";
import { assertPermission, ForbiddenError } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { recordAuditLog } from "@/lib/audit/logger";

import { databaseId } from "@/lib/validation";
const updateLocationSchema = z.object({
  name: z.string().trim().min(1, "Enter a name for this work area."),
  code: z.string().trim().optional(),
  barcode: z.string().trim().optional(),
});

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    let sessionToken = req.headers.get("x-session-token") || await getSessionTokenFromCookies(req.cookies);
    if (!sessionToken) sessionToken = await getSessionTokenFromCookies(await cookies());
    if (!sessionToken) return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });

    const session = await validateAndTouchSession(sessionToken);
    if (!session) return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    assertPermission(session, PERMISSIONS.LOCATION_MANAGE);

    const { id } = await params;
    if (!databaseId.safeParse(id).success) {
      return NextResponse.json({ error: "This work area link doesn't look right." }, { status: 400 });
    }
    const parsed = updateLocationSchema.safeParse(await req.json().catch(() => undefined));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || "Check the work area details and try again." }, { status: 400 });
    }

    const [current] = await db.select().from(warehouseLocations).where(eq(warehouseLocations.id, id)).limit(1);
    if (!current) return NextResponse.json({ error: "Couldn't find this work area." }, { status: 404 });

    const newName = parsed.data.name;
    const newCode = parsed.data.code?.toUpperCase();
    const newBarcode = parsed.data.barcode?.toUpperCase();

    if ((newCode && newCode !== current.code) || (newBarcode && newBarcode !== current.barcode)) {
      const duplicateConditions = [];
      if (newCode && newCode !== current.code) duplicateConditions.push(eq(warehouseLocations.code, newCode));
      if (newBarcode && newBarcode !== current.barcode) duplicateConditions.push(eq(warehouseLocations.barcode, newBarcode));
      const [duplicate] = await db.select({ id: warehouseLocations.id }).from(warehouseLocations)
        .where(and(ne(warehouseLocations.id, id), or(...duplicateConditions)))
        .limit(1);
      if (duplicate) return NextResponse.json({ error: "Another work area already uses that code or barcode." }, { status: 409 });
    }

    const [updated] = await db.update(warehouseLocations).set({
      name: newName,
      ...(newCode ? { code: newCode } : {}),
      ...(newBarcode ? { barcode: newBarcode } : {}),
      updatedAt: new Date(),
    }).where(eq(warehouseLocations.id, id)).returning();
    if (!updated) return NextResponse.json({ error: "Couldn't save this work area." }, { status: 500 });

    await recordAuditLog({
      actorId: session.userId,
      actorEmail: session.email,
      actorRole: session.role,
      action: "LOCATION_UPDATED",
      entityType: "WAREHOUSE_LOCATION",
      entityId: id,
      oldValues: { code: current.code, name: current.name, barcode: current.barcode },
      newValues: { code: updated.code, name: updated.name, barcode: updated.barcode },
    });

    return NextResponse.json({ success: true, location: updated });
  } catch (error: unknown) {
    if (error instanceof ForbiddenError) return NextResponse.json({ error: error.message }, { status: 403 });
    if (isUniqueViolation(error)) {
      return NextResponse.json({ error: "Another work area already uses that code or barcode." }, { status: 409 });
    }
    console.error("Locations PATCH error:", error);
    return NextResponse.json({ error: "Couldn't update this work area. Try again." }, { status: 500 });
  }
}
