import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { assertPermission, ForbiddenError } from "@/lib/rbac/permissions";
import { PERMISSIONS, ROLES } from "@/lib/rbac/roles";
import { SoDViolationError } from "@/lib/rbac/sod";

/**
 * POST /api/disposition/approve
 * Legacy endpoint retained to return a clear migration response. Approval must
 * target a persisted proposal through POST /api/disposition/[id]/approve.
 */
export async function POST(req: NextRequest) {
  try {
    const cookieStore = await cookies();
    const sessionToken =
      req.headers.get("x-session-token") ||
      await getSessionTokenFromCookies(req.cookies) ||
      await getSessionTokenFromCookies(cookieStore);

    if (!sessionToken) {
      return NextResponse.json({ error: "Your session has expired. Sign in again." }, { status: 401 });
    }

    const session = await validateAndTouchSession(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Your session has expired. Sign in again." }, { status: 401 });
    }

    assertPermission(session, PERMISSIONS.DISPOSITION_APPROVE);

    return NextResponse.json(
      {
        error: "Submit a disposition proposal, then open it to approve it.",
        code: "DISPOSITION_APPROVAL_ID_REQUIRED",
      },
      { status: 410 }
    );
  } catch (error: any) {
    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    return NextResponse.json({ error: error.message || "We couldn't approve this disposition. Please try again." }, { status: 500 });
  }
}
