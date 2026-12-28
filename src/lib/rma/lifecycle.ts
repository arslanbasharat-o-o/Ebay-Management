/**
 * RMA lifecycle state machine.
 *
 * Enforces the allowed transitions, locks the RMA row while advancing it, and
 * appends status history and audit records. Carrier delivery never confirms
 * physical receipt.
 */

import { eq, sql, and, desc, or, isNull, isNotNull } from "drizzle-orm";
import { db, type DrizzleTransaction } from "@/lib/db";
import {
  dispositionApprovals,
  dispositionItems,
  rmaLineItems,
  rmaRecords,
  rmaStatusHistory,
} from "@/lib/db/schema";
import {
  assertAccountAccess,
  assertRmaReadAccess,
} from "@/lib/rbac/scoping";
import {
  assertPermission,
  hasFullAccessRole,
  hasPermission,
  ForbiddenError,
  type UserSessionContext,
} from "@/lib/rbac/permissions";
import { PERMISSIONS, ROLES, type Permission } from "@/lib/rbac/roles";
import { recordAuditLog } from "@/lib/audit/logger";
import { publishWorkflowNotification } from "@/lib/notifications/service";
import { PHYSICAL_RECEIPT_SOURCE_STATUSES } from "@/lib/receiving/states";
import {
  VALID_RMA_TRANSITIONS,
  canTransitionRmaStatus,
} from "./states";
import {
  type RmaStatus,
  RmaNotFoundError,
  RmaValidationError,
} from "./intake";

export {
  canTransitionRmaStatus,
  getValidNextStatuses,
  isTerminalRmaStatus,
  VALID_RMA_TRANSITIONS,
} from "./states";

for (const sourceStatus of PHYSICAL_RECEIPT_SOURCE_STATUSES) {
  if (!VALID_RMA_TRANSITIONS[sourceStatus].includes("RECEIVED")) {
    throw new Error(`Return status ${sourceStatus} must allow check-in.`);
  }
}

const RMA_STATUS_LABELS: Record<RmaStatus, string> = {
  DRAFT: "draft",
  ACCEPTED: "accepted",
  AWAITING_SHIPMENT: "waiting for shipment",
  IN_TRANSIT: "on the way",
  DELIVERED_AWAITING_PHYSICAL_RECEIPT: "ready to check in",
  RECEIVED: "checked in",
  INSPECTION_IN_PROGRESS: "being checked",
  REQUIRE_NEW_CHECKIN_IMAGES: "require new check-in images",
  AWAITING_DISPOSITION_APPROVAL: "decision needed",
  AWAITING_SUPPLIER_APPROVAL: "waiting for admin approval",
  APPROVED_FOR_PROCESSING: "decision approved",
  PROCESSING: "processing",
  COMPLETED: "completed",
  CANCELLED: "cancelled",
};

function formatRmaStatus(status: RmaStatus): string {
  return RMA_STATUS_LABELS[status];
}

/** The permission required to enter each workflow state. */
export const TRANSITION_PERMISSION_RULES: Partial<Record<RmaStatus, Permission[]>> = {
  ACCEPTED: [PERMISSIONS.RMA_ACCEPT],
  AWAITING_SHIPMENT: [PERMISSIONS.RMA_TRANSITION],
  IN_TRANSIT: [PERMISSIONS.RMA_TRANSITION, PERMISSIONS.RECEIVING_VIEW],
  DELIVERED_AWAITING_PHYSICAL_RECEIPT: [PERMISSIONS.RMA_TRANSITION, PERMISSIONS.RECEIVING_VIEW],
  RECEIVED: [PERMISSIONS.RECEIVING_CONFIRM],
  INSPECTION_IN_PROGRESS: [PERMISSIONS.INSPECTION_EXECUTE],
  REQUIRE_NEW_CHECKIN_IMAGES: [
    PERMISSIONS.DISPOSITION_PROPOSE,
    PERMISSIONS.DISPOSITION_APPROVE,
    PERMISSIONS.RMA_TRANSITION,
  ],
  AWAITING_DISPOSITION_APPROVAL: [PERMISSIONS.DISPOSITION_PROPOSE],
  APPROVED_FOR_PROCESSING: [PERMISSIONS.DISPOSITION_APPROVE],
  PROCESSING: [PERMISSIONS.RMA_PROCESS],
  COMPLETED: [PERMISSIONS.RMA_PROCESS],
  CANCELLED: [PERMISSIONS.RMA_CANCEL],
};

