import { and, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { inventoryProducts, warehouseLocations } from "@/lib/db/schema";
import { executeInventoryMovement, LedgerError } from "@/lib/inventory/ledger";
import { getInventorySession } from "@/lib/inventory/http";
import { assertLocationAccess } from "@/lib/rbac/scoping";
import { assertPermission, ForbiddenError } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { databaseId } from "@/lib/validation";
import { getDefaultLocationId } from "@/lib/warehouse/default-location";

const receiptSchema = z.object({
  sku: z.string().trim().min(1).max(120),
  quantity: z.number().int().min(1).max(100_000),
  locationId: databaseId.optional(),
  reason: z.string().trim().min(5).max(500),
  notes: z.string().trim().max(1000).optional().nullable(),
  idempotencyKey: z.string().uuid(),
});

export async function POST(req: NextRequest) {
  try {
    const session = await getInventorySession(req);
    if (!session) return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    assertPermission(session, PERMISSIONS.INVENTORY_ADJUST);

    const parsed = receiptSchema.safeParse(await req.json().catch(() => undefined));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || "Check the stock receipt details." }, { status: 400 });
    }

    const data = parsed.data;
    const sku = data.sku.toUpperCase();
    const locationId = data.locationId ?? (await getDefaultLocationId("AVAILABLE_STOCK"));
    const result = await db.transaction(async (tx) => {
      const [location] = await tx.select().from(warehouseLocations).where(and(
        eq(warehouseLocations.id, locationId),
        eq(warehouseLocations.isActive, true),
      )).limit(1);
      if (!location || location.locationType !== "AVAILABLE_STOCK") {
        throw new Error("Choose an active available stock area.");
      }
      assertLocationAccess(session, location.id, location.locationType);

      const [product] = await tx.select({ sku: inventoryProducts.sku })
        .from(inventoryProducts)
        .where(eq(inventoryProducts.sku, sku))
        .limit(1);
      if (!product) throw new Error("Add this SKU to the item catalog before receiving stock.");

      return executeInventoryMovement({
        sku,
        quantity: data.quantity,
        destinationLocationId: location.id,
        destinationState: "AVAILABLE",
        movementType: "MANUAL_RECEIPT",
        sourceReferenceType: "MANUAL_STOCK_RECEIPT",
        sourceReferenceId: data.idempotencyKey,
        actorId: session.userId,
        actorEmail: session.email,
        actorRole: session.role,
        reason: data.reason,
        notes: data.notes || null,
        idempotencyKey: `manual-stock-receipt:${data.idempotencyKey}`,
      }, tx);
    });

    return NextResponse.json({ data: result }, { status: 201 });
  } catch (error) {
    if (error instanceof ForbiddenError) return NextResponse.json({ error: error.message }, { status: 403 });
    if (error instanceof LedgerError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.statusCode || 400 });
    if (error instanceof Error && ["Choose an active available stock area.", "Add this SKU to the item catalog before receiving stock."].includes(error.message)) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error("Inventory stock receipt error:", error);
    return NextResponse.json({ error: "Couldn't receive this stock. Try again." }, { status: 500 });
  }
}
