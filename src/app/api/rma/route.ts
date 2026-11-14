/**
 * RMA Collection API Route: Scoped List & Multi-Line Creation
 * GET /api/rma
 * POST /api/rma
 */

import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { validateAndTouchSession } from "@/lib/auth/session-guard";
import { assertAccountAccess, buildAccountScopeFilter } from "@/lib/rbac/scoping";
import { assertPermission, ForbiddenError } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { db } from "@/lib/db";
import {
  rmaRecords,
  attachments,
} from "@/lib/db/schema";
import {
  createRma,
  DuplicateReturnRequestError,
  DuplicateTrackingWarningError,
  RmaValidationError,
  type HardwareCategory,
} from "@/lib/rma/intake";
import { eq, and, sql, desc, or, ilike } from "drizzle-orm";
import { z } from "zod";

const createRmaSchema = z.object({
  ebayAccountId: z.string().uuid(),
  returnRequestId: z.string().min(1).max(100),
  orderId: z.string().min(1).max(100),
  buyerUsername: z.string().min(1).max(100),
  buyerName: z.string().max(100).optional().nullable(),
  buyerEmail: z.string().email().optional().nullable(),
  carrier: z.enum(["USPS", "UPS", "FEDEX", "DHL", "OTHER"]).optional().nullable(),
  trackingNumber: z.string().max(100).optional().nullable(),
  priority: z.enum(["LOW", "NORMAL", "HIGH", "URGENT"]).default("NORMAL"),
  reasonCategory: z.string().min(1).max(100),
  buyerComments: z.string().optional().nullable(),
  internalNotes: z.string().optional().nullable(),
  overrideDuplicateTracking: z.boolean().default(false),
  duplicateResolutionNotes: z.string().optional().nullable(),
  labelAttachment: z
    .object({
      fileName: z.string(),
      fileKey: z.string(),
      mimeType: z.string(),
      fileSizeBytes: z.number().int().positive(),
    })
    .optional()
    .nullable(),
  lineItems: z
    .array(
      z.object({
        lineNumber: z.number().int().positive().optional(),
        sku: z.string().min(1).max(50),
        itemId: z.string().max(100).optional().nullable(),
        title: z.string().min(1).max(255),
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
        deviceModel: z.string().min(1).max(100),
        modelNumber: z.string().max(100).optional().nullable(),
        variant: z.string().max(100).optional().nullable(),
        isSerialized: z.boolean().default(false),
        expectedQuantity: z.number().int().positive(),
        lineNotes: z.string().optional().nullable(),
      })
    )
    .min(1, "RMA must contain at least one line item"),
});

