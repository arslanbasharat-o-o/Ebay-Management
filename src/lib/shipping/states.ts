export const SHIPMENT_STATUSES = [
  "DRAFT",
  "PENDING",
  "PICKING",
  "PARTIALLY_PICKED",
  "PACKED",
  "DISPATCHED",
  "CANCELLED",
] as const;

export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number];

export const SHIPMENT_RESERVATION_STATUSES = [
  "PENDING",
  "PICKING",
  "PACKED",
] as const satisfies readonly ShipmentStatus[];

export const OPEN_SHIPMENT_STATUSES = [
  "DRAFT",
  "PENDING",
  "PARTIALLY_PICKED",
  "PICKING",
] as const satisfies readonly ShipmentStatus[];

export type ShipmentAction = "PICK" | "PACK" | "DISPATCH" | "CANCEL" | "UPLOAD_LABEL";

export const VALID_SHIPMENT_TRANSITIONS: Record<
  ShipmentStatus,
  readonly ShipmentStatus[]
> = {
  DRAFT: ["PENDING", "PICKING", "CANCELLED"],
  PENDING: ["PENDING", "PICKING", "PACKED", "CANCELLED"],
  PARTIALLY_PICKED: ["PICKING", "CANCELLED"],
  PICKING: ["PICKING", "PACKED", "CANCELLED"],
  PACKED: ["PACKED", "DISPATCHED", "CANCELLED"],
  DISPATCHED: [],
  CANCELLED: [],
};

const SHIPMENT_ACTION_STATES: Record<ShipmentAction, readonly ShipmentStatus[]> = {
  PICK: ["DRAFT", "PENDING", "PARTIALLY_PICKED", "PICKING"],
  PACK: ["PENDING", "PICKING", "PACKED"],
  DISPATCH: ["PACKED", "DISPATCHED"],
  CANCEL: ["DRAFT", "PENDING", "PARTIALLY_PICKED", "PICKING", "PACKED", "CANCELLED"],
  UPLOAD_LABEL: ["DRAFT", "PENDING", "PARTIALLY_PICKED", "PICKING", "PACKED"],
};

export function canTransitionShipment(
  currentStatus: ShipmentStatus,
  targetStatus: ShipmentStatus
): boolean {
  return VALID_SHIPMENT_TRANSITIONS[currentStatus].includes(targetStatus);
}

export function canPerformShipmentAction(
  status: ShipmentStatus,
  action: ShipmentAction
): boolean {
  return SHIPMENT_ACTION_STATES[action].includes(status);
}

export function getShipmentStatusAfterPicking(
  totalRequested: number,
  totalPicked: number
): ShipmentStatus {
  if (totalRequested <= 0 || totalPicked < 0 || totalPicked > totalRequested) {
    throw new RangeError("Shipment pick totals are outside the valid range.");
  }

  if (totalPicked > 0) return "PICKING";
  return "PENDING";
}
