/**
 * RMA Collection API Route: Scoped List & Multi-Line Creation
 * GET /api/rma
 * POST /api/rma
 */

import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import {
  assertAccountAccess,
  assertRmaReadAccess,
  buildAccountScopeFilter,
  buildRmaReadScopeFilter,
} from "@/lib/rbac/scoping";
import { assertPermission, ForbiddenError } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { db } from "@/lib/db";
import { rmaRecords, attachments } from "@/lib/db/schema";
import { verifyUploadedObject } from "@/lib/storage/s3";
import {
  createRma,
  DuplicateReturnRequestError,
  DuplicateTrackingWarningError,
  RmaValidationError,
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
        itemId: z.string().trim().min(1).max(100),
        title: z.string().min(1).max(255),
        isSerialized: z.boolean().default(false),
        expectedQuantity: z.number().int().positive(),
        lineNotes: z.string().optional().nullable(),
      })
    )
    .min(1, "Add at least one product."),
});

const listRmaQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z
    .enum([
      "ALL",
      "DRAFT",
      "ACCEPTED",
      "AWAITING_SHIPMENT",
      "IN_TRANSIT",
      "DELIVERED_AWAITING_PHYSICAL_RECEIPT",
      "RECEIVED",
      "INSPECTION_IN_PROGRESS",
      "AWAITING_DISPOSITION_APPROVAL",
      "APPROVED_FOR_PROCESSING",
      "PROCESSING",
      "COMPLETED",
      "CANCELLED",
    ])
    .optional(),
  accountId: z.string().uuid().optional(),
  q: z.string().trim().max(200).optional(),
});

// GET /api/rma: Scoped query listing
export async function GET(req: NextRequest) {
  try {
    const cookieStore = await cookies();
    const sessionToken =
      (typeof getSessionTokenFromCookies === "function"
        ? await getSessionTokenFromCookies(cookieStore)
        : undefined) ||
      cookieStore.get?.("txparts_session")?.value ||
      cookieStore.get?.("better-auth.session_token")?.value;

    if (!sessionToken) {
      return NextResponse.json({ error: "Your session has expired. Sign in again." }, { status: 401 });
    }

    const session = await validateAndTouchSession(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Your session has expired. Sign in again." }, { status: 401 });
    }

    assertPermission(session, PERMISSIONS.RMA_VIEW);

    const { searchParams } = new URL(req.url);
    const parsedQuery = listRmaQuerySchema.safeParse({
      page: searchParams.get("page") ?? undefined,
      limit: searchParams.get("limit") ?? undefined,
      status: searchParams.get("status") || undefined,
      accountId: searchParams.get("accountId") || undefined,
      q: searchParams.get("q") || undefined,
    });
    if (!parsedQuery.success) {
      return NextResponse.json(
        { error: "Check the return filters and try again.", details: parsedQuery.error.flatten() },
        { status: 400 }
      );
    }
    const { page, limit, status: statusFilter, accountId: accountFilter, q: query } = parsedQuery.data;
    const offset = (page - 1) * limit;

    // Enforce account scoping
    const scopeFilter = buildRmaReadScopeFilter(session, rmaRecords.ebayAccountId);
    const conditions = [];

    if (scopeFilter) {
      conditions.push(scopeFilter);
    }

    if (accountFilter) {
      assertRmaReadAccess(session, accountFilter, "query RMAs for this account");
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
      { error: error.message || "We couldn't load the returns. Please try again." },
      { status: error.statusCode || 500 }
    );
  }
}

// POST /api/rma: Create multi-line RMA with gapless sequence number
export async function POST(req: NextRequest) {
  try {
    const cookieStore = await cookies();
    const sessionToken =
      (typeof getSessionTokenFromCookies === "function"
        ? await getSessionTokenFromCookies(cookieStore)
        : undefined) ||
      cookieStore.get?.("txparts_session")?.value ||
      cookieStore.get?.("better-auth.session_token")?.value;

    if (!sessionToken) {
      return NextResponse.json({ error: "Your session has expired. Sign in again." }, { status: 401 });
    }

    const session = await validateAndTouchSession(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Your session has expired. Sign in again." }, { status: 401 });
    }

    assertPermission(session, PERMISSIONS.RMA_CREATE);

    const body = await req.json().catch(() => undefined);
    const parseResult = createRmaSchema.safeParse(body);
    if (!parseResult.success) {
      return NextResponse.json(
        { error: "Check the form and try again.", details: parseResult.error.flatten() },
        { status: 400 }
      );
    }

    const data = parseResult.data;
    assertAccountAccess(session, data.ebayAccountId, "create RMAs");
    if (data.labelAttachment) {
      const isOwnedUpload = await verifyUploadedObject({
        bucketType: "labels",
        category: "RETURN_LABEL",
        fileKey: data.labelAttachment.fileKey,
        uploaderId: session.userId,
        entityType: "RMA_RECORD",
        fileName: data.labelAttachment.fileName,
        mimeType: data.labelAttachment.mimeType,
        fileSizeBytes: data.labelAttachment.fileSizeBytes,
      });
      if (!isOwnedUpload) {
        return NextResponse.json(
          { error: "Upload a valid return label from your account." },
          { status: 400 }
        );
      }
    }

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
      { error: error.message || "We couldn't create this return. Check the details and try again." },
      { status: error.statusCode || 500 }
    );
  }
}
