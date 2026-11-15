import { and, desc, eq, gt, inArray, ne } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import {
  attachments,
  inventoryBalances,
  inventoryProducts,
  rmaLineItems,
  warehouseLocations,
} from "@/lib/db/schema";
import { getInventorySession } from "@/lib/inventory/http";
import { assertLocationAccess } from "@/lib/rbac/scoping";
import { assertPermission, ForbiddenError, hasPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { generatePresignedViewUrl, resolveBucketName } from "@/lib/storage/s3";

const createProductSchema = z.object({
  sku: z.string().trim().min(1, "Enter a SKU.").max(120),
  name: z.string().trim().min(1, "Enter an item name.").max(200),
  description: z.string().trim().max(2000).optional().nullable(),
  unitCostCents: z.number().int().min(0).max(100_000_000).optional().nullable(),
  ebayPriceCents: z.number().int().min(0).max(100_000_000).optional().nullable(),
});

export async function GET(req: NextRequest) {
  try {
    const session = await getInventorySession(req);
    if (!session) return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    assertPermission(session, PERMISSIONS.INVENTORY_VIEW);

    const [products, balanceRows, itemNames] = await Promise.all([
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

    const nameBySku = new Map<string, string>();
    for (const item of itemNames) {
      if (!nameBySku.has(item.sku)) nameBySku.set(item.sku, item.name);
    }

    type ItemAggregate = {
      sku: string;
      productId: string | null;
      name: string;
      description: string | null;
      imageUrl: string | null;
      onHand: number;
      allocated: number;
      available: number;
      stateTotals: Record<string, number>;
      locations: Map<string, { locationId: string; code: string; name: string; locationType: string; state: string; quantity: number }>;
      ebayPriceCents: number | null;
      unitCostCents: number | null;
    };
    const bySku = new Map<string, ItemAggregate>();
    for (const product of products) {
      bySku.set(product.sku, {
        sku: product.sku,
        productId: product.id,
        name: product.name,
        description: product.description,
        ebayPriceCents: product.ebayPriceCents,
        unitCostCents: hasPermission(session, PERMISSIONS.INVENTORY_COST_VIEW) ? product.unitCostCents : null,
        imageUrl: null,
        onHand: 0,
        allocated: 0,
        available: 0,
        stateTotals: {},
        locations: new Map(),
      });
    }

    for (const balance of visibleBalances) {
      const item: ItemAggregate = bySku.get(balance.sku) ?? {
        sku: balance.sku,
        productId: null,
        name: nameBySku.get(balance.sku) || balance.sku,
        description: null,
        ebayPriceCents: null,
        unitCostCents: null,
        imageUrl: null,
        onHand: 0,
        allocated: 0,
        available: 0,
        stateTotals: {},
        locations: new Map(),
      };
      if (balance.state !== "SHIPPED" && balance.state !== "SCRAPPED") {
        item.onHand += balance.onHand;
      }
      item.allocated += balance.allocated;
      item.stateTotals[balance.state] = (item.stateTotals[balance.state] || 0) + balance.onHand;
      if (balance.state === "AVAILABLE") item.available += Math.max(0, balance.onHand - balance.allocated);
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

    const inventory = await Promise.all(Array.from(bySku.values()).map(async (item) => {
      const image = item.productId ? imagesByProduct.get(item.productId) : undefined;
      if (image) {
        try {
          item.imageUrl = await generatePresignedViewUrl(resolveBucketName("photos"), image.fileKey);
        } catch {
          item.imageUrl = null;
        }
      }
      return {
        ...item,
        locations: Array.from(item.locations.values()).sort((a, b) => a.name.localeCompare(b.name)),
      };
    }));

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

    const [product] = await db.insert(inventoryProducts).values({
      sku: parsed.data.sku.toUpperCase(),
      name: parsed.data.name,
      description: parsed.data.description || null,
      unitCostCents: parsed.data.unitCostCents ?? null,
      ebayPriceCents: parsed.data.ebayPriceCents ?? null,
      createdBy: session.userId,
    }).onConflictDoNothing({ target: inventoryProducts.sku }).returning();

    if (!product) return NextResponse.json({ error: "That SKU already has an inventory record." }, { status: 409 });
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