export class InvalidRmaTransitionError extends Error {
  public statusCode = 422;
  public code = "INVALID_RMA_TRANSITION";
  public rmaId: string;
  public currentStatus: RmaStatus;
  public targetStatus: RmaStatus;
  public allowedStatuses: readonly RmaStatus[];

  constructor(
    rmaId: string,
    currentStatus: RmaStatus,
    targetStatus: RmaStatus,
    allowedStatuses: readonly RmaStatus[],
    rmaNumber?: string
  ) {
    const ident = rmaNumber ? `return ${rmaNumber}` : "this return";
    const allowedMsg =
      allowedStatuses.length > 0
        ? `You can move it to: ${allowedStatuses.map(formatRmaStatus).join(", ")}.`
        : `This return is ${formatRmaStatus(currentStatus)} and can't move to another step.`;

    super(
      `You can't move ${ident} from ${formatRmaStatus(currentStatus)} to ${formatRmaStatus(targetStatus)}. ${allowedMsg}`
    );
    this.name = "InvalidRmaTransitionError";
    this.rmaId = rmaId;
    this.currentStatus = currentStatus;
    this.targetStatus = targetStatus;
    this.allowedStatuses = allowedStatuses;
  }
}

/**
 * Asserts that a status transition is valid, throwing InvalidRmaTransitionError if not.
 */
export function assertValidTransition(
  currentStatus: RmaStatus,
  targetStatus: RmaStatus,
  rmaId = "unknown",
  rmaNumber?: string
): void {
  if (!canTransitionRmaStatus(currentStatus, targetStatus)) {
    const allowed = VALID_RMA_TRANSITIONS[currentStatus] ?? [];
    throw new InvalidRmaTransitionError(
      rmaId,
      currentStatus,
      targetStatus,
      allowed,
      rmaNumber
    );
  }
}

/**
 * Validates that actorUser has authority to perform the specified transition.
 */
export function assertTransitionPermissionAuthorization(
  currentStatus: RmaStatus,
  targetStatus: RmaStatus,
  user: UserSessionContext
): void {
  // Supplier returns were already sent to the supplier, so only an admin can
  // approve them (close) or reject them (cancel).
  if (currentStatus === "AWAITING_SUPPLIER_APPROVAL") {
    if (!hasFullAccessRole(user)) {
      throw new ForbiddenError("Only an Admin can approve or reject supplier returns.");
    }
    assertPermission(user, PERMISSIONS.DISPOSITION_APPROVE);
    return;
  }

  if (targetStatus === "DELIVERED_AWAITING_PHYSICAL_RECEIPT") {
    throw new ForbiddenError("Carrier tracking advances this return to check-in automatically.");
  }

  if (
    currentStatus === "REQUIRE_NEW_CHECKIN_IMAGES" &&
    (targetStatus === "RECEIVED" ||
      targetStatus === "INSPECTION_IN_PROGRESS" ||
      targetStatus === "AWAITING_DISPOSITION_APPROVAL")
  ) {
    assertPermission(user, PERMISSIONS.RECEIVING_CONFIRM);
    return;
  }

  const requiredPermissions = TRANSITION_PERMISSION_RULES[targetStatus];
  if (requiredPermissions && !requiredPermissions.some((permission) => hasPermission(user, permission))) {
    throw new ForbiddenError("You don't have permission to move this return to processing.");
  }

  // Cancelling after physical receipt requires its own explicit permission.
  if (
    targetStatus === "CANCELLED" &&
    (currentStatus === "RECEIVED" ||
      currentStatus === "INSPECTION_IN_PROGRESS" ||
      currentStatus === "AWAITING_DISPOSITION_APPROVAL")
  ) {
    assertPermission(user, PERMISSIONS.RMA_CANCEL_AFTER_RECEIPT);
  }
}

