import { and, desc, eq, gt, inArray, ne, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import {
  attachments,
  ebayAccounts,
  inventoryBalances,
  inventoryListings,
  inventoryProducts,
  physicalReceivingSessions,
  rmaLineItems,
  rmaRecords,
  warehouseLocations,
} from "@/lib/db/schema";
import { getInventorySession } from "@/lib/inventory/http";
import { assertEbayAccountAccess, assertLocationAccess, buildAccountScopeFilter, buildRmaReadScopeFilter } from "@/lib/rbac/scoping";
import { assertPermission, ForbiddenError, hasPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { databaseId } from "@/lib/validation";
import { getDefaultLocationId } from "@/lib/warehouse/default-location";
import { executeInventoryMovement } from "@/lib/inventory/ledger";
import { recordAuditLog } from "@/lib/audit/logger";
import { verifyUploadedObject } from "@/lib/storage/s3";

const createProductSchema = z.object({
  sku: z.string().trim().min(1, "Enter a SKU.").max(120),
  name: z.string().trim().min(1, "Enter an item name.").max(200),
  description: z.string().trim().max(2000).optional().nullable(),
  unitCostCents: z.number().int().min(0).max(100_000_000).optional().nullable(),
  ebayPriceCents: z.number().int().min(0).max(100_000_000).optional().nullable(),
  initialQuantity: z.number().int().min(0).max(100_000).default(1),
  image: z.object(
    {
      fileName: z.string().min(1).max(255),
      fileKey: z.string().min(1),
      mimeType: z.enum(["image/jpeg", "image/png", "image/webp"]),
      fileSizeBytes: z.number().int().positive().max(25 * 1024 * 1024),
    },
    { message: "Upload an item photo before adding this item." }
  ),
  listing: z.object({
    ebayAccountId: databaseId,
    ebayItemId: z.string().trim().max(100).optional(),
  }).optional(),
});

export async function GET(req: NextRequest) {
  try {
    const session = await getInventorySession(req);
    if (!session) return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    assertPermission(session, PERMISSIONS.INVENTORY_VIEW);

    const [products, balanceRows, itemNames, dispositionTotals] = await Promise.all([
      db.select().from(inventoryProducts).orderBy(inventoryProducts.name),
      db
        .select({
          sku: inventoryBalances.sku,
          state: inventoryBalances.state,
          onHand: inventoryBalances.quantityOnHand,
          allocated: inventoryBalances.quantityAllocated,
          locationId: warehouseLocations.id,
          locationCode: warehouseLocations.code,
          locationName: warehouseLocations.name,
          locationType: warehouseLocations.locationType,
        })
        .from(inventoryBalances)
        .innerJoin(warehouseLocations, eq(inventoryBalances.locationId, warehouseLocations.id))
        .where(and(gt(inventoryBalances.quantityOnHand, 0), ne(inventoryBalances.state, "REMOVED"))),
      db.select({ sku: rmaLineItems.sku, name: rmaLineItems.title })
        .from(rmaLineItems)
        .orderBy(desc(rmaLineItems.updatedAt)),
      db
        .select({
          sku: rmaLineItems.sku,
          returned: sql<number>`sum(${rmaLineItems.returnedQuantity})`,
          scrapped: sql<number>`sum(${rmaLineItems.scrappedQuantity})`,
        })
        .from(rmaLineItems)
        .innerJoin(rmaRecords, eq(rmaLineItems.rmaId, rmaRecords.id))
        .where(and(
          eq(rmaRecords.isArchived, false),
          buildRmaReadScopeFilter(session, rmaRecords.ebayAccountId),
        ))
        .groupBy(rmaLineItems.sku),
    ]);

    const visibleBalances = balanceRows.filter((row) => {
      try {
        assertLocationAccess(session, row.locationId, row.locationType);
        return true;
      } catch {
        return false;
      }
    });

    const productIds = products.map((product) => product.id);
    const visibleSkus = new Set(visibleBalances.map((balance) => balance.sku));
    const markableProductIds = products
      .filter((product) => visibleSkus.has(product.sku))
      .map((product) => product.id);
    const imageRows = productIds.length
      ? await db.select().from(attachments).where(and(
          eq(attachments.entityType, "INVENTORY_ITEM"),
          eq(attachments.category, "OTHER"),
          inArray(attachments.entityId, productIds),
        )).orderBy(desc(attachments.createdAt))
      : [];
    const imagesByProduct = new Map<string, (typeof imageRows)[number]>();
    for (const image of imageRows) {
      if (!imagesByProduct.has(image.entityId)) imagesByProduct.set(image.entityId, image);
    }

    const listingScope = buildAccountScopeFilter(session, inventoryListings.ebayAccountId);
    const listingRows = productIds.length
      ? await db
          .select({
            id: inventoryListings.id,
            inventoryProductId: inventoryListings.inventoryProductId,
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
            listingScope
              ? and(inArray(inventoryListings.inventoryProductId, productIds), listingScope)
              : inArray(inventoryListings.inventoryProductId, productIds)
          )
          .orderBy(ebayAccounts.accountName)
      : [];
    const pendingItemIdRows = markableProductIds.length && !hasPermission(session, PERMISSIONS.EBAY_ACCOUNT_VIEW) &&
      hasPermission(session, PERMISSIONS.INVENTORY_MARK_ITEM_ID)
      ? await db.select({
          id: inventoryListings.id,
          inventoryProductId: inventoryListings.inventoryProductId,
          ebayItemId: inventoryListings.ebayItemId,
        })
        .from(inventoryListings)
        .where(and(
          inArray(inventoryListings.inventoryProductId, markableProductIds),
          eq(inventoryListings.itemIdMarkingPending, true),
        ))
      : [];
    const listingsByProduct = new Map<string, typeof listingRows>();
    for (const listing of listingRows) {
      const existing = listingsByProduct.get(listing.inventoryProductId) ?? [];
      existing.push(listing);
      listingsByProduct.set(listing.inventoryProductId, existing);
    }

    const nameBySku = new Map<string, string>();
    for (const item of itemNames) {
      if (!nameBySku.has(item.sku)) nameBySku.set(item.sku, item.name);
    }

    const dispositionBySku = new Map(
      dispositionTotals.map((row) => [
        row.sku,
        { returned: Number(row.returned) || 0, scrapped: Number(row.scrapped) || 0 },
      ])
    );

    type ItemAggregate = {
      sku: string;
      productId: string | null;
      name: string;
      description: string | null;
      imageUrl: string | null;
      imageMimeType: string | null;
      imageFileName: string | null;
      imageSizeBytes: number | null;
      onHand: number;
      allocated: number;
      available: number;
      stateTotals: Record<string, number>;
      locations: Map<string, { locationId: string; code: string; name: string; locationType: string; state: string; quantity: number }>;
      ebayPriceCents: number | null;
      unitCostCents: number | null;
      listings: typeof listingRows;
      checkinPhotos: Array<{
        id: string;
        url: string;
        fileName: string;
        mimeType: string;
        fileSizeBytes: number;
        category: string;
      }>;
    };
    const createEmptyAggregate = (
      sku: string,
      name: string,
      overrides: Partial<ItemAggregate> = {}
    ): ItemAggregate => ({
      sku,
      productId: null,
      name,
      description: null,
      ebayPriceCents: null,
      unitCostCents: null,
      listings: [],
      checkinPhotos: [],
      imageUrl: null,
      imageMimeType: null,
      imageFileName: null,
      imageSizeBytes: null,
      onHand: 0,
      allocated: 0,
      available: 0,
      stateTotals: {},
      locations: new Map(),
      ...overrides,
    });
    const bySku = new Map<string, ItemAggregate>();
    for (const product of products) {
      bySku.set(
        product.sku,
        createEmptyAggregate(product.sku, product.name, {
          productId: product.id,
          description: product.description,
          ebayPriceCents: product.ebayPriceCents,
          unitCostCents: hasPermission(session, PERMISSIONS.INVENTORY_COST_VIEW) ? product.unitCostCents : null,
          listings: listingsByProduct.get(product.id) ?? [],
        })
      );
    }

    for (const balance of visibleBalances) {
      const item: ItemAggregate =
        bySku.get(balance.sku) ??
        createEmptyAggregate(balance.sku, nameBySku.get(balance.sku) || balance.sku);
      if (balance.state !== "SHIPPED" && balance.state !== "SCRAPPED") {
        item.onHand += balance.onHand;
      }
      item.allocated += balance.allocated;
      item.stateTotals[balance.state] = (item.stateTotals[balance.state] || 0) + balance.onHand;
      if (balance.state === "AVAILABLE" || balance.state === "RESERVED_FOR_LISTING") {
        item.available += Math.max(0, balance.onHand - balance.allocated);
      }
      const locationKey = `${balance.locationId}:${balance.state}`;
      const location = item.locations.get(locationKey) ?? {
        locationId: balance.locationId,
        code: balance.locationCode,
        name: balance.locationName,
        locationType: balance.locationType,
        state: balance.state,
        quantity: 0,
      };
      location.quantity += balance.onHand;
      item.locations.set(locationKey, location);
      bySku.set(balance.sku, item);
    }

    for (const disp of dispositionTotals) {
      const returned = Number(disp.returned) || 0;
      const scrapped = Number(disp.scrapped) || 0;
      if ((returned > 0 || scrapped > 0) && !bySku.has(disp.sku)) {
        bySku.set(
          disp.sku,
          createEmptyAggregate(disp.sku, nameBySku.get(disp.sku) || disp.sku)
        );
      }
    }

    const fallbackSkus = Array.from(bySku.values())
      .filter((item) => !(item.productId && imagesByProduct.has(item.productId)))
      .map((item) => item.sku);
    const fallbackPhotoRows = fallbackSkus.length
      ? await db
          .select({
            sku: rmaLineItems.sku,
            id: attachments.id,
            fileName: attachments.fileName,
            mimeType: attachments.mimeType,
            fileSizeBytes: attachments.fileSizeBytes,
            category: attachments.category,
          })
          .from(rmaLineItems)
          .innerJoin(rmaRecords, eq(rmaLineItems.rmaId, rmaRecords.id))
          .innerJoin(physicalReceivingSessions, eq(physicalReceivingSessions.rmaId, rmaRecords.id))
          .innerJoin(
            attachments,
            and(
              eq(attachments.entityType, "RECEIVING_SESSION"),
              eq(attachments.entityId, physicalReceivingSessions.id),
              eq(attachments.category, "RECEIVING_PHOTO")
            )
          )
          .where(
            and(
              inArray(rmaLineItems.sku, fallbackSkus),
              gt(rmaLineItems.receivedQuantity, 0),
              eq(rmaRecords.isArchived, false),
              buildRmaReadScopeFilter(session, rmaRecords.ebayAccountId)
            )
          )
          .orderBy(desc(rmaRecords.updatedAt), desc(attachments.createdAt))
      : [];

    const checkinPhotosBySku = new Map<string, ItemAggregate["checkinPhotos"]>();
    const seenFallbackIdsBySku = new Map<string, Set<string>>();
    for (const row of fallbackPhotoRows) {
      const seenIds = seenFallbackIdsBySku.get(row.sku) ?? new Set<string>();
      if (seenIds.has(row.id) || seenIds.size >= 10) continue;
      seenIds.add(row.id);
      seenFallbackIdsBySku.set(row.sku, seenIds);

      const list = checkinPhotosBySku.get(row.sku) ?? [];
      list.push({
        id: row.id,
        url: `/api/storage/attachment/${row.id}`,
        fileName: row.fileName,
        mimeType: row.mimeType,
        fileSizeBytes: row.fileSizeBytes,
        category: row.category,
      });
      checkinPhotosBySku.set(row.sku, list);
    }

    const inventory = Array.from(bySku.values()).map((item) => {
      const image = item.productId ? imagesByProduct.get(item.productId) : undefined;
      if (image) {
        item.imageUrl = `/api/storage/attachment/${image.id}`;
        item.imageMimeType = image.mimeType;
        item.imageFileName = image.fileName;
        item.imageSizeBytes = image.fileSizeBytes;
      } else {
        item.checkinPhotos = checkinPhotosBySku.get(item.sku) ?? [];
      }
      const disposition = dispositionBySku.get(item.sku);
      const hasActiveListings = item.listings.length > 0 && item.listings.some((l) => l.isActive);
      const effectiveAvailable =
        item.available === 0 && item.onHand > 0 && hasActiveListings
          ? Math.max(0, item.onHand - item.allocated)
          : item.available;

      return {
        ...item,
        available: effectiveAvailable,
        returnedQuantity: disposition?.returned ?? 0,
        scrappedQuantity: disposition?.scrapped ?? 0,
        locations: Array.from(item.locations.values()).sort((a, b) => a.name.localeCompare(b.name)),
        pendingItemIds: pendingItemIdRows
          .filter((listing) => listing.inventoryProductId === item.productId)
          .map((listing) => ({ id: listing.id, ebayItemId: listing.ebayItemId })),
      };
    });

    return NextResponse.json({ data: inventory });
  } catch (error) {
    if (error instanceof ForbiddenError) return NextResponse.json({ error: error.message }, { status: 403 });
    console.error("Inventory GET error:", error);
    return NextResponse.json({ error: "Couldn't load inventory. Try again." }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await getInventorySession(req);
    if (!session) return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    assertPermission(session, PERMISSIONS.INVENTORY_ADJUST);

    const parsed = createProductSchema.safeParse(await req.json().catch(() => undefined));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || "Check the item details and try again." }, { status: 400 });
    }
    if (
      (parsed.data.unitCostCents !== undefined || parsed.data.ebayPriceCents !== undefined) &&
      !hasPermission(session, PERMISSIONS.INVENTORY_PRICE_MANAGE)
    ) {
      return NextResponse.json({ error: "You don't have access to manage product prices." }, { status: 403 });
    }

    const { listing, image } = parsed.data;
    const validUpload = await verifyUploadedObject({
      bucketType: "photos",
      category: "OTHER",
      entityType: "INVENTORY_ITEM",
      fileName: image.fileName,
      uploaderId: session.userId,
      fileKey: image.fileKey,
      mimeType: image.mimeType,
      fileSizeBytes: image.fileSizeBytes,
    });
    if (!validUpload) {
      return NextResponse.json({ error: "Upload a valid item photo before adding this item." }, { status: 400 });
    }
    if (listing) assertEbayAccountAccess(session, listing.ebayAccountId, "add an eBay listing");
    const initialLocationId = parsed.data.initialQuantity > 0
      ? await getDefaultLocationId("AVAILABLE_STOCK")
      : null;
    const result = await db.transaction(async (tx) => {
      if (initialLocationId) {
        const [location] = await tx.select().from(warehouseLocations).where(and(
          eq(warehouseLocations.id, initialLocationId),
          eq(warehouseLocations.isActive, true),
        )).limit(1);
        if (!location || location.locationType !== "AVAILABLE_STOCK") {
          return { error: "Choose an active available stock area.", status: 400 } as const;
        }
        assertLocationAccess(session, location.id, location.locationType);
      }
      if (listing) {
        const [account] = await tx.select({ id: ebayAccounts.id }).from(ebayAccounts)
          .where(and(eq(ebayAccounts.id, listing.ebayAccountId), eq(ebayAccounts.isActive, true)))
          .for("share");
        if (!account) return { error: "Choose an active eBay account.", status: 400 } as const;
      }
      const [product] = await tx.insert(inventoryProducts).values({
        sku: parsed.data.sku.toUpperCase(),
        name: parsed.data.name,
        description: parsed.data.description || null,
        unitCostCents: parsed.data.unitCostCents ?? null,
        ebayPriceCents: parsed.data.ebayPriceCents ?? null,
        createdBy: session.userId,
      }).onConflictDoNothing({ target: inventoryProducts.sku }).returning();
      if (!product) return { error: "That item ID already has an inventory record.", status: 409 } as const;
      await tx.insert(attachments).values({
        entityType: "INVENTORY_ITEM",
        entityId: product.id,
        fileName: image.fileName,
        fileKey: image.fileKey,
        mimeType: image.mimeType,
        fileSizeBytes: image.fileSizeBytes,
        category: "OTHER",
        uploadedBy: session.userId,
      });
      if (listing) {
        await tx.insert(inventoryListings).values({
          inventoryProductId: product.id,
          ebayAccountId: listing.ebayAccountId,
          ebayItemId: listing.ebayItemId || null,
          listedPriceCents: parsed.data.ebayPriceCents ?? null,
          itemIdMarkingPending: false,
          createdBy: session.userId,
        });
      }
      if (initialLocationId && parsed.data.initialQuantity > 0) {
        const sourceReferenceId = randomUUID();
        await executeInventoryMovement({
          sku: product.sku,
          quantity: parsed.data.initialQuantity,
          destinationLocationId: initialLocationId,
          destinationState: "AVAILABLE",
          movementType: "MANUAL_RECEIPT",
          sourceReferenceType: "MANUAL_STOCK_RECEIPT",
          sourceReferenceId,
          actorId: session.userId,
          actorEmail: session.email,
          actorRole: session.role,
          reason: "Initial stock recorded when the inventory item was created.",
          idempotencyKey: `inventory-item-create:${product.id}:${sourceReferenceId}`,
        }, tx);
      }
      await recordAuditLog({
        actorId: session.userId,
        actorEmail: session.email,
        actorRole: session.role,
        action: "INVENTORY_ITEM_CREATED",
        entityType: "INVENTORY_PRODUCT",
        entityId: product.id,
        newValues: {
          sku: product.sku,
          name: product.name,
          description: product.description,
          initialQuantity: parsed.data.initialQuantity,
          ebayAccountId: listing?.ebayAccountId ?? null,
          ebayItemId: listing?.ebayItemId?.trim() || null,
        },
      }, tx);
      return { product } as const;
    });

    if (!result.product) return NextResponse.json({ error: result.error }, { status: result.status });
    const { product } = result;
    return NextResponse.json({
      data: {
        ...product,
        unitCostCents: hasPermission(session, PERMISSIONS.INVENTORY_COST_VIEW) ? product.unitCostCents : null,
      },
    }, { status: 201 });
  } catch (error) {
    if (error instanceof ForbiddenError) return NextResponse.json({ error: error.message }, { status: 403 });
    console.error("Inventory product create error:", error);
    return NextResponse.json({ error: "Couldn't add this item. Try again." }, { status: 500 });
  }
}
