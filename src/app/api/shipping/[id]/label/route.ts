/**
 * Registers an uploaded carrier label for its shipment.
 * POST /api/shipping/[id]/label
 */

import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { assertPermission, ForbiddenError, hasAnyPermission, hasPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS, ROLES } from "@/lib/rbac/roles";
import { db } from "@/lib/db";
import { attachments, auditLogs, outboundShipments, shipmentTrackingEvents } from "@/lib/db/schema";
import { and, desc, eq } from "drizzle-orm";
import { verifyUploadedObject, ALLOWED_LABEL_MIME_TYPES } from "@/lib/storage/s3";
import { ShippingError } from "@/lib/shipping/engine";
import { canPerformShipmentAction } from "@/lib/shipping/states";
import { z } from "zod";
import { publishWorkflowNotification } from "@/lib/notifications/service";
import { recordAuditLog } from "@/lib/audit/logger";
import {
  buildLabelChangeSummary,
  buildLabelRemovedSummary,
  formatShipmentRef,
  getRelatedShipmentUserIds,
} from "@/lib/shipping/label-change";
import {
  detectCarrier,
  get17TrackApiKey,
  refreshOutboundShipmentTracking,
  TrackingError,
  validateCarrierTrackingNumber,
} from "@/lib/tracking/carrier-tracker";

