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
  type StorageBucketType,
} from "@/lib/storage/s3";
import { assertPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { assertAccountAccess, assertLocationAccess, assertRmaReadAccess } from "@/lib/rbac/scoping";
import { db } from "@/lib/db";
import { inspectionSessions, outboundShipments, physicalReceivingSessions, rmaRecords } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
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
  entityType: z.enum(["RMA_RECORD", "RECEIVING_SESSION", "INSPECTION_SESSION", "SHIPMENT_ORDER"]),
  entityId: z.string().uuid().optional(),
});

export async function POST(req: NextRequest) {
  try {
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

    const body = await req.json().catch(() => undefined);
    const parseResult = presignRequestSchema.safeParse(body);
    if (!parseResult.success) {
      return NextResponse.json(
        { error: "Check the form and try again.", details: parseResult.error.flatten() },
        { status: 400 }
      );
    }

    const { fileName, mimeType, fileSizeBytes, category, entityType, entityId } = parseResult.data;

    if ((category === "CARRIER_LABEL" || category === "PACKING_PHOTO") && !entityId) {
      return NextResponse.json(
        { error: "Choose a shipment before uploading a shipping label." },
        { status: 400 }
      );
    }

    const categoryEntityTypes = {
      RETURN_LABEL: ["RMA_RECORD"],
      CARRIER_LABEL: ["SHIPMENT_ORDER"],
      RECEIVING_PHOTO: ["RECEIVING_SESSION"],
      DEFECT_PHOTO: ["INSPECTION_SESSION"],
      PACKING_PHOTO: ["SHIPMENT_ORDER"],
      OTHER: ["RMA_RECORD", "RECEIVING_SESSION", "INSPECTION_SESSION", "SHIPMENT_ORDER"],
    } as const;
    if (!(categoryEntityTypes[category] as readonly string[]).includes(entityType)) {
      return NextResponse.json(
        { error: "This file can't be attached here. Choose another file." },
        { status: 400 }
      );
    }

    const requiredPermission =
      entityType === "RMA_RECORD"
        ? entityId
          ? PERMISSIONS.RMA_UPDATE
          : PERMISSIONS.RMA_CREATE
        : entityType === "RECEIVING_SESSION"
          ? PERMISSIONS.RECEIVING_CONFIRM
          : entityType === "INSPECTION_SESSION"
            ? PERMISSIONS.INSPECTION_EXECUTE
            : PERMISSIONS.SHIPPING_PACK;
    assertPermission(session, requiredPermission);

    if (entityId) {
      if (entityType === "RMA_RECORD") {
        const rma = await db.query.rmaRecords.findFirst({
          where: eq(rmaRecords.id, entityId),
          columns: { id: true, ebayAccountId: true },
        });
        if (!rma) return NextResponse.json({ error: "We couldn't find this return. Refresh the page and try again." }, { status: 404 });
        assertAccountAccess(session, rma.ebayAccountId, "upload an attachment for this RMA");
      } else if (entityType === "RECEIVING_SESSION") {
        const receivingSession = await db.query.physicalReceivingSessions.findFirst({
          where: eq(physicalReceivingSessions.id, entityId),
          with: { receivingLocation: true, rmaRecord: true },
        });
        if (!receivingSession) {
          return NextResponse.json({ error: "We couldn't find this receiving session. Refresh the page and try again." }, { status: 404 });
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
          return NextResponse.json({ error: "We couldn't find this inspection. Refresh the page and try again." }, { status: 404 });
        }
        assertRmaReadAccess(session, inspectionSession.rmaLineItem.rmaRecord.ebayAccountId);
      } else {
        const shipment = await db.query.outboundShipments.findFirst({
          where: eq(outboundShipments.id, entityId),
          columns: { id: true, ebayAccountId: true },
        });
        if (!shipment) return NextResponse.json({ error: "We couldn't find this shipment. Refresh the page and try again." }, { status: 404 });
        if (shipment.ebayAccountId) {
          assertAccountAccess(session, shipment.ebayAccountId, "upload an attachment for this shipment");
        } else if (session.role === "EBAY_ACCOUNT_OPERATOR") {
          return NextResponse.json(
            { error: "You don't have access to this shipment's eBay account." },
            { status: 403 }
          );
        }
      }
    }

    // Route bucket by attachment category
    const isLabel = category === "RETURN_LABEL" || category === "CARRIER_LABEL";
    const bucketType: StorageBucketType = isLabel ? "labels" : "photos";

    // Validate MIME types against category whitelist
    if (isLabel && !(ALLOWED_LABEL_MIME_TYPES as readonly string[]).includes(mimeType)) {
      return NextResponse.json(
        { error: "Use a PDF, JPG, PNG, or WebP file for the shipping label." },
        { status: 400 }
      );
    }

    if (!isLabel && !(ALLOWED_PHOTO_MIME_TYPES as readonly string[]).includes(mimeType)) {
      return NextResponse.json(
        { error: "Use a JPG, PNG, or WebP file for the photo." },
        { status: 400 }
      );
    }

    const result = await generatePresignedUploadUrl({
      bucketType,
      category,
      fileName,
      mimeType,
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
      { error: error.message || "We couldn't prepare the upload. Please try again." },
      { status: error.statusCode || 500 }
    );
  }
}
