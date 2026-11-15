import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, eq, ne, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { sessions, userPermissionOverrides, users } from "@/lib/db/schema";
import { requireUserManagement } from "@/lib/auth/require-user-management";
import { revokeAllUserSessions } from "@/lib/auth/session-guard";
import { recordAuditLog } from "@/lib/audit/logger";
import { ALL_ROLES, ROLES, type Permission, type Role } from "@/lib/rbac/roles";
import { isPermission } from "@/lib/rbac/permissions";

const roleSchema = z
  .string()
  .refine((value): value is Role => ALL_ROLES.includes(value as Role), "Choose a valid role.");

const updateUserSchema = z
  .object({
    name: z.string().trim().min(1, "Enter a name.").max(120).optional(),
    role: roleSchema.optional(),
    status: z.enum(["ACTIVE", "INACTIVE"]).optional(),
    permissionOverrides: z.record(z.string(), z.enum(["GRANT", "REVOKE"])).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, "Choose a user detail to update.");

class UserManagementError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
    readonly code?: string
  ) {
    super(message);
    this.name = "UserManagementError";
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ userId: string }> }
) {
  try {
    const authorization = await requireUserManagement(request);
    if (!authorization.session) return authorization.response;
    const { session } = authorization;
    const { userId } = await context.params;
    const body = await request.json().catch(() => null);
    const parsed = updateUserSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Check the account details and try again." },
        { status: 400 }
      );
    }
    const requestedOverrides = parsed.data.permissionOverrides;
    if (requestedOverrides) {
      for (const permission of Object.keys(requestedOverrides)) {
        if (!isPermission(permission)) {
          return NextResponse.json({ error: "Choose a valid permission." }, { status: 400 });
        }
      }
    }
    if (
      session.role !== ROLES.ADMIN &&
      (parsed.data.role !== undefined || requestedOverrides !== undefined)
    ) {
      return NextResponse.json({ error: "Only an admin can change roles or customize permissions." }, { status: 403 });
    }

    let securityChanged = false;
    const updatedUser = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('active-super-admin-deactivation'))`);

      const [target] = await tx
        .select({
          id: users.id,
          name: users.name,
          email: users.email,
          role: users.role,
          status: users.status,
          twoFactorEnabled: users.twoFactorEnabled,
          createdAt: users.createdAt,
        })
        .from(users)
        .where(eq(users.id, userId))
        .for("update");

      if (!target) {
        throw new UserManagementError("Couldn't find that user.", 404, "USER_NOT_FOUND");
      }
      if (target.role === ROLES.ADMIN && session.role !== ROLES.ADMIN) {
        throw new UserManagementError("Only an admin can change an admin account.", 403, "ADMIN_ACCOUNT_PROTECTED");
      }

      const nextName = parsed.data.name ?? target.name;
      const nextRole = parsed.data.role ?? (target.role as Role);
      const nextStatus = parsed.data.status ?? (target.status as "ACTIVE" | "INACTIVE");
      if (nextRole === ROLES.ADMIN && requestedOverrides && Object.keys(requestedOverrides).length > 0) {
        throw new UserManagementError("Admin accounts always keep full access.", 400, "ADMIN_FULL_ACCESS");
      }
      const existingOverrideRows = await tx
        .select({ permission: userPermissionOverrides.permission, effect: userPermissionOverrides.effect })
        .from(userPermissionOverrides)
        .where(eq(userPermissionOverrides.userId, target.id));
      const currentOverrides = Object.fromEntries(existingOverrideRows.map((row) => [row.permission, row.effect]));
      const nextOverrides = nextRole === ROLES.ADMIN
        ? {}
        : requestedOverrides ?? currentOverrides;
      const sorted = (value: Record<string, unknown>) => JSON.stringify(Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))));
      const overridesChanged = sorted(currentOverrides) !== sorted(nextOverrides);
      securityChanged = nextRole !== target.role || nextStatus !== target.status || overridesChanged;

      if (target.id === session.userId && securityChanged) {
        throw new UserManagementError(
          "You can't change your own administrator role or sign-in access here.",
          400,
          "SELF_ACCESS_CHANGE"
        );
      }

      const losesOnlyActiveAdmin =
        target.role === ROLES.ADMIN &&
        target.status === "ACTIVE" &&
        (nextRole !== ROLES.ADMIN || nextStatus !== "ACTIVE");

      if (losesOnlyActiveAdmin) {
        const [otherActiveAdmins] = await tx
          .select({ count: sql<number>`count(*)::int` })
          .from(users)
          .where(
            and(
              eq(users.role, ROLES.ADMIN),
              eq(users.status, "ACTIVE"),
              ne(users.id, target.id)
            )
          );

        if ((otherActiveAdmins?.count ?? 0) === 0) {
          throw new UserManagementError(
            "You can't change the only active administrator's role or sign-in access.",
            409,
            "LAST_ACTIVE_ADMIN"
          );
        }
      }

      if (nextName === target.name && !securityChanged) return target;

      const [updated] = await tx
        .update(users)
        .set({
          name: nextName,
          role: nextRole,
          status: nextStatus,
          // updatedAt is a security epoch: a display-name edit must not log the
          // user out on their next session check.
          ...(securityChanged ? { updatedAt: new Date() } : {}),
        })
        .where(eq(users.id, target.id))
        .returning({
          id: users.id,
          name: users.name,
          email: users.email,
          role: users.role,
          status: users.status,
          twoFactorEnabled: users.twoFactorEnabled,
          createdAt: users.createdAt,
        });

      if (securityChanged) {
        await tx.delete(sessions).where(eq(sessions.userId, target.id));
      }

      if (nextRole === ROLES.ADMIN || requestedOverrides !== undefined) {
        await tx.delete(userPermissionOverrides).where(eq(userPermissionOverrides.userId, target.id));
        const rows = Object.entries(nextOverrides).map(([permission, effect]) => ({
          userId: target.id,
          permission: permission as Permission,
          effect: effect as "GRANT" | "REVOKE",
          updatedBy: session.userId,
        }));
        if (rows.length > 0) await tx.insert(userPermissionOverrides).values(rows);
      }

      await recordAuditLog(
        {
          actorId: session.userId,
          actorEmail: session.email,
          actorRole: session.role,
          action: "USER_UPDATED",
          entityType: "USER",
          entityId: target.id,
          oldValues: {
            name: target.name,
            role: target.role,
            status: target.status,
            permissionOverrides: currentOverrides,
          },
          newValues: {
            name: nextName,
            role: nextRole,
            status: nextStatus,
            permissionOverrides: nextOverrides,
          },
        },
        tx
      );

      return updated;
    });

    if (securityChanged) {
      await revokeAllUserSessions(userId, "USER_ACCESS_CHANGED", session.userId);
    }

    return NextResponse.json({ user: updatedUser });
  } catch (error) {
    if (error instanceof UserManagementError) {
      return NextResponse.json(
        { error: error.message, ...(error.code ? { code: error.code } : {}) },
        { status: error.statusCode }
      );
    }

    console.error("[API /api/admin/users/:userId] Update error:", error);
    return NextResponse.json(
      { error: "Couldn't update this account. Try again." },
      { status: 500 }
    );
  }
}
