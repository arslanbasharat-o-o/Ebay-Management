/**
 * Registers an uploaded carrier label for its shipment.
 * POST /api/shipping/[id]/label
 */

import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { assertPermission, ForbiddenError, hasPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS, ROLES } from "@/lib/rbac/roles";
import { db } from "@/lib/db";
import { attachments, outboundShipments } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { verifyUploadedObject, ALLOWED_LABEL_MIME_TYPES } from "@/lib/storage/s3";
import { canPerformShipmentAction } from "@/lib/shipping/states";
import { z } from "zod";
import { publishWorkflowNotification } from "@/lib/notifications/service";

const shipmentIdSchema = z.string().uuid();
const registerLabelSchema = z.object({
  fileName: z.string().min(1).max(255),
  fileKey: z.string().min(1),
  mimeType: z.preprocess((val) => {
    if (typeof val === "string") {
      const v = val.toLowerCase().trim();
      if (v === "image/jpg" || v === "image/pjpeg") return "image/jpeg";
      return v;
    }
    return val;
  }, z.enum(ALLOWED_LABEL_MIME_TYPES)),
  fileSizeBytes: z.number().int().positive(),
});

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
      columns: { id: true, ebayAccountId: true, status: true, purpose: true, shipmentNumber: true },
    });
    if (!shipment) return NextResponse.json({ error: "Couldn't find this shipment. Reload the page and try again." }, { status: 404 });
    const isSupplierLabelSubmission = shipment.purpose === "SUPPLIER_RETURN" && shipment.status === "DRAFT";
    assertPermission(
      session,
      isSupplierLabelSubmission ? PERMISSIONS.DISPOSITION_PROPOSE : PERMISSIONS.SHIPPING_PACK
    );
    if (!canPerformShipmentAction(shipment.status, "UPLOAD_LABEL")) {
      return NextResponse.json({ error: "This shipment is no longer being packed, so you can't add a label." }, { status: 409 });
    }
    if (hasPermission(session, PERMISSIONS.EBAY_ACCOUNT_VIEW) && !hasPermission(session, PERMISSIONS.RMA_VIEW_ALL_ACCOUNTS)) {
      if (!shipment.ebayAccountId || !session.assignedAccountIds?.includes(shipment.ebayAccountId)) {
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
    const validUpload = await verifyUploadedObject({
      bucketType: "labels",
      category: "CARRIER_LABEL",
      entityType: "SHIPMENT_ORDER",
      entityId: shipment.id,
      fileName: data.fileName,
      uploaderId: session.userId,
      fileKey: data.fileKey,
      mimeType: data.mimeType,
      fileSizeBytes: data.fileSizeBytes,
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
        eq(attachments.fileKey, data.fileKey),
        eq(attachments.category, "CARRIER_LABEL")
      ),
    });
    const attachment = existing ?? (await db
      .insert(attachments)
      .values({
        entityType: "SHIPMENT_ORDER",
        entityId: shipment.id,
        fileName: data.fileName,
        fileKey: data.fileKey,
        mimeType: data.mimeType,
        fileSizeBytes: data.fileSizeBytes,
        category: "CARRIER_LABEL",
        uploadedBy: session.userId,
      })
      .returning())[0];

    if (!attachment) {
      return NextResponse.json({ error: "Couldn't save the shipping label. Try again." }, { status: 500 });
    }

    await db
      .update(outboundShipments)
      .set({
        shippingLabelAttachmentId: attachment.id,
        ...(isSupplierLabelSubmission
          ? { status: "PENDING" as const, notes: "Supplier-provided return label attached." }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(outboundShipments.id, shipment.id));

    if (isSupplierLabelSubmission) {
      await publishWorkflowNotification({
        category: "SHIPPING",
        type: "SUPPLIER_RETURN_LABEL_ADDED",
        title: "Supplier return ready to pick",
        message: `${shipment.shipmentNumber} has a supplier-provided label and is ready for warehouse picking.`,
        linkUrl: `/shipping/${shipment.id}`,
        roles: [ROLES.WAREHOUSE_STAFF],
        actorName: session.name,
      });
    }

    return NextResponse.json({
      success: true,
      data: { attachmentId: attachment.id, attachment },
    }, { status: existing ? 200 : 201 });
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
    assertPermission(
      session,
      isSupplierLabelSubmission ? PERMISSIONS.DISPOSITION_PROPOSE : PERMISSIONS.SHIPPING_PACK
    );

    if (shipment.status === "DISPATCHED" || shipment.status === "CANCELLED") {
      return NextResponse.json({ error: "This shipment cannot be modified in its current state." }, { status: 409 });
    }

    if (hasPermission(session, PERMISSIONS.EBAY_ACCOUNT_VIEW) && !hasPermission(session, PERMISSIONS.RMA_VIEW_ALL_ACCOUNTS)) {
      if (!shipment.ebayAccountId || !session.assignedAccountIds?.includes(shipment.ebayAccountId)) {
        throw new ForbiddenError("You are not assigned to this shipment's eBay account.");
      }
    }

    await db
      .update(outboundShipments)
      .set({
        shippingLabelAttachmentId: null,
        updatedAt: new Date(),
      })
      .where(eq(outboundShipments.id, shipment.id));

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
