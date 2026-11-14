import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { validateAndTouchSession } from "@/lib/auth/session-guard";
import { assertPermission, ForbiddenError, type UserSessionContext } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { ROLES, type Role } from "@/lib/rbac/roles";
import { db } from "@/lib/db";
import { ebayAccounts, rmaRecords, userEbayAccountAssignments } from "@/lib/db/schema";
import { eq, inArray, sql, count, desc } from "drizzle-orm";
import { z } from "zod";

async function getSession(req: NextRequest): Promise<UserSessionContext | null> {
  const testUserId = req.headers.get("x-user-id");
  const testUserRole = req.headers.get("x-user-role");
  if (process.env.NODE_ENV === "test" && testUserId && testUserRole) {
    const rawAccounts = req.headers.get("x-assigned-accounts");
    const assignedAccounts = rawAccounts
      ? rawAccounts.split(",").map((s) => s.trim()).filter(Boolean)
      : [];

    return {
      userId: testUserId,
      role: testUserRole as Role,
      email: `${testUserId}@txparts.internal`,
      assignedAccountIds: assignedAccounts,
      assignedLocationIds: [],
    };
  }

  let sessionToken =
    req.headers.get("x-session-token") ||
    req.cookies.get("txparts_session")?.value ||
    req.cookies.get("better-auth.session_token")?.value;

  if (!sessionToken) {
    try {
      const cookieStore = await cookies();
      sessionToken =
        cookieStore.get("txparts_session")?.value ||
        cookieStore.get("better-auth.session_token")?.value;
    } catch {
      // Test environment
    }
  }

  if (!sessionToken) return null;
  const validated = await validateAndTouchSession(sessionToken);
  if (!validated) return null;

  return {
    userId: validated.userId,
    role: validated.role,
    email: validated.email,
    assignedAccountIds: validated.assignedAccountIds,
    assignedLocationIds: validated.assignedLocationIds,
  };
}

const createAccountSchema = z.object({
  accountName: z.string().min(2, "Account name is required"),
  accountCode: z.string().min(2, "Account code is required"),
  sellerUsername: z.string().min(2, "Seller username is required"),
  notes: z.string().optional().nullable(),
});

export async function GET(req: NextRequest) {
  try {
    const session = await getSession(req);
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    assertPermission(session, PERMISSIONS.EBAY_ACCOUNT_VIEW);

    const isOperator = session.role === ROLES.EBAY_ACCOUNT_OPERATOR;
    const assigned = session.assignedAccountIds || [];

    let whereClause = undefined;
    if (isOperator) {
      if (assigned.length === 0) {
        return NextResponse.json({ accounts: [] });
      }
      whereClause = inArray(ebayAccounts.id, assigned);
    }

    // Query accounts with RMA stats
    const accountsList = await db
      .select({
        id: ebayAccounts.id,
        accountName: ebayAccounts.accountName,
        accountCode: ebayAccounts.accountCode,
        sellerUsername: ebayAccounts.sellerUsername,
        isActive: ebayAccounts.isActive,
        notes: ebayAccounts.notes,
        createdAt: ebayAccounts.createdAt,
      })
      .from(ebayAccounts)
      .where(whereClause)
      .orderBy(desc(ebayAccounts.createdAt));

    // For each account, compute stats
    const results = await Promise.all(
      accountsList.map(async (acc) => {
        const [rmaStats] = await db
          .select({
            totalRmas: count(),
            activeRmas: sql<number>`count(case when ${rmaRecords.status} not in ('COMPLETED', 'CANCELLED') then 1 end)::int`,
            completedRmas: sql<number>`count(case when ${rmaRecords.status} = 'COMPLETED' then 1 end)::int`,
          })
          .from(rmaRecords)
          .where(eq(rmaRecords.ebayAccountId, acc.id));

        const [operatorStats] = await db
          .select({
            operatorCount: count(),
          })
          .from(userEbayAccountAssignments)
          .where(eq(userEbayAccountAssignments.ebayAccountId, acc.id));

        return {
          ...acc,
          totalRmas: Number(rmaStats?.totalRmas ?? 0),
          activeRmas: Number(rmaStats?.activeRmas ?? 0),
          completedRmas: Number(rmaStats?.completedRmas ?? 0),
          operatorCount: Number(operatorStats?.operatorCount ?? 0),
        };
      })
    );

    return NextResponse.json({ accounts: results });
  } catch (error: any) {
    console.error("Accounts GET error:", error);
    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    return NextResponse.json(
      { error: error.message || "Failed to fetch accounts" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await getSession(req);
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    assertPermission(session, PERMISSIONS.EBAY_ACCOUNT_MANAGE);

    const body = await req.json();
    const parsed = createAccountSchema.parse(body);

    const [created] = await db
      .insert(ebayAccounts)
      .values({
        accountName: parsed.accountName,
        accountCode: parsed.accountCode.toUpperCase(),
        sellerUsername: parsed.sellerUsername,
        notes: parsed.notes || null,
      })
      .returning();

    return NextResponse.json({ account: created }, { status: 201 });
  } catch (error: any) {
    console.error("Accounts POST error:", error);
    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    if (error.name === "ZodError") {
      return NextResponse.json({ error: error.errors }, { status: 400 });
    }
    return NextResponse.json(
      { error: error.message || "Failed to create account" },
      { status: 500 }
    );
  }
}
