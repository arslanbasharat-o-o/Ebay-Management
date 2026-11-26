import { and, desc, eq, getTableColumns, inArray, isNull, not, or, sql } from "drizzle-orm";
import { db, type DrizzleTransaction } from "@/lib/db";
import {
  notificationPreferences,
  notificationReads,
  notifications,
  users,
  type NotificationRecord,
  type NotificationPreferencesRecord,
} from "@/lib/db/schema";
import type { UserSessionContext } from "@/lib/rbac/permissions";
import type { Role } from "@/lib/rbac/roles";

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
  actorName?: string;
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
  const executor = tx ?? db;
  const recipientConditions = [];
  if (params.userIds?.length) recipientConditions.push(inArray(users.id, [...new Set(params.userIds)]));
  if (params.roles?.length) {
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
  if (params.excludeUserId) conditions.push(not(eq(users.id, params.excludeUserId)));
  const recipients = await executor
    .select({ id: users.id })
    .from(users)
    .where(and(...conditions));
  if (recipients.length === 0) return 0;

  const recipientIds = recipients.map((recipient) => recipient.id);
  const savedPreferences = await executor
    .select()
    .from(notificationPreferences)
    .where(inArray(notificationPreferences.userId, recipientIds));
  const preferencesByUserId = new Map(savedPreferences.map((preference) => [preference.userId, preference]));
  const enabledRecipients = recipientIds.filter((userId) => {
    const preference = preferencesByUserId.get(userId);
    const categoryKey = preferenceColumnForCategory[params.category];
    return (preference?.inAppEnabled ?? true) && (preference?.[categoryKey] ?? true);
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
  return or(
    eq(notifications.userId, user.userId),
    and(isNull(notifications.userId), inArray(notifications.role, userRoles)),
    and(isNull(notifications.userId), isNull(notifications.role))
  );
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
  const categoryCondition = inArray(notifications.category, Array.from(categorySet));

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
