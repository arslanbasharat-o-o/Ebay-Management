import { assertLocationAccess, isLocationScopedOperationalUser } from "@/lib/rbac/scoping";
import { buildNotificationAccessFilter } from "./access";
import { ForbiddenError, hasAnyPermission, hasPermission, resolvePermissions } from "@/lib/rbac/permissions";
import { normalizeUserRoles, PERMISSIONS } from "@/lib/rbac/roles";
import { and, desc, eq, getTableColumns, inArray, isNull, not, or, sql } from "drizzle-orm";
import { db, type DrizzleTransaction } from "@/lib/db";
import {
  notificationPreferences,
  notificationReads,
  notifications,
  users,
  warehouseLocations,
  type NotificationRecord,
  type NotificationPreferencesRecord,
} from "@/lib/db/schema";
import type { UserSessionContext } from "@/lib/rbac/permissions";
import type { Permission, Role } from "@/lib/rbac/roles";
import { CRITICAL_ALERT_TYPES, isCriticalAlertType } from "./critical";

export const NOTIFICATION_CATEGORIES = [
  "INTAKE",
  "DISCREPANCY",
  "APPROVALS",
  "SHIPPING",
  "SECURITY",
] as const;

export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

export interface NotificationPreferenceInput {
  intake: boolean;
  discrepancy: boolean;
  approvals: boolean;
  shipping: boolean;
  security: boolean;
  inAppEnabled: boolean;
}

const DEFAULT_PREFERENCES: NotificationPreferenceInput = {
  intake: true,
  discrepancy: true,
  approvals: true,
  shipping: true,
  security: true,
  inAppEnabled: true,
};

export interface CreateNotificationParams {
  userId?: string | null;
  role?: string | null;
  category?: NotificationCategory | "GENERAL";
  type: string;
  title: string;
  message: string;
  linkUrl?: string | null;
}

export interface WorkflowNotificationParams extends Omit<CreateNotificationParams, "userId" | "role" | "category"> {
  category: NotificationCategory;
  userIds?: string[];
  roles?: Role[];
  excludeUserId?: string;
  excludeActor?: boolean;
  actorName?: string;
  requiredPermissions?: Permission[];
  requiredAllPermissions?: Permission[];
  requiredLocationId?: string;
  requiredLocationType?: string;
}

export interface GetNotificationsOptions {
  unreadOnly?: boolean;
  limit?: number;
  offset?: number;
}

const preferenceColumnForCategory: Record<NotificationCategory, keyof NotificationPreferenceInput> = {
  INTAKE: "intake",
  DISCREPANCY: "discrepancy",
  APPROVALS: "approvals",
  SHIPPING: "shipping",
  SECURITY: "security",
};

export async function getNotificationPreferences(userId: string): Promise<NotificationPreferencesRecord | NotificationPreferenceInput> {
  const [saved] = await db
    .select()
    .from(notificationPreferences)
    .where(eq(notificationPreferences.userId, userId))
    .limit(1);
  return saved ?? DEFAULT_PREFERENCES;
}

export async function saveNotificationPreferences(
  userId: string,
  input: NotificationPreferenceInput
): Promise<NotificationPreferencesRecord> {
  const [saved] = await db
    .insert(notificationPreferences)
    .values({ userId, ...input, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: notificationPreferences.userId,
      set: { ...input, updatedAt: new Date() },
    })
    .returning();
  if (!saved) throw new Error("Couldn't save notification settings.");
  return saved;
}

/**
 * Creates one preference-aware notification per active recipient. Passing the
 * caller's transaction keeps workflow state and its notification atomic.
 */
