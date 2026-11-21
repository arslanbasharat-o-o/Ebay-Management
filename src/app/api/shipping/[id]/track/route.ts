import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionTokenFromCookies, validateAndTouchSession } from "@/lib/auth/session-guard";
import { assertPermission, hasPermission, ForbiddenError } from "@/lib/rbac/permissions";
import { assertAccountAccess } from "@/lib/rbac/scoping";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { assertShipmentLocationAccess, getShipmentById, ShippingError } from "@/lib/shipping/engine";
import { trackShipment, TrackingError } from "@/lib/tracking/carrier-tracker";

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const token = request.headers.get("x-session-token") || await getSessionTokenFromCookies(request.cookies);
    const session = token ? await validateAndTouchSession(token) : null;
    if (!session) return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    assertPermission(session, PERMISSIONS.SHIPPING_VIEW);
    const { id } = await params;
    if (!z.string().uuid().safeParse(id).success) return NextResponse.json({ error: "Invalid shipment ID." }, { status: 400 });
    const shipment = await getShipmentById(id);
    await assertShipmentLocationAccess(id, session);
    if (hasPermission(session, PERMISSIONS.EBAY_ACCOUNT_VIEW) && !hasPermission(session, PERMISSIONS.RMA_VIEW_ALL_ACCOUNTS)) {
      if (!shipment.ebayAccountId) throw new ForbiddenError("This shipment is not linked to an assigned eBay account.");
      assertAccountAccess(session, shipment.ebayAccountId, "track this shipment");
    }
    if (!shipment.trackingNumber) return NextResponse.json({ error: "No tracking number recorded on this shipment." }, { status: 400 });
    const data = await trackShipment(shipment.trackingNumber, shipment.carrier);
    return NextResponse.json({ success: true, data });
  } catch (error) {
    if (error instanceof ForbiddenError || error instanceof ShippingError || error instanceof TrackingError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    return NextResponse.json({ error: "Couldn't refresh shipment tracking. Try again." }, { status: 500 });
  }
}
