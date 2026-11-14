/**
 * 12-State RMA Finite State Machine & Lifecycle Transition Engine
 *
 * Implements:
 * - F20: Strict 12-state finite state machine
 * - Atomically enforces legal state transitions (VALID_RMA_TRANSITIONS)
 * - Row-level locking (SELECT ... FOR UPDATE) preventing race conditions
 * - Complete append-only status transition history logging (rma_status_history)
 * - Separation of duties and role authorization transition guards
 * - Decoupling: Carrier delivery never confirms physical receipt
 * - Append-only audit logging (audit_logs)
 */

import { eq, sql, and, like, desc, or, isNull, isNotNull } from "drizzle-orm";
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
} from "@/lib/rbac/scoping";
import {
  assertPermission,
  ForbiddenError,
  type UserSessionContext,
} from "@/lib/rbac/permissions";
import { PERMISSIONS, ROLES } from "@/lib/rbac/roles";
import { recordAuditLog } from "@/lib/audit/logger";
import { PHYSICAL_RECEIPT_SOURCE_STATUSES } from "@/lib/receiving/states";
import {
  type RmaStatus,
  RmaNotFoundError,
  RmaValidationError,
} from "./intake";

// ==============================================================================
// 1. TRANSITION MATRIX & ROLE AUTHORIZATIONS
// ==============================================================================

/**
 * Strict 12-State Finite State Machine Transition Matrix
 *
 * States:
 * 1.  DRAFT
 * 2.  ACCEPTED
 * 3.  AWAITING_SHIPMENT
 * 4.  IN_TRANSIT
 * 5.  DELIVERED_AWAITING_PHYSICAL_RECEIPT
 * 6.  RECEIVED
 * 7.  INSPECTION_IN_PROGRESS
 * 8.  AWAITING_DISPOSITION_APPROVAL
 * 9.  APPROVED_FOR_PROCESSING
 * 10. PROCESSING
 * 11. COMPLETED (Terminal)
 * 12. CANCELLED (Terminal)
 */
export const VALID_RMA_TRANSITIONS: Record<RmaStatus, ReadonlyArray<RmaStatus>> = {
  DRAFT: ["ACCEPTED", "CANCELLED"],
  ACCEPTED: ["AWAITING_SHIPMENT", "IN_TRANSIT", "RECEIVED", "CANCELLED"],
  AWAITING_SHIPMENT: [
    "IN_TRANSIT",
    "DELIVERED_AWAITING_PHYSICAL_RECEIPT",
    "RECEIVED",
    "CANCELLED",
  ],
  IN_TRANSIT: [
    "DELIVERED_AWAITING_PHYSICAL_RECEIPT",
    "RECEIVED",
    "CANCELLED",
  ],
  DELIVERED_AWAITING_PHYSICAL_RECEIPT: [
    "RECEIVED",
    "IN_TRANSIT",
    "CANCELLED",
  ],
  RECEIVED: ["INSPECTION_IN_PROGRESS", "AWAITING_DISPOSITION_APPROVAL", "CANCELLED"],
  INSPECTION_IN_PROGRESS: ["AWAITING_DISPOSITION_APPROVAL", "RECEIVED"],
  AWAITING_DISPOSITION_APPROVAL: ["APPROVED_FOR_PROCESSING", "INSPECTION_IN_PROGRESS"],
  APPROVED_FOR_PROCESSING: ["PROCESSING", "AWAITING_DISPOSITION_APPROVAL"],
  PROCESSING: ["COMPLETED", "APPROVED_FOR_PROCESSING"],
  COMPLETED: [], // Terminal
  CANCELLED: [], // Terminal
};

for (const sourceStatus of PHYSICAL_RECEIPT_SOURCE_STATUSES) {
  if (!VALID_RMA_TRANSITIONS[sourceStatus].includes("RECEIVED")) {
    throw new Error(`RMA status ${sourceStatus} must allow physical receipt.`);
  }
}

const RMA_STATUS_LABELS: Record<RmaStatus, string> = {
  DRAFT: "draft",
  ACCEPTED: "accepted",
  AWAITING_SHIPMENT: "awaiting shipment",
  IN_TRANSIT: "in transit",
  DELIVERED_AWAITING_PHYSICAL_RECEIPT: "delivered, awaiting receipt",
  RECEIVED: "received",
  INSPECTION_IN_PROGRESS: "inspection in progress",
  AWAITING_DISPOSITION_APPROVAL: "awaiting disposition approval",
  APPROVED_FOR_PROCESSING: "approved for processing",
  PROCESSING: "processing",
  COMPLETED: "completed",
  CANCELLED: "cancelled",
};

const ROLE_LABELS: Record<string, string> = {
  [ROLES.SUPER_ADMIN]: "Super Admin",
  [ROLES.OPERATIONS_MANAGER]: "Operations Manager",
  [ROLES.EBAY_ACCOUNT_OPERATOR]: "eBay Account Operator",
  [ROLES.RECEIVING_OPERATOR]: "Receiving Operator",
  [ROLES.INSPECTOR]: "Inspector",
  [ROLES.INVENTORY_CONTROLLER]: "Inventory Controller",
  [ROLES.SHIPPING_OPERATOR]: "Shipping Operator",
  [ROLES.VIEWER_AUDITOR]: "Viewer / Auditor",
};

