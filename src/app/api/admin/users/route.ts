import { databaseId } from "@/lib/validation";
import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import {
  accounts,
  ebayAccounts,
  userEbayAccountAssignments,
  userPermissionOverrides,
  userWarehouseLocationAssignments,
  users,
  warehouseLocations,
} from "@/lib/db/schema";
import { hashPassword } from "@/lib/auth/password";
import { requireUserManagement } from "@/lib/auth/require-user-management";
import { syncUserScopeAssignments } from "@/lib/auth/user-assignments";
import { recordAuditLog } from "@/lib/audit/logger";
import { ALL_ROLES, normalizeUserRoles, ROLES, type Permission, type Role } from "@/lib/rbac/roles";
import { hasFullAccessRole, isFullAccessRole, isPermission } from "@/lib/rbac/permissions";
import { eq, sql } from "drizzle-orm";

const roleSchema = z
  .string()
  .refine((value): value is Role => ALL_ROLES.includes(value as Role), "Choose a valid role.");

const rolesArraySchema = z
  .array(roleSchema)
  .min(1, "Select at least one role.")
  .optional();

const createUserSchema = z.object({
  name: z.string().trim().min(1, "Enter a name.").max(120, "Name must be 120 characters or fewer."),
  email: z.string().trim().email("Enter a valid email address.").max(255),
  role: roleSchema.optional(),
  roles: rolesArraySchema,
  password: z.string().min(12, "Initial password must be at least 12 characters.").max(128),
  permissionOverrides: z.record(z.string(), z.enum(["GRANT", "REVOKE"])).optional(),
  assignedAccountIds: z.array(databaseId).optional(),
  assignedLocationIds: z.array(databaseId).optional(),
}).refine((value) => Boolean(value.role) || (value.roles?.length ?? 0) > 0, {
  message: "Select at least one role.",
});

