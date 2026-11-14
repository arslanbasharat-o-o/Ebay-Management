import { inArray, type SQL, sql } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import { assertPermission, ForbiddenError, type UserSessionContext } from "./permissions";
import { PERMISSIONS, ROLES, type Role } from "./roles";

/**
 * Asserts that the authenticated user is authorized to view or mutate records
 * belonging to targetAccountId.
 *
 * Rules:
 * - SUPER_ADMIN, OPERATIONS_MANAGER, VIEWER_AUDITOR: Unrestricted global access.
 * - EBAY_ACCOUNT_OPERATOR: Must be explicitly assigned to targetAccountId in assignedAccountIds.
 * - Other warehouse roles: Denied access to direct eBay account mutation operations.
 */
export function assertAccountAccess(
  user: UserSessionContext,
  targetAccountId: string,
  actionDescription = "perform operations on this eBay account"
): void {
  if (
    user.role === ROLES.SUPER_ADMIN ||
    user.role === ROLES.OPERATIONS_MANAGER ||
    user.role === ROLES.VIEWER_AUDITOR
  ) {
    return; // Global access granted
  }

  if (user.role === ROLES.EBAY_ACCOUNT_OPERATOR) {
    if (!user.assignedAccountIds || !user.assignedAccountIds.includes(targetAccountId)) {
      throw new ForbiddenError(
        `You don't have access to this eBay account, so you can't ${actionDescription}.`
      );
    }
    return;
  }

  throw new ForbiddenError(
    "You don't have access to this eBay account."
  );
}

/**
 * Returns a Drizzle SQL WHERE clause filter enforcing account scoping.
 * - For global roles: returns undefined (no filter applied).
 * - For EBAY_ACCOUNT_OPERATOR: returns `ebayAccountId IN (assignedAccountIds)`.
 * - If operator has no assigned accounts: returns SQL `1 = 0` (guarantees empty result).
 */
export function buildAccountScopeFilter(
  user: UserSessionContext,
  accountIdColumn: PgColumn
): SQL | undefined {
  if (
    user.role === ROLES.SUPER_ADMIN ||
    user.role === ROLES.OPERATIONS_MANAGER ||
    user.role === ROLES.VIEWER_AUDITOR
  ) {
    return undefined; // No filter, return all records
  }

  if (user.role === ROLES.EBAY_ACCOUNT_OPERATOR) {
    if (!user.assignedAccountIds || user.assignedAccountIds.length === 0) {
      return sql`1 = 0`; // No accounts assigned, block all records
    }
    return inArray(accountIdColumn, user.assignedAccountIds);
  }

  // Other roles attempting to query account data get blocked
  return sql`1 = 0`;
}

/**
 * RMA records are visible to every role granted RMA_VIEW. Only eBay account
 * operators are scoped to assigned seller accounts; other access is controlled
 * by the role's RMA_VIEW permission.
 */
export function assertRmaReadAccess(
  user: UserSessionContext,
  targetAccountId: string,
  actionDescription = "view this return"
): void {
  assertPermission(user, PERMISSIONS.RMA_VIEW);
  if (user.role === ROLES.EBAY_ACCOUNT_OPERATOR) {
    assertAccountAccess(user, targetAccountId, actionDescription);
  }
}

export function buildRmaReadScopeFilter(
  user: UserSessionContext,
  accountIdColumn: PgColumn
): SQL | undefined {
  return user.role === ROLES.EBAY_ACCOUNT_OPERATOR
    ? buildAccountScopeFilter(user, accountIdColumn)
    : undefined;
}

export function isLocationScopedOperationalRole(role: Role): boolean {
  return (
    role === ROLES.RECEIVING_OPERATOR ||
    role === ROLES.INSPECTOR ||
    role === ROLES.SHIPPING_OPERATOR
  );
}

/**
 * Location-Level Scoping Guard for Warehouse Zones
 */
export function assertLocationAccess(
  user: UserSessionContext,
  targetLocationId: string,
  targetLocationType?: string
): void {
  if (
    user.role === ROLES.SUPER_ADMIN ||
    user.role === ROLES.OPERATIONS_MANAGER ||
    user.role === ROLES.INVENTORY_CONTROLLER
  ) {
    return; // Full warehouse location access
  }

  // If user has specific assigned location IDs, enforce membership
  if (user.assignedLocationIds && user.assignedLocationIds.length > 0) {
    if (!user.assignedLocationIds.includes(targetLocationId)) {
      throw new ForbiddenError(
        "You don't have access to this work area."
      );
    }
  }

  // Role-to-Location Type Integrity Constraints
  if (user.role === ROLES.RECEIVING_OPERATOR && targetLocationType && targetLocationType !== "RECEIVING") {
    throw new ForbiddenError(
      "Check-in staff can only check in items in check-in or set-aside areas."
    );
  }

  if (user.role === ROLES.INSPECTOR && targetLocationType && targetLocationType !== "INSPECTION") {
    throw new ForbiddenError(
      "Item checkers can only work in item check areas."
    );
  }

  if (
    user.role === ROLES.SHIPPING_OPERATOR &&
    targetLocationType &&
    targetLocationType !== "SHIPPING_DISPATCH" &&
    targetLocationType !== "AVAILABLE_STOCK"
  ) {
    throw new ForbiddenError(
      "Shipping staff can only gather available items and mark shipments as shipped from shipping work areas."
    );
  }
}