function formatRmaStatus(status: RmaStatus): string {
  return RMA_STATUS_LABELS[status];
}

/**
 * Required permissions / allowed roles per transition target
 */
export const TRANSITION_ROLE_RULES: Partial<
  Record<RmaStatus, { allowedRoles: string[]; description: string }>
> = {
  ACCEPTED: {
    allowedRoles: [ROLES.SUPER_ADMIN, ROLES.OPERATIONS_MANAGER, ROLES.EBAY_ACCOUNT_OPERATOR],
    description: "Accept return request",
  },
  AWAITING_SHIPMENT: {
    allowedRoles: [ROLES.SUPER_ADMIN, ROLES.OPERATIONS_MANAGER, ROLES.EBAY_ACCOUNT_OPERATOR],
    description: "Issue return shipping label",
  },
  IN_TRANSIT: {
    allowedRoles: [
      ROLES.SUPER_ADMIN,
      ROLES.OPERATIONS_MANAGER,
      ROLES.EBAY_ACCOUNT_OPERATOR,
      ROLES.RECEIVING_OPERATOR,
    ],
    description: "Mark shipment in transit",
  },
  DELIVERED_AWAITING_PHYSICAL_RECEIPT: {
    allowedRoles: [
      ROLES.SUPER_ADMIN,
      ROLES.OPERATIONS_MANAGER,
      ROLES.EBAY_ACCOUNT_OPERATOR,
      ROLES.RECEIVING_OPERATOR,
    ],
    description: "Carrier delivery status update (pending dock intake)",
  },
  RECEIVED: {
    allowedRoles: [ROLES.SUPER_ADMIN, ROLES.OPERATIONS_MANAGER, ROLES.RECEIVING_OPERATOR],
    description: "Physical dock receiving confirmation",
  },
  INSPECTION_IN_PROGRESS: {
    allowedRoles: [ROLES.SUPER_ADMIN, ROLES.OPERATIONS_MANAGER, ROLES.INSPECTOR],
    description: "Initiate product inspection",
  },
  AWAITING_DISPOSITION_APPROVAL: {
    allowedRoles: [
      ROLES.SUPER_ADMIN,
      ROLES.OPERATIONS_MANAGER,
      ROLES.EBAY_ACCOUNT_OPERATOR,
      ROLES.INSPECTOR,
    ],
    description: "Submit inspection recommendation for supervisor approval",
  },
  APPROVED_FOR_PROCESSING: {
    // Separation of Duties: Inspector CANNOT approve disposition!
    allowedRoles: [ROLES.SUPER_ADMIN, ROLES.OPERATIONS_MANAGER],
    description: "Approve split disposition distribution",
  },
  PROCESSING: {
    allowedRoles: [
      ROLES.SUPER_ADMIN,
      ROLES.OPERATIONS_MANAGER,
      ROLES.INVENTORY_CONTROLLER,
    ],
    description: "Execute disposition inventory movements",
  },
  COMPLETED: {
    allowedRoles: [
      ROLES.SUPER_ADMIN,
      ROLES.OPERATIONS_MANAGER,
      ROLES.INVENTORY_CONTROLLER,
    ],
    description: "Close completed RMA",
  },
  CANCELLED: {
    allowedRoles: [ROLES.SUPER_ADMIN, ROLES.OPERATIONS_MANAGER, ROLES.EBAY_ACCOUNT_OPERATOR],
    description: "Cancel RMA",
  },
};

// ==============================================================================
// 2. ERROR CLASSES
// ==============================================================================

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
    const ident = rmaNumber ? `RMA ${rmaNumber}` : "this return";
    const allowedMsg =
      allowedStatuses.length > 0
        ? `You can move it to: ${allowedStatuses.map(formatRmaStatus).join(", ")}.`
        : `This RMA is ${formatRmaStatus(currentStatus)} and can't move to another status.`;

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

// ==============================================================================
// 3. VALIDATION FUNCTIONS
// ==============================================================================

/**
 * Returns true if a transition from currentStatus to targetStatus is permitted.
 */
export function canTransitionRmaStatus(
  currentStatus: RmaStatus,
  targetStatus: RmaStatus
): boolean {
  if (currentStatus === targetStatus) return false;
  const allowed = VALID_RMA_TRANSITIONS[currentStatus];
  return allowed ? allowed.includes(targetStatus) : false;
}

/**
 * Returns the list of valid next target statuses for a given current status.
 */
export function getValidNextStatuses(currentStatus: RmaStatus): readonly RmaStatus[] {
  return VALID_RMA_TRANSITIONS[currentStatus] ?? [];
}

/**
 * Returns true if the status is terminal (COMPLETED or CANCELLED).
 */
