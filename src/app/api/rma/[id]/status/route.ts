/**
 * RMA Lifecycle Status Transition API Route
 * POST /api/rma/[id]/status
 */

import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { validateAndTouchSession } from "@/lib/auth/session-guard";
import { assertAccountAccess } from "@/lib/rbac/scoping";
import { assertPermission, ForbiddenError } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { db } from "@/lib/db";
import { rmaRecords } from "@/lib/db/schema";
import {
  transitionRmaStatus,
  InvalidRmaTransitionError,
  VALID_RMA_TRANSITIONS,
} from "@/lib/rma/lifecycle";
import { RmaValidationError, type RmaStatus } from "@/lib/rma/intake";
import { eq } from "drizzle-orm";
import { z } from "zod";

const transitionSchema = z.object({
  toStatus: z.enum([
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
  ]),
  reason: z.string().min(1).max(255),
  notes: z.string().optional().nullable(),
});

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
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

    assertPermission(session, PERMISSIONS.RMA_TRANSITION);

    const rma = await db.query.rmaRecords.findFirst({
      where: eq(rmaRecords.id, id),
    });

    if (!rma) {
      return NextResponse.json({ error: "RMA not found" }, { status: 404 });
    }

    assertAccountAccess(session, rma.ebayAccountId);

    const body = await req.json();
    const parseResult = transitionSchema.safeParse(body);
    if (!parseResult.success) {
      return NextResponse.json(
        { error: "Validation failed", details: parseResult.error.flatten() },
        { status: 400 }
      );
    }

    const { toStatus, reason, notes } = parseResult.data;

    // Special Guard: Direct manual transition to RECEIVED requires physical intake confirmation!
    if (toStatus === "RECEIVED") {
      return NextResponse.json(
        {
          error: "Direct status transition to RECEIVED is prohibited. Physical receipt must be confirmed via /api/receiving.",
          code: "PHYSICAL_RECEIPT_REQUIRED",
        },
        { status: 400 }
      );
    }

    const updatedRecord = await transitionRmaStatus({
      rmaId: id,
      toStatus: toStatus as RmaStatus,
      actorId: session.userId,
      reason,
      notes: notes ?? undefined,
      actorUser: session,
    });

    return NextResponse.json({ success: true, data: updatedRecord });
  } catch (error: any) {
    console.error("[POST /api/rma/[id]/status] Error:", error);

    if (error instanceof InvalidRmaTransitionError) {
      return NextResponse.json(
        {
          error: error.message,
          code: error.code,
          currentStatus: error.currentStatus,
          targetStatus: error.targetStatus,
          allowedStatuses: error.allowedStatuses,
        },
        { status: 422 }
      );
    }

    if (error instanceof ForbiddenError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: 403 }
      );
    }

    if (error instanceof RmaValidationError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: 400 }
      );
    }

    return NextResponse.json(
      { error: error.message || "Failed to transition status" },
      { status: error.statusCode || 500 }
    );
  }
}
