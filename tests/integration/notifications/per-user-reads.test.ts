/**
 * Notification read state is per user, so a role broadcast read by one
 * manager must stay unread for another manager.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { db, pool } from "@/lib/db";
import { notifications, users } from "@/lib/db/schema";
import { eq, inArray } from "drizzle-orm";
import {
  getUserNotifications,
  markNotificationRead,
  markAllNotificationsRead,
} from "@/lib/notifications/service";
import { ROLES } from "@/lib/rbac/roles";
import type { UserSessionContext } from "@/lib/rbac/permissions";

describe("Notification read state", () => {
  let isDbConnected = false;
  const ts = Date.now();
  let managerA: { id: string; email: string };
  let managerB: { id: string; email: string };
  let notificationId: string;

  const context = (user: { id: string; email: string }): UserSessionContext => ({
    userId: user.id,
    email: user.email,
    role: ROLES.MANAGER,
    assignedAccountIds: [],
    assignedLocationIds: [],
  });

  beforeAll(async () => {
    const ping = await pool.query("SELECT 1;");
    if (ping.rows.length > 0) isDbConnected = true;
    if (!isDbConnected) return;

    const inserted = await db
      .insert(users)
      .values([
        { id: `u-notif-a-${ts}`, name: "Notif Manager A", email: `notif-a-${ts}@test.internal`, role: ROLES.MANAGER },
        { id: `u-notif-b-${ts}`, name: "Notif Manager B", email: `notif-b-${ts}@test.internal`, role: ROLES.MANAGER },
      ])
      .returning();
    managerA = inserted[0]!;
    managerB = inserted[1]!;

    const [created] = await db
      .insert(notifications)
      .values({
        role: ROLES.MANAGER,
        category: "APPROVALS",
        type: "TEST_ROLE_BROADCAST",
        title: `Role broadcast ${ts}`,
        message: "Shared approval reminder",
      })
      .returning();
    notificationId = created!.id;
  });

  afterAll(async () => {
    if (!isDbConnected) return;
    await db.delete(notifications).where(eq(notifications.id, notificationId));
    await db.delete(users).where(inArray(users.id, [managerA.id, managerB.id]));
  });

  it("keeps a role notification unread for other users", async () => {
    if (!isDbConnected) return;

    expect(await markNotificationRead(notificationId, context(managerA))).toBe(true);

    const forA = await getUserNotifications(context(managerA), { unreadOnly: true });
    expect(forA.notifications.some((n) => n.id === notificationId)).toBe(false);

    const forB = await getUserNotifications(context(managerB), { unreadOnly: true });
    expect(forB.notifications.some((n) => n.id === notificationId)).toBe(true);

    const forBAll = await getUserNotifications(context(managerB));
    const row = forBAll.notifications.find((n) => n.id === notificationId);
    expect(row?.readAt).toBeNull();
  }, 15000);

  it("marks only the caller's notifications read in bulk", async () => {
    if (!isDbConnected) return;

    expect(await markAllNotificationsRead(context(managerB))).toBeGreaterThan(0);

    const forB = await getUserNotifications(context(managerB), { unreadOnly: true });
    expect(forB.notifications.some((n) => n.id === notificationId)).toBe(false);
    expect(await markAllNotificationsRead(context(managerB))).toBe(0);
  });
});