export function isTerminalRmaStatus(status: RmaStatus): boolean {
  return status === "COMPLETED" || status === "CANCELLED";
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
export function assertTransitionRoleAuthorization(
  currentStatus: RmaStatus,
  targetStatus: RmaStatus,
  user: UserSessionContext
): void {
  // Global super admins bypass transition-specific role restrictions
  if (user.role === ROLES.SUPER_ADMIN) return;

  const rule = TRANSITION_ROLE_RULES[targetStatus];
  if (rule && !rule.allowedRoles.includes(user.role)) {
    throw new ForbiddenError(
      `Your role doesn't allow you to move this return to ${formatRmaStatus(targetStatus)}. An authorized user can do this: ${rule.allowedRoles.map((role) => ROLE_LABELS[role] ?? role).join(", ")}.`
    );
  }

  // Separation of duties: Inspector cannot approve disposition
  if (targetStatus === "APPROVED_FOR_PROCESSING" && user.role === ROLES.INSPECTOR) {
    throw new ForbiddenError(
      "Inspectors can't approve disposition proposals. Ask an operations manager to review this proposal."
    );
  }

  // Special constraint: cancellation after physical receipt requires manager
  if (
    targetStatus === "CANCELLED" &&
    (currentStatus === "RECEIVED" ||
      currentStatus === "INSPECTION_IN_PROGRESS" ||
      currentStatus === "AWAITING_DISPOSITION_APPROVAL")
  ) {
    if (user.role !== ROLES.OPERATIONS_MANAGER) {
      throw new ForbiddenError(
        "Only an operations manager or super admin can cancel a return after items have been received."
      );
    }
  }
}

// ==============================================================================
// 4. TRANSITION EXECUTION ENGINE
// ==============================================================================

export interface TransitionRmaParams {
  rmaId: string;
  toStatus: RmaStatus;
  actorId: string;
  reason: string;
  notes?: string | null;
  metadata?: Record<string, unknown> | null;
  actorUser?: UserSessionContext;
  skipPermissionCheck?: boolean;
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
    skipPermissionCheck,
  } = params;

  if (!reason || reason.trim().length === 0) {
    throw new RmaValidationError("Add a reason for this status change.");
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

  // 2. Validate transition legality
  assertValidTransition(currentStatus, toStatus, rma.id, rma.rmaNumber);

  // 3. Enforce RBAC & Scoping permissions if actorUser context provided
  if (actorUser) {
    if (
      actorUser.role !== ROLES.SUPER_ADMIN &&
      actorUser.role !== ROLES.OPERATIONS_MANAGER &&
      actorUser.role !== ROLES.VIEWER_AUDITOR
    ) {
      if (actorUser.role === ROLES.EBAY_ACCOUNT_OPERATOR) {
        assertAccountAccess(actorUser, rma.ebayAccountId, "transition RMA status");
      } else if (actorUser.assignedAccountIds && actorUser.assignedAccountIds.length > 0) {
        if (!actorUser.assignedAccountIds.includes(rma.ebayAccountId)) {
          throw new ForbiddenError(
            "You don't have access to this eBay account, so you can't change this return's status."
          );
        }
      }
    }
    assertTransitionRoleAuthorization(currentStatus, toStatus, actorUser);
    if (
      !skipPermissionCheck &&
      (actorUser.role === ROLES.EBAY_ACCOUNT_OPERATOR ||
        actorUser.role === ROLES.VIEWER_AUDITOR)
    ) {
      assertPermission(actorUser, PERMISSIONS.RMA_TRANSITION);
    }
  }



  if (
    actorUser?.role !== ROLES.SUPER_ADMIN &&
    actorUser?.role !== ROLES.OPERATIONS_MANAGER &&
    (toStatus === "APPROVED_FOR_PROCESSING" || toStatus === "PROCESSING")
  ) {
    const [latestApproval] = await tx
      .select({ id: dispositionApprovals.id, status: dispositionApprovals.status })
      .from(dispositionApprovals)
      .where(eq(dispositionApprovals.rmaId, rma.id))
      .orderBy(desc(dispositionApprovals.updatedAt), desc(dispositionApprovals.createdAt))
      .limit(1);

    if (!latestApproval || latestApproval.status !== "APPROVED") {
      throw new RmaValidationError(
        "This return needs an approved disposition proposal before it can move forward."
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
          "Record the approved inventory movements before moving this return to processing."
        );
      }
    }
  }

  if (
    actorUser?.role !== ROLES.SUPER_ADMIN &&
    actorUser?.role !== ROLES.OPERATIONS_MANAGER &&
    toStatus === "COMPLETED"
  ) {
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
        "Finish all disposition approvals and inventory movements for received items before closing this return."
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

  return updatedRma;
}

/**
 * Transitions an RMA's status within an active transaction or a new isolated transaction.
 * Supports both object parameter and positional signatures for seamless integration.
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
    assertAccountAccess(actorUser, rma.ebayAccountId, "view RMA status history");
  }

  return client
    .select()
    .from(rmaStatusHistory)
    .where(eq(rmaStatusHistory.rmaId, rmaId))
    .orderBy(rmaStatusHistory.createdAt);
}
