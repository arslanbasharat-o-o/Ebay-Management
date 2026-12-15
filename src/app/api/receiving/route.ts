/**
 * Warehouse Physical Receiving API Route
 * GET /api/receiving: Queue of inbound packages awaiting receiving
 * POST /api/receiving: Explicit physical receipt confirmation & quarantine placement
 */

import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { assertPermission, ForbiddenError } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { SoDViolationError } from "@/lib/rbac/sod";
import { db } from "@/lib/db";
import {
  physicalReceivingSessions,
  rmaRecords,
} from "@/lib/db/schema";
import { isLocationScopedOperationalUser } from "@/lib/rbac/scoping";
import {
  confirmPhysicalReceiving,
  closePhysicalReceiving,
  PhysicalReceivingError,
  InvalidRmaStateForReceivingError,
  InvalidReceivingLocationError,
  LineItemNotFoundError,
  InvalidReceivedQuantityError,
  SerializedIntakeMismatchError,
  DuplicateSerialIntakeError,
  type PackageCondition,
  type Carrier,
  getLegacyReceivingRecoveryStatus,
} from "@/lib/receiving/session";
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import { verifyUploadedObject } from "@/lib/storage/s3";
import { getDefaultLocationId } from "@/lib/warehouse/default-location";
import { z } from "zod";
import {
  CHECKIN_REUPLOAD_RMA_STATUS,
  DELIVERED_AWAITING_RECEIPT_STATUS,
  isDeliveredForReceivingQueue,
  isReceivingClosureEvent,
  PHYSICAL_RECEIPT_SOURCE_STATUSES,
  RECEIVING_CLOSED_RMA_STATUSES,
  RECEIVING_QUEUE_STATUSES,
} from "@/lib/receiving/states";

const receivingConfirmationSchema = z.object({
  rmaId: z.string().uuid(),
  receivingLocationId: z.string().uuid().optional(),
  finishReceiving: z.boolean().optional(),
  closureReason: z.string().max(1000).optional(),
  packageCount: z.number().int().positive(),
  packageCondition: z.enum([
    "INTACT",
    "DAMAGED",
    "TORN",
    "OPENED_TAPED",
    "WATER_DAMAGE",
    "OTHER",
  ]),
  carrier: z.enum(["USPS", "UPS", "FEDEX", "DHL", "OTHER"]).optional().nullable(),
  deliveryTrackingNumber: z.string().max(100).optional().nullable(),
  receivingNotes: z.string().optional().nullable(),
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
  items: z
    .array(
      z.object({
        rmaLineItemId: z.string().uuid(),
        quantityReceived: z.number().int().min(0),
        discrepancyType: z
          .enum(["NONE", "SHORT", "OVER", "WRONG_ITEM", "DAMAGED_IN_TRANSIT"])
          .optional(),
        discrepancyReason: z.string().optional().nullable(),
        conditionNotes: z.string().optional().nullable(),
        serializedUnits: z
          .array(
            z.object({
              serialNumber: z.string().trim().min(1).max(255),
              notes: z.string().optional(),
            })
          )
          .default([]),
      })
    )
    .min(1, "Confirm at least one product line."),
});

// GET /api/receiving: Workstation queue of incoming packages
export async function GET(req: NextRequest) {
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

    assertPermission(session, PERMISSIONS.RECEIVING_VIEW);

    // Queue delivered returns ready for check-in, open receipts, and closed receipts ready for item checks.
    const readyForCheckinFilter = or(
      eq(rmaRecords.status, DELIVERED_AWAITING_RECEIPT_STATUS),
      and(
        inArray(rmaRecords.status, PHYSICAL_RECEIPT_SOURCE_STATUSES as any),
        eq(rmaRecords.trackingStatus, "DELIVERED")
      )
    )!;
    let receivingStatusFilter = or(
      inArray(rmaRecords.status, RECEIVING_QUEUE_STATUSES as any),
      readyForCheckinFilter
    )!;

    if (isLocationScopedOperationalUser(session)) {
      const assignedLocationIds = session.assignedLocationIds ?? [];
      if (assignedLocationIds.length === 0) {
        receivingStatusFilter = sql`1 = 0`;
      } else {
        const assignedReceivingRmaIds = db
          .select({ rmaId: physicalReceivingSessions.rmaId })
          .from(physicalReceivingSessions)
          .where(
            inArray(
              physicalReceivingSessions.receivingLocationId,
              assignedLocationIds
            )
          );

        receivingStatusFilter = or(
          readyForCheckinFilter,
          and(
            inArray(
              rmaRecords.status,
              [...RECEIVING_CLOSED_RMA_STATUSES, CHECKIN_REUPLOAD_RMA_STATUS] as any
            ),
            inArray(rmaRecords.id, assignedReceivingRmaIds)
          )
        )!;
      }
    }

    const incomingRmas = await db.query.rmaRecords.findMany({
      where: and(
        eq(rmaRecords.isArchived, false),
        receivingStatusFilter,
        or(eq(rmaRecords.intakePath, "WAREHOUSE"), sql`${rmaRecords.intakePath} IS NULL`)
      ),
      orderBy: [desc(rmaRecords.updatedAt)],
      with: {
        ebayAccount: true,
        lineItems: true,
        statusHistory: true,
      },
    });
    const receivingQueueEntries = await Promise.all(incomingRmas.map(async (rma) => {
      const receivingClosed = rma.statusHistory.some(isReceivingClosureEvent);
      const needsNewCheckinImages = rma.status === CHECKIN_REUPLOAD_RMA_STATUS;
      const openReceipt =
        isDeliveredForReceivingQueue(rma) ||
        (rma.status === "RECEIVED" && !receivingClosed);
      const closedAndReady = rma.status === "INSPECTION_IN_PROGRESS" && receivingClosed;
      const legacyRecovery =
        rma.status === "INSPECTION_IN_PROGRESS" && !receivingClosed
          ? await getLegacyReceivingRecoveryStatus(rma.id)
          : undefined;
      return openReceipt || closedAndReady || legacyRecovery || needsNewCheckinImages
        ? { ...rma, receivingClosed, legacyRecovery, needsNewCheckinImages }
        : null;
    }));
    const receivingQueue = receivingQueueEntries.filter((entry) => entry !== null);

    return NextResponse.json({ success: true, data: receivingQueue });
  } catch (error: any) {
    console.error("[GET /api/receiving] Error:", error);
    return NextResponse.json(
      { error: error.message || "Couldn't load the check-in list. Try again." },
      { status: error.statusCode || 500 }
    );
  }
}

