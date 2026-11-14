import { ForbiddenError, type UserSessionContext } from "./permissions";
import { ROLES } from "./roles";

export const SOD_POLICY_CATALOG = [
  {
    id: "SOD-01",
    name: "Inspector self-approval",
    rule: "An inspector cannot approve a disposition they inspected.",
    enforced: true,
  },
  {
    id: "SOD-02",
    name: "Proposer self-approval",
    rule: "A user cannot approve their own disposition proposal.",
    enforced: true,
  },
  {
    id: "SOD-03",
    name: "Scrap authorization",
    rule: "A manager must approve inventory write-offs to scrap.",
    enforced: true,
  },
  {
    id: "SOD-04",
    name: "Append-only inventory ledger",
    rule: "Inventory movements are recorded as immutable ledger entries.",
    enforced: true,
  },
] as const;

export class SoDViolationError extends Error {
  public readonly statusCode = 409; // HTTP 409 Conflict
  public readonly code = "SOD_VIOLATION";

  constructor(message: string) {
    super(message);
    this.name = "SoDViolationError";
  }
}

/**
 * RULE 1: Inspector Recommendation Cannot Self-Approve Disposition
 *
 * Invariant: The user who performed and submitted the inspection checklist (inspectorId)
 * CANNOT be the user who approves the split disposition (approverId).
 */
export function assertInspectorCannotApprove(params: {
  inspectorId: string;
  approverId: string;
  rmaNumber?: string;
}): void {
  const cleanInspector = (params.inspectorId ?? "").trim().toLowerCase();
  const cleanApprover = (params.approverId ?? "").trim().toLowerCase();

  if (!cleanInspector || !cleanApprover || cleanInspector === cleanApprover) {
    throw new SoDViolationError(
      "You can't approve next steps for a return you checked. Ask another manager to review it."
    );
  }
}

/**
 * RULE 2: Dedicated Authorized Approver for Scrap Disposition
 *
 * Invariant: Any disposition channel allocating units to SCRAP must be explicitly
 * approved by a user with the CAN_APPROVE_SCRAP permission (Operations Manager or Super Admin).
 *
 * Hardened to reject negative quantities (scrapQuantity < 0 or NaN) and enforce that
 * unauthorized roles cannot approve scrap when scrap items are present.
 */
export function assertScrapApprovalAuthorized(params: {
  approver: UserSessionContext;
  hasScrapDisposition: boolean;
  scrapQuantity?: number;
}): void {
  if (!params.hasScrapDisposition) {
    return;
  }

  // Reject negative or invalid non-numeric scrap quantities
  if (
    params.scrapQuantity !== undefined &&
    (params.scrapQuantity < 0 || Number.isNaN(params.scrapQuantity))
  ) {
    throw new ForbiddenError(
      "The number of items to dispose of can't be negative. Check the count and try again."
    );
  }

  // If scrap quantity is explicitly zero, no units are written off
  if (params.scrapQuantity === 0) {
    return;
  }

  // Positive or undefined quantity requires Super Admin or Operations Manager
  if (
    params.approver.role !== ROLES.SUPER_ADMIN &&
    params.approver.role !== ROLES.OPERATIONS_MANAGER
  ) {
    throw new ForbiddenError(
      "Only a manager or administrator can approve disposal."
    );
  }
}

/**
 * RULE 3: Warehouse Physical Receipt Decoupling from Carrier Updates
 *
 * Invariant: Carrier tracking updates (e.g. UPS "DELIVERED") must NEVER confirm physical receipt.
 * Physical receipt requires an authorized Receiving Operator physically present at the dock.
 */
export function assertPhysicalReceiptAuthorized(params: {
  actor: UserSessionContext;
  isCarrierAutomatedUpdate?: boolean;
}): void {
  if (params.isCarrierAutomatedUpdate) {
    throw new SoDViolationError(
      "Delivery updates can't check in a return. A team member must check the package and items at the work area."
    );
  }

  if (
    params.actor.role !== ROLES.SUPER_ADMIN &&
    params.actor.role !== ROLES.OPERATIONS_MANAGER &&
    params.actor.role !== ROLES.RECEIVING_OPERATOR
  ) {
    throw new ForbiddenError(
      "Only check-in staff or a manager can finish check-in."
    );
  }
}

/**
 * RULE 4: Outbound Dispatch Confirmation Idempotency & Stock Lock Guard
 *
 * Invariant: Dispatch confirmation must only occur when a shipment order is fully packed.
 * Repeated calls with the same idempotency key must not execute duplicate stock deductions.
 */
export interface DispatchCheckParams {
  shipmentStatus: "PENDING" | "PICKING" | "PACKED" | "DISPATCHED" | "CANCELLED";
  totalRequested: number;
  totalPicked: number;
  actor: UserSessionContext;
}

export function assertDispatchEligibility(params: DispatchCheckParams): { alreadyDispatched: boolean } {
  // If already dispatched, signal caller to return existing record without double deduction
  if (params.shipmentStatus === "DISPATCHED") {
    return { alreadyDispatched: true };
  }

  if (params.shipmentStatus === "CANCELLED") {
    throw new SoDViolationError("A canceled shipment can't be marked as shipped.");
  }

  if (params.shipmentStatus !== "PACKED") {
    throw new SoDViolationError(
      "Pack all items before marking this shipment as shipped."
    );
  }

  if (params.totalPicked < params.totalRequested) {
    throw new SoDViolationError(
      `Gather all ${params.totalRequested} items before marking this shipment as shipped (${params.totalPicked} gathered so far).`
    );
  }

  if (
    params.actor.role !== ROLES.SUPER_ADMIN &&
    params.actor.role !== ROLES.OPERATIONS_MANAGER &&
    params.actor.role !== ROLES.SHIPPING_OPERATOR
  ) {
    throw new ForbiddenError(
      "Only shipping staff or a manager can mark shipments as shipped."
    );
  }

  return { alreadyDispatched: false };
}
