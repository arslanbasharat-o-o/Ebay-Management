/**
 * Storage Pre-Signed URL Generator API Route
 * POST /api/storage/presign
 */

import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import {
  generatePresignedUploadUrl,
  ALLOWED_LABEL_MIME_TYPES,
  ALLOWED_PHOTO_MIME_TYPES,
  resolveLabelMimeType,
  resolvePhotoMimeType,
  type StorageBucketType,
} from "@/lib/storage/s3";
import { assertPermission, ForbiddenError, hasAnyPermission, hasPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { assertAccountAccess, assertEbayAccountAccess, assertLocationAccess, assertRmaReadAccess } from "@/lib/rbac/scoping";
import { assertShipmentLocationAccess } from "@/lib/shipping/engine";
import { hasAccessibleShipmentWithSku } from "@/lib/shipping/item-photo-access";
import { db } from "@/lib/db";
import { attachments, inspectionSessions, inventoryProducts, outboundShipments, physicalReceivingSessions, rmaRecords } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { z } from "zod";

const presignRequestSchema = z.object({
  fileName: z.string().min(1).max(255),
  mimeType: z.string().min(1),
  fileSizeBytes: z.number().int().positive(),
  category: z.enum([
    "RETURN_LABEL",
    "CARRIER_LABEL",
    "RECEIVING_PHOTO",
    "DEFECT_PHOTO",
    "PACKING_PHOTO",
    "OTHER",
  ]),
  entityType: z.enum(["RMA_RECORD", "RECEIVING_SESSION", "INSPECTION_SESSION", "SHIPMENT_ORDER", "INVENTORY_ITEM"]),
  entityId: z.string().uuid().optional(),
});

export async function POST(req: NextRequest) {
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

    const body = await req.json().catch(() => undefined);
    const parseResult = presignRequestSchema.safeParse(body);
    if (!parseResult.success) {
      return NextResponse.json(
        { error: "Check the form and try again.", details: parseResult.error.flatten() },
        { status: 400 }
      );
    }

    const { fileName, mimeType, fileSizeBytes, category, entityType, entityId } = parseResult.data;

    if (category === "PACKING_PHOTO" && !entityId) {
      return NextResponse.json(
        { error: "Choose a shipment before uploading a packing photo." },
        { status: 400 }
      );
    }

    if (entityType === "INVENTORY_ITEM" && category !== "OTHER") {
      return NextResponse.json(
        { error: "Choose an inventory photo upload category." },
        { status: 400 }
      );
    }

    const categoryEntityTypes = {
      RETURN_LABEL: ["RMA_RECORD"],
      CARRIER_LABEL: ["SHIPMENT_ORDER"],
      RECEIVING_PHOTO: ["RECEIVING_SESSION"],
      DEFECT_PHOTO: ["INSPECTION_SESSION"],
      PACKING_PHOTO: ["SHIPMENT_ORDER"],
      OTHER: ["RMA_RECORD", "RECEIVING_SESSION", "INSPECTION_SESSION", "SHIPMENT_ORDER", "INVENTORY_ITEM"],
    } as const;
    if (!(categoryEntityTypes[category] as readonly string[]).includes(entityType)) {
      return NextResponse.json(
        { error: "This file can't be attached here. Choose another file." },
        { status: 400 }
      );
    }

    const canUploadCarrierLabelDirectly =
      entityType === "SHIPMENT_ORDER" &&
      category === "CARRIER_LABEL" &&
      Boolean(entityId) &&
      hasAnyPermission(session, [PERMISSIONS.SHIPPING_CREATE_LABEL, PERMISSIONS.SHIPPING_PACK]);

    if (entityType === "SHIPMENT_ORDER" && category === "CARRIER_LABEL" && entityId) {
      if (
        !hasAnyPermission(session, [
          PERMISSIONS.SHIPPING_CREATE_LABEL,
          PERMISSIONS.SHIPPING_PACK,
          PERMISSIONS.DISPOSITION_PROPOSE,
        ])
      ) {
        throw new ForbiddenError("You don't have permission to upload shipping labels.");
      }
    } else if (entityType === "INVENTORY_ITEM" && entityId && !hasPermission(session, PERMISSIONS.INVENTORY_ADJUST)) {
      const product = await db.query.inventoryProducts.findFirst({
        where: eq(inventoryProducts.id, entityId),
        columns: { id: true, sku: true },
      });
      if (!product) {
        return NextResponse.json({ error: "Couldn't find this inventory item. Reload the page and try again." }, { status: 404 });
      }
      const existingPhoto = await db.query.attachments.findFirst({
        where: and(
          eq(attachments.entityType, "INVENTORY_ITEM"),
          eq(attachments.entityId, entityId),
          eq(attachments.category, "OTHER")
        ),
        columns: { id: true },
      });
      const canAddMissingForPick =
        !existingPhoto &&
        hasPermission(session, PERMISSIONS.SHIPPING_PICK) &&
        (await hasAccessibleShipmentWithSku(session, [product.sku]));
      if (!canAddMissingForPick) {
        assertPermission(session, PERMISSIONS.INVENTORY_ADJUST);
      }
    } else {
      const requiredPermission =
        entityType === "INVENTORY_ITEM"
          ? PERMISSIONS.INVENTORY_ADJUST
          : entityType === "RMA_RECORD"
          ? entityId
            ? PERMISSIONS.RMA_UPDATE
            : PERMISSIONS.RMA_CREATE
          : entityType === "RECEIVING_SESSION"
            ? PERMISSIONS.RECEIVING_CONFIRM
            : entityType === "INSPECTION_SESSION"
              ? PERMISSIONS.INSPECTION_EXECUTE
              : entityId
                ? PERMISSIONS.SHIPPING_PACK
                : PERMISSIONS.SHIPPING_CREATE_ORDER;
      assertPermission(session, requiredPermission);
    }

    if (entityId) {
      if (entityType === "RMA_RECORD") {
        const rma = await db.query.rmaRecords.findFirst({
          where: eq(rmaRecords.id, entityId),
          columns: { id: true, ebayAccountId: true },
        });
        if (!rma) return NextResponse.json({ error: "Couldn't find this return. Reload the page and try again." }, { status: 404 });
        assertEbayAccountAccess(session, rma.ebayAccountId, "upload an attachment for this RMA");
      } else if (entityType === "RECEIVING_SESSION") {
        const receivingSession = await db.query.physicalReceivingSessions.findFirst({
          where: eq(physicalReceivingSessions.id, entityId),
          with: { receivingLocation: true, rmaRecord: true },
        });
        if (!receivingSession) {
          return NextResponse.json({ error: "Couldn't find this check-in. Reload the page and try again." }, { status: 404 });
        }
        assertLocationAccess(
          session,
          receivingSession.receivingLocationId,
          receivingSession.receivingLocation.locationType
        );
        assertRmaReadAccess(session, receivingSession.rmaRecord.ebayAccountId);
      } else if (entityType === "INSPECTION_SESSION") {
        const inspectionSession = await db.query.inspectionSessions.findFirst({
          where: eq(inspectionSessions.id, entityId),
          with: { rmaLineItem: { with: { rmaRecord: true } } },
        });
        if (!inspectionSession) {
          return NextResponse.json({ error: "Couldn't find this item check. Reload the page and try again." }, { status: 404 });
        }
        assertRmaReadAccess(session, inspectionSession.rmaLineItem.rmaRecord.ebayAccountId);
      } else if (entityType === "INVENTORY_ITEM") {
        const product = await db.query.inventoryProducts.findFirst({
          where: eq(inventoryProducts.id, entityId),
          columns: { id: true },
        });
        if (!product) {
          return NextResponse.json({ error: "Couldn't find this inventory item. Reload the page and try again." }, { status: 404 });
        }
      } else {
        const shipment = await db.query.outboundShipments.findFirst({
          where: eq(outboundShipments.id, entityId),
          columns: { id: true, ebayAccountId: true, purpose: true, status: true },
        });
        if (!shipment) return NextResponse.json({ error: "Couldn't find this shipment. Reload the page and try again." }, { status: 404 });
        if (
          !canUploadCarrierLabelDirectly &&
          category === "CARRIER_LABEL" &&
          (shipment.purpose !== "SUPPLIER_RETURN" || shipment.status !== "DRAFT")
        ) {
          return NextResponse.json({ error: "Supplier labels can only be added to a new supplier-return shipment." }, { status: 409 });
        }
        if (shipment.ebayAccountId) {
          if (hasPermission(session, PERMISSIONS.EBAY_ACCOUNT_VIEW)) {
            assertAccountAccess(session, shipment.ebayAccountId, "upload an attachment for this shipment");
          } else if (session.assignedAccountIds?.length && !session.assignedAccountIds.includes(shipment.ebayAccountId)) {
            return NextResponse.json(
              { error: "You don't have access to this shipment's eBay account." },
              { status: 403 }
            );
          }
        }
        await assertShipmentLocationAccess(shipment.id, session);
      }
    }

    // Route bucket by attachment category
    const isLabel = category === "RETURN_LABEL" || category === "CARRIER_LABEL";
    const bucketType: StorageBucketType = isLabel ? "labels" : "photos";

    // Normalize and validate MIME types
    const effectiveMimeType = isLabel
      ? resolveLabelMimeType(fileName, mimeType)
      : resolvePhotoMimeType(fileName, mimeType);

    if (isLabel && (!effectiveMimeType || !(ALLOWED_LABEL_MIME_TYPES as readonly string[]).includes(effectiveMimeType))) {
      return NextResponse.json(
        { error: "Use a PDF, JPG, PNG, or WebP file for the shipping label." },
        { status: 400 }
      );
    }

    if (!isLabel && (!effectiveMimeType || !(ALLOWED_PHOTO_MIME_TYPES as readonly string[]).includes(effectiveMimeType))) {
      return NextResponse.json(
        { error: "Use a JPG, PNG, or WebP file for the photo." },
        { status: 400 }
      );
    }

    if (!effectiveMimeType) {
      return NextResponse.json(
        { error: "Use a supported file type." },
        { status: 400 }
      );
    }

    const result = await generatePresignedUploadUrl({
      bucketType,
      category,
      fileName,
      mimeType: effectiveMimeType,
      fileSizeBytes,
      entityType,
      entityId,
      uploaderId: session.userId,
    });

    return NextResponse.json({
      success: true,
      data: {
        ...result,
        category,
        entityType,
      },
    });
  } catch (error: any) {
    console.error("[API /api/storage/presign] Error:", error);
    return NextResponse.json(
      { error: error.message || "Couldn't prepare the upload. Try again." },
      { status: error.statusCode || 500 }
    );
  }
}
