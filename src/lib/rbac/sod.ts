import { assertPermission, ForbiddenError, type UserSessionContext } from "./permissions";
import { PERMISSIONS } from "./roles";

export const SOD_POLICY_CATALOG = [
  {
    id: "SOD-01",
    name: "Inspector self-approval",
    rule: "An inspector cannot finalize a disposition they inspected; the restriction is audited.",
    enforced: true,
  },
  {
    id: "SOD-02",
    name: "Proposer self-approval",
    rule: "A user cannot approve their own legacy disposition proposal; Admin overrides are audited.",
    enforced: true,
  },
  {
    id: "SOD-03",
    name: "Scrap authorization",
    rule: "A user with scrap authorization must approve inventory write-offs.",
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
 * An inspector cannot approve a disposition they inspected.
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
      "You can't finalize processing decisions for a return you checked. Ask another eBay staff member to decide."
    );
  }
}

/**
 * Scrap allocations require CAN_APPROVE_SCRAP. Negative and NaN quantities are
 * rejected.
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

  // Positive or undefined quantity requires Admin approval.
  assertPermission(params.approver, PERMISSIONS.CAN_APPROVE_SCRAP);
}

/**
 * Carrier tracking updates never confirm physical receipt; that requires an
 * authorized operator at the dock.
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

  assertPermission(params.actor, PERMISSIONS.RECEIVING_CONFIRM);
}

/**
 * Dispatch requires a fully packed shipment, and repeated calls must not deduct
 * stock twice.
 */
export interface DispatchCheckParams {
  shipmentStatus: "PENDING" | "PICKING" | "PACKED" | "DISPATCHED" | "DELIVERED" | "CANCELLED";
  totalRequested: number;
  totalPicked: number;
  actor: UserSessionContext;
}

export function assertDispatchEligibility(params: DispatchCheckParams): { alreadyDispatched: boolean } {
  // If already dispatched/delivered, signal caller to return existing record without double deduction
  if (params.shipmentStatus === "DISPATCHED" || params.shipmentStatus === "DELIVERED") {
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

  assertPermission(params.actor, PERMISSIONS.SHIPPING_DISPATCH);

  return { alreadyDispatched: false };
}