export async function publishWorkflowNotification(
  params: WorkflowNotificationParams,
  tx?: DrizzleTransaction
): Promise<number> {
  const eventPermissions: Record<string, Permission[]> = {
    SHIPMENT_READY_TO_PICK: [PERMISSIONS.SHIPPING_PICK],
    SHIPMENT_READY_TO_PACK: [PERMISSIONS.SHIPPING_PACK],
    SHIPPING_NEEDS_LABEL: [PERMISSIONS.SHIPPING_CREATE_LABEL],
    SHIPPING_READY_TO_DISPATCH: [PERMISSIONS.SHIPPING_DISPATCH],
    SHIPPING_LABEL_READY: [PERMISSIONS.SHIPPING_DISPATCH],
    SHIPPING_LABEL_CHANGED: [PERMISSIONS.SHIPPING_DISPATCH, PERMISSIONS.SHIPPING_PACK, PERMISSIONS.SHIPPING_CREATE_LABEL],
    SHIPPING_LABEL_REMOVED: [PERMISSIONS.SHIPPING_DISPATCH, PERMISSIONS.SHIPPING_PACK, PERMISSIONS.SHIPPING_CREATE_LABEL],
    SHIPPING_TRACKING_CHANGED: [PERMISSIONS.SHIPPING_DISPATCH, PERMISSIONS.SHIPPING_PACK, PERMISSIONS.SHIPPING_CREATE_LABEL],
    SUPPLIER_RETURN_DRAFTED: [PERMISSIONS.DISPOSITION_PROPOSE],
    SUPPLIER_RETURN_LABEL_ADDED: [PERMISSIONS.SHIPPING_PICK],
    INBOUND_STOCK_PENDING: [PERMISSIONS.RECEIVING_CONFIRM, PERMISSIONS.INVENTORY_ADJUST],
    INSPECTION_COMPLETED: [PERMISSIONS.DISPOSITION_PROPOSE],
    INVENTORY_ITEM_ID_MARKING_REQUIRED: [PERMISSIONS.INVENTORY_MARK_ITEM_ID],
    NEW_CHECKIN_IMAGES_REQUIRED: [PERMISSIONS.RECEIVING_CONFIRM],
    NEW_CHECKIN_IMAGES_SUBMITTED: [PERMISSIONS.DISPOSITION_PROPOSE, PERMISSIONS.DISPOSITION_APPROVE],
  };
  params = { ...params, requiredPermissions: params.requiredPermissions ?? eventPermissions[params.type] };
  const executor = tx ?? db;
  const recipientConditions = [];
  if (params.userIds?.length) recipientConditions.push(inArray(users.id, [...new Set(params.userIds)]));
  if (params.requiredPermissions?.length || params.requiredAllPermissions?.length) recipientConditions.push(sql`true`);
  else if (params.roles?.length) {
    const uniqueRoles = [...new Set(params.roles)];
    recipientConditions.push(
      or(
        inArray(users.role, uniqueRoles),
        sql`${users.roles} && ARRAY[${sql.join(uniqueRoles.map((role) => sql`${role}`), sql`, `)}]::text[]`
      )!
    );
  }
  if (recipientConditions.length === 0) return 0;

  const conditions = [eq(users.status, "ACTIVE"), or(...recipientConditions)];
  if (params.excludeUserId && (!params.requiredPermissions?.length || params.excludeActor)) {
    conditions.push(not(eq(users.id, params.excludeUserId)));
  }
  const candidates = await executor.query.users.findMany({
    where: and(...conditions),
    with: { permissionOverrides: true, ebayAccountAssignments: true, locationAssignments: true },
  });
  const recipients = [];
  const [incomingArea] = params.type === "INBOUND_STOCK_PENDING" ? await executor.select({ id: warehouseLocations.id })
    .from(warehouseLocations).where(and(eq(warehouseLocations.isActive, true), eq(warehouseLocations.locationType, "AVAILABLE_STOCK")))
    .orderBy(warehouseLocations.code).limit(1) : [];
  for (const user of candidates) {
    const context: UserSessionContext = {
      userId: user.id, email: user.email, role: normalizeUserRoles(user.role, user.roles)[0] ?? "VIEW_ONLY", roles: normalizeUserRoles(user.role, user.roles),
      permissions: resolvePermissions(normalizeUserRoles(user.role, user.roles), user.permissionOverrides),
      assignedAccountIds: user.ebayAccountAssignments.map(assignment => assignment.ebayAccountId),
      assignedLocationIds: user.locationAssignments.map(assignment => assignment.warehouseLocationId),
    };
    if (!params.userIds?.includes(user.id) && params.requiredPermissions?.length && !hasAnyPermission(context, params.requiredPermissions)) continue;
    if (!params.userIds?.includes(user.id) && params.requiredAllPermissions?.length &&
      !params.requiredAllPermissions.every((permission) => hasPermission(context, permission))) continue;
    if (params.requiredLocationId) {
      try {
        assertLocationAccess(context, params.requiredLocationId, params.requiredLocationType);
      } catch (error) {
        if (error instanceof ForbiddenError) continue;
        throw error;
      }
    }
    if (params.type === "INBOUND_STOCK_PENDING" && !hasPermission(context, PERMISSIONS.LOCATION_MANAGE) &&
      (!incomingArea || !context.assignedLocationIds.includes(incomingArea.id) || !hasAnyPermission(context, [PERMISSIONS.INVENTORY_VIEW_STOCK, PERMISSIONS.SHIPPING_PICK]))) continue;
    const route = params.linkUrl?.split("/")[1];
    const viewPermission = route === "shipping" ? PERMISSIONS.SHIPPING_VIEW : route === "rma" ? PERMISSIONS.RMA_VIEW
      : route === "receiving" ? PERMISSIONS.RECEIVING_VIEW : route === "inspection" ? PERMISSIONS.INSPECTION_VIEW
      : route === "disposition" ? PERMISSIONS.DISPOSITION_VIEW : undefined;
    if (viewPermission && !hasPermission(context, viewPermission)) continue;
    if (route === "inventory" && !hasAnyPermission(context, [PERMISSIONS.INVENTORY_VIEW, PERMISSIONS.RECEIVING_VIEW])) continue;
    const accountScoped = hasPermission(context, PERMISSIONS.EBAY_ACCOUNT_VIEW) && !hasPermission(context, PERMISSIONS.RMA_VIEW_ALL_ACCOUNTS);
    const needsScopeCheck = viewPermission && (accountScoped || (route === "shipping" && isLocationScopedOperationalUser(context)));
    if (needsScopeCheck) {
      const [access] = await executor.select({ allowed: sql<boolean>`coalesce(${buildNotificationAccessFilter(context)}, false)` })
        .from(sql`(select ${params.linkUrl ?? null}::text as link_url) as notifications`);
      if (!access?.allowed) continue;
    }
    recipients.push(user);
  }
  if (recipients.length === 0) return 0;

  const recipientIds = recipients.map((recipient) => recipient.id);
  const savedPreferences = await executor
    .select()
    .from(notificationPreferences)
    .where(inArray(notificationPreferences.userId, recipientIds));
  const preferencesByUserId = new Map(savedPreferences.map((preference) => [preference.userId, preference]));
  const isCritical = isCriticalAlertType(params.type);
  const enabledRecipients = recipientIds.filter((userId) => {
    const preference = preferencesByUserId.get(userId);
    const categoryKey = preferenceColumnForCategory[params.category];
    if (!(preference?.inAppEnabled ?? true)) return false;
    return isCritical || (preference?.[categoryKey] ?? true);
  });
  if (enabledRecipients.length === 0) return 0;

  let actorName = params.actorName?.trim();
  if (!actorName && params.excludeUserId) {
    const [actor] = await executor
      .select({ name: users.name })
      .from(users)
      .where(eq(users.id, params.excludeUserId))
      .limit(1);
    actorName = actor?.name?.trim();
  }
  const message = actorName
    ? `Updated by ${actorName}. ${params.message}`
    : params.message;

  const inserted = await executor
    .insert(notifications)
    .values(enabledRecipients.map((userId) => ({
      userId,
      category: params.category,
      type: params.type,
      title: params.title,
      message,
      linkUrl: params.linkUrl ?? null,
    })))
    .returning({ id: notifications.id });
  return inserted.length;
}

