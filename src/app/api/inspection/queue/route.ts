/**
 * Warehouse Inspection Queue API Route
 * GET /api/inspection/queue: Queue of physically received RMAs awaiting inspection
 */

import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { assertPermission, ForbiddenError } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { getInspectionQueue } from "@/lib/inspection/engine";
import { z } from "zod";

const queueQuerySchema = z.object({
  ebayAccountId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
});

export async function GET(req: NextRequest) {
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

    assertPermission(session, PERMISSIONS.INSPECTION_VIEW);

    const { searchParams } = new URL(req.url);
    const parsedQuery = queueQuerySchema.safeParse({
      ebayAccountId: searchParams.get("ebayAccountId") || undefined,
      limit: searchParams.get("limit") ?? undefined,
      offset: searchParams.get("offset") ?? undefined,
    });

    if (!parsedQuery.success) {
      return NextResponse.json(
        { error: "Check the inspection filters and try again.", details: parsedQuery.error.flatten() },
        { status: 400 }
      );
    }

    const result = await getInspectionQueue(session, parsedQuery.data);

    return NextResponse.json({ success: true, data: result.queue, totalCount: result.totalCount });
  } catch (error: any) {
    console.error("[GET /api/inspection/queue] Error:", error);
    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    return NextResponse.json(
      { error: error.message || "We couldn't load the inspection queue. Please try again." },
      { status: error.statusCode || 500 }
    );
  }
}
