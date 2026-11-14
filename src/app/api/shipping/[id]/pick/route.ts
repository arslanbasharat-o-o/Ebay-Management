/**
 * Outbound Shipment Pick API Route
 * POST /api/shipping/[id]/pick - Confirm item pick via barcode wedge scan or manual confirmation
 */

import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { assertPermission, ForbiddenError } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import {
  verifyPickItem,
  confirmPickLines,
  ShipmentNotFoundError,
  DuplicatePickError,
  PickQuantityExceededError,
  InvalidPickBarcodeError,
  SerializedScanRequiredError,
  InvalidShipmentStateError,
  ShippingError,
} from "@/lib/shipping/engine";
import { db } from "@/lib/db";
import { userWarehouseLocationAssignments } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { z } from "zod";

const pickSingleSchema = z.object({
  barcode: z.string().min(1, "Scan or enter a barcode."),
  quantity: z.number().int().positive().default(1),
  locationId: z.string().uuid().optional(),
});

const pickBatchSchema = z.object({
  picks: z
    .array(
      z.object({
        itemId: z.string().uuid(),
        quantity: z.number().int().positive(),
        locationId: z.string().uuid().optional(),
        barcode: z.string().optional(),
        serializedUnitIds: z.array(z.string().uuid()).optional(),
      })
    )
    .min(1, "Add at least one item to pick."),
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
      return NextResponse.json({ error: "Your session has expired. Sign in again." }, { status: 401 });
    }

    assertPermission(session, PERMISSIONS.SHIPPING_PICK);

    const { id } = await context.params;
    if (!id) {
      return NextResponse.json({ error: "Choose a shipment." }, { status: 400 });
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "We couldn't read the request. Check the details and try again." }, { status: 400 });
    }

    // Check if batch or single pick
    if (Array.isArray(body.picks)) {
      const parsedBatch = pickBatchSchema.safeParse(body);
      if (!parsedBatch.success) {
        return NextResponse.json(
          { error: "Check the form and try again.", details: parsedBatch.error.flatten() },
          { status: 400 }
        );
      }

      const result = await confirmPickLines({
        shipmentId: id,
        picks: parsedBatch.data.picks,
        actorId: session.userId,
        userContext: session,
      });

      return NextResponse.json({ success: true, data: result });
    }

    // Single item pick via barcode wedge scan
    const parsedSingle = pickSingleSchema.safeParse(body);
    if (!parsedSingle.success) {
      return NextResponse.json(
        { error: "Check the form and try again.", details: parsedSingle.error.flatten() },
        { status: 400 }
      );
    }

    const result = await verifyPickItem({
      shipmentId: id,
      scannedBarcode: parsedSingle.data.barcode,
      quantity: parsedSingle.data.quantity,
      locationId: parsedSingle.data.locationId,
      actorId: session.userId,
      userContext: session,
    });

    return NextResponse.json({ success: true, data: result });
  } catch (error: any) {
    console.error("[POST /api/shipping/[id]/pick] Error:", error);

    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }

    if (error instanceof ShipmentNotFoundError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 404 });
    }

    if (
      error instanceof DuplicatePickError ||
      error instanceof InvalidShipmentStateError
    ) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 409 });
    }

    if (error instanceof SerializedScanRequiredError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 422 });
    }

    if (
      error instanceof InvalidPickBarcodeError ||
      error instanceof PickQuantityExceededError ||
      error instanceof ShippingError
    ) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.statusCode || 400 }
      );
    }

    return NextResponse.json(
      { error: error.message || "We couldn't record this pick. Check the details and try again." },
      { status: 500 }
    );
  }
}
