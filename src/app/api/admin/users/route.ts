import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { accounts, userPermissionOverrides, users } from "@/lib/db/schema";
import { hashPassword } from "@/lib/auth/password";
import { requireUserManagement } from "@/lib/auth/require-user-management";
import { recordAuditLog } from "@/lib/audit/logger";
import { ALL_ROLES, ROLES, type Permission, type Role } from "@/lib/rbac/roles";
import { isPermission } from "@/lib/rbac/permissions";
import { sql } from "drizzle-orm";

const roleSchema = z
  .string()
  .refine((value): value is Role => ALL_ROLES.includes(value as Role), "Choose a valid role.");

const createUserSchema = z.object({
  name: z.string().trim().min(1, "Enter a name.").max(120, "Name must be 120 characters or fewer."),
  email: z.string().trim().email("Enter a valid email address.").max(255),
  role: roleSchema,
  password: z.string().min(12, "Initial password must be at least 12 characters.").max(128),
  permissionOverrides: z.record(z.string(), z.enum(["GRANT", "REVOKE"])).optional(),
});

export async function GET(request: NextRequest) {
  try {
    const authorization = await requireUserManagement(request);
    if (!authorization.session) return authorization.response;

    const rows = await db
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
      .orderBy(users.name, users.email);

    const overrides = await db
      .select({ userId: userPermissionOverrides.userId, permission: userPermissionOverrides.permission, effect: userPermissionOverrides.effect })
      .from(userPermissionOverrides);
    const overridesByUser = new Map<string, Partial<Record<Permission, "GRANT" | "REVOKE">>>();
    for (const override of overrides) {
      if (!isPermission(override.permission) || (override.effect !== "GRANT" && override.effect !== "REVOKE")) continue;
      const current = overridesByUser.get(override.userId) ?? {};
      current[override.permission] = override.effect;
      overridesByUser.set(override.userId, current);
    }

    return NextResponse.json(
      { users: rows.map((user) => ({ ...user, permissionOverrides: overridesByUser.get(user.id) ?? {} })) },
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
    const permissionOverrides = parsed.data.permissionOverrides ?? {};
    if (
      (parsed.data.role === ROLES.ADMIN || parsed.data.role === ROLES.MANAGER || Object.keys(permissionOverrides).length > 0) &&
      session.role !== ROLES.ADMIN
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
        role: parsed.data.role,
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
          newValues: { name, email, role: parsed.data.role, status: "ACTIVE", permissionOverrides },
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