const shipmentIdSchema = z.string().uuid();
const registerLabelSchema = z
  .object({
    attachmentId: z.string().uuid().optional(),
    fileName: z.string().min(1).max(255).optional(),
    fileKey: z.string().min(1).optional(),
    mimeType: z
      .preprocess((val) => {
        if (typeof val === "string") {
          const v = val.toLowerCase().trim();
          if (v === "image/jpg" || v === "image/pjpeg") return "image/jpeg";
          return v;
        }
        return val;
      }, z.enum(ALLOWED_LABEL_MIME_TYPES))
      .optional(),
    fileSizeBytes: z.number().int().positive().optional(),
    carrier: z.enum(["USPS", "UPS", "FEDEX", "DHL", "OTHER"]).optional().nullable(),
    trackingNumber: z.string().trim().max(200).optional().nullable(),
    completeLabelRequest: z.boolean().optional(),
  })
  .refine(
    (data) =>
      Boolean(data.attachmentId) ||
      Boolean(data.fileName && data.fileKey && data.mimeType && data.fileSizeBytes),
    { message: "Upload a shipping label file." }
  );

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    if (!shipmentIdSchema.safeParse(id).success) {
      return NextResponse.json({ error: "This shipment link does not look right. Check the link and try again." }, { status: 400 });
    }

    const cookieStore = await cookies();
    const sessionToken = await getSessionTokenFromCookies(cookieStore);
    if (!sessionToken) return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });

    const session = await validateAndTouchSession(sessionToken);
    if (!session) return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    const shipment = await db.query.outboundShipments.findFirst({
      where: eq(outboundShipments.id, id),
      columns: {
        id: true,
        ebayAccountId: true,
        status: true,
        purpose: true,
        shipmentNumber: true,
        externalOrderId: true,
        carrier: true,
        trackingNumber: true,
      },
    });
    if (!shipment) return NextResponse.json({ error: "Couldn't find this shipment. Reload the page and try again." }, { status: 404 });
    const isSupplierLabelSubmission = shipment.purpose === "SUPPLIER_RETURN" && shipment.status === "DRAFT";
    const isAwaitingLabel = shipment.status === "AWAITING_LABEL";
    if (isSupplierLabelSubmission) {
      assertPermission(session, PERMISSIONS.DISPOSITION_PROPOSE);
    } else if (isAwaitingLabel) {
      assertPermission(session, PERMISSIONS.SHIPPING_CREATE_LABEL);
    } else if (!hasAnyPermission(session, [PERMISSIONS.SHIPPING_CREATE_LABEL, PERMISSIONS.SHIPPING_PACK])) {
      throw new ForbiddenError("You don't have permission to upload shipping labels.");
    }
    if (!canPerformShipmentAction(shipment.status, "UPLOAD_LABEL")) {
      return NextResponse.json({ error: "This shipment is no longer being packed, so you can't add a label." }, { status: 409 });
    }
    if (hasPermission(session, PERMISSIONS.EBAY_ACCOUNT_VIEW) && !hasPermission(session, PERMISSIONS.RMA_VIEW_ALL_ACCOUNTS)) {
      if (shipment.ebayAccountId) {
        if (shipment.purpose !== "GIFT" && !session.assignedAccountIds?.includes(shipment.ebayAccountId)) {
          throw new ForbiddenError("You are not assigned to this shipment's eBay account.");
        }
      } else if (shipment.purpose !== "GIFT" && (session.assignedAccountIds?.length ?? 0) === 0) {
        throw new ForbiddenError("You are not assigned to this shipment's eBay account.");
      }
    }

    const parsed = registerLabelSchema.safeParse(await req.json().catch(() => undefined));
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Check the form and try again.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }
    const data = parsed.data;
    let attachment: typeof attachments.$inferSelect | undefined;
    let reusedExisting = false;

    if (data.attachmentId) {
      attachment = await db.query.attachments.findFirst({
        where: and(
          eq(attachments.id, data.attachmentId),
          eq(attachments.entityType, "SHIPMENT_ORDER"),
          eq(attachments.entityId, shipment.id),
          eq(attachments.category, "CARRIER_LABEL")
        ),
      });
      if (!attachment) {
        return NextResponse.json(
          { error: "Choose a shipping label uploaded for this shipment." },
          { status: 400 }
        );
      }
      reusedExisting = true;
    } else {
      const validUpload = await verifyUploadedObject({
        bucketType: "labels",
        category: "CARRIER_LABEL",
        entityType: "SHIPMENT_ORDER",
        entityId: shipment.id,
        fileName: data.fileName!,
        uploaderId: session.userId,
        fileKey: data.fileKey!,
        mimeType: data.mimeType!,
        fileSizeBytes: data.fileSizeBytes!,
      });
      if (!validUpload) {
        return NextResponse.json(
          { error: "Choose a shipping label uploaded for this shipment." },
          { status: 400 }
        );
      }

      const existing = await db.query.attachments.findFirst({
        where: and(
          eq(attachments.entityType, "SHIPMENT_ORDER"),
          eq(attachments.entityId, shipment.id),
          eq(attachments.fileKey, data.fileKey!),
          eq(attachments.category, "CARRIER_LABEL")
        ),
      });
      reusedExisting = Boolean(existing);
      attachment = existing ?? (await db
        .insert(attachments)
        .values({
          entityType: "SHIPMENT_ORDER",
          entityId: shipment.id,
          fileName: data.fileName!,
          fileKey: data.fileKey!,
          mimeType: data.mimeType!,
          fileSizeBytes: data.fileSizeBytes!,
          category: "CARRIER_LABEL",
          uploadedBy: session.userId,
        })
        .returning())[0];
    }

    if (!attachment) {
      return NextResponse.json({ error: "Couldn't save the shipping label. Try again." }, { status: 500 });
    }

    const cleanCarrier = data.carrier ?? undefined;
    const candidateTracking = data.trackingNumber?.trim() || shipment.trackingNumber?.trim() || "";
    const shouldMarkPacked = isAwaitingLabel && data.completeLabelRequest !== false;
    const isDraftLabelStaging = isAwaitingLabel && data.completeLabelRequest === false;
    if (!isDraftLabelStaging && !candidateTracking) {
      return NextResponse.json(
        { error: "Enter a tracking number before saving this shipping label." },
        { status: 400 }
      );
    }

    let cleanTracking: string | undefined;
    if (candidateTracking && (data.trackingNumber?.trim() || !isDraftLabelStaging)) {
      try {
        cleanTracking = validateCarrierTrackingNumber(
          candidateTracking,
          cleanCarrier ?? shipment.carrier
        );
      } catch (err) {
        return NextResponse.json(
          { error: err instanceof TrackingError ? err.message : "Enter a valid tracking number." },
          { status: 400 }
        );
      }
    }

    const resolvedCarrier =
      cleanCarrier ??
      shipment.carrier ??
      (cleanTracking ? detectCarrier(cleanTracking) : undefined);
    const nextStatus = isSupplierLabelSubmission
      ? ("PENDING" as const)
      : shouldMarkPacked
        ? ("PACKED" as const)
        : undefined;

    await db.transaction(async (tx) => {
      const [current] = await tx.select().from(outboundShipments).where(eq(outboundShipments.id, shipment.id)).for("update");
      if (!current || current.status === "CANCELLED" || current.status === "DISPATCHED" || current.status === "DELIVERED") {
        throw new ShippingError("This shipment can no longer receive a label.", 409);
      }
      if (
        current.shippingLabelAttachmentId === attachment.id &&
        (!nextStatus || current.status === nextStatus) &&
        (!resolvedCarrier || current.carrier === resolvedCarrier) &&
        (!cleanTracking || current.trackingNumber === cleanTracking)
      ) {
        return;
      }

      const isPublishedState = current.status !== "AWAITING_LABEL" && current.status !== "DRAFT";
      const fileChanged =
        !isDraftLabelStaging &&
        (current.shippingLabelAttachmentId !== null
          ? current.shippingLabelAttachmentId !== attachment.id
          : Boolean(current.labelUploadedAt));
      const carrierChanged = Boolean(resolvedCarrier && current.carrier && current.carrier !== resolvedCarrier);
      const trackingChanged = Boolean(cleanTracking && current.trackingNumber && current.trackingNumber !== cleanTracking);
      const isLabelChange = isPublishedState && (fileChanged || carrierChanged || trackingChanged);

      let previousFileName: string | null = null;
      let previousAttachmentId: string | null = current.shippingLabelAttachmentId ?? null;
      if (isLabelChange) {
        if (current.shippingLabelAttachmentId) {
          const prevAtt = await tx.query.attachments.findFirst({
            where: eq(attachments.id, current.shippingLabelAttachmentId),
            columns: { id: true, fileName: true },
          });
          previousFileName = prevAtt?.fileName ?? null;
        } else {
          const [lastRemoved] = await tx
            .select({ oldValues: auditLogs.oldValues })
            .from(auditLogs)
            .where(
              and(
                eq(auditLogs.entityType, "SHIPMENT_ORDER"),
                eq(auditLogs.entityId, shipment.id),
                eq(auditLogs.action, "SHIPMENT_LABEL_REMOVED")
              )
            )
            .orderBy(desc(auditLogs.createdAt))
            .limit(1);
          const oldVals = (lastRemoved?.oldValues ?? null) as Record<string, unknown> | null;
          previousFileName = typeof oldVals?.fileName === "string" ? oldVals.fileName : null;
          previousAttachmentId =
            typeof oldVals?.shippingLabelAttachmentId === "string"
              ? oldVals.shippingLabelAttachmentId
              : null;
        }
      }

      const nextCarrierValue = resolvedCarrier ?? current.carrier ?? null;
      const nextTrackingValue = cleanTracking ?? current.trackingNumber ?? null;

      await tx
        .update(outboundShipments)
        .set({
          shippingLabelAttachmentId: attachment.id,
          labelUploadedBy: session.userId,
          labelUploadedAt: new Date(),
          ...(resolvedCarrier ? { carrier: resolvedCarrier } : {}),
          ...(cleanTracking ? { trackingNumber: cleanTracking } : {}),
          ...(trackingChanged || carrierChanged
            ? {
                trackingStatus: null,
                trackingStatusDetail: null,
                trackingEventAt: null,
                trackingUpdatedAt: null,
                trackingRegisteredAt: null,
                trackingRegistrationError: null,
              }
            : {}),
          ...(nextStatus ? { status: nextStatus } : {}),
          ...(isSupplierLabelSubmission
            ? { notes: "Supplier-provided return label attached." }
            : {}),
          updatedAt: new Date(),
        })
        .where(eq(outboundShipments.id, shipment.id));

      if (trackingChanged || carrierChanged) {
        await tx.delete(shipmentTrackingEvents).where(eq(shipmentTrackingEvents.shipmentId, shipment.id));
      }

      if (isLabelChange) {
        const orderRef = formatShipmentRef(current.externalOrderId, current.shipmentNumber);
        const summary = buildLabelChangeSummary(
          {
            fileName: previousFileName,
            carrier: current.carrier,
            trackingNumber: current.trackingNumber,
          },
          {
            fileName: attachment.fileName,
            carrier: nextCarrierValue,
            trackingNumber: nextTrackingValue,
          }
        );

        await recordAuditLog(
          {
            actorId: session.userId,
            actorEmail: session.email,
            actorRole: session.role,
            action: "SHIPMENT_LABEL_CHANGED",
            entityType: "SHIPMENT_ORDER",
            entityId: shipment.id,
            oldValues: {
              status: current.status,
              shippingLabelAttachmentId: previousAttachmentId,
              fileName: previousFileName,
              carrier: current.carrier ?? null,
              trackingNumber: current.trackingNumber ?? null,
            },
            newValues: {
              status: nextStatus ?? current.status,
              shippingLabelAttachmentId: attachment.id,
              fileName: attachment.fileName,
              carrier: nextCarrierValue,
              trackingNumber: nextTrackingValue,
            },
            metadata: {
              shipmentNumber: current.shipmentNumber,
              externalOrderId: current.externalOrderId,
            },
          },
          tx
        );

        await publishWorkflowNotification(
          {
            category: "SHIPPING",
            type: "SHIPPING_LABEL_CHANGED",
            title: `Label changed: ${orderRef}`,
            message: summary,
            linkUrl: `/shipping/${shipment.id}`,
            userIds: getRelatedShipmentUserIds(current),
            excludeUserId: session.userId,
            excludeActor: true,
            actorName: session.name,
          },
          tx
        );
      } else if (shouldMarkPacked) {
        await recordAuditLog(
          {
            actorId: session.userId,
            actorEmail: session.email,
            actorRole: session.role,
            action: "SHIPMENT_LABEL_CREATED",
            entityType: "SHIPMENT_ORDER",
            entityId: shipment.id,
            newValues: {
              status: "PACKED",
              shippingLabelAttachmentId: attachment.id,
              fileName: attachment.fileName,
              carrier: resolvedCarrier ?? shipment.carrier,
              trackingNumber: cleanTracking ?? shipment.trackingNumber,
            },
            metadata: {
              shipmentNumber: current.shipmentNumber,
              externalOrderId: current.externalOrderId,
            },
          },
          tx
        );
      }
      if (isSupplierLabelSubmission && current.status === "DRAFT") {
        await publishWorkflowNotification({
          category: "SHIPPING",
          type: "SUPPLIER_RETURN_LABEL_ADDED",
          title: "Supplier return ready to pick",
          message: `${shipment.shipmentNumber} has a supplier-provided label and is ready for warehouse picking.`,
          linkUrl: `/shipping/${shipment.id}`,
          roles: [ROLES.WAREHOUSE_STAFF],
          actorName: session.name,
        }, tx);
      } else if (!isLabelChange && shouldMarkPacked && current.status === "AWAITING_LABEL") {
        await publishWorkflowNotification({
          category: "SHIPPING",
          type: "SHIPPING_LABEL_READY",
          title: "Shipping label ready",
          message: `${shipment.shipmentNumber} has a shipping label and is ready to dispatch.`,
          linkUrl: `/shipping/${shipment.id}`,
          roles: [ROLES.WAREHOUSE_STAFF],
          excludeUserId: session.userId,
          actorName: session.name,
        }, tx);
      }

    });


    let trackingWarning: string | undefined;
    if (cleanTracking && (await get17TrackApiKey())) {
      try {
        await refreshOutboundShipmentTracking(shipment.id, session.userId);
      } catch (err) {
        trackingWarning =
          err instanceof TrackingError
            ? err.message
            : "Label saved, but 17TRACK could not verify this tracking number yet.";
      }
    }

    return NextResponse.json({
      success: true,
      data: {
        attachmentId: attachment.id,
        attachment,
        status: nextStatus ?? shipment.status,
      },
      ...(trackingWarning ? { trackingWarning } : {}),
    }, { status: reusedExisting ? 200 : 201 });
  } catch (error: any) {
    console.error("[POST /api/shipping/[id]/label] Error:", error);
    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    return NextResponse.json(
      { error: error.message || "Couldn't save the shipping label. Try again." },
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
    if (!shipmentIdSchema.safeParse(id).success) {
      return NextResponse.json({ error: "This shipment link does not look right. Check the link and try again." }, { status: 400 });
    }

    const cookieStore = await cookies();
    const sessionToken = await getSessionTokenFromCookies(cookieStore);
    if (!sessionToken) return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });

    const session = await validateAndTouchSession(sessionToken);
    if (!session) return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });

    const shipment = await db.query.outboundShipments.findFirst({
      where: eq(outboundShipments.id, id),
      columns: { id: true, ebayAccountId: true, status: true, purpose: true, shipmentNumber: true },
    });
    if (!shipment) return NextResponse.json({ error: "Couldn't find this shipment. Reload the page and try again." }, { status: 404 });

    const isSupplierLabelSubmission = shipment.purpose === "SUPPLIER_RETURN" && (shipment.status === "DRAFT" || shipment.status === "PENDING");
    if (isSupplierLabelSubmission) {
      assertPermission(session, PERMISSIONS.DISPOSITION_PROPOSE);
    } else if (!hasAnyPermission(session, [PERMISSIONS.SHIPPING_CREATE_LABEL, PERMISSIONS.SHIPPING_PACK])) {
      throw new ForbiddenError("You don't have permission to remove shipping labels.");
    }

    if (shipment.status === "DISPATCHED" || shipment.status === "DELIVERED" || shipment.status === "CANCELLED") {
      return NextResponse.json({ error: "This shipment cannot be modified in its current state." }, { status: 409 });
    }

    if (hasPermission(session, PERMISSIONS.EBAY_ACCOUNT_VIEW) && !hasPermission(session, PERMISSIONS.RMA_VIEW_ALL_ACCOUNTS)) {
      if (shipment.ebayAccountId) {
        if (shipment.purpose !== "GIFT" && !session.assignedAccountIds?.includes(shipment.ebayAccountId)) {
          throw new ForbiddenError("You are not assigned to this shipment's eBay account.");
        }
      } else if (shipment.purpose !== "GIFT" && (session.assignedAccountIds?.length ?? 0) === 0) {
        throw new ForbiddenError("You are not assigned to this shipment's eBay account.");
      }
    }

    await db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(outboundShipments)
        .where(eq(outboundShipments.id, shipment.id))
        .for("update");
      if (!current) {
        throw new ShippingError("Couldn't find this shipment. Reload the page and try again.", 404);
      }
      if (current.status === "DISPATCHED" || current.status === "DELIVERED" || current.status === "CANCELLED") {
        throw new ShippingError("This shipment cannot be modified in its current state.", 409);
      }
      if (!current.shippingLabelAttachmentId) {
        return;
      }

      const previousAttachment = await tx.query.attachments.findFirst({
        where: eq(attachments.id, current.shippingLabelAttachmentId),
        columns: { id: true, fileName: true },
      });

      await tx
        .update(outboundShipments)
        .set({
          shippingLabelAttachmentId: null,
          updatedAt: new Date(),
        })
        .where(eq(outboundShipments.id, shipment.id));

      await recordAuditLog(
        {
          actorId: session.userId,
          actorEmail: session.email,
          actorRole: session.role,
          action: "SHIPMENT_LABEL_REMOVED",
          entityType: "SHIPMENT_ORDER",
          entityId: shipment.id,
          oldValues: {
            status: current.status,
            shippingLabelAttachmentId: current.shippingLabelAttachmentId,
            fileName: previousAttachment?.fileName ?? null,
            carrier: current.carrier ?? null,
            trackingNumber: current.trackingNumber ?? null,
          },
          newValues: {
            status: current.status,
            shippingLabelAttachmentId: null,
            fileName: null,
            carrier: current.carrier ?? null,
            trackingNumber: current.trackingNumber ?? null,
          },
          metadata: {
            shipmentNumber: current.shipmentNumber,
            externalOrderId: current.externalOrderId,
          },
        },
        tx
      );

      if (current.status !== "AWAITING_LABEL" && current.status !== "DRAFT") {
        const orderRef = formatShipmentRef(current.externalOrderId, current.shipmentNumber);
        await publishWorkflowNotification(
          {
            category: "SHIPPING",
            type: "SHIPPING_LABEL_REMOVED",
            title: `Label removed: ${orderRef}`,
            message: buildLabelRemovedSummary({
              fileName: previousAttachment?.fileName ?? null,
              carrier: current.carrier,
              trackingNumber: current.trackingNumber,
            }),
            linkUrl: `/shipping/${shipment.id}`,
            userIds: getRelatedShipmentUserIds(current),
            excludeUserId: session.userId,
            excludeActor: true,
            actorName: session.name,
          },
          tx
        );
      }
    });

    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error("[DELETE /api/shipping/[id]/label] Error:", error);
    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    return NextResponse.json(
      { error: error.message || "Couldn't remove the shipping label. Try again." },
      { status: error.statusCode || 500 }
    );
  }
}
