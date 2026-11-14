/**
 * Disposition Details API Route
 * GET /api/disposition/[id]: Retrieves disposition details and items for an approval or RMA
 */

import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { assertPermission, ForbiddenError, hasPermission } from "@/lib/rbac/permissions";
import { DISPOSITION_PROPOSER_ROLES, PERMISSIONS } from "@/lib/rbac/roles";
import { db } from "@/lib/db";
import {
  dispositionApprovals,
  dispositionItems,
  rmaRecords,
  rmaLineItems,
  inspectionSessions,
  warehouseLocations,
  ebayAccounts,
  users,
} from "@/lib/db/schema";
import { eq, desc } from "drizzle-orm";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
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
    const canPropose = DISPOSITION_PROPOSER_ROLES.includes(session.role);
    const canApprove = hasPermission(session.role, PERMISSIONS.DISPOSITION_APPROVE);

    // 1. Try to find disposition approval by approval id
    let approval = await db.query.dispositionApprovals.findFirst({
      where: eq(dispositionApprovals.id, id),
      with: {
        items: true,
        rmaRecord: {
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
          },
        },
        requestedByUser: true,
        approvedByUser: true,
      },
    });

    // 2. If not found by approval ID, try searching by RMA ID
    if (!approval) {
      const rmaApproval = await db.query.dispositionApprovals.findFirst({
        where: eq(dispositionApprovals.rmaId, id),
        orderBy: [desc(dispositionApprovals.createdAt)],
        with: {
          items: true,
          rmaRecord: {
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
            },
          },
          requestedByUser: true,
          approvedByUser: true,
        },
      });
      if (rmaApproval) {
        approval = rmaApproval;
      }
    }

    // 3. If still no approval, check if RMA exists
    if (!approval) {
      const rma = await db.query.rmaRecords.findFirst({
        where: eq(rmaRecords.id, id),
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
          receivingSessions: true,
        },
      });

      if (!rma) {
        return NextResponse.json(
          { error: "We couldn't find this disposition or return. Refresh the page and try again." },
          { status: 404 }
        );
      }

      // Check SoD for viewer
      const inspectorIds = rma.lineItems.flatMap((l) =>
        (l.inspectionSessions || []).map((s) => s.inspectorId)
      );
      const isViewerInspector = inspectorIds.includes(session.userId);

      return NextResponse.json({
        success: true,
        data: {
          rma,
          approval: null,
          isViewerInspector,
          isViewerRequester: false,
          canPropose,
          canApprove,
        },
      });
    }

    // Check SoD for viewer
    const inspectorIds = approval.rmaRecord.lineItems.flatMap((l) =>
      (l.inspectionSessions || []).map((s) => s.inspectorId)
    );
    const isViewerInspector = inspectorIds.includes(session.userId);
    const isViewerRequester = Boolean(
      approval.requestedBy &&
        approval.requestedBy.trim().toLowerCase() === session.userId.trim().toLowerCase()
    );

    return NextResponse.json({
      success: true,
      data: {
        approval,
        rma: approval.rmaRecord,
        isViewerInspector,
        isViewerRequester,
        canPropose,
        canApprove,
      },
    });
  } catch (error: any) {
    console.error("[GET /api/disposition/[id]] Error:", error);

    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }

    return NextResponse.json(
      { error: error.message || "We couldn't load this disposition. Please try again." },
      { status: 500 }
    );
  }
}
