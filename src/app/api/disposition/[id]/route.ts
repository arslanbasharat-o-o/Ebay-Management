/**
 * Disposition Details API Route
 * GET /api/disposition/[id]: Retrieves disposition details and items for an approval or RMA
 */

import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { assertPermission, ForbiddenError, hasFullAccessRole, hasPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { assertRmaReadAccess } from "@/lib/rbac/scoping";
import { DISPOSITION_CHANNEL_CONFIG } from "@/lib/disposition/engine";
import { db } from "@/lib/db";
import {
  externalVendors,
  dispositionApprovals,
  rmaRecords,
  warehouseLocations,
  ebayAccounts,
  attachments,
  physicalReceivingSessions,
} from "@/lib/db/schema";
import { and, asc, desc, eq, inArray, or, sql } from "drizzle-orm";

async function withRmaMediaAndPhotos<
  T extends {
    id?: string;
    labelAttachmentId?: string | null;
    lineItems?: any[];
    receivingSessions?: any[];
  }
>(rma: T): Promise<T & { attachments: any[] }> {
  const lineItems = rma.lineItems || [];
  const inspectionSessionsList = lineItems.flatMap((line: any) => line.inspectionSessions || []);
  const sessionIds = inspectionSessionsList.map((inspection: any) => inspection.id).filter(Boolean);

  let inspectionPhotos: any[] = [];
  if (sessionIds.length > 0) {
    inspectionPhotos = await db
      .select({
        id: attachments.id,
        fileName: attachments.fileName,
        mimeType: attachments.mimeType,
        fileSizeBytes: attachments.fileSizeBytes,
        category: attachments.category,
        entityId: attachments.entityId,
      })
      .from(attachments)
      .where(
        and(
          eq(attachments.entityType, "INSPECTION_SESSION"),
          eq(attachments.category, "DEFECT_PHOTO"),
          inArray(attachments.entityId, sessionIds)
        )
      )
      .orderBy(asc(attachments.createdAt));
  }

  const photosBySession = new Map<string, typeof inspectionPhotos>();
  for (const photo of inspectionPhotos) {
    const existing = photosBySession.get(photo.entityId) || [];
    existing.push(photo);
    photosBySession.set(photo.entityId, existing);
  }

  const allMedia: any[] = [];
  const rmaId = rma.id;

  // Direct RMA attachments & labelAttachment
  if (rmaId) {
    const rmaDirectConditions = [
      and(
        eq(attachments.entityType, "RMA_RECORD"),
        eq(attachments.entityId, rmaId)
      ),
    ];
    if (rma.labelAttachmentId) {
      rmaDirectConditions.push(eq(attachments.id, rma.labelAttachmentId));
    }
    const directAtts = await db.query.attachments.findMany({
      where: or(...rmaDirectConditions),
    });
    allMedia.push(...directAtts);
  } else if (rma.labelAttachmentId) {
    const labelAtt = await db.query.attachments.findFirst({
      where: eq(attachments.id, rma.labelAttachmentId),
    });
    if (labelAtt) allMedia.push(labelAtt);
  }

  // Receiving session check-in photos
  let receivingSessionIds: string[] = [];
  if (rma.receivingSessions && rma.receivingSessions.length > 0) {
    receivingSessionIds = rma.receivingSessions.map((s: any) => s.id).filter(Boolean);
  } else if (rmaId) {
    const dbReceiving = await db.query.physicalReceivingSessions.findMany({
      where: eq(physicalReceivingSessions.rmaId, rmaId),
      columns: { id: true },
    });
    receivingSessionIds = dbReceiving.map((s) => s.id);
  }

  if (receivingSessionIds.length > 0) {
    const receivingPhotos = await db.query.attachments.findMany({
      where: and(
        eq(attachments.entityType, "RECEIVING_SESSION"),
        inArray(attachments.entityId, receivingSessionIds)
      ),
    });
    allMedia.push(...receivingPhotos);
  }

  allMedia.push(...inspectionPhotos);

  const seenIds = new Set<string>();
  const attachmentsWithUrls: any[] = [];
  for (const item of allMedia) {
    if (!item || !item.id || seenIds.has(item.id)) continue;
    seenIds.add(item.id);
    attachmentsWithUrls.push({
      ...item,
      viewUrl: `/api/storage/attachment/${item.id}`,
    });
  }

  return {
    ...rma,
    attachments: attachmentsWithUrls,
    lineItems: lineItems.map((line: any) => ({
      ...line,
      inspectionSessions: (line.inspectionSessions || []).map((inspection: any) => ({
        ...inspection,
        photos: (photosBySession.get(inspection.id) || []).map((p) => ({
          ...p,
          viewUrl: `/api/storage/attachment/${p.id}`,
        })),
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
    const canPropose = hasPermission(session, PERMISSIONS.DISPOSITION_PROPOSE);
    const canApprove = hasPermission(session, PERMISSIONS.DISPOSITION_APPROVE);
    const proposalOptions = canPropose ? await getProposalOptions(session) : { ebayAccounts: [], vendors: [] };

    // 1. Try to find disposition approval by approval id
    let approval = await db.query.dispositionApprovals.findFirst({
      where: eq(dispositionApprovals.id, id),
      with: {
        items: true,
        rmaRecord: {
          with: {
            ebayAccount: true,
            receivingSessions: true,
            statusHistory: {
              with: {
                actor: { columns: { id: true, name: true, email: true } },
              },
            },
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
              receivingSessions: true,
              statusHistory: {
                with: {
                  actor: { columns: { id: true, name: true, email: true } },
                },
              },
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
          receivingSessions: true,
          statusHistory: {
            with: {
              actor: { columns: { id: true, name: true, email: true } },
            },
          },
          lineItems: {
            with: {
              inspectionSessions: {
                with: { inspector: true },
              },
              serializedUnits: true,
            },
          },
        },
      });

      if (!rma) {
        return NextResponse.json(
          { error: "Couldn't find this return or its processing details. Reload the page and try again." },
          { status: 404 }
        );
      }

      assertRmaReadAccess(session, rma.ebayAccountId);
      const targetLocationsByChannel = await getTargetLocationsByChannel();
      const rmaWithPhotos = await withRmaMediaAndPhotos(rma);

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
          canAdminSelfApprove: hasFullAccessRole(session),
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
    const rmaWithPhotos = await withRmaMediaAndPhotos(approval.rmaRecord);

    return NextResponse.json({
      success: true,
      data: {
        approval: { ...approval, rmaRecord: rmaWithPhotos },
        rma: rmaWithPhotos,
        targetLocationsByChannel,
        ...proposalOptions,
        isViewerInspector,
        isViewerRequester,
        canAdminSelfApprove: hasFullAccessRole(session),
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
      { error: error.message || "Couldn't load these processing details. Try again." },
      { status: 500 }
    );
  }
}
