/**
 * Single RMA Detail & Update API Route
 * GET /api/rma/[id]
 * PATCH /api/rma/[id]
 */

import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { assertAccountAccess, assertEbayAccountAccess, assertRmaReadAccess } from "@/lib/rbac/scoping";
import { assertPermission } from "@/lib/rbac/permissions";
import { db } from "@/lib/db";
import {
  rmaRecords,
  rmaLineItems,
  rmaStatusHistory,
  rmaTrackingEvents,
  attachments,
  inspectionSessions,
  outboundShipments,
  outboundShipmentItems,
  physicalReceivingSessions,
  physicalReceivingItems,
  dispositionApprovals,
  dispositionItems,
  supplierRefunds,
  serializedUnits,
} from "@/lib/db/schema";
import { generatePresignedViewUrl, resolveBucketName } from "@/lib/storage/s3";
import { recordAuditLog } from "@/lib/audit/logger";
import { and, eq, or, inArray, ne } from "drizzle-orm";
import { z } from "zod";
import { registerRmaTracking } from "@/lib/tracking/17track";
import { ROLES, PERMISSIONS } from "@/lib/rbac/roles";
import { RMA_STATUSES } from "@/lib/rma/states";

const lineItemUpdateSchema = z.object({
  id: z.string().uuid().optional(),
  title: z.string().trim().min(1, "Item title cannot be empty.").optional(),
  sku: z.string().trim().min(1, "SKU cannot be empty.").optional(),
  expectedQuantity: z.number().int().min(1).optional(),
  itemPriceCents: z.number().int().min(0).optional().nullable(),
  lineNotes: z.string().optional().nullable(),
});

