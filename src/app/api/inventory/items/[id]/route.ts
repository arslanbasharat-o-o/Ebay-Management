import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { inventoryProducts } from "@/lib/db/schema";
import { getInventorySession } from "@/lib/inventory/http";
import { assertPermission, ForbiddenError } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";

const updateSchema = z.object({
  name: z.string().trim().min(1, "Enter an item name.").max(200),
  description: z.string().trim().max(2000).optional().nullable(),
});

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await getInventorySession(req);
    if (!session) return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    assertPermission(session, PERMISSIONS.INVENTORY_ADJUST);
    const { id } = await params;
    const parsed = updateSchema.safeParse(await req.json().catch(() => undefined));
    if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message || "Check the item details and try again." }, { status: 400 });

    const [product] = await db.update(inventoryProducts)
      .set({ name: parsed.data.name, description: parsed.data.description || null, updatedAt: new Date() })
      .where(eq(inventoryProducts.id, id))
      .returning();
    if (!product) return NextResponse.json({ error: "Couldn't find this inventory item." }, { status: 404 });
    return NextResponse.json({ data: product });
  } catch (error) {
    if (error instanceof ForbiddenError) return NextResponse.json({ error: error.message }, { status: 403 });
    console.error("Inventory product update error:", error);
    return NextResponse.json({ error: "Couldn't save this item. Try again." }, { status: 500 });
  }
}