// POST /api/receiving: Confirm physical receipt and move stock into QUARANTINE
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

    assertPermission(session, PERMISSIONS.RECEIVING_CONFIRM);

    const body = await req.json().catch(() => undefined);
    const parseResult = receivingConfirmationSchema.safeParse(body);
    if (!parseResult.success) {
      return NextResponse.json(
        { error: "Check the form and try again.", details: parseResult.error.flatten() },
        { status: 400 }
      );
    }

    const data = parseResult.data;

    if (data.photoAttachments?.length) {
      const validUploads = await Promise.all(
        data.photoAttachments.map((photo) =>
          verifyUploadedObject({
            bucketType: "photos",
            category: "RECEIVING_PHOTO",
            fileKey: photo.fileKey,
            uploaderId: session.userId,
            entityType: "RECEIVING_SESSION",
            fileName: photo.fileName,
            mimeType: photo.mimeType,
            fileSizeBytes: photo.fileSizeBytes,
          })
        )
      );
      if (validUploads.some((valid) => !valid)) {
        return NextResponse.json(
          { error: "Add all required package photos before you finish check-in." },
          { status: 400 }
        );
      }
    }

    // Execute core physical receiving engine
    const receivingParams = {
      rmaId: data.rmaId,
      actor: session,
      packageCount: data.packageCount,
      packageCondition: data.packageCondition as PackageCondition,
      carrier: (data.carrier as Carrier) ?? undefined,
      deliveryTrackingNumber: data.deliveryTrackingNumber ?? undefined,
      receivingLocationId:
        data.receivingLocationId ?? (await getDefaultLocationId("RECEIVING")),
      receivingNotes: data.receivingNotes ?? undefined,
      photoAttachments: data.photoAttachments ? data.photoAttachments.map(p => ({
        fileName: p.fileName,
        fileKey: p.fileKey,
        mimeType: p.mimeType,
        fileSizeBytes: p.fileSizeBytes,
      })) : undefined,
      items: data.items.map((item) => ({
        rmaLineItemId: item.rmaLineItemId,
        quantityReceived: item.quantityReceived,
        discrepancyType: item.discrepancyType,
        discrepancyReason: item.discrepancyReason ?? undefined,
        conditionNotes: item.conditionNotes ?? undefined,
        serializedUnits: item.serializedUnits,
      })),
    };
    const result = data.finishReceiving
      ? await db.transaction(async (tx) => {
          const receipt = await confirmPhysicalReceiving(receivingParams, tx);
          const closed = await closePhysicalReceiving({ rmaId: data.rmaId, actor: session, reason: data.closureReason }, tx);
          return { ...receipt, newStatus: closed.status };
        })
      : await confirmPhysicalReceiving(receivingParams);

    return NextResponse.json({ success: true, data: result }, { status: 201 });
  } catch (error: any) {
    console.error("[POST /api/receiving] Error:", error);

    if (error instanceof SoDViolationError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: 409 }
      );
    }

    if (error instanceof ForbiddenError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: 403 }
      );
    }

    if (
      error instanceof InvalidRmaStateForReceivingError ||
      error instanceof InvalidReceivingLocationError ||
      error instanceof SerializedIntakeMismatchError
    ) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: 422 }
      );
    }

    if (error instanceof DuplicateSerialIntakeError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: 409 }
      );
    }

    if (error instanceof LineItemNotFoundError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: 404 }
      );
    }

    if (error instanceof InvalidReceivedQuantityError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: 400 }
      );
    }

    if (error instanceof PhysicalReceivingError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.statusCode }
      );
    }

    return NextResponse.json(
      { error: error.message || "Couldn't finish check-in. Check the details and try again." },
      { status: error.statusCode || 500 }
    );
  }
}
