/**
 * RMA Lifecycle Status Transition API Route
 * POST /api/rma/[id]/status
 */

import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { assertRmaReadAccess } from "@/lib/rbac/scoping";
import { assertPermission, ForbiddenError } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { db } from "@/lib/db";
import { rmaRecords } from "@/lib/db/schema";
import {
  transitionRmaStatus,
  InvalidRmaTransitionError,
} from "@/lib/rma/lifecycle";
import { RmaValidationError, type RmaStatus } from "@/lib/rma/intake";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { RMA_STATUSES } from "@/lib/rma/states";

const transitionSchema = z.object({
  toStatus: z.enum(RMA_STATUSES),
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
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    const session = await validateAndTouchSession(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    const rma = await db.query.rmaRecords.findFirst({
      where: eq(rmaRecords.id, id),
    });

    if (!rma) {
      return NextResponse.json({ error: "Couldn't find this return. Reload the page and try again." }, { status: 404 });
    }

    assertRmaReadAccess(session, rma.ebayAccountId, "change this return's status");

    const body = await req.json().catch(() => undefined);
    const parseResult = transitionSchema.safeParse(body);
    if (!parseResult.success) {
      return NextResponse.json(
        { error: "Check the form and try again.", details: parseResult.error.flatten() },
        { status: 400 }
      );
    }

    const { toStatus, reason, notes } = parseResult.data;

    if (toStatus === "DELIVERED_AWAITING_PHYSICAL_RECEIPT") {
      return NextResponse.json(
        {
          error: "Carrier tracking advances this return to check-in automatically.",
          code: "CARRIER_TRACKING_REQUIRED",
        },
        { status: 409 }
      );
    }

    assertPermission(
      session,
      toStatus === "ACCEPTED" ? PERMISSIONS.RMA_ACCEPT : PERMISSIONS.RMA_TRANSITION
    );

    // Receiving and inspection workflow states are advanced only by their
    // dedicated operations, so a generic status request cannot bypass them.
    if (toStatus === "RECEIVED") {
      return NextResponse.json(
        {
          error: "Check in this return before moving it forward.",
          code: "PHYSICAL_RECEIPT_REQUIRED",
        },
        { status: 400 }
      );
    }
    if (toStatus === "INSPECTION_IN_PROGRESS") {
      return NextResponse.json(
        {
          error: "Finish check-in before checking the items.",
          code: "RECEIVING_CLOSURE_REQUIRED",
        },
        { status: 400 }
      );
    }
    if (toStatus === "REQUIRE_NEW_CHECKIN_IMAGES") {
      return NextResponse.json(
        {
          error: "Use Request new images to return check-in photos to the warehouse.",
          code: "CHECKIN_IMAGE_REQUEST_REQUIRED",
        },
        { status: 400 }
      );
    }
    if (toStatus === "AWAITING_DISPOSITION_APPROVAL") {
      return NextResponse.json(
        {
          error: "Check the items before asking for approval on the processing decision.",
          code: "INSPECTION_SUBMISSION_REQUIRED",
        },
        { status: 400 }
      );
    }
    if (toStatus === "APPROVED_FOR_PROCESSING") {
      return NextResponse.json(
        {
          error: "Get approval for the processing decision before moving this return forward.",
          code: "DISPOSITION_APPROVAL_REQUIRED",
        },
        { status: 400 }
      );
    }
    if (toStatus === "PROCESSING") {
      return NextResponse.json(
        {
          error: "Approve and finish processing before moving this return forward.",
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
      { error: error.message || "Couldn't update this return's status. Try again." },
      { status: error.statusCode || 500 }
    );
  }
}
