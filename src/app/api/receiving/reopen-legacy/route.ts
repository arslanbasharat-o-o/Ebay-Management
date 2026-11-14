import { getSessionTokenFromCookies, validateAndTouchSession } from "@/lib/auth/session-guard";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { assertPermission, ForbiddenError } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { PhysicalReceivingError, reopenLegacyPhysicalReceiving } from "@/lib/receiving/session";
import { z } from "zod";

const reopenSchema = z.object({
  rmaId: z.string().uuid(),
  reason: z.string().trim().min(1).max(1000),
});

export async function POST(req: NextRequest) {
  try {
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
    assertPermission(session, PERMISSIONS.RECEIVING_CONFIRM);

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "We couldn't read the request. Check the details and try again." }, { status: 400 });
    }
    const parsed = reopenSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Check the form and try again.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const data = await reopenLegacyPhysicalReceiving({ ...parsed.data, actor: session });
    return NextResponse.json({ success: true, data });
  } catch (error: any) {
    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 403 });
    }
    if (error instanceof PhysicalReceivingError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.statusCode }
      );
    }
    return NextResponse.json(
      { error: error.message || "We couldn't reopen receiving. Please try again." },
      { status: error.statusCode || 500 }
    );
  }
}