export async function GET(request: NextRequest) {
  try {
    const authorization = await requireUserManagement(request);
    if (!authorization.session) return authorization.response;

    const [rows, overrides, accountAssignments, locationAssignments, activeAccounts, activeLocations] = await Promise.all([
      db
        .select({
          id: users.id,
          name: users.name,
          email: users.email,
          role: users.role,
          roles: users.roles,
          status: users.status,
          twoFactorEnabled: users.twoFactorEnabled,
          createdAt: users.createdAt,
        })
        .from(users)
        .orderBy(users.name, users.email),
      db
        .select({ userId: userPermissionOverrides.userId, permission: userPermissionOverrides.permission, effect: userPermissionOverrides.effect })
        .from(userPermissionOverrides),
      db
        .select({ userId: userEbayAccountAssignments.userId, ebayAccountId: userEbayAccountAssignments.ebayAccountId })
        .from(userEbayAccountAssignments),
      db
        .select({ userId: userWarehouseLocationAssignments.userId, warehouseLocationId: userWarehouseLocationAssignments.warehouseLocationId })
        .from(userWarehouseLocationAssignments),
      db
        .select({ id: ebayAccounts.id, accountName: ebayAccounts.accountName, accountCode: ebayAccounts.accountCode })
        .from(ebayAccounts)
        .where(eq(ebayAccounts.isActive, true))
        .orderBy(ebayAccounts.accountName),
      db
        .select({ id: warehouseLocations.id, code: warehouseLocations.code, name: warehouseLocations.name, locationType: warehouseLocations.locationType })
        .from(warehouseLocations)
        .where(eq(warehouseLocations.isActive, true))
        .orderBy(warehouseLocations.name),
    ]);

    const overridesByUser = new Map<string, Partial<Record<Permission, "GRANT" | "REVOKE">>>();
    for (const override of overrides) {
      if (!isPermission(override.permission) || (override.effect !== "GRANT" && override.effect !== "REVOKE")) continue;
      const current = overridesByUser.get(override.userId) ?? {};
      current[override.permission] = override.effect;
      overridesByUser.set(override.userId, current);
    }

    const accountsByUser = new Map<string, string[]>();
    for (const row of accountAssignments) {
      const list = accountsByUser.get(row.userId) ?? [];
      list.push(row.ebayAccountId);
      accountsByUser.set(row.userId, list);
    }

    const locationsByUser = new Map<string, string[]>();
    for (const row of locationAssignments) {
      const list = locationsByUser.get(row.userId) ?? [];
      list.push(row.warehouseLocationId);
      locationsByUser.set(row.userId, list);
    }

    return NextResponse.json(
      {
        users: rows.map((user) => ({
          ...user,
          permissionOverrides: overridesByUser.get(user.id) ?? {},
          assignedAccountIds: accountsByUser.get(user.id) ?? [],
          assignedLocationIds: locationsByUser.get(user.id) ?? [],
        })),
        ebayAccounts: activeAccounts,
        warehouseLocations: activeLocations,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("[API /api/admin/users] List error:", error);
    return NextResponse.json(
      { error: "Couldn't load user accounts. Try again." },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const authorization = await requireUserManagement(request);
    if (!authorization.session) return authorization.response;
    const { session } = authorization;

    const body = await request.json().catch(() => null);
    const parsed = createUserSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Check the account details and try again." },
        { status: 400 }
      );
    }

    const name = parsed.data.name;
    const email = parsed.data.email.toLowerCase();
    const assignedRoles = normalizeUserRoles(parsed.data.role, parsed.data.roles);
    if (assignedRoles.includes(ROLES.DEVELOPER)) {
      return NextResponse.json(
        { error: "The Developer role is reserved and cannot be assigned to other accounts." },
        { status: 403 }
      );
    }
    const primaryRole = assignedRoles[0]!;
    const permissionOverrides = assignedRoles.some(isFullAccessRole)
      ? {}
      : (parsed.data.permissionOverrides ?? {});
    const assignedAccountIds = parsed.data.assignedAccountIds;
    const assignedLocationIds = parsed.data.assignedLocationIds;
    if (
      (assignedRoles.some(isFullAccessRole) ||
        assignedRoles.includes(ROLES.MANAGER) ||
        Object.keys(permissionOverrides).length > 0 ||
        assignedAccountIds !== undefined ||
        assignedLocationIds !== undefined) &&
      !hasFullAccessRole(session)
    ) {
      return NextResponse.json({ error: "Only an admin can assign this role or customize access." }, { status: 403 });
    }
    for (const permission of Object.keys(permissionOverrides)) {
      if (!isPermission(permission)) {
        return NextResponse.json({ error: "Choose a valid permission." }, { status: 400 });
      }
    }
    const userId = randomUUID();
    const accountId = randomUUID();
    const passwordHash = await hashPassword(parsed.data.password);

    await db.transaction(async (tx) => {
      const existing = await tx
        .select({ id: users.id })
        .from(users)
        .where(sql`lower(${users.email}) = ${email}`)
        .limit(1);

      if (existing.length > 0) {
        throw new Error("An account already exists for that email address.");
      }

      await tx.insert(users).values({
        id: userId,
        name,
        email,
        role: primaryRole,
        roles: assignedRoles,
        status: "ACTIVE",
      });

      if (Object.keys(permissionOverrides).length > 0) {
        await tx.insert(userPermissionOverrides).values(
          Object.entries(permissionOverrides).map(([permission, effect]) => ({
            userId,
            permission,
            effect,
            updatedBy: session.userId,
          }))
        );
      }

      await syncUserScopeAssignments(tx, userId, session.userId, {
        assignedAccountIds,
        assignedLocationIds,
      });

      await tx.insert(accounts).values({
        id: accountId,
        accountId: userId,
        providerId: "credential",
        userId,
        password: passwordHash,
      });

      await recordAuditLog(
        {
          actorId: session.userId,
          actorEmail: session.email,
          actorRole: session.role,
          action: "USER_CREATED",
          entityType: "USER",
          entityId: userId,
          newValues: { name, email, role: primaryRole, roles: assignedRoles, status: "ACTIVE", permissionOverrides },
        },
        tx
      );
    });

    return NextResponse.json({ success: true }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Couldn't create this account.";
    if (message === "An account already exists for that email address.") {
      return NextResponse.json({ error: message }, { status: 409 });
    }
    if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
      return NextResponse.json(
        { error: "An account already exists for that email address." },
        { status: 409 }
      );
    }

    console.error("[API /api/admin/users] Create error:", error);
    return NextResponse.json(
      { error: "Couldn't create this account. Try again." },
      { status: 500 }
    );
  }
}
