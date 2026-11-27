import { databaseId } from "@/lib/validation";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getInventorySession } from "@/lib/inventory/http";
import {
  InboundStockError,
  serializeInboundStockShipment,
  receiveInboundStockShipment,
} from "@/lib/inventory/incoming";
import { LedgerError } from "@/lib/inventory/ledger";
import { ForbiddenError } from "@/lib/rbac/permissions";

const receiveSchema = z.object({
  idempotencyKey: z.string().uuid().optional(),
  receivingNotes: z.string().trim().max(2000).optional().nullable(),
  finishReceiving: z.boolean().optional(),
  items: z
    .array(
      z.object({
        itemId: z.string().uuid(),
        quantityReceived: z.number().int().min(0).max(100_000),
        discrepancyNotes: z.string().trim().max(500).optional().nullable(),
      })
    )
    .min(1, "Confirm at least one line item."),
});

export async function POST(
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
    const body = await req.json().catch(() => null);
    const parsed = receiveSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Check the check-in quantities and try again." },
        { status: 400 }
      );
    }

    const updated = await receiveInboundStockShipment({
      shipmentId: id,
      idempotencyKey: parsed.data.idempotencyKey,
      items: parsed.data.items,
      receivingNotes: parsed.data.receivingNotes,
      finishReceiving: parsed.data.finishReceiving,
      actor: session,
    });
    return NextResponse.json({ success: true, data: serializeInboundStockShipment(updated, session) });
  } catch (error) {
    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    if (error instanceof InboundStockError || error instanceof LedgerError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.statusCode });
    }
    console.error("[POST /api/inventory/incoming/[id]/receive] Error:", error);
    return NextResponse.json({ error: "Couldn't check in this shipment." }, { status: 500 });
  }
}
