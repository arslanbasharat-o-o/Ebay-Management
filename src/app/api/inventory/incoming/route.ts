import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getInventorySession } from "@/lib/inventory/http";
import {
  createInboundStockShipment,
  INBOUND_STOCK_STATUSES,
  InboundStockError,
  serializeInboundStockShipment,
  listInboundStockShipments,
} from "@/lib/inventory/incoming";
import { assertPermission, ForbiddenError, hasAnyPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";

const createSchema = z.object({
  supplierName: z.string().trim().min(1, "Enter the supplier or source name.").max(200),
  referenceNumber: z.string().trim().max(120).optional().nullable(),
  carrier: z.enum(["USPS", "UPS", "FEDEX", "DHL", "OTHER"]).optional().nullable(),
  trackingNumber: z.string().trim().max(120).optional().nullable(),
  expectedDate: z.iso.date().optional().nullable(),
  notes: z.string().trim().max(2000).optional().nullable(),
  items: z
    .array(
      z.object({
        sku: z.string().trim().min(1, "Enter an item SKU.").max(120),
        title: z.string().trim().min(1, "Enter an item name.").max(255),
        expectedQuantity: z.number().int().min(1).max(100_000),
        unitCostCents: z.number().int().min(0).max(100_000_000).optional().nullable(),
      })
    )
    .min(1, "Add at least one item."),
});

const querySchema = z.object({
  status: z.enum([...INBOUND_STOCK_STATUSES, "OPEN"]).optional(),
  search: z.string().trim().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
});

export async function GET(req: NextRequest) {
  try {
    const session = await getInventorySession(req);
    if (!session) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }
    if (!hasAnyPermission(session, [PERMISSIONS.INVENTORY_VIEW, PERMISSIONS.RECEIVING_VIEW])) {
      assertPermission(session, PERMISSIONS.INVENTORY_VIEW);
    }

    const { searchParams } = new URL(req.url);
    const parsed = querySchema.safeParse({
      status: searchParams.get("status") || undefined,
      search: searchParams.get("search") || undefined,
      limit: searchParams.get("limit") ?? undefined,
      offset: searchParams.get("offset") ?? undefined,
    });
    if (!parsed.success) {
      return NextResponse.json({ error: "Check your filter settings and try again." }, { status: 400 });
    }

    const shipments = await listInboundStockShipments(parsed.data);
    return NextResponse.json({ success: true, data: shipments.map((shipment) => serializeInboundStockShipment(shipment, session)) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    console.error("[GET /api/inventory/incoming] Error:", error);
    return NextResponse.json({ error: "Couldn't load incoming shipments." }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await getInventorySession(req);
    if (!session) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    const body = await req.json().catch(() => null);
    const parsed = createSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Check the incoming shipment details." },
        { status: 400 }
      );
    }

    const shipment = await createInboundStockShipment({
      ...parsed.data,
      actor: session,
    });
    return NextResponse.json({ success: true, data: serializeInboundStockShipment(shipment, session) }, { status: 201 });
  } catch (error) {
    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    if (error instanceof InboundStockError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.statusCode });
    }
    console.error("[POST /api/inventory/incoming] Error:", error);
    return NextResponse.json({ error: "Couldn't create incoming shipment." }, { status: 500 });
  }
}
