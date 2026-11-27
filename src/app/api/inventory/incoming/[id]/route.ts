import { databaseId } from "@/lib/validation";
import { NextRequest, NextResponse } from "next/server";
import { getInventorySession } from "@/lib/inventory/http";
import {
  cancelInboundStockShipment,
  getInboundStockShipmentById,
  InboundStockError,
  serializeInboundStockShipment,
} from "@/lib/inventory/incoming";
import { assertPermission, ForbiddenError, hasAnyPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getInventorySession(req);
    if (!session) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }
    if (!hasAnyPermission(session, [PERMISSIONS.INVENTORY_VIEW, PERMISSIONS.RECEIVING_VIEW])) {
      assertPermission(session, PERMISSIONS.INVENTORY_VIEW);
    }

    const { id } = await context.params;
    if (!databaseId.safeParse(id).success) return NextResponse.json({ error: "Choose a valid incoming shipment." }, { status: 400 });
    const shipment = await getInboundStockShipmentById(id);
    return NextResponse.json({ success: true, data: serializeInboundStockShipment(shipment, session) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    if (error instanceof InboundStockError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.statusCode });
    }
    console.error("[GET /api/inventory/incoming/[id]] Error:", error);
    return NextResponse.json({ error: "Couldn't load incoming shipment." }, { status: 500 });
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getInventorySession(req);
    if (!session) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    const { id } = await context.params;
    if (!databaseId.safeParse(id).success) return NextResponse.json({ error: "Choose a valid incoming shipment." }, { status: 400 });
    const updated = await cancelInboundStockShipment(id, session);
    return NextResponse.json({ success: true, data: serializeInboundStockShipment(updated, session) });
  } catch (error) {
    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    if (error instanceof InboundStockError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.statusCode });
    }
    console.error("[DELETE /api/inventory/incoming/[id]] Error:", error);
    return NextResponse.json({ error: "Couldn't cancel incoming shipment." }, { status: 500 });
  }
}