// GET /api/rma: Scoped query listing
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

    assertPermission(session, PERMISSIONS.RMA_VIEW);

    const { searchParams } = new URL(req.url);
    const page = Math.max(1, parseInt(searchParams.get("page") || "1", 10));
    const limit = Math.min(100, Math.max(1, parseInt(searchParams.get("limit") || "20", 10)));
    const offset = (page - 1) * limit;

    const statusFilter = searchParams.get("status");
    const accountFilter = searchParams.get("accountId");
    const query = searchParams.get("q")?.trim();

    // Enforce account scoping
    const scopeFilter = buildAccountScopeFilter(session, rmaRecords.ebayAccountId);
    const conditions = [];

    if (scopeFilter) {
      conditions.push(scopeFilter);
    }

    if (accountFilter) {
      assertAccountAccess(session, accountFilter);
      conditions.push(eq(rmaRecords.ebayAccountId, accountFilter));
    }

    if (statusFilter && statusFilter !== "ALL") {
      conditions.push(eq(rmaRecords.status, statusFilter as any));
    }

    if (query) {
      conditions.push(
        or(
          ilike(rmaRecords.rmaNumber, `%${query}%`),
          ilike(rmaRecords.returnRequestId, `%${query}%`),
          ilike(rmaRecords.orderId, `%${query}%`),
          ilike(rmaRecords.trackingNumber, `%${query}%`),
          ilike(rmaRecords.buyerUsername, `%${query}%`)
        )
      );
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const [countResult, rows] = await Promise.all([
      db
        .select({ count: sql<number>`count(*)` })
        .from(rmaRecords)
        .where(whereClause),
      db.query.rmaRecords.findMany({
        where: whereClause,
        orderBy: [desc(rmaRecords.createdAt)],
        limit,
        offset,
        with: {
          ebayAccount: true,
          lineItems: true,
        },
      }),
    ]);

    const total = Number(countResult[0]?.count || 0);

    return NextResponse.json({
      success: true,
      data: rows,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error: any) {
    console.error("[GET /api/rma] Error:", error);
    return NextResponse.json(
      { error: error.message || "Failed to list RMAs" },
      { status: error.statusCode || 500 }
    );
  }
}

// POST /api/rma: Create multi-line RMA with gapless sequence number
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

    assertPermission(session, PERMISSIONS.RMA_CREATE);

    const body = await req.json();
    const parseResult = createRmaSchema.safeParse(body);
    if (!parseResult.success) {
      return NextResponse.json(
        { error: "Validation failed", details: parseResult.error.flatten() },
        { status: 400 }
      );
    }

    const data = parseResult.data;
    assertAccountAccess(session, data.ebayAccountId, "create RMAs");

    const createInput = {
      ebayAccountId: data.ebayAccountId,
      returnRequestId: data.returnRequestId,
      orderId: data.orderId,
      buyerUsername: data.buyerUsername,
      buyerName: data.buyerName,
      buyerEmail: data.buyerEmail,
      carrier: data.carrier,
      trackingNumber: data.trackingNumber,
      priority: data.priority,
      reasonCategory: data.reasonCategory,
      buyerComments: data.buyerComments,
      internalNotes: data.internalNotes,
      allowDuplicateTracking: data.overrideDuplicateTracking,
      duplicateResolutionNotes: data.duplicateResolutionNotes,
      lineItems: data.lineItems.map((li) => ({
        lineNumber: li.lineNumber,
        sku: li.sku,
        itemId: li.itemId,
        title: li.title,
        category: li.category as HardwareCategory,
        deviceModel: li.deviceModel,
        modelNumber: li.modelNumber,
        variant: li.variant,
        isSerialized: li.isSerialized,
        expectedQuantity: li.expectedQuantity,
        lineNotes: li.lineNotes,
      })),
    };

    const result = await createRma(createInput, session);

    // If a label attachment was uploaded via presigned URL, register attachment record linked to this RMA
    if (data.labelAttachment) {
      const [att] = await db
        .insert(attachments)
        .values({
          entityType: "RMA_RECORD",
          entityId: result.rma.id,
          fileName: data.labelAttachment.fileName,
          fileKey: data.labelAttachment.fileKey,
          mimeType: data.labelAttachment.mimeType,
          fileSizeBytes: data.labelAttachment.fileSizeBytes,
          category: "RETURN_LABEL",
          uploadedBy: session.userId,
        })
        .returning();

      if (att) {
        await db
          .update(rmaRecords)
          .set({ labelAttachmentId: att.id })
          .where(eq(rmaRecords.id, result.rma.id));
      }
    }

    return NextResponse.json(
      {
        success: true,
        data: {
          ...result.rma,
          lineItems: result.lineItems,
          duplicateWarningTriggered: result.duplicateWarningTriggered,
        },
      },
      { status: 201 }
    );
  } catch (error: any) {
    console.error("[POST /api/rma] Error:", error);

    if (error instanceof DuplicateReturnRequestError) {
      return NextResponse.json(
        {
          error: error.message,
          code: "DUPLICATE_RETURN_REQUEST_ID",
          existingRmaNumber: error.existingRmaNumber,
        },
        { status: 409 }
      );
    }

    if (error instanceof DuplicateTrackingWarningError) {
      return NextResponse.json(
        {
          error: error.message,
          code: "DUPLICATE_TRACKING_WARNING",
          matchingRmas: error.matchingRmas,
          requiresOverride: true,
        },
        { status: 409 }
      );
    }

    if (error instanceof RmaValidationError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: 400 }
      );
    }

    if (error instanceof ForbiddenError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: 403 }
      );
    }

    return NextResponse.json(
      { error: error.message || "Failed to create RMA" },
      { status: error.statusCode || 500 }
    );
  }
}
