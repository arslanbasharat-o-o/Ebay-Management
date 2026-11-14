import { getSessionTokenFromCookies, validateAndTouchSession } from "@/lib/auth/session-guard";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { assertPermission, ForbiddenError } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { getLegacyReceivingRecoveryStatus } from "@/lib/receiving/session";
import { z } from "zod";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    if (!z.string().uuid().safeParse(id).success) {
      return NextResponse.json({ error: "This return link doesn't look right. Check the link and try again." }, { status: 400 });
    }

    const cookieStore = await cookies();
    const sessionToken =
      req.headers.get("x-session-token") ||
      await getSessionTokenFromCookies(cookieStore);
    if (!sessionToken) {
      return NextResponse.json({ error: "Your session has expired. Sign in again." }, { status: 401 });
    }

    const session = await validateAndTouchSession(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Your session has expired. Sign in again." }, { status: 401 });
    }
    assertPermission(session, PERMISSIONS.RECEIVING_VIEW);

    return NextResponse.json({
      success: true,
      data: await getLegacyReceivingRecoveryStatus(id),
    });
  } catch (error: any) {
    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 403 });
    }
    return NextResponse.json(
      { error: error.message || "We couldn't check the receiving status. Please try again." },
      { status: error.statusCode || 500 }
    );
  }
}
