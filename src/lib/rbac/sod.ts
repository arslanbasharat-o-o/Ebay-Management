import { ForbiddenError, type UserSessionContext } from "./permissions";
import { ROLES } from "./roles";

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
      `Separation of Duties Violation: Inspector (${params.inspectorId}) cannot self-approve disposition on RMA ${params.rmaNumber ?? ""}. A distinct authorized manager must review and approve.`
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
      `Invalid scrap quantity: Scrap quantity must be a non-negative number (received: ${params.scrapQuantity}). Negative scrap write-offs are strictly prohibited.`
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
      `Separation of Duties Violation: Scrap disposition requires a designated authorized scrap approver (Operations Manager or Super Administrator). Role '${params.approver.role}' is not authorized to write off scrap inventory.`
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
      `Separation of Duties Violation: Carrier tracking events cannot confirm physical receipt. Physical receiving requires explicit physical inspection and quarantine intake by authorized receiving personnel.`
    );
  }

  if (
    params.actor.role !== ROLES.SUPER_ADMIN &&
    params.actor.role !== ROLES.OPERATIONS_MANAGER &&
    params.actor.role !== ROLES.RECEIVING_OPERATOR
  ) {
    throw new ForbiddenError(
      `Separation of Duties Violation: Only Receiving Operators and Warehouse Management can confirm physical receiving. Role '${params.actor.role}' cannot confirm receipt.`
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
    throw new SoDViolationError(`Cannot dispatch shipment: Order has been cancelled.`);
  }

  if (params.shipmentStatus !== "PACKED") {
    throw new SoDViolationError(
      `Cannot dispatch shipment: Order is in status '${params.shipmentStatus}'. Shipment must be packed with 100% picked items before dispatch.`
    );
  }

  if (params.totalPicked < params.totalRequested) {
    throw new SoDViolationError(
      `Cannot dispatch shipment: Partial pick detected (${params.totalPicked}/${params.totalRequested}). Dispatch requires 100% item verification.`
    );
  }

  if (
    params.actor.role !== ROLES.SUPER_ADMIN &&
    params.actor.role !== ROLES.OPERATIONS_MANAGER &&
    params.actor.role !== ROLES.SHIPPING_OPERATOR
  ) {
    throw new ForbiddenError(
      `Access Denied: Only Shipping Operators can confirm outbound shipment dispatch.`
    );
  }

  return { alreadyDispatched: false };
}
