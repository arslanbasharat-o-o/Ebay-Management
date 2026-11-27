import { and, eq, inArray } from "drizzle-orm";
import type { DrizzleTransaction } from "@/lib/db";
import {
  ebayAccounts,
  userEbayAccountAssignments,
  userWarehouseLocationAssignments,
  warehouseLocations,
} from "@/lib/db/schema";

function dedupeIds(ids: readonly string[]): string[] {
  return [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
}

/**
 * Replaces a user's eBay account and/or warehouse work area assignments inside an
 * active transaction, keeping only valid existing record IDs.
 */
export async function syncUserScopeAssignments(
  tx: DrizzleTransaction,
  userId: string,
  assignedBy: string,
  options: {
    assignedAccountIds?: readonly string[];
    assignedLocationIds?: readonly string[];
  }
): Promise<{
  assignedAccountIds?: string[];
  assignedLocationIds?: string[];
}> {
  const result: {
    assignedAccountIds?: string[];
    assignedLocationIds?: string[];
  } = {};

  if (options.assignedAccountIds !== undefined) {
    const requestedAccounts = dedupeIds(options.assignedAccountIds);
    let validAccountIds: string[] = [];
    if (requestedAccounts.length > 0) {
      const rows = await tx
        .select({ id: ebayAccounts.id })
        .from(ebayAccounts)
        .where(and(inArray(ebayAccounts.id, requestedAccounts), eq(ebayAccounts.isActive, true)));
      validAccountIds = rows.map((row) => row.id);
    }

    await tx.delete(userEbayAccountAssignments).where(eq(userEbayAccountAssignments.userId, userId));
    if (validAccountIds.length > 0) {
      await tx.insert(userEbayAccountAssignments).values(
        validAccountIds.map((ebayAccountId) => ({ userId, ebayAccountId, assignedBy }))
      );
    }
    result.assignedAccountIds = validAccountIds;
  }

  if (options.assignedLocationIds !== undefined) {
    const requestedLocations = dedupeIds(options.assignedLocationIds);
    let validLocationIds: string[] = [];
    if (requestedLocations.length > 0) {
      const rows = await tx
        .select({ id: warehouseLocations.id })
        .from(warehouseLocations)
        .where(and(inArray(warehouseLocations.id, requestedLocations), eq(warehouseLocations.isActive, true)));
      validLocationIds = rows.map((row) => row.id);
    }

    await tx
      .delete(userWarehouseLocationAssignments)
      .where(eq(userWarehouseLocationAssignments.userId, userId));
    if (validLocationIds.length > 0) {
      await tx.insert(userWarehouseLocationAssignments).values(
        validLocationIds.map((warehouseLocationId) => ({ userId, warehouseLocationId, assignedBy }))
      );
    }
    result.assignedLocationIds = validLocationIds;
  }

  return result;
}
