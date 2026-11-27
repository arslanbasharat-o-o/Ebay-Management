import { and, inArray, isNull, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { notifications, rmaRecords, outboundShipments } from "@/lib/db/schema";
import { hasAnyPermission, hasPermission, type UserSessionContext } from "@/lib/rbac/permissions";
import { PERMISSIONS as P } from "@/lib/rbac/roles";
import { buildRmaReadScopeFilter } from "@/lib/rbac/scoping";
import { buildShipmentReadScopeFilter } from "@/lib/shipping/scoping";

/** Recheck record access when reading historical notifications after assignments change. */
export function buildNotificationAccessFilter(user: UserSessionContext) {
  const rmaIds = db.select({ id: rmaRecords.id }).from(rmaRecords).where(buildRmaReadScopeFilter(user, rmaRecords.ebayAccountId));
  const shipmentIds = db.select({ id: outboundShipments.id }).from(outboundShipments).where(buildShipmentReadScopeFilter(user));
  const linkedId = sql<string>`substring(${notifications.linkUrl} from '/([0-9a-fA-F-]{36})$')`;
  const rmaAccess = and(
    sql`${notifications.linkUrl} ~ '^/(rma|receiving|inspection|disposition)/[0-9a-fA-F-]{36}$'`,
    inArray(linkedId, sql`(select id::text from (${rmaIds}) as accessible_rmas)`),
    or(
      sql`${notifications.linkUrl} LIKE '/rma/%' AND ${hasPermission(user, P.RMA_VIEW)}`,
      sql`${notifications.linkUrl} LIKE '/receiving/%' AND ${hasPermission(user, P.RECEIVING_VIEW)}`,
      sql`${notifications.linkUrl} LIKE '/inspection/%' AND ${hasPermission(user, P.INSPECTION_VIEW)}`,
      sql`${notifications.linkUrl} LIKE '/disposition/%' AND ${hasPermission(user, P.DISPOSITION_VIEW)}`
    )
  );
  const accountParam = sql<string>`substring(${notifications.linkUrl} from '[?&]accountId=([0-9a-fA-F-]{36})')`;
  const scopedAccountQuery = hasPermission(user, P.EBAY_ACCOUNT_VIEW) && hasPermission(user, P.RMA_VIEW_ALL_ACCOUNTS)
    ? undefined : or(isNull(accountParam), inArray(accountParam, user.assignedAccountIds ?? []));
  return and(scopedAccountQuery, or(
    isNull(notifications.linkUrl),
    and(sql`${notifications.linkUrl} !~ '^/(rma|receiving|inspection|disposition|shipping)/[0-9a-fA-F-]{36}$'`,
      or(sql`${notifications.linkUrl} NOT LIKE '/inventory%'`, sql`${hasAnyPermission(user, [P.INVENTORY_VIEW, P.RECEIVING_VIEW])}`)),
    rmaAccess,
    and(sql`${notifications.linkUrl} ~ '^/shipping/[0-9a-fA-F-]{36}$'`, sql`${hasPermission(user, P.SHIPPING_VIEW)}`,
      inArray(linkedId, sql`(select id::text from (${shipmentIds}) as accessible_shipments)`))
  ));
}
