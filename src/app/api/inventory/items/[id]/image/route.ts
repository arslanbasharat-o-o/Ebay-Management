import { and, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { attachments, inventoryProducts } from "@/lib/db/schema";
import { getInventorySession } from "@/lib/inventory/http";
import { assertPermission, ForbiddenError, hasPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { recordAuditLog } from "@/lib/audit/logger";
import { deleteStorageObject, resolveBucketName, verifyUploadedObject } from "@/lib/storage/s3";
import { hasAccessibleShipmentWithSku } from "@/lib/shipping/item-photo-access";

const imageSchema = z.object({
  fileName: z.string().min(1).max(255),
  fileKey: z.string().min(1),
  mimeType: z.enum(["image/jpeg", "image/png", "image/webp"]),
  fileSizeBytes: z.number().int().positive().max(25 * 1024 * 1024),
});

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await getInventorySession(req);
    if (!session) return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    const { id } = await params;
    const product = await db.query.inventoryProducts.findFirst({
      where: eq(inventoryProducts.id, id),
      columns: { id: true, sku: true, name: true },
    });
    if (!product) return NextResponse.json({ error: "Couldn't find this inventory item." }, { status: 404 });

    const previous = await db.select().from(attachments).where(and(
      eq(attachments.entityType, "INVENTORY_ITEM"),
      eq(attachments.entityId, id),
      eq(attachments.category, "OTHER"),
    ));

    if (!hasPermission(session, PERMISSIONS.INVENTORY_ADJUST)) {
      const canAddMissingForPick =
        previous.length === 0 &&
        hasPermission(session, PERMISSIONS.SHIPPING_PICK) &&
        (await hasAccessibleShipmentWithSku(session, [product.sku]));
      if (!canAddMissingForPick) {
        assertPermission(session, PERMISSIONS.INVENTORY_ADJUST);
      }
    }

    const parsed = imageSchema.safeParse(await req.json().catch(() => undefined));
    if (!parsed.success) return NextResponse.json({ error: "Choose a JPG, PNG, or WebP image and try again." }, { status: 400 });
    const image = parsed.data;
    const validUpload = await verifyUploadedObject({
      bucketType: "photos",
      category: "OTHER",
      entityType: "INVENTORY_ITEM",
      entityId: id,
      fileName: image.fileName,
      uploaderId: session.userId,
      fileKey: image.fileKey,
      mimeType: image.mimeType,
      fileSizeBytes: image.fileSizeBytes,
    });
    if (!validUpload) return NextResponse.json({ error: "Choose an image uploaded for this item." }, { status: 400 });

    const savedAttachment = await db.transaction(async (tx) => {
      await tx.delete(attachments).where(and(
        eq(attachments.entityType, "INVENTORY_ITEM"),
        eq(attachments.entityId, id),
        eq(attachments.category, "OTHER"),
      ));
      const [saved] = await tx.insert(attachments).values({
        entityType: "INVENTORY_ITEM",
        entityId: id,
        fileName: image.fileName,
        fileKey: image.fileKey,
        mimeType: image.mimeType,
        fileSizeBytes: image.fileSizeBytes,
        category: "OTHER",
        uploadedBy: session.userId,
      }).returning({ id: attachments.id });
      await recordAuditLog({
        actorId: session.userId,
        actorEmail: session.email,
        actorRole: session.role,
        action: "INVENTORY_IMAGE_UPDATED",
        entityType: "INVENTORY_PRODUCT",
        entityId: id,
        oldValues: previous.length ? {
          replacedImages: previous.map((attachment) => ({
            fileName: attachment.fileName,
            mimeType: attachment.mimeType,
            fileSizeBytes: attachment.fileSizeBytes,
          })),
        } : null,
        newValues: {
          attachmentId: saved?.id,
          fileName: image.fileName,
          mimeType: image.mimeType,
          fileSizeBytes: image.fileSizeBytes,
        },
        metadata: { sku: product.sku, name: product.name },
      }, tx);
      return saved;
    });

    if (previous.length > 0) {
      try {
        const bucket = resolveBucketName("photos");
        await Promise.all(previous.map((attachment) => deleteStorageObject(
          bucket,
          attachment.fileKey,
        ).catch((error) => console.warn("Could not remove replaced inventory image:", error))));
      } catch (error) {
        console.warn("Could not remove replaced inventory image:", error);
      }
    }

    return NextResponse.json({
      success: true,
      data: savedAttachment
        ? {
            attachmentId: savedAttachment.id,
            imageUrl: `/api/storage/attachment/${savedAttachment.id}`,
            imageMimeType: image.mimeType,
            imageFileName: image.fileName,
            imageSizeBytes: image.fileSizeBytes,
          }
        : undefined,
    });
  } catch (error) {
    if (error instanceof ForbiddenError) return NextResponse.json({ error: error.message }, { status: 403 });
    console.error("Inventory image update error:", error);
    return NextResponse.json({ error: "Couldn't save this image. Try again." }, { status: 500 });
  }
}
