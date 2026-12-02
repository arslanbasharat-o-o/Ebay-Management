import { getSessionTokenFromCookies, validateAndTouchSession } from "@/lib/auth/session-guard";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { assertPermission, ForbiddenError } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { getLegacyReceivingRecoveryStatus } from "@/lib/receiving/session";
import { assertRmaReadAccess } from "@/lib/rbac/scoping";
import { db } from "@/lib/db";
import { rmaRecords } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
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
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    const session = await validateAndTouchSession(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }
    assertPermission(session, PERMISSIONS.RECEIVING_VIEW);

    const [legacyRma] = await db
      .select({ ebayAccountId: rmaRecords.ebayAccountId })
      .from(rmaRecords)
      .where(eq(rmaRecords.id, id));
    if (!legacyRma) {
      return NextResponse.json({ error: "Couldn't find this return. Reload the page and try again." }, { status: 404 });
    }
    assertRmaReadAccess(session, legacyRma.ebayAccountId, "check this check-in status");

    return NextResponse.json({
      success: true,
      data: await getLegacyReceivingRecoveryStatus(id),
    });
  } catch (error: any) {
    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 403 });
    }
    return NextResponse.json(
      { error: error.message || "Couldn't verify the check-in status. Try again." },
      { status: error.statusCode || 500 }
    );
  }
}
