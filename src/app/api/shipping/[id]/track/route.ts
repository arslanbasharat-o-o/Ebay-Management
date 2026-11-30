import { NextRequest, NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { outboundShipments, shipmentTrackingEvents } from "@/lib/db/schema";
import { getSessionTokenFromCookies, validateAndTouchSession } from "@/lib/auth/session-guard";
import { assertPermission, ForbiddenError, hasAnyPermission, hasPermission } from "@/lib/rbac/permissions";
import { assertAccountAccess } from "@/lib/rbac/scoping";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { assertShipmentLocationAccess, getShipmentById, ShippingError } from "@/lib/shipping/engine";
import {
  refreshOutboundShipmentTracking,
  TrackingError,
  updateOutboundShipmentTracking,
} from "@/lib/tracking/carrier-tracker";

const updateTrackingSchema = z.object({
  carrier: z.enum(["USPS", "UPS", "FEDEX", "DHL", "OTHER"], {
    error: "Choose USPS, UPS, FedEx, DHL, or Other as the delivery company.",
  }),
  trackingNumber: z.string().trim().min(1, "Enter the tracking number."),
});

async function authorizeShipmentTracking(
  request: NextRequest,
  id: string,
  action: "READ" | "UPDATE"
) {
  const token = request.headers.get("x-session-token") || await getSessionTokenFromCookies(request.cookies);
  const session = token ? await validateAndTouchSession(token) : null;
  if (!session) return { error: NextResponse.json({ error: "Sign in again to continue." }, { status: 401 }) };

  if (action === "UPDATE") {
    if (!hasAnyPermission(session, [PERMISSIONS.SHIPPING_DISPATCH, PERMISSIONS.SHIPPING_CREATE_LABEL])) {
      throw new ForbiddenError("You don't have permission to update shipment tracking.");
    }
  } else {
    assertPermission(session, PERMISSIONS.SHIPPING_VIEW);
  }

  if (!z.string().uuid().safeParse(id).success) {
    return { error: NextResponse.json({ error: "Invalid shipment ID." }, { status: 400 }) };
  }

  const shipment = await getShipmentById(id);
  await assertShipmentLocationAccess(id, session);
  if (hasPermission(session, PERMISSIONS.EBAY_ACCOUNT_VIEW) && !hasPermission(session, PERMISSIONS.RMA_VIEW_ALL_ACCOUNTS)) {
    if (shipment.ebayAccountId) {
      if (shipment.purpose !== "GIFT") {
        assertAccountAccess(session, shipment.ebayAccountId, "track this shipment");
      }
    } else if (shipment.purpose !== "GIFT" && (session.assignedAccountIds?.length ?? 0) === 0 && shipment.createdBy !== session.userId) {
      throw new ForbiddenError("This shipment is not linked to an assigned eBay account.");
    }
  }
  return { session, shipment };
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const auth = await authorizeShipmentTracking(request, id, "READ");
    if ("error" in auth) return auth.error;

    const [row] = await db
      .select({
        carrier: outboundShipments.carrier,
        trackingNumber: outboundShipments.trackingNumber,
        trackingStatus: outboundShipments.trackingStatus,
        trackingStatusDetail: outboundShipments.trackingStatusDetail,
        trackingEventAt: outboundShipments.trackingEventAt,
        trackingUpdatedAt: outboundShipments.trackingUpdatedAt,
        trackingRegisteredAt: outboundShipments.trackingRegisteredAt,
        trackingRegistrationError: outboundShipments.trackingRegistrationError,
        deliveredAt: outboundShipments.deliveredAt,
        status: outboundShipments.status,
      })
      .from(outboundShipments)
      .where(eq(outboundShipments.id, id))
      .limit(1);

    const trackingEvents = await db
      .select()
      .from(shipmentTrackingEvents)
      .where(eq(shipmentTrackingEvents.shipmentId, id))
      .orderBy(desc(shipmentTrackingEvents.eventAt), desc(shipmentTrackingEvents.receivedAt))
      .limit(20);

    return NextResponse.json({
      success: true,
      data: {
        ...row,
        trackingEvents,
      },
    });
  } catch (error) {
    if (error instanceof ForbiddenError || error instanceof ShippingError || error instanceof TrackingError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    return NextResponse.json({ error: "Couldn't load shipment tracking." }, { status: 500 });
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const auth = await authorizeShipmentTracking(request, id, "READ");
    if ("error" in auth) return auth.error;
    if (!auth.shipment.trackingNumber) {
      return NextResponse.json({ error: "No tracking number recorded on this shipment." }, { status: 400 });
    }
    const data = await refreshOutboundShipmentTracking(id, auth.session.userId);
    return NextResponse.json({ success: true, data });
  } catch (error) {
    if (error instanceof ForbiddenError || error instanceof ShippingError || error instanceof TrackingError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    return NextResponse.json({ error: "Couldn't refresh shipment tracking. Try again." }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const auth = await authorizeShipmentTracking(request, id, "UPDATE");
    if ("error" in auth) return auth.error;

    const body = await request.json().catch(() => null);
    const parsed = updateTrackingSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Enter a valid delivery company and tracking number." },
        { status: 400 }
      );
    }

    const result = await updateOutboundShipmentTracking(id, parsed.data, auth.session);
    const updated = await getShipmentById(id);
    return NextResponse.json({
      success: true,
      data: updated,
      ...(result.trackingWarning ? { trackingWarning: result.trackingWarning } : {}),
    });
  } catch (error) {
    if (error instanceof ForbiddenError || error instanceof ShippingError || error instanceof TrackingError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    return NextResponse.json({ error: "Couldn't update tracking number. Try again." }, { status: 500 });
  }
}
