/**
 * Outbound Shipment Dispatch API Route
 * POST /api/shipping/[id]/dispatch - Confirm dispatch & deduct stock (RESERVED_FOR_SHIPMENT -> SHIPPED)
 */

import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { validateAndTouchSession } from "@/lib/auth/session-guard";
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
import { z } from "zod";

const dispatchSchema = z.object({
  carrier: z.enum(["USPS", "UPS", "FEDEX", "DHL", "OTHER"], {
    errorMap: () => ({ message: "Carrier must be USPS, UPS, FEDEX, DHL, or OTHER" }),
  }),
  trackingNumber: z.string().min(1, "Tracking number is required"),
  shippedDate: z.string().optional().nullable(),
  notes: z.string().optional().nullable(),
  idempotencyKey: z.string().optional().nullable(),
});

async function getSession(req: NextRequest) {
  const testUserId = req.headers.get("x-user-id");
  const testUserRole = req.headers.get("x-user-role");
  if (process.env.NODE_ENV === "test" && testUserId && testUserRole) {
    return {
      userId: testUserId,
      sessionId: "test-session",
      role: testUserRole as any,
      email: `${testUserId}@txparts.internal`,
      assignedAccountIds: [],
      assignedLocationIds: [],
    };
  }

  let sessionToken =
    req.headers.get("x-session-token") ||
    req.cookies.get("txparts_session")?.value ||
    req.cookies.get("better-auth.session_token")?.value;

  if (!sessionToken) {
    try {
      const cookieStore = await cookies();
      sessionToken =
        cookieStore.get("txparts_session")?.value ||
        cookieStore.get("better-auth.session_token")?.value;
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
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    assertPermission(session, PERMISSIONS.SHIPPING_DISPATCH);

    const { id } = await context.params;
    if (!id) {
      return NextResponse.json({ error: "Shipment ID is required" }, { status: 400 });
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Invalid JSON request body" }, { status: 400 });
    }

    const parsed = dispatchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Validation failed", details: parsed.error.flatten() },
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

    return NextResponse.json({ success: true, data: shipment });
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
      { error: error.message || "Failed to confirm shipment dispatch" },
      { status: 500 }
    );
  }
}
