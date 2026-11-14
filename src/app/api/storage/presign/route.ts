/**
 * Storage Pre-Signed URL Generator API Route
 * POST /api/storage/presign
 */

import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { validateAndTouchSession } from "@/lib/auth/session-guard";
import {
  generatePresignedUploadUrl,
  ALLOWED_LABEL_MIME_TYPES,
  ALLOWED_PHOTO_MIME_TYPES,
  type StorageBucketType,
} from "@/lib/storage/s3";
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
      cookieStore.get("txparts_session")?.value ||
      cookieStore.get("better-auth.session_token")?.value;

    if (!sessionToken) {
      return NextResponse.json({ error: "Unauthorized: Active session required" }, { status: 401 });
    }

    const session = await validateAndTouchSession(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Unauthorized: Invalid or expired session" }, { status: 401 });
    }

    const body = await req.json();
    const parseResult = presignRequestSchema.safeParse(body);
    if (!parseResult.success) {
      return NextResponse.json(
        { error: "Validation failed", details: parseResult.error.flatten() },
        { status: 400 }
      );
    }

    const { fileName, mimeType, fileSizeBytes, category, entityType, entityId } = parseResult.data;

    // Route bucket by attachment category
    const isLabel = category === "RETURN_LABEL" || category === "CARRIER_LABEL";
    const bucketType: StorageBucketType = isLabel ? "labels" : "photos";

    // Validate MIME types against category whitelist
    if (isLabel && !(ALLOWED_LABEL_MIME_TYPES as readonly string[]).includes(mimeType)) {
      return NextResponse.json(
        { error: `Invalid label format. Allowed: ${ALLOWED_LABEL_MIME_TYPES.join(", ")}` },
        { status: 400 }
      );
    }

    if (!isLabel && !(ALLOWED_PHOTO_MIME_TYPES as readonly string[]).includes(mimeType)) {
      return NextResponse.json(
        { error: `Invalid photo format. Allowed: ${ALLOWED_PHOTO_MIME_TYPES.join(", ")}` },
        { status: 400 }
      );
    }

    const result = await generatePresignedUploadUrl({
      bucketType,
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
      { error: error.message || "Failed to generate pre-signed upload URL" },
      { status: 500 }
    );
  }
}
