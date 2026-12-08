export const RMA_STATUS_COMPLETED = "COMPLETED" as const;
export const RMA_STATUS_CANCELLED = "CANCELLED" as const;

export const RMA_STATUSES = [
  "DRAFT",
  "ACCEPTED",
  "AWAITING_SHIPMENT",
  "IN_TRANSIT",
  "DELIVERED_AWAITING_PHYSICAL_RECEIPT",
  "RECEIVED",
  "INSPECTION_IN_PROGRESS",
  "AWAITING_SUPPLIER_APPROVAL",
  "REQUIRE_NEW_CHECKIN_IMAGES",
  "AWAITING_DISPOSITION_APPROVAL",
  "APPROVED_FOR_PROCESSING",
  "PROCESSING",
  RMA_STATUS_COMPLETED,
  RMA_STATUS_CANCELLED,
] as const;

export type RmaStatus = (typeof RMA_STATUSES)[number];

export const TERMINAL_RMA_STATUSES: readonly RmaStatus[] = [
  RMA_STATUS_COMPLETED,
  RMA_STATUS_CANCELLED,
];

export const VALID_RMA_TRANSITIONS: Record<RmaStatus, readonly RmaStatus[]> = {
  DRAFT: ["ACCEPTED", "DELIVERED_AWAITING_PHYSICAL_RECEIPT", "CANCELLED"],
  ACCEPTED: ["AWAITING_SHIPMENT", "IN_TRANSIT", "DELIVERED_AWAITING_PHYSICAL_RECEIPT", "RECEIVED", "CANCELLED"],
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
  RECEIVED: [
    "INSPECTION_IN_PROGRESS",
    "REQUIRE_NEW_CHECKIN_IMAGES",
    "AWAITING_DISPOSITION_APPROVAL",
    "COMPLETED",
    "CANCELLED",
  ],
  INSPECTION_IN_PROGRESS: [
    "REQUIRE_NEW_CHECKIN_IMAGES",
    "AWAITING_DISPOSITION_APPROVAL",
    "RECEIVED",
    "COMPLETED",
  ],
  AWAITING_SUPPLIER_APPROVAL: [RMA_STATUS_COMPLETED, RMA_STATUS_CANCELLED],
  REQUIRE_NEW_CHECKIN_IMAGES: [
    "AWAITING_DISPOSITION_APPROVAL",
    "INSPECTION_IN_PROGRESS",
    "RECEIVED",
  ],
  AWAITING_DISPOSITION_APPROVAL: [
    "REQUIRE_NEW_CHECKIN_IMAGES",
    "APPROVED_FOR_PROCESSING",
    "INSPECTION_IN_PROGRESS",
    "COMPLETED",
  ],
  APPROVED_FOR_PROCESSING: ["PROCESSING", "AWAITING_DISPOSITION_APPROVAL", "COMPLETED"],
  PROCESSING: ["COMPLETED", "APPROVED_FOR_PROCESSING"],
  [RMA_STATUS_COMPLETED]: [],
  [RMA_STATUS_CANCELLED]: [],
};

export function canTransitionRmaStatus(
  currentStatus: RmaStatus,
  targetStatus: RmaStatus
): boolean {
  if (currentStatus === targetStatus) return false;
  return VALID_RMA_TRANSITIONS[currentStatus]?.includes(targetStatus) ?? false;
}

export function getValidNextStatuses(currentStatus: RmaStatus): readonly RmaStatus[] {
  return VALID_RMA_TRANSITIONS[currentStatus] ?? [];
}

export function isTerminalRmaStatus(status: RmaStatus): boolean {
  return TERMINAL_RMA_STATUSES.includes(status);
}

export function canDeleteUnreceivedReturn(record: {
  status: string;
  isArchived?: boolean;
  lineItems?: { receivedQuantity?: number | null }[];
}): boolean {
  return !record.isArchived && ["DRAFT", "ACCEPTED", "AWAITING_SHIPMENT", "IN_TRANSIT", "CANCELLED"].includes(record.status) &&
    !(record.lineItems ?? []).some((line) => (line.receivedQuantity ?? 0) > 0);
}
