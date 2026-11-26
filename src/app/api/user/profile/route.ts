import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  users,
  userEbayAccountAssignments,
  ebayAccounts,
  userWarehouseLocationAssignments,
  warehouseLocations,
} from "@/lib/db/schema";

export async function GET(req: NextRequest) {
  try {
    let sessionToken =
      req.headers.get("x-session-token") ||
      (await getSessionTokenFromCookies(req.cookies));

    if (!sessionToken) {
      const cookieStore = await cookies();
      sessionToken = await getSessionTokenFromCookies(cookieStore);
    }

    if (!sessionToken) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    const session = await validateAndTouchSession(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    const [userRecord] = await db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        role: users.role,
        roles: users.roles,
        status: users.status,
        twoFactorEnabled: users.twoFactorEnabled,
        createdAt: users.createdAt,
        updatedAt: users.updatedAt,
      })
      .from(users)
      .where(eq(users.id, session.userId))
      .limit(1);

    if (!userRecord) {
      return NextResponse.json({ error: "User not found." }, { status: 404 });
    }

    // Fetch assigned eBay accounts
    const assignedAccounts = await db
      .select({
        id: ebayAccounts.id,
        accountName: ebayAccounts.accountName,
        accountCode: ebayAccounts.accountCode,
        sellerUsername: ebayAccounts.sellerUsername,
      })
      .from(userEbayAccountAssignments)
      .innerJoin(
        ebayAccounts,
        eq(userEbayAccountAssignments.ebayAccountId, ebayAccounts.id)
      )
      .where(eq(userEbayAccountAssignments.userId, session.userId));

    // Fetch assigned warehouse locations
    const assignedLocations = await db
      .select({
        id: warehouseLocations.id,
        code: warehouseLocations.code,
        name: warehouseLocations.name,
        zone: warehouseLocations.zone,
        locationType: warehouseLocations.locationType,
      })
      .from(userWarehouseLocationAssignments)
      .innerJoin(
        warehouseLocations,
        eq(userWarehouseLocationAssignments.warehouseLocationId, warehouseLocations.id)
      )
      .where(eq(userWarehouseLocationAssignments.userId, session.userId));

    return NextResponse.json({
      user: userRecord,
      assignedAccounts,
      assignedLocations,
    });
  } catch (error: unknown) {
    console.error("Profile GET error:", error);
    return NextResponse.json({ error: "Couldn't load your profile. Try again." }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    let sessionToken =
      req.headers.get("x-session-token") ||
      (await getSessionTokenFromCookies(req.cookies));

    if (!sessionToken) {
      const cookieStore = await cookies();
      sessionToken = await getSessionTokenFromCookies(cookieStore);
    }

    if (!sessionToken) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    const session = await validateAndTouchSession(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body.name !== "string" || !body.name.trim()) {
      return NextResponse.json({ error: "A valid name is required." }, { status: 400 });
    }

    const updatedName = body.name.trim();

    await db
      .update(users)
      .set({
        name: updatedName,
        // A display-name change isn't a security event: bumping updatedAt here
        // would revoke the user's own session on the next cache miss.
      })
      .where(eq(users.id, session.userId));

    return NextResponse.json({
      success: true,
      user: {
        name: updatedName,
      },
    });
  } catch (error: unknown) {
    console.error("Profile PATCH error:", error);
    return NextResponse.json({ error: "Couldn't update your profile. Try again." }, { status: 500 });
  }
}
