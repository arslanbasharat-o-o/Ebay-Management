/**
 * RMA Collection API Route: Scoped List & Multi-Line Creation
 * GET /api/rma
 * POST /api/rma
 */

import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import {
  assertEbayAccountAccess,
  assertRmaReadAccess,
  buildRmaReadScopeFilter,
} from "@/lib/rbac/scoping";
import { assertPermission, ForbiddenError } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { db } from "@/lib/db";
import { rmaRecords, attachments, rmaLineItems, dispositionApprovals, dispositionItems } from "@/lib/db/schema";
import { verifyUploadedObject } from "@/lib/storage/s3";
import {
  createRma,
  DuplicateReturnRequestError,
  DuplicateTrackingWarningError,
  RmaValidationError,
} from "@/lib/rma/intake";
import { eq, and, sql, desc, or, ilike, inArray, isNull, notInArray, type SQLWrapper } from "drizzle-orm";
import { z } from "zod";
import { RMA_STATUSES } from "@/lib/rma/states";
import { summarizeRmaDecision } from "@/lib/rma/decision-summary";
import { loadListingMarkingRecordsForRmas } from "@/lib/rma/listing-marking";
import { refreshRmaTracking, validateCarrierTrackingNumber, TrackingError } from "@/lib/tracking/carrier-tracker";
import { isLabelIdentifier, MAX_LABEL_IDENTIFIERS, normalizeLabelIdentifier } from "@/lib/rma/label-identifiers";

const RMA_LIST_STATUSES = ["ALL", ...RMA_STATUSES] as const;
const RMA_LIST_DECISIONS = [
  "ALL",
  "RELIST",
  "RETURN_TO_VENDOR",
  "RESTOCK",
  "REPAIR",
  "SCRAP",
  "HOLD",
  "UNDECIDED",
] as const;
const RMA_LIST_TRACKING_STATUSES = [
  "ALL",
  "LABEL_CREATED",
  "ACCEPTED",
  "IN_TRANSIT",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "EXCEPTION",
  "NONE",
] as const;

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
  intakePath: z.enum(["WAREHOUSE", "SUPPLIER", "DISPOSED"]).default("WAREHOUSE"),
  supplierName: z.string().trim().max(200).optional().nullable(),
  supplierDecision: z.string().trim().max(200).optional().nullable(),
  pathNotes: z.string().trim().max(2000).optional().nullable(),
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
        sku: z.string().trim().max(120).optional().nullable(),
        itemId: z.string().trim().max(100).optional().nullable(),
        inventoryProductId: z.string().uuid().optional().nullable(),
        title: z.string().min(1).max(255),
        itemPriceCents: z.number().int().min(0).max(100_000_000).optional().nullable(),
        expectedQuantity: z.number().int().positive(),
        lineNotes: z.string().optional().nullable(),
      })
    )
    .min(1, "Add at least one product."),
})
  .superRefine((data, ctx) => {
    if (data.intakePath !== "DISPOSED") {
      if (!data.carrier) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["carrier"],
          message: "Select a delivery company.",
        });
      }
      if (!data.trackingNumber?.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["trackingNumber"],
          message: "Enter a tracking number.",
        });
      }
    }
  });

const listRmaQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(RMA_LIST_STATUSES).optional(),
  accountId: z.string().uuid().optional(),
  destination: z.enum(["ALL", "WAREHOUSE", "SUPPLIER", "DISPOSED"]).optional(),
  decision: z.enum(RMA_LIST_DECISIONS).optional(),
  trackingStatus: z.enum(RMA_LIST_TRACKING_STATUSES).optional(),
  q: z.string().trim().max(200).optional(),
  labelIds: z.string().max(1000).optional().refine((value) => {
    if (value === undefined) return true;
    const ids = value.split(",");
    return ids.length <= MAX_LABEL_IDENTIFIERS && ids.every(isLabelIdentifier);
  }, "Check the label identifiers."),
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
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    const session = await validateAndTouchSession(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    assertPermission(session, PERMISSIONS.RMA_VIEW);

    const { searchParams } = new URL(req.url);
    const parsedQuery = listRmaQuerySchema.safeParse({
      page: searchParams.get("page") ?? undefined,
      limit: searchParams.get("limit") ?? undefined,
      status: searchParams.get("status") || undefined,
      accountId: searchParams.get("accountId") || undefined,
      destination: searchParams.get("destination") || undefined,
      decision: searchParams.get("decision") || undefined,
      trackingStatus: searchParams.get("trackingStatus") || undefined,
      q: searchParams.get("q") || undefined,
      labelIds: searchParams.get("labelIds") ?? undefined,
    });
    if (!parsedQuery.success) {
      return NextResponse.json(
        { error: "Check the return filters and try again.", details: parsedQuery.error.flatten() },
        { status: 400 }
      );
    }
    const {
      page,
      limit,
      status: statusFilter,
      accountId: accountFilter,
      destination: destinationFilter,
      decision: decisionFilter,
      trackingStatus: trackingStatusFilter,
      q: query,
      labelIds: labelSearchIds,
    } = parsedQuery.data;
    const offset = (page - 1) * limit;

    // Enforce account scoping
    const scopeFilter = buildRmaReadScopeFilter(session, rmaRecords.ebayAccountId);
    // Label lookup also includes archived returns so a scanned label can find historical records.
    const conditions = labelSearchIds ? [] : [eq(rmaRecords.isArchived, false)];
    if (labelSearchIds) {
      const identifiers = [...new Set(labelSearchIds.split(",").map(normalizeLabelIdentifier))];
      const normalized = (column: SQLWrapper) =>
        sql<string>`upper(regexp_replace(coalesce(${column}, ''), '[^A-Za-z0-9]', '', 'g'))`;
      conditions.push(or(
        inArray(normalized(rmaRecords.trackingNumber), identifiers),
        inArray(normalized(rmaRecords.orderId), identifiers),
        inArray(normalized(rmaRecords.returnRequestId), identifiers),
        inArray(normalized(rmaRecords.rmaNumber), identifiers)
      )!);
    }

    if (scopeFilter) {
      conditions.push(scopeFilter);
    }

    if (accountFilter) {
      assertRmaReadAccess(session, accountFilter, "view returns for this account");
      conditions.push(eq(rmaRecords.ebayAccountId, accountFilter));
    }

    if (destinationFilter && destinationFilter !== "ALL") {
      conditions.push(eq(rmaRecords.intakePath, destinationFilter));
    }

    if (statusFilter && statusFilter !== "ALL") {
      conditions.push(eq(rmaRecords.status, statusFilter as any));
    }

    if (trackingStatusFilter && trackingStatusFilter !== "ALL") {
      if (trackingStatusFilter === "NONE") {
        conditions.push(
          or(
            isNull(rmaRecords.trackingStatus),
            eq(rmaRecords.trackingStatus, "UNKNOWN"),
            eq(rmaRecords.trackingStatus, "")
          )!
        );
      } else {
        conditions.push(eq(rmaRecords.trackingStatus, trackingStatusFilter));
      }
    }

    if (decisionFilter && decisionFilter !== "ALL") {
      const hasApprovedChannel = (channel: "RELIST" | "RETURN_TO_VENDOR" | "RESTOCK" | "REPAIR" | "SCRAP" | "HOLD") =>
        inArray(
          rmaRecords.id,
          db
            .select({ rmaId: dispositionApprovals.rmaId })
            .from(dispositionApprovals)
            .innerJoin(dispositionItems, eq(dispositionItems.dispositionApprovalId, dispositionApprovals.id))
            .where(
              and(
                eq(dispositionApprovals.status, "APPROVED"),
                eq(dispositionItems.dispositionChannel, channel)
              )
            )
        );

      if (decisionFilter === "UNDECIDED") {
        conditions.push(
          and(
            eq(rmaRecords.intakePath, "WAREHOUSE"),
            notInArray(
              rmaRecords.id,
              db
                .select({ rmaId: dispositionApprovals.rmaId })
                .from(dispositionApprovals)
                .where(eq(dispositionApprovals.status, "APPROVED"))
            )
          )!
        );
      } else if (decisionFilter === "RETURN_TO_VENDOR") {
        conditions.push(
          or(
            hasApprovedChannel("RETURN_TO_VENDOR"),
            eq(rmaRecords.intakePath, "SUPPLIER")
          )!
        );
      } else if (decisionFilter === "SCRAP") {
        conditions.push(
          or(
            hasApprovedChannel("SCRAP"),
            eq(rmaRecords.intakePath, "DISPOSED")
          )!
        );
      } else {
        conditions.push(hasApprovedChannel(decisionFilter));
      }
    }

    if (query) {
      const searchFilter = or(
        ilike(rmaRecords.rmaNumber, `%${query}%`),
        ilike(rmaRecords.returnRequestId, `%${query}%`),
        ilike(rmaRecords.orderId, `%${query}%`),
        ilike(rmaRecords.trackingNumber, `%${query}%`),
        ilike(rmaRecords.buyerUsername, `%${query}%`),
        ilike(rmaRecords.buyerName, `%${query}%`),
        ilike(rmaRecords.supplierName, `%${query}%`),
        inArray(
          rmaRecords.id,
          db
            .select({ rmaId: rmaLineItems.rmaId })
            .from(rmaLineItems)
            .where(
              or(
                ilike(rmaLineItems.sku, `%${query}%`),
                ilike(rmaLineItems.itemId, `%${query}%`),
                ilike(rmaLineItems.title, `%${query}%`)
              )
            )
        ),
        inArray(
          rmaRecords.id,
          db
            .select({ rmaId: dispositionApprovals.rmaId })
            .from(dispositionApprovals)
            .innerJoin(dispositionItems, eq(dispositionItems.dispositionApprovalId, dispositionApprovals.id))
            .where(
              or(
                ilike(dispositionItems.relistNewItemId, `%${query}%`),
                ilike(dispositionItems.vendorRmaNumber, `%${query}%`)
              )
            )
        )
      );
      if (searchFilter) conditions.push(searchFilter);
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
          dispositionApprovals: {
            with: {
              items: {
                with: {
                  relistEbayAccount: true,
                  vendor: true,
                },
              },
            },
          },
        },
      }),
    ]);

    const total = Number(countResult[0]?.count || 0);

    const labelIds = rows
      .map((r) => r.labelAttachmentId)
      .filter((id): id is string => Boolean(id));

    let labelAttachmentMap: Record<string, any> = {};
    if (labelIds.length > 0) {
      const atts = await db.query.attachments.findMany({
        where: inArray(attachments.id, labelIds),
      });
      labelAttachmentMap = Object.fromEntries(
        atts.map((a) => [
          a.id,
          {
            id: a.id,
            fileName: a.fileName,
            mimeType: a.mimeType,
            fileSizeBytes: a.fileSizeBytes,
            category: a.category,
            viewUrl: `/api/storage/attachment/${a.id}`,
          },
        ])
      );
    }

    const listingMarkingRecords = await loadListingMarkingRecordsForRmas(rows);

    const data = rows.map((r) => ({
      ...r,
      labelAttachment: r.labelAttachmentId ? labelAttachmentMap[r.labelAttachmentId] || null : null,
      decisionSummary: summarizeRmaDecision({ ...r, listings: listingMarkingRecords }),
    }));

    return NextResponse.json({
      success: true,
      data,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error: any) {
    console.error("[GET /api/rma] Error:", error);
    const statusCode = error.statusCode || 500;
    return NextResponse.json(
      {
        error:
          statusCode >= 500
            ? "Couldn't load the returns. Try again."
            : error.message || "Couldn't load the returns. Try again.",
      },
      { status: statusCode }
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
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    const session = await validateAndTouchSession(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    assertPermission(session, PERMISSIONS.RMA_CREATE);

    const body = await req.json().catch(() => undefined);
    const parseResult = createRmaSchema.safeParse(body);
    if (!parseResult.success) {
      return NextResponse.json(
        { error: parseResult.error.issues[0]?.message || "Check the form and try again.", details: parseResult.error.flatten() },
        { status: 400 }
      );
    }

    const data = parseResult.data;
    if (data.intakePath !== "DISPOSED") {
      try {
        data.trackingNumber = validateCarrierTrackingNumber(data.trackingNumber, data.carrier);
      } catch (err) {
        return NextResponse.json(
          { error: err instanceof TrackingError ? err.message : "Enter a valid tracking number." },
          { status: 400 }
        );
      }
    }
    assertEbayAccountAccess(session, data.ebayAccountId, "create returns");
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
      intakePath: data.intakePath,
      supplierName: data.supplierName,
      supplierDecision: data.supplierDecision,
      pathNotes: data.pathNotes,
      allowDuplicateTracking: data.overrideDuplicateTracking,
      duplicateResolutionNotes: data.duplicateResolutionNotes,
      lineItems: data.lineItems.map((li) => ({
        lineNumber: li.lineNumber,
        sku: li.sku ?? undefined,
        itemId: li.itemId ?? undefined,
        inventoryProductId: li.inventoryProductId ?? null,
        title: li.title,
        // Price is snapshotted from the account-specific listing chosen in the form.
        itemPriceCents: li.itemPriceCents,
        expectedQuantity: li.expectedQuantity,
        lineNotes: li.lineNotes,
      })),
    };

    const result = await db.transaction(async (tx) => {
      const created = await createRma(createInput, session, tx);

      // Register the presigned label attachment in the same transaction so a
      // failure can't leave a committed return without its label (or vice versa).
      if (data.labelAttachment) {
        const [att] = await tx
          .insert(attachments)
          .values({
            entityType: "RMA_RECORD",
            entityId: created.rma.id,
            fileName: data.labelAttachment.fileName,
            fileKey: data.labelAttachment.fileKey,
            mimeType: data.labelAttachment.mimeType,
            fileSizeBytes: data.labelAttachment.fileSizeBytes,
            category: "RETURN_LABEL",
            uploadedBy: session.userId,
          })
          .returning();

        if (att) {
          await tx
            .update(rmaRecords)
            .set({ labelAttachmentId: att.id })
            .where(eq(rmaRecords.id, created.rma.id));
        }
      }

      return created;
    });

    if (result.rma.trackingNumber) {
      await refreshRmaTracking(result.rma.id, session.userId).catch(() => {});
    }
    const currentRma = await db.query.rmaRecords.findFirst({
      where: eq(rmaRecords.id, result.rma.id),
    });

    return NextResponse.json(
      {
        success: true,
        data: {
          ...(currentRma ?? result.rma),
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
      { error: error.message || "Couldn't create this return. Check the details and try again." },
      { status: error.statusCode || 500 }
    );
  }
}
