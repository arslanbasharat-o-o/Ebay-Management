export const SHIPMENT_STATUSES = [
  "DRAFT",
  "PENDING",
  "PICKING",
  "PARTIALLY_PICKED",
  "AWAITING_LABEL",
  "PACKED",
  "DISPATCHED",
  "DELIVERED",
  "CANCELLED",
] as const;

export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number];

export const SHIPMENT_RESERVATION_STATUSES = [
  "PENDING",
  "PICKING",
  "AWAITING_LABEL",
  "PACKED",
] as const satisfies readonly ShipmentStatus[];

export const OPEN_SHIPMENT_STATUSES = [
  "DRAFT",
  "PENDING",
  "PARTIALLY_PICKED",
  "PICKING",
  "AWAITING_LABEL",
] as const satisfies readonly ShipmentStatus[];

export const PACKING_DOCUMENT_STATUSES: readonly ShipmentStatus[] = [
  "PENDING",
  "PARTIALLY_PICKED",
  "PICKING",
  "AWAITING_LABEL",
  "PACKED",
];

export type ShipmentAction = "PICK" | "PACK" | "DISPATCH" | "CANCEL" | "UPLOAD_LABEL";

export const VALID_SHIPMENT_TRANSITIONS: Record<
  ShipmentStatus,
  readonly ShipmentStatus[]
> = {
  DRAFT: ["PENDING", "PICKING", "CANCELLED"],
  PENDING: ["PENDING", "PICKING", "AWAITING_LABEL", "PACKED", "CANCELLED"],
  PARTIALLY_PICKED: ["PICKING", "CANCELLED"],
  PICKING: ["PICKING", "AWAITING_LABEL", "PACKED", "CANCELLED"],
  AWAITING_LABEL: ["AWAITING_LABEL", "PACKED", "CANCELLED"],
  PACKED: ["PACKED", "DISPATCHED", "CANCELLED"],
  DISPATCHED: ["DELIVERED"],
  DELIVERED: [],
  CANCELLED: [],
};

const SHIPMENT_ACTION_STATES: Record<ShipmentAction, readonly ShipmentStatus[]> = {
  PICK: ["DRAFT", "PENDING", "PARTIALLY_PICKED", "PICKING"],
  PACK: ["PENDING", "PICKING", "AWAITING_LABEL", "PACKED"],
  DISPATCH: ["PACKED", "DISPATCHED", "DELIVERED"],
  CANCEL: ["DRAFT", "PENDING", "PARTIALLY_PICKED", "PICKING", "AWAITING_LABEL", "PACKED", "CANCELLED"],
  UPLOAD_LABEL: ["DRAFT", "PENDING", "PARTIALLY_PICKED", "PICKING", "AWAITING_LABEL", "PACKED"],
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
