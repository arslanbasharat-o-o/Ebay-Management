/**
 * Relist Stock Locking & Double-Selling Prevention Engine
 *
 * Implements F32:
 * - Relisted inventory locked in RESERVED_FOR_LISTING state
 * - Absolute exclusion from sellable / available stock queries
 * - Lifecycle synchronization: Quarantine -> Reserved for Listing -> Sold/Delisted
 */

import { eq, and, sql } from "drizzle-orm";
import { db, type DrizzleTransaction } from "@/lib/db";
import { inventoryBalances, inventoryMovements, serializedUnits } from "@/lib/db/schema";
import {
  executeInventoryMovement,
  type InventoryMovementRecord,
} from "@/lib/inventory/ledger";

export interface RelistLockParams {
  sku: string;
  quantity: number;
  sourceLocationId: string;
  targetLocationId: string;
  dispositionApprovalId: string;
  ebayAccountId: string;
  newItemId?: string;
  actorId: string;
  serializedUnitIds?: string[];
  idempotencyKey: string;
}

export interface ReleaseRelistParams {
  sku: string;
  quantity: number;
  locationId: string;
  actorId: string;
  reason: string;
  idempotencyKey: string;
  serializedUnitIds?: string[];
}

/**
 * 1. Authoritative Query: Get Sellable Available Stock (Excludes RESERVED_FOR_LISTING)
 * Guarantees that stock reserved for eBay relist is never returned as sellable/fulfillable.
 */
export async function getSellableAvailableStock(
  sku: string,
  locationId?: string,
  tx?: DrizzleTransaction
): Promise<number> {
  const client = tx ?? db;
  const normSku = sku.trim().toUpperCase();

  const conditions = [
    eq(inventoryBalances.sku, normSku),
    eq(inventoryBalances.state, "AVAILABLE"), // STRICT: Only AVAILABLE state
  ];

  if (locationId) {
    conditions.push(eq(inventoryBalances.locationId, locationId.trim().toLowerCase()));
  }

  const rows = await client
    .select({
      netAvailable: sql<number>`COALESCE(SUM(${inventoryBalances.quantityOnHand} - ${inventoryBalances.quantityAllocated}), 0)`,
    })
    .from(inventoryBalances)
    .where(and(...conditions));

  return Math.max(0, Number(rows[0]?.netAvailable ?? 0));
}

/**
 * 2. Query Reserved Stock for Listing
 */
export async function getReservedForListingStock(
  sku: string,
  locationId?: string,
  tx?: DrizzleTransaction
): Promise<number> {
  const client = tx ?? db;
  const normSku = sku.trim().toUpperCase();

  const conditions = [
    eq(inventoryBalances.sku, normSku),
    eq(inventoryBalances.state, "RESERVED_FOR_LISTING"),
  ];

  if (locationId) {
    conditions.push(eq(inventoryBalances.locationId, locationId.trim().toLowerCase()));
  }

  const rows = await client
    .select({
      totalReserved: sql<number>`COALESCE(SUM(${inventoryBalances.quantityOnHand}), 0)`,
    })
    .from(inventoryBalances)
    .where(and(...conditions));

  return Math.max(0, Number(rows[0]?.totalReserved ?? 0));
}

/**
 * 3. Lock Relisted Stock into RESERVED_FOR_LISTING State
 * Executed during disposition approval for RELIST channel.
 */
export async function lockStockForRelist(
  params: RelistLockParams,
  tx?: DrizzleTransaction
): Promise<InventoryMovementRecord> {
  return await executeInventoryMovement(
    {
      sku: params.sku,
      quantity: params.quantity,
      sourceLocationId: params.sourceLocationId,
      sourceState: "QUARANTINE",
      destinationLocationId: params.targetLocationId,
      destinationState: "RESERVED_FOR_LISTING",
      movementType: "RELIST_RESERVED",
      sourceReferenceType: "DISPOSITION",
      sourceReferenceId: params.dispositionApprovalId,
      actorId: params.actorId,
      reason: `Locked for eBay relisting on account ${params.ebayAccountId}${
        params.newItemId ? ` (Item ID: ${params.newItemId})` : ""
      }`,
      idempotencyKey: params.idempotencyKey,
      serializedUnitIds: params.serializedUnitIds,
    },
    tx
  );
}

/**
 * 4. Release Relist Reservation to AVAILABLE Stock
 * Used when a relisting expires, is delisted, or eBay listing is cancelled.
 */
export async function releaseRelistReservation(
  params: ReleaseRelistParams,
  tx?: DrizzleTransaction
): Promise<InventoryMovementRecord> {
  return await executeInventoryMovement(
    {
      sku: params.sku,
      quantity: params.quantity,
      sourceLocationId: params.locationId,
      sourceState: "RESERVED_FOR_LISTING",
      destinationLocationId: params.locationId,
      destinationState: "AVAILABLE",
      movementType: "RESTOCK_AVAILABLE",
      sourceReferenceType: "CYCLE_COUNT_ADJUSTMENT",
      sourceReferenceId: `RELEASE-${params.idempotencyKey.slice(0, 8)}`,
      actorId: params.actorId,
      reason: params.reason || "Delisted from eBay: stock returned to available inventory",
      idempotencyKey: params.idempotencyKey,
      serializedUnitIds: params.serializedUnitIds,
    },
    tx
  );
}
