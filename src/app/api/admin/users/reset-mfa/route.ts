import {
  getSessionTokenFromCookies,
  validateAndTouchSession,
  resetUserMfa,
} from "@/lib/auth/session-guard";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { assertPermission, ForbiddenError, hasFullAccessRole, hasRole } from "@/lib/rbac/permissions";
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
      return NextResponse.json({ error: "Only a developer can reset a developer's sign-in." }, { status: 403 });
    }
    if (targetRoles.includes(ROLES.ADMIN) && !hasFullAccessRole(session)) {
      return NextResponse.json({ error: "Only an admin can reset another admin's sign-in." }, { status: 403 });
    }

    await resetUserMfa(targetUser.id, session.userId);

    return NextResponse.json({ success: true, message: `Two-step sign-in reset for ${email}. They will need to sign in again.` });
  } catch (error: unknown) {
    if (error instanceof ForbiddenError) return NextResponse.json({ error: error.message }, { status: 403 });
    console.error("MFA reset error:", error);
    return NextResponse.json({ error: "Couldn't reset this person's two-step sign-in. Try again." }, { status: 500 });
  }
}
