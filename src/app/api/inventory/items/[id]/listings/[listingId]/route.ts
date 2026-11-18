import { and, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { ebayAccounts, inventoryListings } from "@/lib/db/schema";
import { getInventorySession } from "@/lib/inventory/http";
import { assertPermission, ForbiddenError, hasPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { assertEbayAccountAccess } from "@/lib/rbac/scoping";
import { databaseId } from "@/lib/validation";

const updateSchema = z.object({
  ebayItemId: z.string().trim().max(100).optional().nullable(),
  listedPriceCents: z.number().int().min(0).max(100_000_000).optional().nullable(),
  isActive: z.boolean().optional(),
});

async function loadListing(id: string, listingId: string) {
  const [listing] = await db
    .select()
    .from(inventoryListings)
    .where(and(eq(inventoryListings.id, listingId), eq(inventoryListings.inventoryProductId, id)))
    .limit(1);
  return listing;
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; listingId: string }> }
) {
  try {
    const session = await getInventorySession(req);
    if (!session) return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    assertPermission(session, PERMISSIONS.INVENTORY_ADJUST);

    const { id, listingId } = await params;
    if (!databaseId.safeParse(id).success || !databaseId.safeParse(listingId).success) {
      return NextResponse.json({ error: "Invalid inventory item or listing ID." }, { status: 400 });
    }
    const parsed = updateSchema.safeParse(await req.json().catch(() => undefined));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || "Check the listing details and try again." }, { status: 400 });
    }
    const listing = await loadListing(id, listingId);
    if (!listing) return NextResponse.json({ error: "Couldn't find this listing." }, { status: 404 });

    assertEbayAccountAccess(session, listing.ebayAccountId, "manage listings for this eBay account");
    if (parsed.data.listedPriceCents !== undefined && !hasPermission(session, PERMISSIONS.INVENTORY_PRICE_MANAGE)) {
      return NextResponse.json({ error: "You don't have access to manage listing prices." }, { status: 403 });
    }
    if (parsed.data.isActive === true) {
      const [account] = await db.select({ id: ebayAccounts.id }).from(ebayAccounts)
        .where(and(eq(ebayAccounts.id, listing.ebayAccountId), eq(ebayAccounts.isActive, true)));
      if (!account) return NextResponse.json({ error: "This eBay account is inactive." }, { status: 400 });
    }

    const [updated] = await db
      .update(inventoryListings)
      .set({
        ...(parsed.data.ebayItemId !== undefined ? { ebayItemId: parsed.data.ebayItemId?.trim() || null } : {}),
        ...(parsed.data.listedPriceCents !== undefined ? { listedPriceCents: parsed.data.listedPriceCents } : {}),
        ...(parsed.data.isActive !== undefined ? { isActive: parsed.data.isActive } : {}),
        updatedAt: new Date(),
      })
      .where(eq(inventoryListings.id, listingId))
      .returning();

    return NextResponse.json({ data: updated });
  } catch (error) {
    if (error instanceof ForbiddenError) return NextResponse.json({ error: error.message }, { status: 403 });
    console.error("Inventory listing update error:", error);
    return NextResponse.json({ error: "Couldn't save this listing. Try again." }, { status: 500 });
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; listingId: string }> }
) {
  try {
    const session = await getInventorySession(req);
    if (!session) return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    assertPermission(session, PERMISSIONS.INVENTORY_ADJUST);

    const { id, listingId } = await params;
    if (!databaseId.safeParse(id).success || !databaseId.safeParse(listingId).success) {
      return NextResponse.json({ error: "Invalid inventory item or listing ID." }, { status: 400 });
    }
    const listing = await loadListing(id, listingId);
    if (!listing) return NextResponse.json({ error: "Couldn't find this listing." }, { status: 404 });

    assertEbayAccountAccess(session, listing.ebayAccountId, "manage listings for this eBay account");
    await db.delete(inventoryListings).where(eq(inventoryListings.id, listingId));
    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof ForbiddenError) return NextResponse.json({ error: error.message }, { status: 403 });
    console.error("Inventory listing delete error:", error);
    return NextResponse.json({ error: "Couldn't remove this listing. Try again." }, { status: 500 });
  }
}
