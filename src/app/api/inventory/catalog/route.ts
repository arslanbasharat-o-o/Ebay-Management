import { and, asc, eq, inArray } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { inventoryListings, inventoryProducts } from "@/lib/db/schema";
import { getInventorySession } from "@/lib/inventory/http";
import { assertPermission, ForbiddenError } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { buildAccountScopeFilter } from "@/lib/rbac/scoping";

export async function GET(req: NextRequest) {
  try {
    const session = await getInventorySession(req);
    if (!session) return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    assertPermission(session, PERMISSIONS.INVENTORY_VIEW);

    const products = await db
      .select({
        id: inventoryProducts.id,
        sku: inventoryProducts.sku,
        name: inventoryProducts.name,
        description: inventoryProducts.description,
        // Legacy product-level price. Account-specific prices come from listings.
        ebayPriceCents: inventoryProducts.ebayPriceCents,
      })
      .from(inventoryProducts)
      .orderBy(asc(inventoryProducts.sku));

    const productIds = products.map((product) => product.id);
    const scopeFilter = buildAccountScopeFilter(session, inventoryListings.ebayAccountId);
    const activeListings = productIds.length
      ? await db
          .select({
            inventoryProductId: inventoryListings.inventoryProductId,
            ebayAccountId: inventoryListings.ebayAccountId,
            ebayItemId: inventoryListings.ebayItemId,
            listedPriceCents: inventoryListings.listedPriceCents,
          })
          .from(inventoryListings)
          .where(
            scopeFilter
              ? and(eq(inventoryListings.isActive, true), inArray(inventoryListings.inventoryProductId, productIds), scopeFilter)
              : and(eq(inventoryListings.isActive, true), inArray(inventoryListings.inventoryProductId, productIds))
          )
      : [];

    const listingsByProduct = new Map<string, typeof activeListings>();
    for (const listing of activeListings) {
      const existing = listingsByProduct.get(listing.inventoryProductId) ?? [];
      existing.push(listing);
      listingsByProduct.set(listing.inventoryProductId, existing);
    }

    const catalog = products.map((product) => ({
      ...product,
      listings: listingsByProduct.get(product.id) ?? [],
    }));

    return NextResponse.json({ data: catalog });
  } catch (error) {
    if (error instanceof ForbiddenError) return NextResponse.json({ error: error.message }, { status: 403 });
    console.error("Inventory catalog GET error:", error);
    return NextResponse.json({ error: "Couldn't load the item catalog. Try again." }, { status: 500 });
  }
}