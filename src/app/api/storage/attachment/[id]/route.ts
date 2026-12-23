/**
 * Authenticated Inline Storage Attachment Serving Route
 * GET /api/storage/attachment/[id]
 *
 * Serves private photos, defect pictures, and shipping/return labels directly
 * from object storage with proper MIME types, inline disposition, and HTTP caching.
 */

import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { db } from "@/lib/db";
import {
  attachments,
  inventoryBalances,
  outboundShipments,
  physicalReceivingSessions,
  rmaLineItems,
  rmaRecords,
  inspectionSessions,
  inventoryProducts,
  warehouseLocations,
} from "@/lib/db/schema";
import { and, eq, gt, inArray, or } from "drizzle-orm";
import { getStorageObject, resolveBucketName, generatePresignedViewUrl } from "@/lib/storage/s3";
import { resolveLabelMimeType } from "@/lib/storage/mime";
import { assertPermission, ForbiddenError, hasPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { assertAccountAccess, assertLocationAccess, assertRmaReadAccess } from "@/lib/rbac/scoping";
import { assertShipmentLocationAccess } from "@/lib/shipping/engine";
import { hasAccessibleShipmentWithSku } from "@/lib/shipping/item-photo-access";
import { z } from "zod";

async function getSession(req: NextRequest) {
  const testUserId = req.headers.get("x-user-id");
  const testUserRole = req.headers.get("x-user-role");
  if (process.env.NODE_ENV === "test" && testUserId && testUserRole) {
    return {
      userId: testUserId,
      sessionId: "test-session",
      role: testUserRole as any,
      email: `${testUserId}@txparts.internal`,
      assignedAccountIds: [] as string[],
      assignedLocationIds: [] as string[],
    };
  }

  let sessionToken =
    req.headers.get("x-session-token") ||
    (await getSessionTokenFromCookies(req.cookies));

  if (!sessionToken) {
    try {
      const cookieStore = await cookies();
      sessionToken = await getSessionTokenFromCookies(cookieStore);
    } catch {
      // In test runner outside request scope
    }
  }

  if (!sessionToken) return null;
  return validateAndTouchSession(sessionToken);
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    if (!z.string().uuid().safeParse(id).success) {
      return NextResponse.json({ error: "Attachment ID is required." }, { status: 400 });
    }

    const session = await getSession(req);
    if (!session) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    const attachment = await db.query.attachments.findFirst({
      where: eq(attachments.id, id),
    });

    if (!attachment) {
      return NextResponse.json({ error: "File not found." }, { status: 404 });
    }

    // Scoped RBAC checks based on entity type
    if (attachment.entityType === "RMA_RECORD") {
      const rma = await db.query.rmaRecords.findFirst({
        where: or(
          eq(rmaRecords.id, attachment.entityId),
          eq(rmaRecords.labelAttachmentId, attachment.id)
        ),
        columns: { ebayAccountId: true },
      });
      if (!rma) return NextResponse.json({ error: "File not found." }, { status: 404 });
      assertRmaReadAccess(session, rma.ebayAccountId, "view this return label");
    } else if (attachment.entityType === "SHIPMENT_ORDER") {
      const shipment = await db.query.outboundShipments.findFirst({
        where: eq(outboundShipments.id, attachment.entityId),
        columns: { ebayAccountId: true },
      });
      if (!shipment) return NextResponse.json({ error: "File not found." }, { status: 404 });
      assertPermission(session, PERMISSIONS.SHIPPING_VIEW);
      await assertShipmentLocationAccess(attachment.entityId, session);
      if (hasPermission(session, PERMISSIONS.EBAY_ACCOUNT_VIEW) && !hasPermission(session, PERMISSIONS.RMA_VIEW_ALL_ACCOUNTS)) {
        if (!shipment.ebayAccountId) throw new ForbiddenError("This shipment is not linked to an assigned eBay account.");
        assertAccountAccess(session, shipment.ebayAccountId, "view this shipping label");
      }
    } else if (attachment.entityType === "INSPECTION_SESSION") {
      const [scope] = await db
        .select({ ebayAccountId: rmaRecords.ebayAccountId })
        .from(inspectionSessions)
        .innerJoin(rmaLineItems, eq(inspectionSessions.rmaLineItemId, rmaLineItems.id))
        .innerJoin(rmaRecords, eq(rmaLineItems.rmaId, rmaRecords.id))
        .where(eq(inspectionSessions.id, attachment.entityId))
        .limit(1);
      if (!scope) return NextResponse.json({ error: "File not found." }, { status: 404 });
      assertRmaReadAccess(session, scope.ebayAccountId, "view this inspection photo");
    } else if (attachment.entityType === "RECEIVING_SESSION") {
      const [scope] = await db
        .select({
          rmaId: rmaRecords.id,
          ebayAccountId: rmaRecords.ebayAccountId,
        })
        .from(physicalReceivingSessions)
        .innerJoin(rmaRecords, eq(physicalReceivingSessions.rmaId, rmaRecords.id))
        .where(eq(physicalReceivingSessions.id, attachment.entityId))
        .limit(1);
      if (!scope) return NextResponse.json({ error: "File not found." }, { status: 404 });

      if (hasPermission(session, PERMISSIONS.RMA_VIEW)) {
        assertRmaReadAccess(session, scope.ebayAccountId, "view this check-in photo");
      } else {
        const lineSkus = await db
          .select({ sku: rmaLineItems.sku })
          .from(rmaLineItems)
          .where(eq(rmaLineItems.rmaId, scope.rmaId));
        const skus = lineSkus.map((row) => row.sku).filter(Boolean);
        const canViewForShipment =
          attachment.category === "RECEIVING_PHOTO" &&
          (await hasAccessibleShipmentWithSku(session, skus));

        if (!canViewForShipment) {
          assertPermission(session, PERMISSIONS.INVENTORY_VIEW);
          assertPermission(session, PERMISSIONS.INVENTORY_MARK_ITEM_ID);
          if (hasPermission(session, PERMISSIONS.EBAY_ACCOUNT_VIEW)) {
            assertAccountAccess(session, scope.ebayAccountId, "view this check-in photo");
          }
          if (!hasPermission(session, PERMISSIONS.LOCATION_MANAGE)) {
            const balances = skus.length
              ? await db
                  .select({
                    locationId: inventoryBalances.locationId,
                    locationType: warehouseLocations.locationType,
                  })
                  .from(inventoryBalances)
                  .innerJoin(warehouseLocations, eq(inventoryBalances.locationId, warehouseLocations.id))
                  .where(and(inArray(inventoryBalances.sku, skus), gt(inventoryBalances.quantityOnHand, 0)))
              : [];
            let hasAccessibleStock = false;
            for (const balance of balances) {
              try {
                assertLocationAccess(session, balance.locationId, balance.locationType);
                hasAccessibleStock = true;
                break;
              } catch (error) {
                if (!(error instanceof ForbiddenError)) throw error;
              }
            }
            if (!hasAccessibleStock) {
              throw new ForbiddenError("You don't have access to view this item's check-in photo.");
            }
          }
        }
      }
    } else if (attachment.entityType === "INVENTORY_ITEM") {
      const product = await db.query.inventoryProducts.findFirst({
        where: eq(inventoryProducts.id, attachment.entityId),
        columns: { id: true, sku: true },
      });
      if (!product) return NextResponse.json({ error: "File not found." }, { status: 404 });
      if (!hasPermission(session, PERMISSIONS.INVENTORY_VIEW)) {
        const canViewForShipment = await hasAccessibleShipmentWithSku(session, [product.sku]);
        if (!canViewForShipment) {
          assertPermission(session, PERMISSIONS.INVENTORY_VIEW);
        }
      }
    } else {
      return NextResponse.json({ error: "File access is unavailable for this record." }, { status: 403 });
    }

    // Check client HTTP cache (ETag)
    const ifNoneMatch = req.headers.get("if-none-match");
    if (ifNoneMatch === attachment.id) {
      return new NextResponse(null, { status: 304 });
    }

    const bucketType =
      attachment.category === "RETURN_LABEL" || attachment.category === "CARRIER_LABEL"
        ? "labels"
        : "photos";
    const bucket = resolveBucketName(bucketType);

    const storageObj = await getStorageObject(bucket, attachment.fileKey);

    const safeFileName = (attachment.fileName || "file").replace(/[^\w.-]/g, "_");

    if (storageObj) {
      const headers = new Headers();
      const contentType = resolveLabelMimeType(
        attachment.fileName,
        attachment.mimeType || storageObj.contentType
      );
      headers.set("Content-Type", contentType);
      if (attachment.fileSizeBytes || storageObj.contentLength) {
        headers.set("Content-Length", String(attachment.fileSizeBytes || storageObj.contentLength));
      }
      headers.set("Content-Disposition", `inline; filename="${safeFileName}"`);
      headers.set("Cache-Control", "private, no-store");
      headers.set("ETag", attachment.id);
      headers.set("X-Content-Type-Options", "nosniff");
      headers.set("X-Frame-Options", "SAMEORIGIN");
      headers.set("Content-Security-Policy", "frame-ancestors 'self'");

      return new NextResponse(storageObj.stream, {
        status: 200,
        headers,
      });
    }

    // Fallback if direct S3 stream could not be created: generate presigned view URL
    try {
      const presignedUrl = await generatePresignedViewUrl(bucket, attachment.fileKey);
      return NextResponse.redirect(presignedUrl, 307);
    } catch {
      return NextResponse.json({ error: "Could not retrieve the file." }, { status: 500 });
    }
  } catch (error: any) {
    console.error("[GET /api/storage/attachment/[id]] Error:", error);
    return NextResponse.json(
      { error: error.message || "Failed to retrieve attachment." },
      { status: error.statusCode || 500 }
    );
  }
}
