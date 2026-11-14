import {
  getSessionTokenFromCookies,
  validateAndTouchSession,
  resetUserMfa,
} from "@/lib/auth/session-guard";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { ROLES } from "@/lib/rbac/roles";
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
      return NextResponse.json({ error: "Please sign in again to continue." }, { status: 401 });
    }

    const session = await validateAndTouchSession(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Please sign in again to continue." }, { status: 401 });
    }
    if (session.role !== ROLES.SUPER_ADMIN) {
      return NextResponse.json({ error: "Only an administrator can do this." }, { status: 403 });
    }

    const body = await req.json().catch(() => ({}));
    const email = typeof body?.email === "string" ? body.email.trim() : "";
    if (!email) {
      return NextResponse.json({ error: "Enter the user's email." }, { status: 400 });
    }

    const [targetUser] = await db.select().from(users).where(eq(users.email, email)).limit(1);
    if (!targetUser) {
      return NextResponse.json({ error: "We couldn't find a user with that email." }, { status: 404 });
    }

    await resetUserMfa(targetUser.id, session.userId);

    return NextResponse.json({ success: true, message: `Two-step sign-in reset for ${email}. They will need to sign in again.` });
  } catch (error: any) {
    return NextResponse.json({ error: error.message || "We couldn't reset this person's two-step sign-in. Please try again." }, { status: 500 });
  }
}
