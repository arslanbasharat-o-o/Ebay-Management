import { and, desc, eq, inArray, isNull, not, or, sql } from "drizzle-orm";
import { db, type DrizzleTransaction } from "@/lib/db";
import {
  notificationPreferences,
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
  if (params.roles?.length) recipientConditions.push(inArray(users.role, [...new Set(params.roles)]));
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

  const inserted = await executor
    .insert(notifications)
    .values(enabledRecipients.map((userId) => ({
      userId,
      category: params.category,
      type: params.type,
      title: params.title,
      message: params.message,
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
  return or(
    eq(notifications.userId, user.userId),
    and(isNull(notifications.userId), eq(notifications.role, user.role)),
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
  const whereClause = unreadOnly
    ? and(visibilityCondition, isNull(notifications.readAt))
    : visibilityCondition;
  const enabledCategories = NOTIFICATION_CATEGORIES.filter((category) => {
    const key = preferenceColumnForCategory[category];
    return preferences[key];
  });
  const categorySet = new Set<string>([...enabledCategories, "GENERAL"]);
  const [records, [countResult]] = await Promise.all([
    db.select().from(notifications).where(and(whereClause, inArray(notifications.category, Array.from(categorySet))))
      .orderBy(desc(notifications.createdAt)).limit(limit).offset(offset),
    db.select({ count: sql<number>`count(*)::int` }).from(notifications)
      .where(and(visibilityCondition, isNull(notifications.readAt), inArray(notifications.category, Array.from(categorySet)))),
  ]);
  return { notifications: records, unreadCount: Number(countResult?.count ?? 0) };
}

export async function markNotificationRead(notificationId: string, user: UserSessionContext): Promise<boolean> {
  const updated = await db.update(notifications).set({ readAt: new Date() })
    .where(and(eq(notifications.id, notificationId), notificationVisibility(user)))
    .returning();
  return updated.length > 0;
}

export async function markAllNotificationsRead(user: UserSessionContext): Promise<number> {
  const updated = await db.update(notifications).set({ readAt: new Date() })
    .where(and(notificationVisibility(user), isNull(notifications.readAt)))
    .returning();
  return updated.length;
}