const updateRmaSchema = z.object({
  orderId: z.string().trim().min(1, "Order number cannot be empty.").optional(),
  returnRequestId: z.string().trim().min(1, "Return ID cannot be empty.").optional(),
  ebayAccountId: z.string().uuid("Invalid eBay account ID.").optional(),
  buyerUsername: z.string().trim().min(1, "Buyer eBay username cannot be empty.").optional(),
  buyerName: z.string().max(100).optional().nullable(),
  buyerEmail: z.string().email().optional().nullable().or(z.literal("")),
  carrier: z.enum(["USPS", "UPS", "FEDEX", "DHL", "OTHER", ""]).optional().nullable(),
  trackingNumber: z.string().trim().max(100).optional().nullable(),
  priority: z.enum(["LOW", "NORMAL", "HIGH", "URGENT"]).optional(),
  status: z.enum(RMA_STATUSES).optional(),
  intakePath: z.enum(["WAREHOUSE", "SUPPLIER"]).optional(),
  supplierName: z.string().trim().optional().nullable(),
  reasonCategory: z.string().trim().optional().nullable(),
  buyerComments: z.string().optional().nullable(),
  internalNotes: z.string().optional().nullable(),
  lineItems: z.array(lineItemUpdateSchema).optional(),
});
const rmaIdSchema = z.string().uuid();

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    if (!rmaIdSchema.safeParse(id).success) {
      return NextResponse.json({ error: "This return link doesn't look right. Check the link and try again." }, { status: 400 });
    }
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

    assertPermission(session, PERMISSIONS.RMA_VIEW);

    const rma = await db.query.rmaRecords.findFirst({
      where: eq(rmaRecords.id, id),
      with: {
        ebayAccount: true,
        lineItems: true,
        statusHistory: {
          with: {
            actor: true,
          },
        },
        receivingSessions: {
          with: {
            items: true,
            receivedByUser: true,
            receivingLocation: true,
          },
        },
        trackingEvents: true,
      },
    });

    if (!rma) {
      return NextResponse.json({ error: "Couldn't find this return. Reload the page and try again." }, { status: 404 });
    }

    assertRmaReadAccess(session, rma.ebayAccountId);

    // Fetch all related attachments (direct RMA label/attachments, receiving photos, inspection defect photos, and shipment labels)
    const allAttachmentsList: any[] = [];

    // 1. Direct RMA attachments and label attachment
    const rmaAttachmentOrConditions = [
      and(
        eq(attachments.entityType, "RMA_RECORD"),
        eq(attachments.entityId, rma.id)
      ),
    ];
    if (rma.labelAttachmentId) {
      rmaAttachmentOrConditions.push(eq(attachments.id, rma.labelAttachmentId));
    }
    const directRmaAttachments = await db.query.attachments.findMany({
      where: or(...rmaAttachmentOrConditions),
    });
    allAttachmentsList.push(...directRmaAttachments);

    // Sync label attachment linkage if needed
    if (rma.labelAttachmentId) {
      await db
        .update(attachments)
        .set({ entityType: "RMA_RECORD", entityId: rma.id })
        .where(
          and(
            eq(attachments.id, rma.labelAttachmentId),
            or(ne(attachments.entityId, rma.id), ne(attachments.entityType, "RMA_RECORD"))
          )
        )
        .catch(() => {});
    }

    // 2. Receiving session photos
    const receivingSessionIds = (rma.receivingSessions || []).map((s: any) => s.id).filter(Boolean);
    if (receivingSessionIds.length > 0) {
      const receivingPhotos = await db.query.attachments.findMany({
        where: and(
          eq(attachments.entityType, "RECEIVING_SESSION"),
          inArray(attachments.entityId, receivingSessionIds)
        ),
      });
      allAttachmentsList.push(...receivingPhotos);
    }

    // 3. Inspection defect photos
    const lineItemIds = (rma.lineItems || []).map((l: any) => l.id).filter(Boolean);
    if (lineItemIds.length > 0) {
      const inspectionSessionsList = await db.query.inspectionSessions.findMany({
        where: inArray(inspectionSessions.rmaLineItemId, lineItemIds),
        columns: { id: true },
      });
      const inspectionSessionIds = inspectionSessionsList.map((s) => s.id);
      if (inspectionSessionIds.length > 0) {
        const defectPhotos = await db.query.attachments.findMany({
          where: and(
            eq(attachments.entityType, "INSPECTION_SESSION"),
            inArray(attachments.entityId, inspectionSessionIds)
          ),
        });
        allAttachmentsList.push(...defectPhotos);
      }
    }

    // 4. Outbound shipment labels & photos
    const outboundShipmentsList = await db.query.outboundShipments.findMany({
      where: eq(outboundShipments.rmaId, rma.id),
      columns: { id: true, shippingLabelAttachmentId: true },
    });
    const shipmentIds = outboundShipmentsList.map((s) => s.id);
    const shipmentLabelIds = outboundShipmentsList.map((s) => s.shippingLabelAttachmentId).filter(Boolean) as string[];

    if (shipmentIds.length > 0 || shipmentLabelIds.length > 0) {
      const shipmentOrConditions = [];
      if (shipmentIds.length > 0) {
        shipmentOrConditions.push(
          and(
            eq(attachments.entityType, "SHIPMENT_ORDER"),
            inArray(attachments.entityId, shipmentIds)
          )
        );
      }
      if (shipmentLabelIds.length > 0) {
        shipmentOrConditions.push(inArray(attachments.id, shipmentLabelIds));
      }
      const shipmentAttachments = await db.query.attachments.findMany({
        where: or(...shipmentOrConditions),
      });
      allAttachmentsList.push(...shipmentAttachments);
    }

    // Deduplicate attachments by id and assign inline view URLs
    const seenAttachmentIds = new Set<string>();
    const attachmentsWithUrls: any[] = [];
    for (const att of allAttachmentsList) {
      if (!att || !att.id || seenAttachmentIds.has(att.id)) continue;
      seenAttachmentIds.add(att.id);
      attachmentsWithUrls.push({
        ...att,
        viewUrl: `/api/storage/attachment/${att.id}`,
      });
    }

    const trackingEvents = [...rma.trackingEvents].sort((left, right) =>
      new Date(right.eventAt ?? right.receivedAt).getTime() - new Date(left.eventAt ?? left.receivedAt).getTime()
    );

    return NextResponse.json({
      success: true,
      data: {
        ...rma,
        trackingEvents,
        attachments: attachmentsWithUrls,
      },
    });
  } catch (error: any) {
    console.error("[GET /api/rma/[id]] Error:", error);
    return NextResponse.json(
      { error: error.message || "Couldn't load this return. Reload the page and try again." },
      { status: error.statusCode || 500 }
    );
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    if (!rmaIdSchema.safeParse(id).success) {
      return NextResponse.json({ error: "This return link doesn't look right. Check the link and try again." }, { status: 400 });
    }
    const cookieStore = await cookies();
    const sessionToken = await getSessionTokenFromCookies(cookieStore);

    if (!sessionToken) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    const session = await validateAndTouchSession(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    assertPermission(session, PERMISSIONS.RMA_UPDATE);

    const rma = await db.query.rmaRecords.findFirst({
      where: eq(rmaRecords.id, id),
      with: { lineItems: true },
    });

    if (!rma) {
      return NextResponse.json({ error: "Couldn't find this return. Reload the page and try again." }, { status: 404 });
    }

    if (session.role !== ROLES.ADMIN) {
      assertEbayAccountAccess(session, rma.ebayAccountId, "update this return");
    }

    const body = await req.json().catch(() => undefined);
    const parseResult = updateRmaSchema.safeParse(body);
    if (!parseResult.success) {
      return NextResponse.json(
        { error: "Check the form and try again.", details: parseResult.error.flatten() },
        { status: 400 }
      );
    }

    const updates = parseResult.data;

    // Supplier return tracking requirement
    if (
      rma.intakePath === "SUPPLIER" &&
      updates.trackingNumber !== undefined &&
      !updates.trackingNumber?.trim()
    ) {
      return NextResponse.json(
        { error: "Supplier returns need the tracking number the item was sent with." },
        { status: 400 }
      );
    }

    // Unique order return constraint check if changing orderId or returnRequestId or ebayAccountId
    const targetAccountId = updates.ebayAccountId || rma.ebayAccountId;
    const targetReturnId = updates.returnRequestId || rma.returnRequestId;
    if (
      (updates.ebayAccountId && updates.ebayAccountId !== rma.ebayAccountId) ||
      (updates.returnRequestId && updates.returnRequestId !== rma.returnRequestId)
    ) {
      const duplicate = await db.query.rmaRecords.findFirst({
        where: and(
          eq(rmaRecords.ebayAccountId, targetAccountId),
          eq(rmaRecords.returnRequestId, targetReturnId),
          ne(rmaRecords.id, id)
        ),
      });
      if (duplicate) {
        return NextResponse.json(
          { error: "Another return already exists with this eBay Return ID on this account." },
          { status: 409 }
        );
      }
    }

    // Execute atomic updates
    await db.transaction(async (tx) => {
      const rmaUpdateFields: Record<string, any> = {
        updatedAt: new Date(),
      };

      if (updates.orderId !== undefined) rmaUpdateFields.orderId = updates.orderId.trim();
      if (updates.returnRequestId !== undefined) rmaUpdateFields.returnRequestId = updates.returnRequestId.trim();
      if (updates.ebayAccountId !== undefined) rmaUpdateFields.ebayAccountId = updates.ebayAccountId;
      if (updates.buyerUsername !== undefined) rmaUpdateFields.buyerUsername = updates.buyerUsername.trim();
      if (updates.buyerName !== undefined) rmaUpdateFields.buyerName = updates.buyerName?.trim() || null;
      if (updates.buyerEmail !== undefined) rmaUpdateFields.buyerEmail = updates.buyerEmail?.trim() || null;
      if (updates.carrier !== undefined) rmaUpdateFields.carrier = updates.carrier ? updates.carrier : null;
      if (updates.trackingNumber !== undefined) rmaUpdateFields.trackingNumber = updates.trackingNumber?.trim() || null;
      if (updates.priority !== undefined) rmaUpdateFields.priority = updates.priority;
      if (updates.intakePath !== undefined) rmaUpdateFields.intakePath = updates.intakePath;
      if (updates.supplierName !== undefined) rmaUpdateFields.supplierName = updates.supplierName?.trim() || null;
      if (updates.reasonCategory !== undefined) rmaUpdateFields.reasonCategory = updates.reasonCategory?.trim() || null;
      if (updates.buyerComments !== undefined) rmaUpdateFields.buyerComments = updates.buyerComments?.trim() || null;
      if (updates.internalNotes !== undefined) rmaUpdateFields.internalNotes = updates.internalNotes?.trim() || null;

      if (updates.status !== undefined && updates.status !== rma.status) {
        rmaUpdateFields.status = updates.status;
        await tx.insert(rmaStatusHistory).values({
          rmaId: rma.id,
          oldStatus: rma.status,
          newStatus: updates.status,
          actorId: session.userId,
          reason: "Status updated by user",
          metadata: { updatedByRole: session.role },
          createdAt: new Date(),
        });
      }

      await tx.update(rmaRecords).set(rmaUpdateFields).where(eq(rmaRecords.id, id));

      // Line item updates if provided
      if (updates.lineItems && updates.lineItems.length > 0) {
        for (const line of updates.lineItems) {
          if (line.id) {
            const lineUpdateFields: Record<string, any> = { updatedAt: new Date() };
            if (line.title !== undefined) lineUpdateFields.title = line.title.trim();
            if (line.sku !== undefined) lineUpdateFields.sku = line.sku.trim();
            if (line.expectedQuantity !== undefined) lineUpdateFields.expectedQuantity = line.expectedQuantity;
            if (line.itemPriceCents !== undefined) lineUpdateFields.itemPriceCents = line.itemPriceCents;
            if (line.lineNotes !== undefined) lineUpdateFields.lineNotes = line.lineNotes?.trim() || null;

            await tx.update(rmaLineItems).set(lineUpdateFields).where(
              and(eq(rmaLineItems.id, line.id), eq(rmaLineItems.rmaId, rma.id))
            );
          }
        }
      }
    });

    // Tracking registration check
    const trackingChanged = updates.trackingNumber !== undefined &&
      (updates.trackingNumber ?? "").trim().toUpperCase() !== (rma.trackingNumber ?? "").trim().toUpperCase();
    const carrierChanged = updates.carrier !== undefined && updates.carrier !== rma.carrier;
    if (trackingChanged || carrierChanged) {
      const currentTracking = updates.trackingNumber !== undefined ? updates.trackingNumber : rma.trackingNumber;
      if (currentTracking?.trim()) {
        await registerRmaTracking(rma.id, currentTracking.trim()).catch(() => {});
      } else if (trackingChanged) {
        await db.update(rmaRecords).set({
          trackingStatus: null,
          trackingStatusDetail: null,
          trackingEventAt: null,
          trackingUpdatedAt: null,
          trackingRegisteredAt: null,
          trackingRegistrationError: null,
          updatedAt: new Date(),
        }).where(eq(rmaRecords.id, id)).catch(() => {});
      }
    }

    await recordAuditLog({
      actorId: session.userId,
      actorEmail: session.email,
      actorRole: session.role,
      action: "RMA_UPDATED",
      entityType: "RMA_RECORD",
      entityId: id,
      oldValues: {
        orderId: rma.orderId,
        returnRequestId: rma.returnRequestId,
        ebayAccountId: rma.ebayAccountId,
        status: rma.status,
        carrier: rma.carrier,
        trackingNumber: rma.trackingNumber,
        priority: rma.priority,
        buyerName: rma.buyerName,
        buyerEmail: rma.buyerEmail,
        internalNotes: rma.internalNotes,
      },
      newValues: updates,
    });

    const currentRma = await db.query.rmaRecords.findFirst({
      where: eq(rmaRecords.id, id),
      with: { lineItems: true, ebayAccount: true },
    });
    return NextResponse.json({ success: true, data: currentRma });
  } catch (error: any) {
    console.error("[PATCH /api/rma/[id]] Error:", error);
    return NextResponse.json(
      { error: error.message || "Couldn't update this return. Try again." },
      { status: error.statusCode || 500 }
    );
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    if (!rmaIdSchema.safeParse(id).success) {
      return NextResponse.json({ error: "Invalid return ID." }, { status: 400 });
    }
    const cookieStore = await cookies();
    const sessionToken = await getSessionTokenFromCookies(cookieStore);
    if (!sessionToken) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }
    const session = await validateAndTouchSession(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    if (session.role !== ROLES.ADMIN) {
      return NextResponse.json({ error: "Only Admins can delete returns." }, { status: 403 });
    }

    const rma = await db.query.rmaRecords.findFirst({
      where: eq(rmaRecords.id, id),
      with: {
        lineItems: true,
      },
    });

    if (!rma) {
      return NextResponse.json({ error: "Return not found." }, { status: 404 });
    }

    await db.transaction(async (tx) => {
      // 1. Outbound Shipments & Items
      const shipments = await tx.select({ id: outboundShipments.id })
        .from(outboundShipments)
        .where(eq(outboundShipments.rmaId, id));
      const shipmentIds = shipments.map((s) => s.id);
      if (shipmentIds.length > 0) {
        await tx.delete(outboundShipmentItems).where(inArray(outboundShipmentItems.shipmentId, shipmentIds));
        await tx.delete(attachments).where(and(
          eq(attachments.entityType, "SHIPMENT_ORDER"),
          inArray(attachments.entityId, shipmentIds)
        ));
        await tx.delete(outboundShipments).where(eq(outboundShipments.rmaId, id));
      }

      // 2. Supplier Refunds
      await tx.delete(supplierRefunds).where(eq(supplierRefunds.rmaId, id));

      // 3. Disposition Approvals & Items
      const approvals = await tx.select({ id: dispositionApprovals.id })
        .from(dispositionApprovals)
        .where(eq(dispositionApprovals.rmaId, id));
      const approvalIds = approvals.map((a) => a.id);
      if (approvalIds.length > 0) {
        await tx.delete(dispositionItems).where(inArray(dispositionItems.dispositionApprovalId, approvalIds));
        await tx.delete(dispositionApprovals).where(eq(dispositionApprovals.rmaId, id));
      }

      // 4. Inspection Sessions & Defect Photos
      const lineItemIds = (rma.lineItems || []).map((li) => li.id);
      if (lineItemIds.length > 0) {
        const inspections = await tx.select({ id: inspectionSessions.id })
          .from(inspectionSessions)
          .where(inArray(inspectionSessions.rmaLineItemId, lineItemIds));
        const inspectionIds = inspections.map((i) => i.id);
        if (inspectionIds.length > 0) {
          await tx.delete(attachments).where(and(
            eq(attachments.entityType, "INSPECTION_SESSION"),
            inArray(attachments.entityId, inspectionIds)
          ));
          await tx.delete(inspectionSessions).where(inArray(inspectionSessions.id, inspectionIds));
        }

        // Serialized units
        await tx.delete(serializedUnits).where(inArray(serializedUnits.rmaLineItemId, lineItemIds));
      }

      // 5. Receiving Sessions & Check-in Items & Photos
      const receivingSessionsList = await tx.select({ id: physicalReceivingSessions.id })
        .from(physicalReceivingSessions)
        .where(eq(physicalReceivingSessions.rmaId, id));
      const receivingIds = receivingSessionsList.map((r) => r.id);
      if (receivingIds.length > 0) {
        await tx.delete(attachments).where(and(
          eq(attachments.entityType, "RECEIVING_SESSION"),
          inArray(attachments.entityId, receivingIds)
        ));
        await tx.delete(physicalReceivingItems).where(inArray(physicalReceivingItems.receivingSessionId, receivingIds));
        await tx.delete(physicalReceivingSessions).where(eq(physicalReceivingSessions.rmaId, id));
      }

      // 6. Direct RMA Attachments
      const rmaAttConditions = [
        and(eq(attachments.entityType, "RMA_RECORD"), eq(attachments.entityId, id)),
      ];
      if (rma.labelAttachmentId) {
        rmaAttConditions.push(eq(attachments.id, rma.labelAttachmentId));
      }
      await tx.delete(attachments).where(or(...rmaAttConditions));

      // 7. Tracking events, Status history, Line items
      await tx.delete(rmaTrackingEvents).where(eq(rmaTrackingEvents.rmaId, id));
      await tx.delete(rmaStatusHistory).where(eq(rmaStatusHistory.rmaId, id));
      await tx.delete(rmaLineItems).where(eq(rmaLineItems.rmaId, id));

      // 8. Delete RMA record
      await tx.delete(rmaRecords).where(eq(rmaRecords.id, id));

      // 9. Audit log
      await recordAuditLog({
        actorId: session.userId,
        actorEmail: session.email,
        actorRole: session.role,
        action: "RMA_DELETED",
        entityType: "RMA_RECORD",
        entityId: id,
        metadata: {
          rmaNumber: rma.rmaNumber,
          orderId: rma.orderId,
          buyerUsername: rma.buyerUsername,
        },
      }, tx);
    });

    return NextResponse.json({
      success: true,
      message: `Return ${rma.orderId ? `Order #${rma.orderId}` : rma.rmaNumber} deleted successfully.`,
    });
  } catch (error: any) {
    console.error("[DELETE /api/rma/[id]] Error:", error);
    return NextResponse.json(
      { error: error.message || "Failed to delete this return." },
      { status: 500 }
    );
  }
}
