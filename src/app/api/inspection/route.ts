/**
 * Warehouse Inspection API Route
 * GET /api/inspection: Get inspection queue
 * POST /api/inspection: Submit inspection checklist, grading, defect photos, and recommendation
 */

import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { validateAndTouchSession } from "@/lib/auth/session-guard";
import { assertPermission, ForbiddenError } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import {
  submitInspectionChecklist,
  getInspectionQueue,
  InspectionEngineError,
} from "@/lib/inspection/engine";
import {
  InspectionChecklistError,
  InvalidImeiError,
} from "@/lib/inspection/checklists";
import { z } from "zod";

const submitInspectionSchema = z.object({
  rmaId: z.string().uuid(),
  rmaLineItemId: z.string().uuid(),
  category: z.enum([
    "LCD_ASSEMBLY",
    "BATTERY",
    "CHARGING_PORT",
    "CAMERA",
    "SPEAKER",
    "FLEX_CABLE",
    "BACK_GLASS",
    "SMALL_PARTS",
    "COMPLETE_DEVICE",
  ]),
  skuVerified: z.boolean(),
  modelVerified: z.boolean(),
  serialImeiVerified: z.boolean(),
  serialNumber: z.string().optional().nullable(),
  imei: z.string().optional().nullable(),
  appearanceGrade: z.enum(["GRADE_A", "GRADE_B", "GRADE_C", "DEFECTIVE", "UNTESTED"]),
  functionalStatus: z.enum(["PASS", "FAIL", "PARTIAL_FAIL", "UNTESTED"]),
  functionalTestPassed: z.boolean(),
  missingAccessories: z.array(z.string()).default([]),
  visibleDamage: z.array(z.string()).default([]),
  checklistDetails: z.record(z.any()),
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

export async function GET(req: NextRequest) {
  try {
    const cookieStore = await cookies();
    const sessionToken =
      cookieStore.get("txparts_session")?.value ||
      cookieStore.get("better-auth.session_token")?.value;

    if (!sessionToken) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const session = await validateAndTouchSession(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Invalid session" }, { status: 401 });
    }

    assertPermission(session, PERMISSIONS.INSPECTION_VIEW);

    const { searchParams } = new URL(req.url);
    const ebayAccountId = searchParams.get("ebayAccountId") || undefined;
    const limit = searchParams.get("limit") ? parseInt(searchParams.get("limit")!, 10) : undefined;
    const offset = searchParams.get("offset") ? parseInt(searchParams.get("offset")!, 10) : undefined;

    const result = await getInspectionQueue(session, {
      ebayAccountId,
      limit,
      offset,
    });

    return NextResponse.json({ success: true, data: result.queue, totalCount: result.totalCount });
  } catch (error: any) {
    console.error("[GET /api/inspection] Error:", error);
    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    return NextResponse.json(
      { error: error.message || "Failed to load inspection queue" },
      { status: error.statusCode || 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const cookieStore = await cookies();
    const sessionToken =
      cookieStore.get("txparts_session")?.value ||
      cookieStore.get("better-auth.session_token")?.value;

    if (!sessionToken) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const session = await validateAndTouchSession(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Invalid session" }, { status: 401 });
    }

    assertPermission(session, PERMISSIONS.INSPECTION_EXECUTE);

    const body = await req.json();
    const parsed = submitInspectionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Validation failed", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const data = parsed.data;

    const result = await submitInspectionChecklist({
      rmaId: data.rmaId,
      rmaLineItemId: data.rmaLineItemId,
      actor: session,
      skuVerified: data.skuVerified,
      modelVerified: data.modelVerified,
      serialImeiVerified: data.serialImeiVerified,
      serialNumber: data.serialNumber,
      imei: data.imei,
      appearanceGrade: data.appearanceGrade,
      functionalStatus: data.functionalStatus,
      functionalTestPassed: data.functionalTestPassed,
      missingAccessories: data.missingAccessories,
      visibleDamage: data.visibleDamage,
      checklistDetails: data.checklistDetails,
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

    if (error instanceof InspectionChecklistError || error instanceof InvalidImeiError) {
      return NextResponse.json(
        { error: error.message, details: (error as any).details },
        { status: 400 }
      );
    }

    if (error instanceof InspectionEngineError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: 400 }
      );
    }

    return NextResponse.json(
      { error: error.message || "Failed to submit inspection session" },
      { status: 500 }
    );
  }
}
