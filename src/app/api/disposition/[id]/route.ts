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
  externalVendors,
  dispositionApprovals,
  dispositionItems,
  rmaRecords,
  rmaLineItems,
  inspectionSessions,
  warehouseLocations,
  ebayAccounts,
  users,
  attachments,
} from "@/lib/db/schema";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";

async function withInspectionPhotos<T extends { lineItems?: any[] }>(rma: T): Promise<T> {
  const inspectionSessions = (rma.lineItems || []).flatMap((line: any) => line.inspectionSessions || []);
  const sessionIds = inspectionSessions.map((inspection: any) => inspection.id).filter(Boolean);
  if (sessionIds.length === 0) return rma;

  const photos = await db
    .select({
      id: attachments.id,
      fileName: attachments.fileName,
      mimeType: attachments.mimeType,
      fileSizeBytes: attachments.fileSizeBytes,
      category: attachments.category,
      entityId: attachments.entityId,
    })
    .from(attachments)
    .where(and(
      eq(attachments.entityType, "INSPECTION_SESSION"),
      eq(attachments.category, "DEFECT_PHOTO"),
      inArray(attachments.entityId, sessionIds),
    ))
    .orderBy(asc(attachments.createdAt));

  const photosBySession = new Map<string, typeof photos>();
  for (const photo of photos) {
    const existing = photosBySession.get(photo.entityId) || [];
    existing.push(photo);
    photosBySession.set(photo.entityId, existing);
  }

  return {
    ...rma,
    lineItems: (rma.lineItems || []).map((line: any) => ({
      ...line,
      inspectionSessions: (line.inspectionSessions || []).map((inspection: any) => ({
        ...inspection,
        photos: photosBySession.get(inspection.id) || [],
      })),
    })),
  };
}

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

async function getProposalOptions(session: Awaited<ReturnType<typeof validateAndTouchSession>>) {
  if (!session) return { ebayAccounts: [], vendors: [] };

  const accountScope = hasPermission(session, PERMISSIONS.RMA_VIEW_ALL_ACCOUNTS)
    ? undefined
    : session.assignedAccountIds.length > 0
      ? inArray(ebayAccounts.id, session.assignedAccountIds)
      : sql`1 = 0`;
  const [accounts, vendors] = await Promise.all([
    db
      .select({
        id: ebayAccounts.id,
        name: ebayAccounts.accountName,
        code: ebayAccounts.accountCode,
      })
      .from(ebayAccounts)
      .where(and(eq(ebayAccounts.isActive, true), accountScope))
      .orderBy(asc(ebayAccounts.accountName)),
    db
      .select({
        id: externalVendors.id,
        name: externalVendors.vendorName,
        code: externalVendors.vendorCode,
      })
      .from(externalVendors)
      .where(eq(externalVendors.isActive, true))
      .orderBy(asc(externalVendors.vendorName)),
  ]);
  return { ebayAccounts: accounts, vendors };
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
    const canPropose =
      session.role === ROLES.EBAY_STAFF &&
      hasPermission(session, PERMISSIONS.DISPOSITION_PROPOSE);
    const canApprove =
      session.role === ROLES.ADMIN && hasPermission(session, PERMISSIONS.DISPOSITION_APPROVE);
    const proposalOptions = canPropose ? await getProposalOptions(session) : { ebayAccounts: [], vendors: [] };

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
      const rmaWithPhotos = await withInspectionPhotos(rma);

      // Check SoD for viewer
      const inspectorIds = rma.lineItems.flatMap((l) =>
        (l.inspectionSessions || []).map((s) => s.inspectorId)
      );
      const isViewerInspector = inspectorIds.includes(session.userId);

      return NextResponse.json({
        success: true,
        data: {
          rma: rmaWithPhotos,
          approval: null,
          targetLocationsByChannel,
          ...proposalOptions,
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
    const rmaWithPhotos = await withInspectionPhotos(approval.rmaRecord);

    return NextResponse.json({
      success: true,
      data: {
        approval: { ...approval, rmaRecord: rmaWithPhotos },
        rma: rmaWithPhotos,
        targetLocationsByChannel,
        ...proposalOptions,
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
