/**
 * Disposition Approvals Queue API Route
 * GET /api/disposition/queue: Role-specific eBay decision and Admin review queues
 */

import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { assertPermission, ForbiddenError } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { hasPermission } from "@/lib/rbac/permissions";
import { db } from "@/lib/db";
import { dispositionApprovals, physicalReceivingSessions, rmaRecords } from "@/lib/db/schema";
import { and, desc, eq, inArray, notInArray, sql } from "drizzle-orm";
import { buildRmaReadScopeFilter, isLocationScopedOperationalUser } from "@/lib/rbac/scoping";
import { ROLES } from "@/lib/rbac/roles";

export async function GET(req: NextRequest) {
  try {
    const cookieStore = await cookies();
    const sessionToken =
      await getSessionTokenFromCookies(cookieStore);

    if (!sessionToken) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    const session = await validateAndTouchSession(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    assertPermission(session, PERMISSIONS.DISPOSITION_VIEW);

    const locationIds = session.assignedLocationIds ?? [];
    const rmasWithPendingApproval = db.select({ rmaId: dispositionApprovals.rmaId })
      .from(dispositionApprovals)
      .where(eq(dispositionApprovals.status, "PENDING"));
    const queueStage = session.role === ROLES.ADMIN && hasPermission(session, PERMISSIONS.DISPOSITION_APPROVE)
      ? inArray(rmaRecords.id, rmasWithPendingApproval)
      : session.role === ROLES.EBAY_STAFF && hasPermission(session, PERMISSIONS.DISPOSITION_PROPOSE)
        ? notInArray(rmaRecords.id, rmasWithPendingApproval)
        : sql`1 = 0`;
    const locationScope = isLocationScopedOperationalUser(session)
      ? locationIds.length > 0
        ? inArray(
            rmaRecords.id,
            db.select({ rmaId: physicalReceivingSessions.rmaId })
              .from(physicalReceivingSessions)
              .where(inArray(physicalReceivingSessions.receivingLocationId, locationIds))
          )
        : sql`1 = 0`
      : undefined;
    const pendingDispositions = await db.query.rmaRecords.findMany({
      where: and(
        eq(rmaRecords.status, "AWAITING_DISPOSITION_APPROVAL"),
        queueStage,
        buildRmaReadScopeFilter(session, rmaRecords.ebayAccountId),
        locationScope
      ),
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
          with: { items: true, requestedByUser: true },
        },
      },
    });

    // Annotate items where current session user was the inspector (SoD detection)
    const annotated = pendingDispositions.map((rma) => {
      const inspectorIds = rma.lineItems.flatMap((l) =>
        (l.inspectionSessions || []).map((s) => s.inspectorId)
      );
      const isViewerInspector = inspectorIds.includes(session.userId);
      const isViewerRequester = rma.dispositionApprovals.some((approval) =>
        approval.status === "PENDING" && approval.requestedBy === session.userId
      );
      return {
        ...rma,
        isViewerInspector,
        canAdminSelfApprove: session.role === ROLES.ADMIN &&
          hasPermission(session, PERMISSIONS.DISPOSITION_APPROVE) &&
          (isViewerInspector || isViewerRequester),
      };
    });

    return NextResponse.json({ success: true, data: annotated });
  } catch (error: any) {
    console.error("[GET /api/disposition/queue] Error:", error);

    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }

    return NextResponse.json(
      { error: "Couldn't load the next steps list. Try again." },
      { status: error.statusCode || 500 }
    );
  }
}
