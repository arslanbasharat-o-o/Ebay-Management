import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { assertPermission, hasPermission, ForbiddenError, type UserSessionContext } from "@/lib/rbac/permissions";
import { PERMISSIONS, type Role } from "@/lib/rbac/roles";
import { db, isUniqueViolation } from "@/lib/db";
import { ebayAccounts, rmaRecords, userEbayAccountAssignments } from "@/lib/db/schema";
import { eq, inArray, notInArray, sql, count, desc } from "drizzle-orm";
import { z } from "zod";
import {
  RMA_STATUS_COMPLETED,
  TERMINAL_RMA_STATUSES,
} from "@/lib/rma/states";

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
    await getSessionTokenFromCookies(req.cookies);

  if (!sessionToken) {
    try {
      const cookieStore = await cookies();
      sessionToken =
        await getSessionTokenFromCookies(cookieStore);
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
      permissions: validated.permissions,
  };
}

const createAccountSchema = z.object({
  accountName: z.string().min(2, "Enter an account name."),
  accountCode: z.string().min(2, "Enter an account code."),
  sellerUsername: z.string().min(2, "Enter the seller's username."),
  notes: z.string().optional().nullable(),
});

export async function GET(req: NextRequest) {
  try {
    const session = await getSession(req);
    if (!session) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    assertPermission(session, PERMISSIONS.EBAY_ACCOUNT_VIEW);

    const isOperator = !hasPermission(session, PERMISSIONS.RMA_VIEW_ALL_ACCOUNTS);
    const assigned = session.assignedAccountIds || [];

    let whereClause = undefined;
    if (isOperator) {
      if (assigned.length === 0) {
        return NextResponse.json({ accounts: [] });
      }
      whereClause = inArray(ebayAccounts.id, assigned);
    }

    // Query accounts with RMA stats (N+1 query fixed: aggregated in 2 parallel batch group-by queries instead of 2 queries per account)
    const [accountsList, rmaStatsList, operatorStatsList] = await Promise.all([
      db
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
        .orderBy(desc(ebayAccounts.createdAt)),
      db
        .select({
          ebayAccountId: rmaRecords.ebayAccountId,
          totalRmas: count(),
          activeRmas: sql<number>`count(case when ${notInArray(rmaRecords.status, [...TERMINAL_RMA_STATUSES])} then 1 end)::int`,
          completedRmas: sql<number>`count(case when ${eq(rmaRecords.status, RMA_STATUS_COMPLETED)} then 1 end)::int`,
        })
        .from(rmaRecords)
        .groupBy(rmaRecords.ebayAccountId),
      db
        .select({
          ebayAccountId: userEbayAccountAssignments.ebayAccountId,
          operatorCount: count(),
        })
        .from(userEbayAccountAssignments)
        .groupBy(userEbayAccountAssignments.ebayAccountId),
    ]);

    const rmaStatsMap = new Map(rmaStatsList.map((s) => [s.ebayAccountId, s]));
    const operatorStatsMap = new Map(operatorStatsList.map((o) => [o.ebayAccountId, o.operatorCount]));

    const results = accountsList.map((acc) => {
      const rmaStats = rmaStatsMap.get(acc.id);
      const opCount = operatorStatsMap.get(acc.id) ?? 0;

      return {
        ...acc,
        totalRmas: Number(rmaStats?.totalRmas ?? 0),
        activeRmas: Number(rmaStats?.activeRmas ?? 0),
        completedRmas: Number(rmaStats?.completedRmas ?? 0),
        operatorCount: Number(opCount),
      };
    });

    return NextResponse.json({ accounts: results });
  } catch (error: any) {
    console.error("Accounts GET error:", error);
    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    return NextResponse.json(
      { error: error.message || "Couldn't load the eBay accounts. Try again." },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await getSession(req);
    if (!session) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    assertPermission(session, PERMISSIONS.EBAY_ACCOUNT_MANAGE);

    const parsed = createAccountSchema.safeParse(await req.json().catch(() => undefined));
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Check the details and try again." },
        { status: 400 }
      );
    }

    const [created] = await db
      .insert(ebayAccounts)
      .values({
        accountName: parsed.data.accountName,
        accountCode: parsed.data.accountCode.toUpperCase(),
        sellerUsername: parsed.data.sellerUsername,
        notes: parsed.data.notes || null,
      })
      .returning();

    return NextResponse.json({ account: created }, { status: 201 });
  } catch (error: any) {
    console.error("Accounts POST error:", error);
    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    if (isUniqueViolation(error)) {
      return NextResponse.json({ error: "An eBay account with this name or code already exists." }, { status: 409 });
    }
    return NextResponse.json(
      { error: error.message || "Couldn't add this eBay account. Check the details and try again." },
      { status: 500 }
    );
  }
}
