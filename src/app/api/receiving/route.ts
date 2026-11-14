/**
 * Warehouse Physical Receiving API Route
 * GET /api/receiving: Queue of inbound packages awaiting receiving
 * POST /api/receiving: Explicit physical receipt confirmation & quarantine placement
 */

import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { validateAndTouchSession } from "@/lib/auth/session-guard";
import { assertPermission, ForbiddenError } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { SoDViolationError } from "@/lib/rbac/sod";
import { db } from "@/lib/db";
import {
  rmaRecords,
  attachments,
} from "@/lib/db/schema";
import {
  confirmPhysicalReceiving,
  PhysicalReceivingError,
  InvalidRmaStateForReceivingError,
  InvalidReceivingLocationError,
  LineItemNotFoundError,
  InvalidReceivedQuantityError,
  SerializedIntakeMismatchError,
  DuplicateSerialIntakeError,
  type PackageCondition,
  type Carrier,
} from "@/lib/receiving/session";
import { inArray, desc } from "drizzle-orm";
import { z } from "zod";

const receivingConfirmationSchema = z.object({
  rmaId: z.string().uuid(),
  receivingLocationId: z.string().uuid(),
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
              serialNumber: z.string().optional(),
              imei1: z.string().optional(),
              imei2: z.string().optional(),
              notes: z.string().optional(),
            })
          )
          .optional(),
      })
    )
    .min(1, "Receiving session must verify at least one line item"),
});

// GET /api/receiving: Workstation queue of incoming packages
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

    assertPermission(session, PERMISSIONS.RECEIVING_VIEW);

    // Queue of RMAs physically arriving or awaiting dock intake
    const receivableStatuses = [
      "DELIVERED_AWAITING_PHYSICAL_RECEIPT",
      "IN_TRANSIT",
      "AWAITING_SHIPMENT",
      "ACCEPTED",
    ] as const;

    const incomingRmas = await db.query.rmaRecords.findMany({
      where: inArray(rmaRecords.status, receivableStatuses as any),
      orderBy: [desc(rmaRecords.updatedAt)],
      with: {
        ebayAccount: true,
        lineItems: true,
      },
    });

    return NextResponse.json({ success: true, data: incomingRmas });
  } catch (error: any) {
    console.error("[GET /api/receiving] Error:", error);
    return NextResponse.json(
      { error: error.message || "Failed to query receiving queue" },
      { status: error.statusCode || 500 }
    );
  }
}

// POST /api/receiving: Confirm physical receipt and move stock into QUARANTINE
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

    assertPermission(session, PERMISSIONS.RECEIVING_CONFIRM);

    const body = await req.json();
    const parseResult = receivingConfirmationSchema.safeParse(body);
    if (!parseResult.success) {
      return NextResponse.json(
        { error: "Validation failed", details: parseResult.error.flatten() },
        { status: 400 }
      );
    }

    const data = parseResult.data;

    // Execute core physical receiving engine
    const result = await confirmPhysicalReceiving({
      rmaId: data.rmaId,
      actor: session,
      packageCount: data.packageCount,
      packageCondition: data.packageCondition as PackageCondition,
      carrier: (data.carrier as Carrier) ?? undefined,
      deliveryTrackingNumber: data.deliveryTrackingNumber ?? undefined,
      receivingLocationId: data.receivingLocationId,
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
    });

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
      { error: error.message || "Failed to confirm physical receiving" },
      { status: error.statusCode || 500 }
    );
  }
}
