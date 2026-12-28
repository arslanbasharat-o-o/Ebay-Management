import { type NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { rmaRecords } from "@/lib/db/schema";
import { assertRmaReadAccess } from "@/lib/rbac/scoping";
import { assertPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { transitionRmaStatus, InvalidRmaTransitionError } from "@/lib/rma/lifecycle";
import { RmaValidationError, RmaNotFoundError } from "@/lib/rma/intake";
import { reportingError, reportingJson, ReportingApiError } from "@/lib/reporting/access";
import { requireAgentActionAccess } from "@/lib/reporting/action-access";
import { agentTargetStatus, isAllowedAgentTransition, signActionIntent, verifyActionIntent } from "@/lib/reporting/action-intent";

export const dynamic = "force-dynamic";

const bodySchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("propose"), rmaId: z.string().uuid(), toStatus: agentTargetStatus, reason: z.string().trim().min(1).max(255) }),
  z.object({ mode: z.literal("confirm"), confirmationToken: z.string().min(1).max(2048) }),
]);

export async function POST(request: NextRequest) {
  try {
    const { user, secret } = await requireAgentActionAccess(request);
    const body = bodySchema.safeParse(await request.json().catch(() => null));
    if (!body.success) throw new ReportingApiError(400, "Invalid action request.");
    const intent = body.data.mode === "confirm"
      ? verifyActionIntent(body.data.confirmationToken, secret)
      : null;
    if (body.data.mode === "confirm" && (!intent || intent.userId !== user.userId)) {
      throw new ReportingApiError(400, "The action proposal is invalid or expired.");
    }
    const input = body.data.mode === "propose" ? body.data : intent!;
    const [rma] = await db.select().from(rmaRecords).where(eq(rmaRecords.id, input.rmaId)).limit(1);
    if (!rma) throw new RmaNotFoundError(input.rmaId);
    assertRmaReadAccess(user, rma.ebayAccountId, "change this return's status");
    assertPermission(user, input.toStatus === "ACCEPTED" ? PERMISSIONS.RMA_ACCEPT : PERMISSIONS.RMA_TRANSITION);
    if (!isAllowedAgentTransition(rma.status, input.toStatus) || (intent && rma.status !== intent.fromStatus)) {
      throw new ReportingApiError(409, "This return cannot make the requested transition.");
    }
    if (body.data.mode === "propose") {
      const expiresAt = Date.now() + 5 * 60_000;
      const confirmationToken = signActionIntent({
        userId: user.userId, rmaId: rma.id, fromStatus: rma.status as "DRAFT" | "ACCEPTED",
        toStatus: input.toStatus, reason: input.reason, expiresAt,
      }, secret);
      return reportingJson({ action: "return_status", rmaId: rma.id, fromStatus: rma.status,
        toStatus: input.toStatus, reason: input.reason, expiresAt, confirmationToken });
    }
    const updated = await transitionRmaStatus({
      rmaId: rma.id, toStatus: input.toStatus, actorId: user.userId,
      actorUser: user, reason: input.reason, expectedStatus: intent!.fromStatus,
      metadata: { source: "agent_action" },
    });
    return reportingJson({ success: true, rmaId: updated.id, status: updated.status });
  } catch (error) {
    if (error instanceof RmaNotFoundError) return reportingJson({ error: error.message }, 404);
    if (error instanceof RmaValidationError) return reportingJson({ error: error.message }, 400);
    if (error instanceof InvalidRmaTransitionError) return reportingJson({ error: error.message }, 409);
    return reportingError(error);
  }
}