export async function createNotification(params: CreateNotificationParams): Promise<NotificationRecord> {
  const [created] = await db
    .insert(notifications)
    .values({
      userId: params.userId || null,
      role: params.role || null,
      category: params.category ?? "GENERAL",
      type: params.type,
      title: params.title,
      message: params.message,
      linkUrl: params.linkUrl || null,
    })
    .returning();

  return created!;
}

function notificationVisibility(user: UserSessionContext) {
  const userRoles = user.roles?.length ? [...new Set([user.role, ...user.roles])] : [user.role];
  return and(buildNotificationAccessFilter(user), or(
    eq(notifications.userId, user.userId),
    and(isNull(notifications.userId), inArray(notifications.role, userRoles)),
    and(isNull(notifications.userId), isNull(notifications.role))
  ));
}

export async function getUserNotifications(
  user: UserSessionContext,
  options: GetNotificationsOptions = {}
): Promise<{ notifications: NotificationRecord[]; unreadCount: number }> {
  const { unreadOnly = false, limit = 50, offset = 0 } = options;
  const preferences = await getNotificationPreferences(user.userId);
  if (!preferences.inAppEnabled) return { notifications: [], unreadCount: 0 };

  const visibilityCondition = notificationVisibility(user);
  const enabledCategories = NOTIFICATION_CATEGORIES.filter((category) => {
    const key = preferenceColumnForCategory[category];
    return preferences[key];
  });
  const categorySet = new Set<string>([...enabledCategories, "GENERAL"]);
  const categoryCondition = or(
    inArray(notifications.category, Array.from(categorySet)),
    inArray(notifications.type, [...CRITICAL_ALERT_TYPES])
  );

  // Shared (role/broadcast) rows are read per user; direct rows keep their own mark.
  const readForUser = and(
    eq(notificationReads.notificationId, notifications.id),
    eq(notificationReads.userId, user.userId)
  );
  const effectiveReadAt = sql`coalesce(case when ${notifications.userId} is not null then ${notifications.readAt} end, ${notificationReads.readAt})`
    .mapWith(notifications.readAt);
  const unreadCondition = isNull(effectiveReadAt);

  const [records, [countResult]] = await Promise.all([
    db
      .select({ ...getTableColumns(notifications), readAt: effectiveReadAt })
      .from(notifications)
      .leftJoin(notificationReads, readForUser)
      .where(
        and(visibilityCondition, categoryCondition, unreadOnly ? unreadCondition : undefined)
      )
      .orderBy(desc(notifications.createdAt))
      .limit(limit)
      .offset(offset),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(notifications)
      .leftJoin(notificationReads, readForUser)
      .where(and(visibilityCondition, unreadCondition, categoryCondition)),
  ]);
  return {
    notifications: records,
    unreadCount: Number(countResult?.count ?? 0),
  };
}

