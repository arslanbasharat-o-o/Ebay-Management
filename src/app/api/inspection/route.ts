/**
 * Warehouse Inspection API Route
 * GET /api/inspection: Get inspection queue
 * POST /api/inspection: Submit inspection findings, grading, photos, and disposition recommendation
 */

import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { assertPermission, ForbiddenError } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import {
  submitInspectionChecklist,
  getInspectionQueue,
  InspectionEngineError,
} from "@/lib/inspection/engine";
import { verifyUploadedObject } from "@/lib/storage/s3";
import { z } from "zod";

const submitInspectionSchema = z.object({
  rmaId: z.string().uuid(),
  rmaLineItemId: z.string().uuid(),
  skuVerified: z.boolean(),
  itemIdVerified: z.boolean(),
  serialVerified: z.boolean(),
  appearanceGrade: z.enum(["GRADE_A", "GRADE_B", "GRADE_C", "DEFECTIVE", "UNTESTED"]),
  functionalStatus: z.enum(["PASS", "FAIL", "PARTIAL_FAIL", "UNTESTED"]),
  functionalTestPassed: z.boolean(),
  inspectionDetails: z.record(z.unknown()).default({}),
  recommendedDisposition: z.enum([
    "RESTOCK",
    "RELIST",
    "RETURN_TO_VENDOR",
    "REPAIR",
    "SCRAP",
    "HOLD",
  ]),
  inspectorNotes: z.string().optional().nullable(),
  photoAttachments: z
    .array(
      z.object({
        fileName: z.string(),
        fileKey: z.string(),
        mimeType: z.string(),
        fileSizeBytes: z.number().int().positive(),
      })
    )
    .optional()
    .nullable(),
  serializedUnitIds: z.array(z.string().uuid()).optional(),
  autoAdvanceRma: z.boolean().optional(),
});

const inspectionQueueQuerySchema = z.object({
  ebayAccountId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
});

export async function GET(req: NextRequest) {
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

    assertPermission(session, PERMISSIONS.INSPECTION_VIEW);

    const { searchParams } = new URL(req.url);
    const parsedQuery = inspectionQueueQuerySchema.safeParse({
      ebayAccountId: searchParams.get("ebayAccountId") || undefined,
      limit: searchParams.get("limit") ?? undefined,
      offset: searchParams.get("offset") ?? undefined,
    });

    if (!parsedQuery.success) {
      return NextResponse.json(
        { error: "Check the inspection filters and try again.", details: parsedQuery.error.flatten() },
        { status: 400 }
      );
    }

    const result = await getInspectionQueue(session, parsedQuery.data);

    return NextResponse.json({ success: true, data: result.queue, totalCount: result.totalCount });
  } catch (error: any) {
    console.error("[GET /api/inspection] Error:", error);
    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    return NextResponse.json(
      { error: error.message || "We couldn't load the inspection queue. Please try again." },
      { status: error.statusCode || 500 }
    );
  }
}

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

    assertPermission(session, PERMISSIONS.INSPECTION_EXECUTE);

    const body = await req.json().catch(() => undefined);
    const parsed = submitInspectionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Check the form and try again.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const data = parsed.data;

    if (data.photoAttachments?.length) {
      const validUploads = await Promise.all(
        data.photoAttachments.map((photo) =>
          verifyUploadedObject({
            bucketType: "photos",
            category: "DEFECT_PHOTO",
            fileKey: photo.fileKey,
            uploaderId: session.userId,
            entityType: "INSPECTION_SESSION",
            fileName: photo.fileName,
            mimeType: photo.mimeType,
            fileSizeBytes: photo.fileSizeBytes,
          })
        )
      );
      if (validUploads.some((valid) => !valid)) {
        return NextResponse.json(
          { error: "Upload all required inspection photos from your account." },
          { status: 400 }
        );
      }
    }

    const result = await submitInspectionChecklist({
      rmaId: data.rmaId,
      rmaLineItemId: data.rmaLineItemId,
      actor: session,
      skuVerified: data.skuVerified,
      itemIdVerified: data.itemIdVerified,
      serialVerified: data.serialVerified,
      appearanceGrade: data.appearanceGrade,
      functionalStatus: data.functionalStatus,
      functionalTestPassed: data.functionalTestPassed,
      inspectionDetails: data.inspectionDetails,
      recommendedDisposition: data.recommendedDisposition,
      inspectorNotes: data.inspectorNotes,
      photoAttachments: data.photoAttachments ?? undefined,
      serializedUnitIds: data.serializedUnitIds,
      autoAdvanceRma: data.autoAdvanceRma ?? true,
    });

    return NextResponse.json({ success: true, data: result }, { status: 201 });
  } catch (error: any) {
    console.error("[POST /api/inspection] Error:", error);

    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }

    if (error instanceof InspectionEngineError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: 400 }
      );
    }

    return NextResponse.json(
      { error: error.message || "We couldn't save this inspection. Please try again." },
      { status: 500 }
    );
  }
}