export interface TransitionRmaParams {
  rmaId: string;
  toStatus: RmaStatus;
  actorId: string;
  reason: string;
  notes?: string | null;
  metadata?: Record<string, unknown> | null;
  actorUser?: UserSessionContext;
  expectedStatus?: RmaStatus;
}

/**
 * Core transactional status transition logic with SELECT ... FOR UPDATE row-locking.
 */
async function executeTransition(
  tx: DrizzleTransaction,
  params: TransitionRmaParams
): Promise<typeof rmaRecords.$inferSelect> {
  const {
    rmaId,
    toStatus,
    actorId,
    reason,
    notes,
    metadata,
    actorUser,
  } = params;

  if (!reason || reason.trim().length === 0) {
    throw new RmaValidationError("Add a reason before changing this return.");
  }

  // 1. Acquire exclusive row-level lock on the RMA record
  const [rma] = await tx
    .select()
    .from(rmaRecords)
    .where(eq(rmaRecords.id, rmaId))
    .for("update");

  if (!rma) {
    throw new RmaNotFoundError(rmaId);
  }

  const currentStatus = rma.status as RmaStatus;
  if (params.expectedStatus && currentStatus !== params.expectedStatus) {
    throw new RmaValidationError("The return changed. Request a new action proposal.");
  }

  // 2. Validate transition legality
  assertValidTransition(currentStatus, toStatus, rma.id, rma.rmaNumber);

  // 3. Enforce RBAC & Scoping permissions if actorUser context provided
  if (actorUser) {
    // Mirror assertRmaReadAccess: view-all bypasses assignments; account-scoped
    // roles must be assigned; roles without account scoping are unrestricted.
    if (
      !hasPermission(actorUser, PERMISSIONS.RMA_VIEW_ALL_ACCOUNTS) &&
      hasPermission(actorUser, PERMISSIONS.EBAY_ACCOUNT_VIEW)
    ) {
      assertAccountAccess(actorUser, rma.ebayAccountId, "change this return's status");
    }
    assertTransitionPermissionAuthorization(currentStatus, toStatus, actorUser);
  }

  if (toStatus === "APPROVED_FOR_PROCESSING" || toStatus === "PROCESSING") {
    const [latestApproval] = await tx
      .select({ id: dispositionApprovals.id, status: dispositionApprovals.status })
      .from(dispositionApprovals)
      .where(eq(dispositionApprovals.rmaId, rma.id))
      .orderBy(desc(dispositionApprovals.updatedAt), desc(dispositionApprovals.createdAt))
      .limit(1);

    if (!latestApproval || latestApproval.status !== "APPROVED") {
      throw new RmaValidationError(
        "Get approval for the processing decision before moving this return forward."
      );
    }

    if (toStatus === "PROCESSING") {
      const [executedMovement] = await tx
        .select({ id: dispositionItems.id })
        .from(dispositionItems)
        .where(
          and(
            eq(dispositionItems.dispositionApprovalId, latestApproval.id),
            eq(dispositionItems.isExecuted, true),
            isNotNull(dispositionItems.inventoryMovementId)
          )
        )
        .limit(1);

      if (!executedMovement) {
        throw new RmaValidationError(
          "Finish processing before moving this return forward."
        );
      }
    }
  }

  if (toStatus === "COMPLETED") {
    if (currentStatus !== "AWAITING_SUPPLIER_APPROVAL") {
      const [latestApproval] = await tx
        .select({ status: dispositionApprovals.status })
        .from(dispositionApprovals)
        .where(eq(dispositionApprovals.rmaId, rma.id))
        .orderBy(desc(dispositionApprovals.updatedAt), desc(dispositionApprovals.createdAt))
        .limit(1);
      if (!latestApproval || latestApproval.status !== "APPROVED") {
        throw new RmaValidationError("Approve the final item decision before completing this return.");
      }
    }

    const [pendingApproval] = await tx
      .select({ id: dispositionApprovals.id })
      .from(dispositionApprovals)
      .where(
        and(
          eq(dispositionApprovals.rmaId, rma.id),
          eq(dispositionApprovals.status, "PENDING")
        )
      )
      .limit(1);
    const [unfinishedItem] = await tx
      .select({ id: dispositionItems.id })
      .from(dispositionItems)
      .innerJoin(
        dispositionApprovals,
        eq(dispositionItems.dispositionApprovalId, dispositionApprovals.id)
      )
      .where(
        and(
          eq(dispositionApprovals.rmaId, rma.id),
          eq(dispositionApprovals.status, "APPROVED"),
          or(
            eq(dispositionItems.isExecuted, false),
            isNull(dispositionItems.inventoryMovementId)
          )
        )
      )
      .limit(1);
    const lineItems = await tx
      .select({
        receivedQuantity: rmaLineItems.receivedQuantity,
        restockedQuantity: rmaLineItems.restockedQuantity,
        relistedQuantity: rmaLineItems.relistedQuantity,
        returnedQuantity: rmaLineItems.returnedQuantity,
        repairedQuantity: rmaLineItems.repairedQuantity,
        scrappedQuantity: rmaLineItems.scrappedQuantity,
        holdQuantity: rmaLineItems.holdQuantity,
      })
      .from(rmaLineItems)
      .where(eq(rmaLineItems.rmaId, rma.id));
    const hasUndisposedReceivedUnits = lineItems.some((line) => {
      const disposedQuantity =
        line.restockedQuantity +
        line.relistedQuantity +
        line.returnedQuantity +
        line.repairedQuantity +
        line.scrappedQuantity +
        line.holdQuantity;
      return disposedQuantity < line.receivedQuantity;
    });

    if (pendingApproval || unfinishedItem || hasUndisposedReceivedUnits) {
      throw new RmaValidationError(
        "Finish processing all checked-in items and get any needed approvals before closing this return."
      );
    }
  }

  // 4. Update RMA record status
  const [updatedRma] = await tx
    .update(rmaRecords)
    .set({
      status: toStatus,
      updatedAt: sql`NOW()`,
    })
    .where(eq(rmaRecords.id, rmaId))
    .returning();

  if (!updatedRma) {
    throw new RmaNotFoundError(rmaId);
  }

  // 5. Append-only status transition history record
  await tx.insert(rmaStatusHistory).values({
    rmaId: rma.id,
    oldStatus: currentStatus,
    newStatus: toStatus,
    actorId,
    reason: reason.trim(),
    notes: notes?.trim() ?? null,
    metadata: metadata ?? null,
  });

  // 6. Record authoritative audit log
  await recordAuditLog(
    {
      actorId: actorUser?.userId ?? actorId,
      actorEmail: actorUser?.email ?? "SYSTEM",
      actorRole: actorUser?.role ?? "SYSTEM",
      action: "RMA_STATUS_TRANSITION",
      entityType: "RMA_RECORD",
      entityId: rma.id,
      oldValues: { status: currentStatus },
      newValues: { status: toStatus },
      metadata: {
        rmaNumber: rma.rmaNumber,
        reason: reason.trim(),
        notes: notes?.trim() ?? null,
        fromStatus: currentStatus,
        toStatus,
        ...metadata,
      },
    },
    tx
  );

  if (toStatus === "ACCEPTED") {
    await publishWorkflowNotification({
      category: "INTAKE",
      type: "RMA_ACCEPTED",
      title: "Return request accepted",
      message: `${rma.rmaNumber} was accepted and can move to shipment and check-in.`,
      linkUrl: `/rma/${rma.id}`,
      userIds: [rma.createdBy],
      excludeUserId: actorUser?.userId,
    }, tx);
  } else if (toStatus === "CANCELLED" && currentStatus === "DRAFT") {
    await publishWorkflowNotification({
      category: "INTAKE",
      type: "RMA_REQUEST_CLOSED",
      title: "Return request closed",
      message: `${rma.rmaNumber} was closed before warehouse check-in.`,
      linkUrl: `/rma/${rma.id}`,
      userIds: [rma.createdBy],
      excludeUserId: actorUser?.userId,
    }, tx);
  } else if (currentStatus === "AWAITING_SUPPLIER_APPROVAL") {
    await publishWorkflowNotification({
      category: "APPROVALS",
      type: toStatus === "COMPLETED" ? "RMA_SUPPLIER_APPROVED" : "RMA_SUPPLIER_REJECTED",
      title: toStatus === "COMPLETED" ? "Supplier return completed" : "Supplier return rejected",
      message: toStatus === "COMPLETED"
        ? `${rma.rmaNumber} was approved and closed${rma.supplierDecision ? ` (${rma.supplierDecision})` : ""}.`
        : `${rma.rmaNumber} was rejected during review.`,
      linkUrl: `/rma/${rma.id}`,
      userIds: [rma.createdBy],
      roles: [ROLES.DEVELOPER, ROLES.ADMIN, ROLES.MANAGER, ROLES.EBAY_STAFF],
      excludeUserId: actorUser?.userId,
      actorName: actorUser?.name,
    }, tx);
  }

  return updatedRma;
}

