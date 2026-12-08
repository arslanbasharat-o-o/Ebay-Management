import { eq, inArray, or } from "drizzle-orm";
import { db } from "@/lib/db";
import { inventoryListings, inventoryProducts } from "@/lib/db/schema";
import type { ListingMarkingRecord } from "./decision-summary";

interface RmaMarkingSource {
  lineItems?: Array<{
    inventoryProductId?: string | null;
    sku?: string | null;
  }> | null;
  dispositionApprovals?: Array<{
    status?: string | null;
    items?: Array<{
      dispositionChannel?: string | null;
      relistNewItemId?: string | null;
      rmaLineItem?: {
        inventoryProductId?: string | null;
        sku?: string | null;
      } | null;
    }> | null;
  }> | null;
}

/** Batch-loads inventory listing marking states referenced by approved RELIST dispositions. */
export async function loadListingMarkingRecordsForRmas(
  rmas: RmaMarkingSource[]
): Promise<ListingMarkingRecord[]> {
  const productIds = new Set<string>();
  const skus = new Set<string>();

  for (const rma of rmas) {
    const hasApprovedRelist = (rma.dispositionApprovals ?? []).some(
      (approval) =>
        approval.status === "APPROVED" &&
        (approval.items ?? []).some(
          (item) => item.dispositionChannel === "RELIST" && Boolean(item.relistNewItemId?.trim())
        )
    );
    if (!hasApprovedRelist) continue;

    for (const line of rma.lineItems ?? []) {
      if (line.inventoryProductId) productIds.add(line.inventoryProductId);
      if (line.sku) skus.add(line.sku);
    }
    for (const approval of rma.dispositionApprovals ?? []) {
      for (const item of approval.items ?? []) {
        if (item.rmaLineItem?.inventoryProductId) {
          productIds.add(item.rmaLineItem.inventoryProductId);
        }
        if (item.rmaLineItem?.sku) {
          skus.add(item.rmaLineItem.sku);
        }
      }
    }
  }

  if (productIds.size === 0 && skus.size === 0) {
    return [];
  }

  const productFilters = [];
  if (productIds.size > 0) {
    productFilters.push(inArray(inventoryListings.inventoryProductId, [...productIds]));
  }
  if (skus.size > 0) {
    productFilters.push(inArray(inventoryProducts.sku, [...skus]));
  }

  const rows = await db
    .select({
      inventoryProductId: inventoryListings.inventoryProductId,
      sku: inventoryProducts.sku,
      ebayAccountId: inventoryListings.ebayAccountId,
      ebayItemId: inventoryListings.ebayItemId,
      itemIdMarkingPending: inventoryListings.itemIdMarkingPending,
      itemIdMarkedAt: inventoryListings.itemIdMarkedAt,
    })
    .from(inventoryListings)
    .innerJoin(
      inventoryProducts,
      eq(inventoryListings.inventoryProductId, inventoryProducts.id)
    )
    .where(productFilters.length === 1 ? productFilters[0]! : or(...productFilters));

  return rows;
}
