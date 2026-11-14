import { db } from "@/lib/db";
import { notifications, type NotificationRecord, type NewNotification } from "@/lib/db/schema";
import { eq, and, or, isNull, sql, desc } from "drizzle-orm";
import type { UserSessionContext } from "@/lib/rbac/permissions";

export interface CreateNotificationParams {
  userId?: string | null;
  role?: string | null;
  type: string; // 'RMA_RECEIVED' | 'INSPECTION_COMPLETED' | 'SCRAP_PENDING_APPROVAL' | 'REPAIR_COMPLETED' | 'DISPATCH_CONFIRMED' | 'GENERAL'
  title: string;
  message: string;
  linkUrl?: string | null;
}

export interface GetNotificationsOptions {
  unreadOnly?: boolean;
  limit?: number;
  offset?: number;
}

/**
 * In-App Notification Service
 */
export async function createNotification(params: CreateNotificationParams): Promise<NotificationRecord> {
  const [created] = await db
    .insert(notifications)
    .values({
      userId: params.userId || null,
      role: params.role || null,
      type: params.type,
      title: params.title,
      message: params.message,
      linkUrl: params.linkUrl || null,
    })
    .returning();

  return created!;
}

/**
 * Get notifications visible to the authenticated user.
 * Visible if:
 * 1. Targeted directly to user (userId = user.userId)
 * 2. Broadcast to user's role (userId IS NULL and role = user.role)
 * 3. Broadcast to all users (userId IS NULL and role IS NULL)
 */
export async function getUserNotifications(
  user: UserSessionContext,
  options: GetNotificationsOptions = {}
): Promise<{ notifications: NotificationRecord[]; unreadCount: number }> {
  const { unreadOnly = false, limit = 50, offset = 0 } = options;

  const visibilityCondition = or(
    eq(notifications.userId, user.userId),
    and(isNull(notifications.userId), eq(notifications.role, user.role)),
    and(isNull(notifications.userId), isNull(notifications.role))
  );

  let whereClause = visibilityCondition;
  if (unreadOnly) {
    whereClause = and(whereClause, isNull(notifications.readAt));
  }

  const [records, [countResult]] = await Promise.all([
    db
      .select()
      .from(notifications)
      .where(whereClause)
      .orderBy(desc(notifications.createdAt))
      .limit(limit)
      .offset(offset),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(notifications)
      .where(and(visibilityCondition, isNull(notifications.readAt))),
  ]);

  return {
    notifications: records,
    unreadCount: countResult?.count ?? 0,
  };
}

/**
 * Mark a single notification as read by setting readAt timestamp.
 */
export async function markNotificationRead(
  notificationId: string,
  user: UserSessionContext
): Promise<boolean> {
  const visibilityCondition = or(
    eq(notifications.userId, user.userId),
    and(isNull(notifications.userId), eq(notifications.role, user.role)),
    and(isNull(notifications.userId), isNull(notifications.role))
  );

  const updated = await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(and(eq(notifications.id, notificationId), visibilityCondition))
    .returning();

  return updated.length > 0;
}

/**
 * Mark all notifications visible to the user as read.
 */
export async function markAllNotificationsRead(user: UserSessionContext): Promise<number> {
  const visibilityCondition = or(
    eq(notifications.userId, user.userId),
    and(isNull(notifications.userId), eq(notifications.role, user.role)),
    and(isNull(notifications.userId), isNull(notifications.role))
  );

  const updated = await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(and(visibilityCondition, isNull(notifications.readAt)))
    .returning();

  return updated.length;
}
