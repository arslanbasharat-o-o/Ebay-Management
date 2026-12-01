import { and, eq, gt } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { ebayAccounts, inventoryBalances, inventoryListings, inventoryProducts, warehouseLocations } from "@/lib/db/schema";
import { getInventorySession } from "@/lib/inventory/http";
import { assertPermission, ForbiddenError, hasPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { assertEbayAccountAccess, assertLocationAccess } from "@/lib/rbac/scoping";
import { databaseId } from "@/lib/validation";
import { recordAuditLog } from "@/lib/audit/logger";

const updateSchema = z.object({
  ebayItemId: z.string().trim().max(100).optional().nullable(),
  listedPriceCents: z.number().int().min(0).max(100_000_000).optional().nullable(),
  isActive: z.boolean().optional(),
  markItemIdComplete: z.literal(true).optional(),
  expectedEbayItemId: z.string().trim().min(1).max(100).optional(),
});

async function loadListing(id: string, listingId: string) {
  const [listing] = await db
    .select()
    .from(inventoryListings)
    .where(and(eq(inventoryListings.id, listingId), eq(inventoryListings.inventoryProductId, id)))
    .limit(1);
  return listing;
}

async function assertMarkingWorkAreaAccess(
  productId: string,
  session: NonNullable<Awaited<ReturnType<typeof getInventorySession>>>
) {
  const [product] = await db.select({ sku: inventoryProducts.sku })
    .from(inventoryProducts)
    .where(eq(inventoryProducts.id, productId))
    .limit(1);
  if (!product) throw new ForbiddenError("Couldn't find this inventory item.");
  if (hasPermission(session, PERMISSIONS.LOCATION_MANAGE)) return;
  const balances = await db.select({
    locationId: inventoryBalances.locationId,
    locationType: warehouseLocations.locationType,
  })
    .from(inventoryBalances)
    .innerJoin(warehouseLocations, eq(inventoryBalances.locationId, warehouseLocations.id))
    .where(and(eq(inventoryBalances.sku, product.sku), gt(inventoryBalances.quantityOnHand, 0)));
  let hasAccessibleStock = false;
  for (const balance of balances) {
    try {
      assertLocationAccess(session, balance.locationId, balance.locationType);
      hasAccessibleStock = true;
      break;
    } catch (error) {
      if (!(error instanceof ForbiddenError)) throw error;
    }
  }
  if (!hasAccessibleStock) throw new ForbiddenError("You don't have access to this item's stock area.");
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; listingId: string }> }
) {
  try {
    const session = await getInventorySession(req);
    if (!session) return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });

    const { id, listingId } = await params;
    if (!databaseId.safeParse(id).success || !databaseId.safeParse(listingId).success) {
      return NextResponse.json({ error: "Invalid inventory item or listing ID." }, { status: 400 });
    }
    const parsed = updateSchema.safeParse(await req.json().catch(() => undefined));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || "Check the listing details and try again." }, { status: 400 });
    }
    const isMarkingComplete = parsed.data.markItemIdComplete === true;
    assertPermission(session, isMarkingComplete ? PERMISSIONS.INVENTORY_MARK_ITEM_ID : PERMISSIONS.INVENTORY_ADJUST);
    const listing = await loadListing(id, listingId);
    if (!listing) return NextResponse.json({ error: "Couldn't find this listing." }, { status: 404 });

    if (isMarkingComplete) {
      if (parsed.data.ebayItemId !== undefined || parsed.data.listedPriceCents !== undefined || parsed.data.isActive !== undefined) {
        return NextResponse.json({ error: "Mark the item ID in a separate update." }, { status: 400 });
      }
      if (!listing.ebayItemId?.trim() || !parsed.data.expectedEbayItemId || listing.ebayItemId !== parsed.data.expectedEbayItemId) {
        return NextResponse.json({ error: "The eBay item ID changed. Reload inventory before confirming it." }, { status: 409 });
      }
      await assertMarkingWorkAreaAccess(id, session);
      const updated = await db.transaction(async (tx) => {
        const [current] = await tx.select().from(inventoryListings)
          .where(and(eq(inventoryListings.id, listingId), eq(inventoryListings.inventoryProductId, id)))
          .for("update");
        if (!current) throw new ForbiddenError("Couldn't find this listing.");
        if (!current.ebayItemId?.trim()) throw new ForbiddenError("This listing has no eBay item ID to mark.");
        if (current.ebayItemId !== parsed.data.expectedEbayItemId) {
          throw new ForbiddenError("The eBay item ID changed. Reload inventory before confirming it.");
        }
        if (!current.itemIdMarkingPending) return current;
        const now = new Date();
        const [saved] = await tx.update(inventoryListings).set({
          itemIdMarkingPending: false,
          itemIdMarkedAt: now,
          itemIdMarkedBy: session.userId,
          updatedAt: now,
        }).where(eq(inventoryListings.id, listingId)).returning();
        if (!saved) throw new ForbiddenError("Couldn't update this listing.");
        await recordAuditLog({
          actorId: session.userId,
          actorEmail: session.email,
          actorRole: session.role,
          action: "INVENTORY_ITEM_ID_MARKED",
          entityType: "INVENTORY_LISTING",
          entityId: listingId,
          oldValues: { itemIdMarkingPending: true, ebayItemId: current.ebayItemId },
          newValues: { itemIdMarkingPending: false, ebayItemId: saved.ebayItemId, itemIdMarkedAt: now },
          metadata: { inventoryProductId: id, markedBy: session.userId },
        }, tx);
        return saved;
      });
      return NextResponse.json({ data: updated });
    }

    assertEbayAccountAccess(session, listing.ebayAccountId, "manage listings for this eBay account");
    if (parsed.data.listedPriceCents !== undefined && !hasPermission(session, PERMISSIONS.INVENTORY_PRICE_MANAGE)) {
      return NextResponse.json({ error: "You don't have access to manage listing prices." }, { status: 403 });
    }
    if (parsed.data.isActive === true) {
      const [account] = await db.select({ id: ebayAccounts.id }).from(ebayAccounts)
        .where(and(eq(ebayAccounts.id, listing.ebayAccountId), eq(ebayAccounts.isActive, true)));
      if (!account) return NextResponse.json({ error: "This eBay account is inactive." }, { status: 400 });
    }

    const updated = await db.transaction(async (tx) => {
      const [current] = await tx.select().from(inventoryListings).where(eq(inventoryListings.id, listingId)).for("update");
      if (!current) throw new ForbiddenError("Couldn't find this listing.");
      const nextItemId = parsed.data.ebayItemId !== undefined
        ? parsed.data.ebayItemId?.trim() || null
        : current.ebayItemId;
      const itemIdChanged = nextItemId !== current.ebayItemId;
      const [saved] = await tx
        .update(inventoryListings)
        .set({
          ...(parsed.data.ebayItemId !== undefined ? { ebayItemId: nextItemId } : {}),
          ...(parsed.data.listedPriceCents !== undefined ? { listedPriceCents: parsed.data.listedPriceCents } : {}),
          ...(parsed.data.isActive !== undefined ? { isActive: parsed.data.isActive } : {}),
          ...(itemIdChanged ? {
            itemIdMarkingPending: Boolean(nextItemId),
            itemIdMarkedAt: null,
            itemIdMarkedBy: null,
          } : {}),
          updatedAt: new Date(),
        })
        .where(eq(inventoryListings.id, listingId))
        .returning();
      if (!saved) throw new ForbiddenError("Couldn't update this listing.");
      await recordAuditLog({
        actorId: session.userId,
        actorEmail: session.email,
        actorRole: session.role,
        action: "INVENTORY_LISTING_UPDATED",
        entityType: "INVENTORY_LISTING",
        entityId: listingId,
        oldValues: {
          ebayItemId: current.ebayItemId,
          listedPriceCents: current.listedPriceCents,
          isActive: current.isActive,
          itemIdMarkingPending: current.itemIdMarkingPending,
        },
        newValues: {
          ebayItemId: saved.ebayItemId,
          listedPriceCents: saved.listedPriceCents,
          isActive: saved.isActive,
          itemIdMarkingPending: saved.itemIdMarkingPending,
        },
        metadata: { inventoryProductId: id, ebayAccountId: saved.ebayAccountId },
      }, tx);
      return saved;
    });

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
    const [product] = await db.select({ sku: inventoryProducts.sku })
      .from(inventoryProducts).where(eq(inventoryProducts.id, id)).limit(1);
    await db.transaction(async (tx) => {
      await tx.delete(inventoryListings).where(eq(inventoryListings.id, listingId));
      await recordAuditLog({
        actorId: session.userId,
        actorEmail: session.email,
        actorRole: session.role,
        action: "INVENTORY_LISTING_DELETED",
        entityType: "INVENTORY_LISTING",
        entityId: listingId,
        oldValues: {
          sku: product?.sku,
          ebayAccountId: listing.ebayAccountId,
          ebayItemId: listing.ebayItemId,
          listedPriceCents: listing.listedPriceCents,
          isActive: listing.isActive,
          itemIdMarkingPending: listing.itemIdMarkingPending,
        },
      }, tx);
    });
    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof ForbiddenError) return NextResponse.json({ error: error.message }, { status: 403 });
    console.error("Inventory listing delete error:", error);
    return NextResponse.json({ error: "Couldn't remove this listing. Try again." }, { status: 500 });
  }
}
