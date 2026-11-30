import { and, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { ebayAccounts, inventoryListings, inventoryProducts } from "@/lib/db/schema";
import { getInventorySession } from "@/lib/inventory/http";
import { assertPermission, ForbiddenError, hasPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { assertEbayAccountAccess, buildAccountScopeFilter } from "@/lib/rbac/scoping";
import { databaseId } from "@/lib/validation";
import { recordAuditLog } from "@/lib/audit/logger";

const listingSchema = z.object({
  ebayAccountId: databaseId,
  ebayItemId: z.string().trim().max(100).optional().nullable(),
  listedPriceCents: z.number().int().min(0).max(100_000_000).optional().nullable(),
  isActive: z.boolean().optional(),
});

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await getInventorySession(req);
    if (!session) return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    assertPermission(session, PERMISSIONS.INVENTORY_VIEW);
    const { id } = await params;
    if (!databaseId.safeParse(id).success) {
      return NextResponse.json({ error: "Invalid inventory item ID." }, { status: 400 });
    }

    const scopeFilter = buildAccountScopeFilter(session, inventoryListings.ebayAccountId);
    const listings = await db
      .select({
        id: inventoryListings.id,
        ebayAccountId: inventoryListings.ebayAccountId,
        accountName: ebayAccounts.accountName,
        accountCode: ebayAccounts.accountCode,
        ebayItemId: inventoryListings.ebayItemId,
        listedPriceCents: inventoryListings.listedPriceCents,
        isActive: inventoryListings.isActive,
        itemIdMarkingPending: inventoryListings.itemIdMarkingPending,
        itemIdMarkedAt: inventoryListings.itemIdMarkedAt,
      })
      .from(inventoryListings)
      .innerJoin(ebayAccounts, eq(inventoryListings.ebayAccountId, ebayAccounts.id))
      .where(
        scopeFilter
          ? and(eq(inventoryListings.inventoryProductId, id), scopeFilter)
          : eq(inventoryListings.inventoryProductId, id)
      )
      .orderBy(ebayAccounts.accountName);

    return NextResponse.json({ data: listings });
  } catch (error) {
    if (error instanceof ForbiddenError) return NextResponse.json({ error: error.message }, { status: 403 });
    console.error("Inventory listings GET error:", error);
    return NextResponse.json({ error: "Couldn't load the eBay listings. Try again." }, { status: 500 });
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await getInventorySession(req);
    if (!session) return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    assertPermission(session, PERMISSIONS.INVENTORY_ADJUST);

    const { id } = await params;
    if (!databaseId.safeParse(id).success) {
      return NextResponse.json({ error: "Invalid inventory item ID." }, { status: 400 });
    }
    const parsed = listingSchema.safeParse(await req.json().catch(() => undefined));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || "Check the listing details and try again." }, { status: 400 });
    }
    if (parsed.data.listedPriceCents !== undefined && !hasPermission(session, PERMISSIONS.INVENTORY_PRICE_MANAGE)) {
      return NextResponse.json({ error: "You don't have access to manage listing prices." }, { status: 403 });
    }
    assertEbayAccountAccess(session, parsed.data.ebayAccountId, "manage listings for this eBay account");
    const [product] = await db.select({ id: inventoryProducts.id, sku: inventoryProducts.sku })
      .from(inventoryProducts).where(eq(inventoryProducts.id, id)).limit(1);
    if (!product) {
      return NextResponse.json({ error: "Couldn't find this inventory item." }, { status: 404 });
    }

    const [account] = await db.select({ id: ebayAccounts.id }).from(ebayAccounts)
      .where(and(eq(ebayAccounts.id, parsed.data.ebayAccountId), eq(ebayAccounts.isActive, true)));
    if (!account) return NextResponse.json({ error: "Choose an active eBay account." }, { status: 400 });

    const listing = await db.transaction(async (tx) => {
      const [current] = await tx.select().from(inventoryListings).where(and(
        eq(inventoryListings.inventoryProductId, id),
        eq(inventoryListings.ebayAccountId, parsed.data.ebayAccountId),
      )).for("update");
      const now = new Date();
      const nextItemId = parsed.data.ebayItemId !== undefined
        ? parsed.data.ebayItemId?.trim() || null
        : current?.ebayItemId ?? null;
      const itemIdChanged = nextItemId !== (current?.ebayItemId ?? null);
      const [saved] = await tx
        .insert(inventoryListings)
        .values({
          inventoryProductId: id,
          ebayAccountId: parsed.data.ebayAccountId,
          ebayItemId: nextItemId,
          listedPriceCents: parsed.data.listedPriceCents ?? null,
          isActive: parsed.data.isActive ?? true,
          itemIdMarkingPending: Boolean(nextItemId),
          createdBy: session.userId,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [inventoryListings.inventoryProductId, inventoryListings.ebayAccountId],
          set: {
            ...(parsed.data.ebayItemId !== undefined ? { ebayItemId: nextItemId } : {}),
            ...(parsed.data.listedPriceCents !== undefined ? { listedPriceCents: parsed.data.listedPriceCents } : {}),
            ...(parsed.data.isActive !== undefined ? { isActive: parsed.data.isActive } : {}),
            ...(itemIdChanged ? {
              itemIdMarkingPending: Boolean(nextItemId),
              itemIdMarkedAt: null,
              itemIdMarkedBy: null,
            } : {}),
            updatedAt: now,
          },
        })
        .returning();
      if (!saved) throw new ForbiddenError("Couldn't save this listing.");
      await recordAuditLog({
        actorId: session.userId,
        actorEmail: session.email,
        actorRole: session.role,
        action: current ? "INVENTORY_LISTING_UPDATED" : "INVENTORY_LISTING_CREATED",
        entityType: "INVENTORY_LISTING",
        entityId: saved.id,
        oldValues: current ? {
          sku: product.sku,
          ebayItemId: current.ebayItemId,
          listedPriceCents: current.listedPriceCents,
          isActive: current.isActive,
        } : null,
        newValues: {
          sku: product.sku,
          ebayAccountId: saved.ebayAccountId,
          ebayItemId: saved.ebayItemId,
          listedPriceCents: saved.listedPriceCents,
          isActive: saved.isActive,
          itemIdMarkingPending: saved.itemIdMarkingPending,
        },
      }, tx);
      return saved;
    });

    return NextResponse.json({ data: listing }, { status: 201 });
  } catch (error) {
    if (error instanceof ForbiddenError) return NextResponse.json({ error: error.message }, { status: 403 });
    console.error("Inventory listing create error:", error);
    return NextResponse.json({ error: "Couldn't save this listing. Try again." }, { status: 500 });
  }
}
