/**
 * Outbound Shipment Cancellation API Route
 * POST /api/shipping/[id]/cancel - Cancel shipment and release reserved inventory (RESERVED_FOR_SHIPMENT -> AVAILABLE)
 */

import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { assertPermission, ForbiddenError } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import {
  cancelShipment,
  CannotCancelDispatchedShipmentError,
  ShipmentNotFoundError,
  ShippingError,
} from "@/lib/shipping/engine";
import { z } from "zod";

const cancelSchema = z.object({
  reason: z.string().min(1, "Add a reason for canceling this shipment."),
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

    assertPermission(session, PERMISSIONS.SHIPPING_CANCEL);

    const { id } = await context.params;
    if (!id) {
      return NextResponse.json({ error: "Choose a shipment." }, { status: 400 });
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "We couldn't read the request. Check the details and try again." }, { status: 400 });
    }

    const parsed = cancelSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Check the form and try again.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const shipment = await cancelShipment({
      shipmentId: id,
      reason: parsed.data.reason,
      actorId: session.userId,
      userContext: session,
    });

    return NextResponse.json({ success: true, data: shipment });
  } catch (error: any) {
    console.error("[POST /api/shipping/[id]/cancel] Error:", error);

    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }

    if (error instanceof ShipmentNotFoundError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 404 });
    }

    if (error instanceof CannotCancelDispatchedShipmentError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 409 });
    }

    if (error instanceof ShippingError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.statusCode || 400 }
      );
    }

    return NextResponse.json(
      { error: error.message || "We couldn't cancel this shipment. Please try again." },
      { status: 500 }
    );
  }
}
