import { asc } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { inventoryProducts } from "@/lib/db/schema";
import { getInventorySession } from "@/lib/inventory/http";
import { assertPermission, ForbiddenError } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";

export async function GET(req: NextRequest) {
  try {
    const session = await getInventorySession(req);
    if (!session) return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    assertPermission(session, PERMISSIONS.INVENTORY_VIEW);
    const catalog = await db.select({
      sku: inventoryProducts.sku,
      name: inventoryProducts.name,
      description: inventoryProducts.description,
      ebayPriceCents: inventoryProducts.ebayPriceCents,
    }).from(inventoryProducts).orderBy(asc(inventoryProducts.sku));
    return NextResponse.json({ data: catalog });
  } catch (error) {
    if (error instanceof ForbiddenError) return NextResponse.json({ error: error.message }, { status: 403 });
    console.error("Inventory catalog GET error:", error);
    return NextResponse.json({ error: "Couldn't load the item catalog. Try again." }, { status: 500 });
  }
}
