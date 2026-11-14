import { inArray, type SQL, sql } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import { ForbiddenError, type UserSessionContext } from "./permissions";
import { ROLES } from "./roles";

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
        `Access Denied: You are not assigned to eBay Account (${targetAccountId}). Cannot ${actionDescription}.`
      );
    }
    return;
  }

  throw new ForbiddenError(
    `Access Denied: Role '${user.role}' is not authorized to access eBay account operations.`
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
        `Access Denied: You are not assigned to warehouse location (${targetLocationId}).`
      );
    }
  }

  // Role-to-Location Type Integrity Constraints
  if (user.role === ROLES.RECEIVING_OPERATOR && targetLocationType && targetLocationType !== "RECEIVING") {
    throw new ForbiddenError(
      `Access Denied: Receiving operators may only intake items into RECEIVING / Quarantine zones.`
    );
  }

  if (user.role === ROLES.INSPECTOR && targetLocationType && targetLocationType !== "INSPECTION") {
    throw new ForbiddenError(
      `Access Denied: Inspectors may only triage items within INSPECTION bays.`
    );
  }

  if (
    user.role === ROLES.SHIPPING_OPERATOR &&
    targetLocationType &&
    targetLocationType !== "SHIPPING_DISPATCH" &&
    targetLocationType !== "AVAILABLE_STOCK"
  ) {
    throw new ForbiddenError(
      `Access Denied: Shipping operators are restricted to picking from AVAILABLE_STOCK and dispatching from SHIPPING_DISPATCH.`
    );
  }
}
