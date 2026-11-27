import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { rmaRecords, supplierRefunds } from "@/lib/db/schema";
import { hasPermission, type UserSessionContext } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";

export function buildRefundReadScopeFilter(user: UserSessionContext) {
  if (!hasPermission(user, PERMISSIONS.EBAY_ACCOUNT_VIEW) || hasPermission(user, PERMISSIONS.RMA_VIEW_ALL_ACCOUNTS)) return undefined;
  const assigned = user.assignedAccountIds ?? [];
  return or(
    assigned.length ? inArray(supplierRefunds.ebayAccountId, assigned) : sql`false`,
    and(
      isNull(supplierRefunds.ebayAccountId),
      or(
        assigned.length ? inArray(supplierRefunds.rmaId, db.select({ id: rmaRecords.id }).from(rmaRecords).where(inArray(rmaRecords.ebayAccountId, assigned))) : sql`false`,
        and(isNull(supplierRefunds.rmaId), eq(supplierRefunds.createdBy, user.userId))
      )
    )
  );
}
