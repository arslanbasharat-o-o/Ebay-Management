import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import {
  getSessionTokenFromCookies,
  validateAndTouchSession,
} from "@/lib/auth/session-guard";
import { assertPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";

export async function requireUserManagement(request: NextRequest) {
  const cookieStore = await cookies();
  const sessionToken =
    request.headers.get("x-session-token") ||
    (await getSessionTokenFromCookies(request.cookies)) ||
    (await getSessionTokenFromCookies(cookieStore));

  if (!sessionToken) {
    return {
      session: null,
      response: NextResponse.json(
        { error: "Sign in again to continue." },
        { status: 401 }
      ),
    };
  }

  const session = await validateAndTouchSession(sessionToken);
  if (!session) {
    return {
      session: null,
      response: NextResponse.json(
        { error: "Sign in again to continue." },
        { status: 401 }
      ),
    };
  }

  try {
    assertPermission(session, PERMISSIONS.USER_MANAGE);
  } catch {
    return {
      session: null,
      response: NextResponse.json(
        { error: "You don't have permission to manage user accounts." },
        { status: 403 }
      ),
    };
  }

  return { session, response: null };
}
