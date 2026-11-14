import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { assertPermission, ForbiddenError } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";

/**
 * POST /api/disposition/approve-scrap
 * Dedicated scrap authorization endpoint requiring CAN_APPROVE_SCRAP permission.
 */
export async function POST(req: NextRequest) {
  try {
    const cookieStore = await cookies();
    const sessionToken =
      await getSessionTokenFromCookies(cookieStore);

    if (!sessionToken) {
      return NextResponse.json({ error: "Your session has expired. Sign in again." }, { status: 401 });
    }

    const session = await validateAndTouchSession(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Your session has expired. Sign in again." }, { status: 401 });
    }

    // Explicit check for scrap approval authority
    assertPermission(session, PERMISSIONS.CAN_APPROVE_SCRAP);

    return NextResponse.json({
      success: true,
      authorized: true,
      message: "You can approve scrap items as part of a disposition proposal.",
    });
  } catch (error: any) {
    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    return NextResponse.json({ error: error.message || "We couldn't approve these items for scrap. Please try again." }, { status: 500 });
  }
}
