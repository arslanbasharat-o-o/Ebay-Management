import { inArray, type SQL, sql } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import { assertPermission, hasAnyPermission, hasPermission, ForbiddenError, type UserSessionContext } from "./permissions";
import { PERMISSIONS } from "./roles";

/** Check account access using explicit global access or assigned account scope. */
export function assertAccountAccess(
  user: UserSessionContext,
  targetAccountId: string,
  actionDescription = "perform operations on this eBay account"
): void {
  assertPermission(user, PERMISSIONS.EBAY_ACCOUNT_VIEW);
  if (hasPermission(user, PERMISSIONS.RMA_VIEW_ALL_ACCOUNTS)) return;
  if (!user.assignedAccountIds?.includes(targetAccountId)) {
    throw new ForbiddenError(`You don't have access to this eBay account, so you can't ${actionDescription}.`);
  }
}

/** Require eBay account visibility and the target account's assignment. */
export function assertEbayAccountAccess(
  user: UserSessionContext,
  targetAccountId: string,
  actionDescription = "perform operations on this eBay account"
): void {
  assertPermission(user, PERMISSIONS.EBAY_ACCOUNT_VIEW);
  assertAccountAccess(user, targetAccountId, actionDescription);
}

/** Build account filters; missing assignments always produce an empty result. */
export function buildAccountScopeFilter(
  user: UserSessionContext,
  accountIdColumn: PgColumn
): SQL | undefined {
  if (hasPermission(user, PERMISSIONS.RMA_VIEW_ALL_ACCOUNTS) && hasPermission(user, PERMISSIONS.EBAY_ACCOUNT_VIEW)) return undefined;
  if (!hasPermission(user, PERMISSIONS.EBAY_ACCOUNT_VIEW)) return sql`1 = 0`;
  if (!user.assignedAccountIds?.length) return sql`1 = 0`;
  return inArray(accountIdColumn, user.assignedAccountIds);
}

/** RMA visibility and account scoping are separate permissions. */
export function assertRmaReadAccess(
  user: UserSessionContext,
  targetAccountId: string,
  actionDescription = "view this return"
): void {
  assertPermission(user, PERMISSIONS.RMA_VIEW);
  if (!hasPermission(user, PERMISSIONS.RMA_VIEW_ALL_ACCOUNTS) && hasPermission(user, PERMISSIONS.EBAY_ACCOUNT_VIEW)) {
    assertAccountAccess(user, targetAccountId, actionDescription);
  }
}

export function buildRmaReadScopeFilter(user: UserSessionContext, accountIdColumn: PgColumn): SQL | undefined {
  return !hasPermission(user, PERMISSIONS.RMA_VIEW_ALL_ACCOUNTS) && hasPermission(user, PERMISSIONS.EBAY_ACCOUNT_VIEW)
    ? buildAccountScopeFilter(user, accountIdColumn)
    : undefined;
}

export function isLocationScopedOperationalUser(user: UserSessionContext): boolean {
  return !hasPermission(user, PERMISSIONS.LOCATION_MANAGE) && hasAnyPermission(user, [
    PERMISSIONS.RECEIVING_CONFIRM,
    PERMISSIONS.INSPECTION_EXECUTE,
    PERMISSIONS.SHIPPING_PICK,
    PERMISSIONS.SHIPPING_DISPATCH,
  ]);
}

/** Enforce both assigned work-area scope and the permitted warehouse zone. */
export function assertLocationAccess(
  user: UserSessionContext,
  targetLocationId: string,
  targetLocationType?: string
): void {
  if (hasPermission(user, PERMISSIONS.LOCATION_MANAGE)) return;

  if ((isLocationScopedOperationalUser(user) || user.assignedLocationIds?.length) && !user.assignedLocationIds?.includes(targetLocationId)) {
    throw new ForbiddenError("You don't have access to this work area.");
  }
  if (!targetLocationType) return;

  const canReceiveHere = targetLocationType === "RECEIVING" && hasAnyPermission(user, [PERMISSIONS.RECEIVING_VIEW, PERMISSIONS.RECEIVING_CONFIRM]);
  const canInspectHere = targetLocationType === "INSPECTION" && hasAnyPermission(user, [PERMISSIONS.INSPECTION_VIEW, PERMISSIONS.INSPECTION_EXECUTE]);
  const canDispatchHere = targetLocationType === "SHIPPING_DISPATCH" &&
    hasAnyPermission(user, [PERMISSIONS.SHIPPING_VIEW, PERMISSIONS.SHIPPING_PICK, PERMISSIONS.SHIPPING_DISPATCH]);
  const canViewStockHere = targetLocationType === "AVAILABLE_STOCK" &&
    hasAnyPermission(user, [PERMISSIONS.INVENTORY_VIEW_STOCK, PERMISSIONS.SHIPPING_PICK]);
  if (!canReceiveHere && !canInspectHere && !canDispatchHere && !canViewStockHere) {
    throw new ForbiddenError("You don't have access to this work area for your assigned tasks.");
  }
}
