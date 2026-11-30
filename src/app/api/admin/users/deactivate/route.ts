import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import {
  getSessionTokenFromCookies,
  validateAndTouchSession,
  setUserAccountStatus,
  LastActiveSuperAdminError,
} from "@/lib/auth/session-guard";
import { assertPermission, hasFullAccessRole, hasRole } from "@/lib/rbac/permissions";
import { normalizeUserRoles, PERMISSIONS, ROLES } from "@/lib/rbac/roles";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { eq } from "drizzle-orm";

export async function POST(req: NextRequest) {
  try {
    const cookieStore = await cookies();
    const sessionToken =
      req.headers.get("x-session-token") ||
      await getSessionTokenFromCookies(req.cookies) ||
      await getSessionTokenFromCookies(cookieStore);

    if (!sessionToken) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    const session = await validateAndTouchSession(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }
    assertPermission(session, PERMISSIONS.USER_MANAGE);
    const body = await req.json().catch(() => ({}));
    const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
    if (!email) {
      return NextResponse.json({ error: "Enter the user's email." }, { status: 400 });
    }

    const [targetUser] = await db.select().from(users).where(eq(users.email, email)).limit(1);
    if (!targetUser) {
      return NextResponse.json({ error: "Couldn't find a user with that email." }, { status: 404 });
    }
    const targetRoles = normalizeUserRoles(targetUser.role, targetUser.roles);
    if (targetRoles.includes(ROLES.DEVELOPER) && !hasRole(session, ROLES.DEVELOPER)) {
      return NextResponse.json({ error: "Only a developer can change a developer account's access." }, { status: 403 });
    }
    if (targetRoles.includes(ROLES.ADMIN) && !hasFullAccessRole(session)) {
      return NextResponse.json({ error: "Only an admin can change another admin's access." }, { status: 403 });
    }

    await setUserAccountStatus(targetUser.id, "INACTIVE", session.userId);

    return NextResponse.json({ success: true, message: `Access turned off for ${email}. They will need to sign in again.` });
  } catch (error: any) {
    if (error instanceof LastActiveSuperAdminError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.statusCode });
    }
    return NextResponse.json(
      {
        error: error.message || "Couldn't turn off this account. Try again.",
        ...(error.code ? { code: error.code } : {}),
      },
      { status: error.statusCode || 500 }
    );
  }
}