/**
 * Transitions an RMA's status inside an existing transaction or its own.
 *
 * Accepts both an object parameter and positional arguments.
 */
export async function transitionRmaStatus(
  txOrParams: DrizzleTransaction | TransitionRmaParams,
  rmaIdOrTx?: string | DrizzleTransaction,
  toStatus?: RmaStatus,
  actorId?: string,
  reason?: string,
  notes?: string
): Promise<typeof rmaRecords.$inferSelect> {
  // Case A: Positional call: transitionRmaStatus(tx, rmaId, toStatus, actorId, reason, notes)
  if (
    typeof txOrParams === "object" &&
    "insert" in txOrParams &&
    typeof rmaIdOrTx === "string" &&
    toStatus &&
    actorId &&
    reason
  ) {
    const tx = txOrParams as DrizzleTransaction;
    return executeTransition(tx, {
      rmaId: rmaIdOrTx,
      toStatus,
      actorId,
      reason,
      notes,
    });
  }

  // Case B: Object param call: transitionRmaStatus(params, tx?)
  const params = txOrParams as TransitionRmaParams;
  const optionalTx = (typeof rmaIdOrTx === "object" && "insert" in rmaIdOrTx)
    ? (rmaIdOrTx as DrizzleTransaction)
    : undefined;

  if (optionalTx) {
    return executeTransition(optionalTx, params);
  }

  return db.transaction((activeTx) => executeTransition(activeTx, params));
}

/**
 * Retrieves the append-only lifecycle status history for an RMA.
 */
export async function getRmaStatusHistory(
  rmaId: string,
  actorUser?: UserSessionContext,
  tx?: DrizzleTransaction
): Promise<(typeof rmaStatusHistory.$inferSelect)[]> {
  const client = tx ?? db;

  if (actorUser) {
    const [rma] = await client
      .select({ ebayAccountId: rmaRecords.ebayAccountId })
      .from(rmaRecords)
      .where(eq(rmaRecords.id, rmaId))
      .limit(1);

    if (!rma) throw new RmaNotFoundError(rmaId);
    assertRmaReadAccess(actorUser, rma.ebayAccountId, "view this return's updates");
  }

  return client
    .select()
    .from(rmaStatusHistory)
    .where(eq(rmaStatusHistory.rmaId, rmaId))
    .orderBy(rmaStatusHistory.createdAt);
}
