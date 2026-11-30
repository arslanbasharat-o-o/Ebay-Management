import { and, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { attachments, inventoryBalances, inventoryListings, inventoryMovements, inventoryProducts, rmaLineItems } from "@/lib/db/schema";
import { getInventorySession } from "@/lib/inventory/http";
import { assertPermission, ForbiddenError, hasPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { recordAuditLog } from "@/lib/audit/logger";

const updateSchema = z.object({
  name: z.string().trim().min(1, "Enter an item name.").max(200),
  description: z.string().trim().max(2000).optional().nullable(),
  unitCostCents: z.number().int().min(0).max(100_000_000).optional().nullable(),
  ebayPriceCents: z.number().int().min(0).max(100_000_000).optional().nullable(),
});

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await getInventorySession(req);
    if (!session) return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    assertPermission(session, PERMISSIONS.INVENTORY_ADJUST);
    const { id } = await params;
    const parsed = updateSchema.safeParse(await req.json().catch(() => undefined));
    if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message || "Check the item details and try again." }, { status: 400 });
    if (
      (parsed.data.unitCostCents !== undefined || parsed.data.ebayPriceCents !== undefined) &&
      !hasPermission(session, PERMISSIONS.INVENTORY_PRICE_MANAGE)
    ) {
      return NextResponse.json({ error: "You don't have access to manage product prices." }, { status: 403 });
    }

    const product = await db.transaction(async (tx) => {
      const [current] = await tx.select().from(inventoryProducts).where(eq(inventoryProducts.id, id)).for("update");
      if (!current) return null;
      const [updated] = await tx.update(inventoryProducts)
        .set({
          name: parsed.data.name,
          description: parsed.data.description || null,
          ...(parsed.data.unitCostCents !== undefined ? { unitCostCents: parsed.data.unitCostCents } : {}),
          ...(parsed.data.ebayPriceCents !== undefined ? { ebayPriceCents: parsed.data.ebayPriceCents } : {}),
          updatedAt: new Date(),
        })
        .where(eq(inventoryProducts.id, id))
        .returning();
      if (!updated) return null;
      await recordAuditLog({
        actorId: session.userId,
        actorEmail: session.email,
        actorRole: session.role,
        action: "INVENTORY_ITEM_UPDATED",
        entityType: "INVENTORY_PRODUCT",
        entityId: id,
        oldValues: {
          sku: current.sku,
          name: current.name,
          description: current.description,
          unitCostCents: current.unitCostCents,
          ebayPriceCents: current.ebayPriceCents,
        },
        newValues: {
          sku: updated.sku,
          name: updated.name,
          description: updated.description,
          unitCostCents: updated.unitCostCents,
          ebayPriceCents: updated.ebayPriceCents,
        },
      }, tx);
      return updated;
    });
    if (!product) return NextResponse.json({ error: "Couldn't find this inventory item." }, { status: 404 });
    return NextResponse.json({
      data: {
        ...product,
        unitCostCents: hasPermission(session, PERMISSIONS.INVENTORY_COST_VIEW) ? product.unitCostCents : null,
      },
    });
  } catch (error) {
    if (error instanceof ForbiddenError) return NextResponse.json({ error: error.message }, { status: 403 });
    console.error("Inventory product update error:", error);
    return NextResponse.json({ error: "Couldn't save this item. Try again." }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await getInventorySession(req);
    if (!session) return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    assertPermission(session, PERMISSIONS.INVENTORY_ADJUST);

    const { id } = await params;
    const [product] = await db.select().from(inventoryProducts).where(eq(inventoryProducts.id, id)).limit(1);
    if (!product) return NextResponse.json({ error: "Couldn't find this inventory item." }, { status: 404 });

    await db.transaction(async (tx) => {
      const [history] = await tx.select({ id: inventoryMovements.id }).from(inventoryMovements).where(eq(inventoryMovements.sku, product.sku)).limit(1);
      const balances = await tx.select().from(inventoryBalances).where(eq(inventoryBalances.sku, product.sku)).for("update");
      if (history || balances.some((balance) => balance.quantityOnHand !== 0 || balance.quantityAllocated !== 0)) {
        throw new ForbiddenError("Items with stock or stock movement history cannot be deleted.");
      }
      // 1. Delete attachments
      await tx.delete(attachments).where(
        and(eq(attachments.entityType, "INVENTORY_ITEM"), eq(attachments.entityId, id))
      );

      // 2. Delete inventory listings
      await tx.delete(inventoryListings).where(eq(inventoryListings.inventoryProductId, id));

      // 3. Detach from RMA line items
      await tx.update(rmaLineItems).set({
        inventoryProductId: null,
        updatedAt: new Date(),
      }).where(eq(rmaLineItems.inventoryProductId, id));

      // 4. Clean balances for SKU
      await tx.delete(inventoryBalances).where(eq(inventoryBalances.sku, product.sku));

      // 5. Delete product
      await tx.delete(inventoryProducts).where(eq(inventoryProducts.id, id));

      await recordAuditLog({
        actorId: session.userId,
        actorEmail: session.email,
        actorRole: session.role,
        action: "INVENTORY_ITEM_DELETED",
        entityType: "INVENTORY_PRODUCT",
        entityId: id,
        metadata: {
          name: product.name,
          sku: product.sku,
        },
      }, tx);
    });

    return NextResponse.json({
      success: true,
      message: `Item "${product.name}" deleted successfully.`,
    });
  } catch (error: any) {
    if (error instanceof ForbiddenError) return NextResponse.json({ error: error.message }, { status: 403 });
    console.error("Inventory product delete error:", error);
    return NextResponse.json({ error: error.message || "Couldn't delete this item. Try again." }, { status: 500 });
  }
}