/**
 * Returns unread critical alerts (such as changed or removed shipping labels)
 * visible to the user so the global page drop can surface them immediately.
 */
export async function getCriticalAlerts(
  user: UserSessionContext,
  limit = 10
): Promise<NotificationRecord[]> {
  const preferences = await getNotificationPreferences(user.userId);
  if (!preferences.inAppEnabled) return [];

  const visibilityCondition = notificationVisibility(user);
  const readForUser = and(
    eq(notificationReads.notificationId, notifications.id),
    eq(notificationReads.userId, user.userId)
  );
  const effectiveReadAt = sql`coalesce(case when ${notifications.userId} is not null then ${notifications.readAt} end, ${notificationReads.readAt})`
    .mapWith(notifications.readAt);

  return db
    .select({ ...getTableColumns(notifications), readAt: effectiveReadAt })
    .from(notifications)
    .leftJoin(notificationReads, readForUser)
    .where(
      and(
        visibilityCondition,
        inArray(notifications.type, [...CRITICAL_ALERT_TYPES]),
        isNull(effectiveReadAt)
      )
    )
    .orderBy(desc(notifications.createdAt))
    .limit(limit);
}

export async function markNotificationRead(notificationId: string, user: UserSessionContext): Promise<boolean> {
  const [visible] = await db
    .select({ id: notifications.id })
    .from(notifications)
    .where(and(eq(notifications.id, notificationId), notificationVisibility(user)))
    .limit(1);
  if (!visible) return false;

  await db
    .insert(notificationReads)
    .values({ notificationId, userId: user.userId })
    .onConflictDoNothing();
  return true;
}

export async function markAllNotificationsRead(user: UserSessionContext): Promise<number> {
  const inserted = await db
    .insert(notificationReads)
    .select(
      db
        .select({
          notificationId: notifications.id,
          userId: sql<string>`${user.userId}`.as("user_id"),
          readAt: sql<Date>`now()`.as("read_at"),
        })
        .from(notifications)
        .where(notificationVisibility(user))
    )
    .onConflictDoNothing()
    .returning({ id: notificationReads.notificationId });
  return inserted.length;
}
