/**
 * Disposition Details API Route
 * GET /api/disposition/[id]: Retrieves disposition details and items for an approval or RMA
 */

import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { assertPermission, ForbiddenError, hasPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS, ROLES } from "@/lib/rbac/roles";
import { assertRmaReadAccess } from "@/lib/rbac/scoping";
import { DISPOSITION_CHANNEL_CONFIG } from "@/lib/disposition/engine";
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
import { asc, eq, desc } from "drizzle-orm";

async function getTargetLocationsByChannel() {
  const activeLocations = await db
    .select({
      id: warehouseLocations.id,
      code: warehouseLocations.code,
      name: warehouseLocations.name,
      zone: warehouseLocations.zone,
      locationType: warehouseLocations.locationType,
    })
    .from(warehouseLocations)
    .where(eq(warehouseLocations.isActive, true))
    .orderBy(asc(warehouseLocations.code));

  return Object.fromEntries(
    Object.entries(DISPOSITION_CHANNEL_CONFIG).map(([channel, config]) => [
      channel,
      activeLocations.filter(
        (location) =>
          config.allowedZones.includes(location.zone) ||
          config.allowedZones.includes(location.locationType)
      ),
    ])
  );
}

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
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    const session = await validateAndTouchSession(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    assertPermission(session, PERMISSIONS.DISPOSITION_VIEW);
    const canPropose = hasPermission(session, PERMISSIONS.DISPOSITION_PROPOSE);
    const canApprove = hasPermission(session, PERMISSIONS.DISPOSITION_APPROVE);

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
          { error: "Couldn't find this return or its next steps. Reload the page and try again." },
          { status: 404 }
        );
      }

      assertRmaReadAccess(session, rma.ebayAccountId);
      const targetLocationsByChannel = await getTargetLocationsByChannel();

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
          targetLocationsByChannel,
          isViewerInspector,
          isViewerRequester: false,
          canAdminSelfApprove: session.role === ROLES.ADMIN,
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
    assertRmaReadAccess(session, approval.rmaRecord.ebayAccountId);
    const targetLocationsByChannel = await getTargetLocationsByChannel();

    return NextResponse.json({
      success: true,
      data: {
        approval,
        rma: approval.rmaRecord,
        targetLocationsByChannel,
        isViewerInspector,
        isViewerRequester,
        canAdminSelfApprove: session.role === ROLES.ADMIN,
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
      { error: error.message || "Couldn't load these next steps. Try again." },
      { status: 500 }
    );
  }
}
