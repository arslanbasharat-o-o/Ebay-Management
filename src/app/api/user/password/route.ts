import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { and, eq, ne } from "drizzle-orm";
import * as argon2 from "argon2";
import { db } from "@/lib/db";
import { accounts, sessions } from "@/lib/db/schema";
import { hashPassword } from "@/lib/auth/password";
import { recordAuditLog } from "@/lib/audit/logger";

export async function POST(req: NextRequest) {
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
    if (!body) {
      return NextResponse.json({ error: "Couldn't read these details. Check the form and try again." }, { status: 400 });
    }

    const currentPassword = typeof body.currentPassword === "string" ? body.currentPassword : "";
    const newPassword = typeof body.newPassword === "string" ? body.newPassword : "";
    const confirmPassword = typeof body.confirmPassword === "string" ? body.confirmPassword : "";

    if (!currentPassword) {
      return NextResponse.json({ error: "Current password is required." }, { status: 400 });
    }
    if (!newPassword || newPassword.length < 12) {
      return NextResponse.json({ error: "New password must be at least 12 characters." }, { status: 400 });
    }
    if (newPassword !== confirmPassword) {
      return NextResponse.json({ error: "New passwords do not match." }, { status: 400 });
    }

    // Find the user's credential account record
    const [accountRecord] = await db
      .select({
        id: accounts.id,
        password: accounts.password,
      })
      .from(accounts)
      .where(
        and(
          eq(accounts.userId, session.userId),
          eq(accounts.providerId, "credential")
        )
      )
      .limit(1);

    if (!accountRecord || !accountRecord.password) {
      return NextResponse.json(
        { error: "No password credential found for this user." },
        { status: 400 }
      );
    }

    // Verify current password with Argon2
    const isValid = await argon2.verify(accountRecord.password, currentPassword);
    if (!isValid) {
      return NextResponse.json(
        { error: "Incorrect current password." },
        { status: 400 }
      );
    }

    // Hash new password with Argon2id
    const newHash = await hashPassword(newPassword);

    // Update the password and drop every other session, keeping this one active.
    await db.transaction(async (tx) => {
      await tx
        .update(accounts)
        .set({
          password: newHash,
          updatedAt: new Date(),
        })
        .where(eq(accounts.id, accountRecord.id));

      await tx
        .delete(sessions)
        .where(and(eq(sessions.userId, session.userId), ne(sessions.id, session.sessionId)));

      await recordAuditLog(
        {
          actorId: session.userId,
          actorEmail: session.email,
          actorRole: session.role,
          action: "USER_PASSWORD_CHANGED",
          entityType: "USER",
          entityId: session.userId,
          newValues: { otherSessionsRevoked: true },
        },
        tx
      );
    });

    return NextResponse.json({
      success: true,
      message: "Password changed.",
    });
  } catch (error: unknown) {
    console.error("Password update error:", error);
    return NextResponse.json(
      { error: "Couldn't change your password. Try again." },
      { status: 500 }
    );
  }
}
