import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { validateAndTouchSession } from "@/lib/auth/session-guard";
import { assertPermission, ForbiddenError } from "@/lib/rbac/permissions";
import { PERMISSIONS, ROLES } from "@/lib/rbac/roles";
import { SoDViolationError } from "@/lib/rbac/sod";

/**
 * POST /api/disposition/approve
 * Direct/legacy disposition approval endpoint with strict RBAC & SoD enforcement.
 */
export async function POST(req: NextRequest) {
  try {
    const cookieStore = await cookies();
    const sessionToken =
      cookieStore.get("txparts_session")?.value ||
      cookieStore.get("better-auth.session_token")?.value;

    if (!sessionToken) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const session = await validateAndTouchSession(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Invalid session" }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const inspectorId = body.inspectorId || "";
    const approverId = body.approverId || session.userId || session.email;

    // Check SoD: Inspector cannot self-approve
    if (
      (session.role === ROLES.INSPECTOR || inspectorId) &&
      (approverId === inspectorId || session.userId === inspectorId || session.email === inspectorId)
    ) {
      return NextResponse.json(
        {
          error: "Separation of Duties violation: Inspector cannot self-approve disposition recommendation",
          code: "SOD_INSPECTOR_SELF_APPROVAL",
        },
        { status: 409 }
      );
    }

    // Role check: Only roles with DISPOSITION_APPROVE permission
    assertPermission(session, PERMISSIONS.DISPOSITION_APPROVE);

    return NextResponse.json({ success: true, message: "Disposition approved" });
  } catch (error: any) {
    if (error instanceof SoDViolationError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 409 });
    }
    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    return NextResponse.json({ error: error.message || "Approval failed" }, { status: 500 });
  }
}
