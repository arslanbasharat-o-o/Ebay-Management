import { getSessionTokenFromCookies, validateAndTouchSession } from "@/lib/auth/session-guard";
import { assignInspectionLocation, InspectionEngineError } from "@/lib/inspection/engine";
import { assertPermission, ForbiddenError } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

const assignInspectionLocationSchema = z.object({
  rmaId: z.string().uuid(),
  locationId: z.string().uuid(),
});

export async function POST(req: NextRequest) {
  try {
    const cookieStore = await cookies();
    const sessionToken = await getSessionTokenFromCookies(cookieStore);

    if (!sessionToken) {
      return NextResponse.json({ error: "Your session has expired. Sign in again." }, { status: 401 });
    }

    const session = await validateAndTouchSession(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Your session has expired. Sign in again." }, { status: 401 });
    }

    assertPermission(session, PERMISSIONS.INSPECTION_EXECUTE);

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "We couldn't read the request. Check the details and try again." }, { status: 400 });
    }

    const parsed = assignInspectionLocationSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Check the form and try again.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const data = await assignInspectionLocation({ ...parsed.data, actor: session });
    return NextResponse.json({ success: true, data });
  } catch (error: any) {
    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 403 });
    }
    if (error instanceof InspectionEngineError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.statusCode }
      );
    }
    return NextResponse.json(
      { error: error.message || "We couldn't assign an inspection location. Please try again." },
      { status: error.statusCode || 500 }
    );
  }
}
