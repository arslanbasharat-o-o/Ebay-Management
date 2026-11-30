/**
 * Outbound Shipment Dispatch API Route
 * POST /api/shipping/[id]/dispatch - Confirm dispatch & deduct stock (RESERVED_FOR_SHIPMENT -> SHIPPED)
 */

import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { assertPermission, ForbiddenError } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import {
  confirmDispatch,
  ShipmentNotPackedError,
  InvalidShipmentStateError,
  MissingTrackingNumberError,
  InvalidCarrierError,
  ShipmentNotFoundError,
  ShippingError,
} from "@/lib/shipping/engine";
import { db } from "@/lib/db";
import { userWarehouseLocationAssignments } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { get17TrackApiKey, refreshOutboundShipmentTracking, TrackingError } from "@/lib/tracking/carrier-tracker";

const dispatchSchema = z.object({
  carrier: z.enum(["USPS", "UPS", "FEDEX", "DHL", "OTHER"], {
    error: "Choose USPS, UPS, FedEx, DHL, or Other as the delivery company.",
  }),
  trackingNumber: z.string().min(1, "Enter the tracking number."),
  shippedDate: z.string().optional().nullable(),
  notes: z.string().optional().nullable(),
  idempotencyKey: z.string().optional().nullable(),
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

    assertPermission(session, PERMISSIONS.SHIPPING_DISPATCH);

    const { id } = await context.params;
    if (!id) {
      return NextResponse.json({ error: "Choose a shipment." }, { status: 400 });
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Couldn't read these details. Check the form and try again." }, { status: 400 });
    }

    const parsed = dispatchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Check the form and try again.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const data = parsed.data;

    const shipment = await confirmDispatch({
      shipmentId: id,
      carrier: data.carrier,
      trackingNumber: data.trackingNumber,
      shippedDate: data.shippedDate ?? undefined,
      notes: data.notes ?? undefined,
      idempotencyKey: data.idempotencyKey ?? undefined,
      actorId: session.userId,
      userContext: session,
    });

    let trackingWarning: string | undefined;
    if (await get17TrackApiKey()) {
      try {
        await refreshOutboundShipmentTracking(id, session.userId);
      } catch (err) {
        trackingWarning =
          err instanceof TrackingError
            ? err.message
            : "Dispatched, but 17TRACK could not verify this tracking number yet.";
      }
    }

    return NextResponse.json({
      success: true,
      data: shipment,
      ...(trackingWarning ? { trackingWarning } : {}),
    });
  } catch (error: any) {
    console.error("[POST /api/shipping/[id]/dispatch] Error:", error);

    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }

    if (error instanceof ShipmentNotFoundError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 404 });
    }

    if (
      error instanceof ShipmentNotPackedError ||
      error instanceof InvalidShipmentStateError
    ) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 409 });
    }

    if (
      error instanceof MissingTrackingNumberError ||
      error instanceof InvalidCarrierError ||
      error instanceof ShippingError
    ) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.statusCode || 400 }
      );
    }

    return NextResponse.json(
      { error: error.message || "Couldn't mark this shipment as shipped. Try again." },
      { status: 500 }
    );
  }
}
