/**
 * Outbound Shipment Packing API Route
 * POST /api/shipping/[id]/pack - Confirm packing workflow
 */

import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { assertPermission, ForbiddenError } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import {
  confirmPacking,
  PackingBlockedIncompletePickError,
  PartialPickPackingBlockedError,
  InvalidShipmentStateError,
  InvalidPackageWeightError,
  ShipmentNotFoundError,
  ShippingError,
} from "@/lib/shipping/engine";
import { db } from "@/lib/db";
import { userWarehouseLocationAssignments } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { z } from "zod";

const packSchema = z.object({
  packageCount: z.number().int().positive().default(1),
  boxType: z.string().optional().nullable(),
  packageWeight: z.union([z.number().positive(), z.string().min(1)]).optional().nullable(),
  packageWeightUnit: z.enum(["lbs", "oz", "kg", "g"]).optional(),
  dimensions: z
    .object({
      length: z.number().positive(),
      width: z.number().positive(),
      height: z.number().positive(),
      unit: z.enum(["in", "cm"]).default("in"),
    })
    .optional()
    .nullable(),
  requestLabel: z.boolean().optional(),
  notes: z.string().optional().nullable(),
  shippingLabelAttachmentId: z.string().uuid().optional().nullable(),
  packedItems: z
    .array(
      z.object({
        itemId: z.string().uuid(),
        packedQuantity: z.number().int().positive(),
      })
    )
    .optional(),
});

async function getSession(req: NextRequest) {
  const testUserId = req.headers.get("x-user-id");
  const testUserRole = req.headers.get("x-user-role");
  if (process.env.NODE_ENV === "test" && testUserId && testUserRole) {
    let assignedLocationIds: string[] = [];
    try {
      const locRows = await db
        .select({ locationId: userWarehouseLocationAssignments.warehouseLocationId })
        .from(userWarehouseLocationAssignments)
        .where(eq(userWarehouseLocationAssignments.userId, testUserId));
      assignedLocationIds = locRows.map((r) => r.locationId);
    } catch {
      // fallback
    }
    return {
      userId: testUserId,
      sessionId: "test-session",
      role: testUserRole as any,
      email: `${testUserId}@txparts.internal`,
      assignedAccountIds: [],
      assignedLocationIds,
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
  return validateAndTouchSession(sessionToken);
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getSession(req);
    if (!session) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    assertPermission(session, PERMISSIONS.SHIPPING_PACK);

    const { id } = await context.params;
    if (!id) {
      return NextResponse.json({ error: "Choose a shipment." }, { status: 400 });
    }

    const body = await req.json().catch(() => ({}));
    const parsed = packSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Check the form and try again.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const data = parsed.data;

    const shipment = await confirmPacking({
      shipmentId: id,
      actorId: session.userId,
      packageCount: data.packageCount,
      boxType: data.boxType ?? undefined,
      packageWeight: data.packageWeight ?? undefined,
      packageWeightUnit: data.packageWeightUnit,
      dimensions: data.dimensions ?? undefined,
      requestLabel: data.requestLabel,
      notes: data.notes ?? undefined,
      shippingLabelAttachmentId: data.shippingLabelAttachmentId ?? undefined,
      packedItems: data.packedItems,
      userContext: session,
    });

    return NextResponse.json({ success: true, data: shipment });
  } catch (error: any) {
    console.error("[POST /api/shipping/[id]/pack] Error:", error);

    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }

    if (error instanceof ShipmentNotFoundError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 404 });
    }

    if (
      error instanceof PackingBlockedIncompletePickError ||
      error instanceof PartialPickPackingBlockedError
    ) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 422 });
    }

    if (error instanceof InvalidShipmentStateError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 409 });
    }

    if (
      error instanceof InvalidPackageWeightError ||
      error instanceof ShippingError
    ) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.statusCode || 400 }
      );
    }

    return NextResponse.json(
      { error: error.message || "Couldn't confirm packing. Try again." },
      { status: 500 }
    );
  }
}
