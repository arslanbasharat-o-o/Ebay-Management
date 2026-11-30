import { and, desc, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { inventoryBalances, warehouseLocations } from "@/lib/db/schema";
import { executeInventoryMovement, LedgerError } from "@/lib/inventory/ledger";
import { getInventorySession } from "@/lib/inventory/http";
import { assertLocationAccess } from "@/lib/rbac/scoping";
import { assertPermission, ForbiddenError } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { databaseId } from "@/lib/validation";
import { getDefaultLocationId } from "@/lib/warehouse/default-location";

const adjustmentSchema = z.object({
  sku: z.string().trim().min(1).max(120),
  mode: z.enum(["REMOVE", "MOVE"]),
  quantity: z.number().int().min(1).max(100_000),
  sourceLocationId: databaseId.optional(),
  destinationLocationId: databaseId.optional().nullable(),
  reason: z.string().trim().min(5).max(500),
  notes: z.string().trim().max(1000).optional().nullable(),
  idempotencyKey: z.string().uuid(),
});

async function activeAvailableArea(locationId: string) {
  const [location] = await db.select().from(warehouseLocations).where(and(
    eq(warehouseLocations.id, locationId),
    eq(warehouseLocations.isActive, true),
  )).limit(1);
  if (!location || location.locationType !== "AVAILABLE_STOCK") {
    throw new Error("Choose an active available stock area.");
  }
  return location;
}

export async function POST(req: NextRequest) {
  try {
    const session = await getInventorySession(req);
    if (!session) return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    assertPermission(session, PERMISSIONS.INVENTORY_ADJUST);

    const parsed = adjustmentSchema.safeParse(await req.json().catch(() => undefined));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || "Check the stock change details." }, { status: 400 });
    }

    const data = parsed.data;
    const sku = data.sku.toUpperCase();
    let sourceLocationId = data.sourceLocationId;
    if (!sourceLocationId) {
      // Use wherever this SKU's sellable stock actually sits.
      const [balance] = await db
        .select({ locationId: inventoryBalances.locationId })
        .from(inventoryBalances)
        .where(and(eq(inventoryBalances.sku, sku), eq(inventoryBalances.state, "AVAILABLE")))
        .orderBy(desc(inventoryBalances.quantityOnHand))
        .limit(1);
      sourceLocationId = balance?.locationId ?? (await getDefaultLocationId("AVAILABLE_STOCK"));
    }
    const source = await activeAvailableArea(sourceLocationId);
    assertLocationAccess(session, source.id, source.locationType);

    let destinationId: string | null = null;
    if (data.mode === "MOVE") {
      if (!data.destinationLocationId) {
        return NextResponse.json({ error: "Choose where the stock should move to." }, { status: 400 });
      }
      if (data.destinationLocationId === data.sourceLocationId) {
        return NextResponse.json({ error: "Choose a different destination area." }, { status: 400 });
      }
      const destination = await activeAvailableArea(data.destinationLocationId);
      assertLocationAccess(session, destination.id, destination.locationType);
      destinationId = destination.id;
    }

    const result = await executeInventoryMovement({
      sku,
      quantity: data.quantity,
      sourceLocationId: source.id,
      sourceState: "AVAILABLE",
      destinationLocationId: destinationId,
      destinationState: data.mode === "MOVE" ? "AVAILABLE" : "REMOVED",
      movementType: "CYCLE_COUNT_ADJUSTMENT",
      sourceReferenceType: "CYCLE_COUNT_ADJUSTMENT",
      sourceReferenceId: data.idempotencyKey,
      actorId: session.userId,
      actorEmail: session.email,
      actorRole: session.role,
      reason: data.reason,
      notes: data.notes || null,
      idempotencyKey: `stock-adjustment:${data.idempotencyKey}`,
    });

    return NextResponse.json({ data: result }, { status: 201 });
  } catch (error) {
    if (error instanceof ForbiddenError) return NextResponse.json({ error: error.message }, { status: 403 });
    if (error instanceof LedgerError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.statusCode || 400 });
    if (error instanceof Error && error.message.startsWith("Choose an active available stock area.")) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error("Inventory stock adjustment error:", error);
    return NextResponse.json({ error: "Couldn't update this stock. Try again." }, { status: 500 });
  }
}
