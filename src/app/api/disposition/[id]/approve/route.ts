/**
 * Disposition Approval / Rejection API Route
 * POST /api/disposition/[id]/approve: Supervisor approval or rejection of split disposition
 */

import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { validateAndTouchSession } from "@/lib/auth/session-guard";
import { assertPermission, ForbiddenError } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { SoDViolationError } from "@/lib/rbac/sod";
import {
  approveDisposition,
  DispositionError,
  DispositionNotFoundError,
  DispositionAlreadyProcessedError,
} from "@/lib/disposition/engine";
import { z } from "zod";

const approveDispositionSchema = z.object({
  action: z.enum(["APPROVE", "REJECT"]).default("APPROVE"),
  rejectionReason: z.string().optional().nullable(),
  idempotencyKey: z.string().optional(),
}).superRefine((value, context) => {
  if (value.action === "REJECT" && !value.rejectionReason?.trim()) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["rejectionReason"],
      message: "A rejection reason is required.",
    });
  }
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

    assertPermission(session, PERMISSIONS.DISPOSITION_APPROVE);

    const body = await req.json().catch(() => ({}));
    const parsed = approveDispositionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Validation failed", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { action, rejectionReason, idempotencyKey } = parsed.data;

    const result = await approveDisposition({
      dispositionApprovalId: id,
      approver: session,
      rejectionReason: action === "REJECT" ? rejectionReason?.trim() : undefined,
    });

    return NextResponse.json({ success: true, data: result });
  } catch (error: any) {
    console.error("[POST /api/disposition/[id]/approve] Error:", error);

    if (error instanceof SoDViolationError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: 409 }
      );
    }

    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }

    if (error instanceof DispositionNotFoundError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: 404 }
      );
    }

    if (error instanceof DispositionAlreadyProcessedError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: 400 }
      );
    }

    if (error instanceof DispositionError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.statusCode || 400 }
      );
    }

    return NextResponse.json(
      { error: error.message || "Failed to approve disposition" },
      { status: 500 }
    );
  }
}
