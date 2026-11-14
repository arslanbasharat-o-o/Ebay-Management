/**
 * Disposition Approvals Queue API Route
 * GET /api/disposition/queue: Queue of RMAs awaiting supervisor disposition review
 */

import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { assertPermission, ForbiddenError } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { db } from "@/lib/db";
import { rmaRecords } from "@/lib/db/schema";
import { eq, desc } from "drizzle-orm";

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

    assertPermission(session, PERMISSIONS.DISPOSITION_VIEW);

    const pendingDispositions = await db.query.rmaRecords.findMany({
      where: eq(rmaRecords.status, "AWAITING_DISPOSITION_APPROVAL"),
      orderBy: [desc(rmaRecords.updatedAt)],
      with: {
        ebayAccount: true,
        lineItems: {
          with: {
            inspectionSessions: {
              with: { inspector: true },
            },
            serializedUnits: true,
          },
        },
        dispositionApprovals: {
          with: { items: true },
        },
      },
    });

    // Annotate items where current session user was the inspector (SoD detection)
    const annotated = pendingDispositions.map((rma) => {
      const inspectorIds = rma.lineItems.flatMap((l) =>
        (l.inspectionSessions || []).map((s) => s.inspectorId)
      );
      const isViewerInspector = inspectorIds.includes(session.userId);
      return {
        ...rma,
        isViewerInspector,
      };
    });

    return NextResponse.json({ success: true, data: annotated });
  } catch (error: any) {
    console.error("[GET /api/disposition/queue] Error:", error);

    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }

    return NextResponse.json(
      { error: error.message || "We couldn't load the disposition queue. Please try again." },
      { status: error.statusCode || 500 }
    );
  }
}
