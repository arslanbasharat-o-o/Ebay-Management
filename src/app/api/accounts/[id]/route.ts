import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { and, eq, ne, or } from "drizzle-orm";
import { z } from "zod";
import { db, isUniqueViolation } from "@/lib/db";
import { ebayAccounts } from "@/lib/db/schema";
import { assertPermission, ForbiddenError, type UserSessionContext } from "@/lib/rbac/permissions";
import { PERMISSIONS, type Role } from "@/lib/rbac/roles";
import { recordAuditLog } from "@/lib/audit/logger";

import { databaseId } from "@/lib/validation";
const updateAccountSchema = z.object({
  accountName: z.string().trim().min(2, "Enter an account name."),
  accountCode: z.string().trim().min(2, "Enter an account code."),
  sellerUsername: z.string().trim().min(2, "Enter the seller's username."),
  notes: z.string().trim().optional().nullable(),
  isActive: z.boolean(),
});

async function getSession(req: NextRequest): Promise<UserSessionContext | null> {
  const testUserId = req.headers.get("x-user-id");
  const testUserRole = req.headers.get("x-user-role");
  if (process.env.NODE_ENV === "test" && testUserId && testUserRole) {
    return {
      userId: testUserId,
      role: testUserRole as Role,
      email: `${testUserId}@txparts.internal`,
      assignedAccountIds: (req.headers.get("x-assigned-accounts") || "").split(",").filter(Boolean),
      assignedLocationIds: [],
    };
  }

  let sessionToken = req.headers.get("x-session-token") || await getSessionTokenFromCookies(req.cookies);
  if (!sessionToken) {
    try {
      sessionToken = await getSessionTokenFromCookies(await cookies());
    } catch {
      return null;
    }
  }
  if (!sessionToken) return null;
  const session = await validateAndTouchSession(sessionToken);
  return session ? {
    userId: session.userId,
    role: session.role,
    email: session.email,
    assignedAccountIds: session.assignedAccountIds,
    assignedLocationIds: session.assignedLocationIds,
    permissions: session.permissions,
  } : null;
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await getSession(req);
    if (!session) return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    assertPermission(session, PERMISSIONS.EBAY_ACCOUNT_MANAGE);

    const { id } = await params;
    if (!databaseId.safeParse(id).success) {
      return NextResponse.json({ error: "This account link doesn't look right." }, { status: 400 });
    }
    const parsed = updateAccountSchema.safeParse(await req.json().catch(() => undefined));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || "Check the account details and try again." }, { status: 400 });
    }

    const [current] = await db.select().from(ebayAccounts).where(eq(ebayAccounts.id, id)).limit(1);
    if (!current) return NextResponse.json({ error: "Couldn't find this eBay account." }, { status: 404 });

    const accountCode = parsed.data.accountCode.toUpperCase();
    const [duplicate] = await db.select({ id: ebayAccounts.id }).from(ebayAccounts)
      .where(and(ne(ebayAccounts.id, id), or(
        eq(ebayAccounts.accountName, parsed.data.accountName),
        eq(ebayAccounts.accountCode, accountCode),
      )))
      .limit(1);
    if (duplicate) return NextResponse.json({ error: "Another eBay account already uses that name or code." }, { status: 409 });

    const updates = {
      accountName: parsed.data.accountName,
      accountCode,
      sellerUsername: parsed.data.sellerUsername,
      notes: parsed.data.notes?.trim() || null,
      isActive: parsed.data.isActive,
      updatedAt: new Date(),
    };
    const [updated] = await db.update(ebayAccounts).set(updates).where(eq(ebayAccounts.id, id)).returning();
    if (!updated) return NextResponse.json({ error: "Couldn't save this eBay account." }, { status: 500 });

    await recordAuditLog({
      actorId: session.userId,
      actorEmail: session.email,
      actorRole: session.role,
      action: "EBAY_ACCOUNT_UPDATED",
      entityType: "EBAY_ACCOUNT",
      entityId: id,
      oldValues: {
        accountName: current.accountName,
        accountCode: current.accountCode,
        sellerUsername: current.sellerUsername,
        notes: current.notes,
        isActive: current.isActive,
      },
      newValues: {
        accountName: updated.accountName,
        accountCode: updated.accountCode,
        sellerUsername: updated.sellerUsername,
        notes: updated.notes,
        isActive: updated.isActive,
      },
    });

    return NextResponse.json({ account: updated });
  } catch (error: any) {
    if (error instanceof ForbiddenError) return NextResponse.json({ error: error.message }, { status: 403 });
    if (isUniqueViolation(error)) {
      return NextResponse.json({ error: "Another eBay account already uses that name or code." }, { status: 409 });
    }
    console.error("Accounts PATCH error:", error);
    return NextResponse.json({ error: error.message || "Couldn't update this eBay account. Try again." }, { status: 500 });
  }
}
