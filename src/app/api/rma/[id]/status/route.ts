/**
 * RMA Lifecycle Status Transition API Route
 * POST /api/rma/[id]/status
 */

import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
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
const rmaIdSchema = z.string().uuid();

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    if (!rmaIdSchema.safeParse(id).success) {
      return NextResponse.json({ error: "This return link doesn't look right. Check the link and try again." }, { status: 400 });
    }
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

    assertPermission(session, PERMISSIONS.RMA_TRANSITION);

    const rma = await db.query.rmaRecords.findFirst({
      where: eq(rmaRecords.id, id),
    });

    if (!rma) {
      return NextResponse.json({ error: "We couldn't find this return. Refresh the page and try again." }, { status: 404 });
    }

    assertAccountAccess(session, rma.ebayAccountId);

    const body = await req.json().catch(() => undefined);
    const parseResult = transitionSchema.safeParse(body);
    if (!parseResult.success) {
      return NextResponse.json(
        { error: "Check the form and try again.", details: parseResult.error.flatten() },
        { status: 400 }
      );
    }

    const { toStatus, reason, notes } = parseResult.data;

    // Receiving and inspection workflow states are advanced only by their
    // dedicated operations, so a generic status request cannot bypass them.
    if (toStatus === "RECEIVED") {
      return NextResponse.json(
        {
          error: "Confirm physical receipt from the receiving screen.",
          code: "PHYSICAL_RECEIPT_REQUIRED",
        },
        { status: 400 }
      );
    }
    if (toStatus === "INSPECTION_IN_PROGRESS") {
      return NextResponse.json(
        {
          error: "Close receiving before starting the inspection.",
          code: "RECEIVING_CLOSURE_REQUIRED",
        },
        { status: 400 }
      );
    }
    if (toStatus === "AWAITING_DISPOSITION_APPROVAL") {
      return NextResponse.json(
        {
          error: "Complete an inspection before moving this return to disposition approval.",
          code: "INSPECTION_SUBMISSION_REQUIRED",
        },
        { status: 400 }
      );
    }
    if (toStatus === "APPROVED_FOR_PROCESSING") {
      return NextResponse.json(
        {
          error: "Approve the disposition proposal before moving this return to processing.",
          code: "DISPOSITION_APPROVAL_REQUIRED",
        },
        { status: 400 }
      );
    }
    if (toStatus === "PROCESSING") {
      return NextResponse.json(
        {
          error: "Approve and complete the disposition before moving this return to processing.",
          code: "INVENTORY_EXECUTION_REQUIRED",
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
      { error: error.message || "We couldn't update this return's status. Please try again." },
      { status: error.statusCode || 500 }
    );
  }
}
