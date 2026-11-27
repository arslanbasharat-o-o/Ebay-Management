/**
 * Supplier Refund Item API Route
 * GET /api/refunds/[id] - Get details
 * PATCH /api/refunds/[id] - Update decision, refund payment, and sync to RMA
 */

import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { assertPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { db } from "@/lib/db";
import { supplierRefunds, rmaRecords, rmaStatusHistory } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { buildRefundReadScopeFilter } from "@/lib/refunds/scoping";

const updateRefundSchema = z.object({
  status: z.enum(["PENDING", "APPROVED_FULL", "APPROVED_PARTIAL", "REPLACEMENT", "REJECTED"]).optional(),
  actualRefundCents: z.number().int().min(0).optional().nullable(),
  deductionCents: z.number().int().min(0).optional().nullable(),
  deductionReason: z.string().trim().max(500).optional().nullable(),
  refundReference: z.string().trim().max(100).optional().nullable(),
  vendorRmaNumber: z.string().trim().max(100).optional().nullable(),
  trackingNumber: z.string().trim().max(100).optional().nullable(),
  notes: z.string().trim().max(2000).optional().nullable(),
});

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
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

    const [record] = await db
      .select()
      .from(supplierRefunds)
      .where(and(eq(supplierRefunds.id, id), buildRefundReadScopeFilter(session)))
      .limit(1);

    if (!record) {
      return NextResponse.json({ error: "Supplier refund record not found." }, { status: 404 });
    }

    return NextResponse.json({ success: true, data: record });
  } catch (error: any) {
    console.error("[GET /api/refunds/[id]] Error:", error);
    return NextResponse.json(
      { error: error.message || "Couldn't load supplier refund." },
      { status: error.statusCode || 500 }
    );
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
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

    assertPermission(session, PERMISSIONS.RMA_UPDATE);

    const body = await req.json().catch(() => undefined);
    const parseResult = updateRefundSchema.safeParse(body);
    if (!parseResult.success) {
      return NextResponse.json(
        { error: "Invalid refund data.", details: parseResult.error.flatten() },
        { status: 400 }
      );
    }

    const data = parseResult.data;

    const [existing] = await db
      .select()
      .from(supplierRefunds)
      .where(and(eq(supplierRefunds.id, id), buildRefundReadScopeFilter(session)))
      .limit(1);

    if (!existing) {
      return NextResponse.json({ error: "Supplier refund record not found." }, { status: 404 });
    }

    const now = new Date();
    const isNewDecision = data.status && data.status !== "PENDING" && existing.status === "PENDING";
    const hasReceivedRefund = (data.actualRefundCents ?? 0) > 0 && !(existing.actualRefundCents && existing.actualRefundCents > 0);

    const updatePayload: Record<string, any> = {
      updatedAt: now,
      updatedBy: session.userId,
    };

    if (data.status !== undefined) updatePayload.status = data.status;
    if (data.actualRefundCents !== undefined) updatePayload.actualRefundCents = data.actualRefundCents;
    if (data.deductionCents !== undefined) updatePayload.deductionCents = data.deductionCents;
    if (data.deductionReason !== undefined) updatePayload.deductionReason = data.deductionReason;
    if (data.refundReference !== undefined) updatePayload.refundReference = data.refundReference;
    if (data.vendorRmaNumber !== undefined) updatePayload.vendorRmaNumber = data.vendorRmaNumber;
    if (data.trackingNumber !== undefined) updatePayload.trackingNumber = data.trackingNumber;
    if (data.notes !== undefined) updatePayload.notes = data.notes;

    if (isNewDecision || (data.status && data.status !== "PENDING" && !existing.decisionAt)) {
      updatePayload.decisionAt = now;
    }

    if (hasReceivedRefund || ((data.actualRefundCents ?? 0) > 0 && !existing.refundReceivedAt)) {
      updatePayload.refundReceivedAt = now;
    }

    const result = await db.transaction(async (tx) => {
      const [updated] = await tx
        .update(supplierRefunds)
        .set(updatePayload)
        .where(eq(supplierRefunds.id, id))
        .returning();

      if (!updated) {
        throw new Error("Couldn't update supplier refund.");
      }

      // If linked to an RMA, keep RMA status & notes in sync
      if (updated.rmaId && data.status) {
        const [rma] = await tx
          .select()
          .from(rmaRecords)
          .where(eq(rmaRecords.id, updated.rmaId))
          .limit(1);

        if (rma) {
          let decisionLabel = "";
          const actualStr = updated.actualRefundCents != null ? `$${(updated.actualRefundCents / 100).toFixed(2)}` : "";
          const deductStr = updated.deductionCents ? `$${(updated.deductionCents / 100).toFixed(2)}` : "";

          if (data.status === "APPROVED_FULL") {
            decisionLabel = `Approved (Full: ${actualStr || "full credit"})`;
          } else if (data.status === "APPROVED_PARTIAL") {
            decisionLabel = `Approved (Partial: ${actualStr} received, ${deductStr} deducted: ${updated.deductionReason || "fees"})`;
          } else if (data.status === "REPLACEMENT") {
            decisionLabel = "Replacement part dispatched by supplier";
          } else if (data.status === "REJECTED") {
            decisionLabel = "Rejected by supplier";
          }

          const rmaUpdatePayload: Record<string, any> = {
            updatedAt: now,
          };
          if (decisionLabel) {
            rmaUpdatePayload.supplierDecision = decisionLabel;
          }

          // Transition RMA from AWAITING_SUPPLIER_APPROVAL if resolved
          if (rma.status === "AWAITING_SUPPLIER_APPROVAL") {
            if (data.status === "APPROVED_FULL" || data.status === "APPROVED_PARTIAL" || data.status === "REPLACEMENT") {
              rmaUpdatePayload.status = "COMPLETED";
              await tx.insert(rmaStatusHistory).values({
                rmaId: rma.id,
                oldStatus: rma.status,
                newStatus: "COMPLETED",
                actorId: session.userId,
                reason: `Supplier refund decision: ${decisionLabel}`,
              });
            } else if (data.status === "REJECTED") {
              rmaUpdatePayload.status = "CANCELLED";
              await tx.insert(rmaStatusHistory).values({
                rmaId: rma.id,
                oldStatus: rma.status,
                newStatus: "CANCELLED",
                actorId: session.userId,
                reason: "Supplier rejected return and refund claim",
              });
            }
          }

          await tx.update(rmaRecords).set(rmaUpdatePayload).where(eq(rmaRecords.id, rma.id));
        }
      }

      return updated;
    });

    return NextResponse.json({ success: true, data: result });
  } catch (error: any) {
    console.error("[PATCH /api/refunds/[id]] Error:", error);
    return NextResponse.json(
      { error: error.message || "Couldn't update supplier refund." },
      { status: error.statusCode || 500 }
    );
  }
}
