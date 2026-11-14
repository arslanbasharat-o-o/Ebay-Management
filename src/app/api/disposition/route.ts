/**
 * Split Disposition API Route
 * POST /api/disposition: Propose split disposition allocations across 6 channels
 */

import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { validateAndTouchSession } from "@/lib/auth/session-guard";
import { assertPermission, assertRole, ForbiddenError } from "@/lib/rbac/permissions";
import { DISPOSITION_PROPOSER_ROLES, PERMISSIONS } from "@/lib/rbac/roles";
import {
  createDispositionProposal,
  DispositionError,
  ConservationOfQuantityViolationError,
  InvalidRmaStateForDispositionError,
  type DispositionItemInput,
} from "@/lib/disposition/engine";
import { z } from "zod";

const splitDispositionSchema = z.object({
  rmaId: z.string().uuid(),
  notes: z.string().optional().nullable(),
  items: z
    .array(
      z.object({
        rmaLineItemId: z.string().uuid(),
        channel: z
          .enum([
            "RESTOCK",
            "RELIST",
            "RETURN_TO_VENDOR",
            "VENDOR_RETURN",
            "REPAIR",
            "SCRAP",
            "HOLD",
          ])
          .optional(),
        dispositionChannel: z
          .enum([
            "RESTOCK",
            "RELIST",
            "RETURN_TO_VENDOR",
            "VENDOR_RETURN",
            "REPAIR",
            "SCRAP",
            "HOLD",
          ])
          .optional(),
        quantity: z.number().int().positive(),
        targetLocationId: z.string().uuid(),
        sourceLocationId: z.string().uuid().optional().nullable(),
        conditionGrade: z
          .enum(["GRADE_A", "GRADE_B", "GRADE_C", "DEFECTIVE", "UNTESTED"])
          .optional()
          .nullable(),
        serializedUnitIds: z.array(z.string().uuid()).optional(),
        relistEbayAccountId: z.string().uuid().optional().nullable(),
        relistNewItemId: z.string().optional().nullable(),
        vendorId: z.string().uuid().optional().nullable(),
        vendorRmaNumber: z.string().optional().nullable(),
        vendorTrackingNumber: z.string().optional().nullable(),
        repairWorkOrderId: z.string().optional().nullable(),
        repairTechnicianId: z.string().optional().nullable(),
        scrapReason: z.string().optional().nullable(),
        holdReason: z.string().optional().nullable(),
        notes: z.string().optional().nullable(),
      })
    )
    .min(1, "At least one disposition item must be defined"),
});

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

    assertPermission(session, PERMISSIONS.DISPOSITION_VIEW);
    assertRole(session, DISPOSITION_PROPOSER_ROLES);

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json(
        { error: "Invalid JSON request body" },
        { status: 400 }
      );
    }

    const parsed = splitDispositionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Validation failed", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const data = parsed.data;

    // Normalize items: channel from channel or dispositionChannel
    const normalizedItems: DispositionItemInput[] = data.items.map((item) => {
      const channel = (item.channel || item.dispositionChannel) as any;
      if (!channel) {
        throw new DispositionError("Each disposition item must specify a channel", 400);
      }
      return {
        rmaLineItemId: item.rmaLineItemId,
        channel,
        quantity: item.quantity,
        targetLocationId: item.targetLocationId,
        sourceLocationId: item.sourceLocationId ?? undefined,
        conditionGrade: item.conditionGrade ?? undefined,
        serializedUnitIds: item.serializedUnitIds,
        relistEbayAccountId: item.relistEbayAccountId ?? undefined,
        relistNewItemId: item.relistNewItemId ?? undefined,
        vendorId: item.vendorId ?? undefined,
        vendorRmaNumber: item.vendorRmaNumber ?? undefined,
        vendorTrackingNumber: item.vendorTrackingNumber ?? undefined,
        repairWorkOrderId: item.repairWorkOrderId ?? undefined,
        repairTechnicianId: item.repairTechnicianId ?? undefined,
        scrapReason: item.scrapReason ?? undefined,
        holdReason: item.holdReason ?? undefined,
        notes: item.notes ?? undefined,
      };
    });

    const result = await createDispositionProposal({
      rmaId: data.rmaId,
      requester: session,
      items: normalizedItems,
      notes: data.notes ?? undefined,
    });

    return NextResponse.json({ success: true, data: result }, { status: 201 });
  } catch (error: any) {
    console.error("[POST /api/disposition] Error:", error);

    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }

    if (
      error instanceof ConservationOfQuantityViolationError ||
      error instanceof InvalidRmaStateForDispositionError
    ) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: 422 }
      );
    }

    if (error instanceof DispositionError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.statusCode || 400 }
      );
    }

    return NextResponse.json(
      { error: error.message || "Failed to submit disposition proposal" },
      { status: 500 }
    );
  }
}
