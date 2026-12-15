export const DELIVERED_AWAITING_RECEIPT_STATUS =
  "DELIVERED_AWAITING_PHYSICAL_RECEIPT" as const;

export const PHYSICAL_RECEIPT_SOURCE_STATUSES = [
  "ACCEPTED",
  "AWAITING_SHIPMENT",
  "IN_TRANSIT",
  DELIVERED_AWAITING_RECEIPT_STATUS,
] as const;

export const RECEIVING_CLOSED_RMA_STATUSES = [
  "RECEIVED",
  "INSPECTION_IN_PROGRESS",
] as const;

export const CHECKIN_REUPLOAD_RMA_STATUS = "REQUIRE_NEW_CHECKIN_IMAGES" as const;

export const RECEIVING_QUEUE_STATUSES = [
  DELIVERED_AWAITING_RECEIPT_STATUS,
  ...RECEIVING_CLOSED_RMA_STATUSES,
  CHECKIN_REUPLOAD_RMA_STATUS,
] as const;

export function isDeliveredForReceivingQueue(record: {
  status: string;
  trackingStatus?: string | null;
}): boolean {
  return (
    record.status === DELIVERED_AWAITING_RECEIPT_STATUS ||
    (PHYSICAL_RECEIPT_SOURCE_STATUSES.includes(
      record.status as (typeof PHYSICAL_RECEIPT_SOURCE_STATUSES)[number]
    ) &&
      record.trackingStatus === "DELIVERED")
  );
}

export const RECEIVING_DOCK_QUEUE_STATUSES = [
  "AWAITING_SHIPMENT",
  "IN_TRANSIT",
  DELIVERED_AWAITING_RECEIPT_STATUS,
] as const;

export const RECEIVING_CLOSED_REASON_PREFIX = "Receiving closed:";

export type ReceivingClosureHistory = {
  oldStatus?: string | null;
  newStatus?: string | null;
  reason?: string | null;
  metadata?: unknown;
};

export function isReceivingClosureEvent(
  history: ReceivingClosureHistory
): boolean {
  if (
    history.oldStatus !== "RECEIVED" ||
    (history.newStatus !== "INSPECTION_IN_PROGRESS" &&
      history.newStatus !== "AWAITING_DISPOSITION_APPROVAL")
  ) {
    return false;
  }

  const metadata = history.metadata as { receivingClosed?: unknown } | null;
  return (
    metadata?.receivingClosed === true ||
    String(history.reason ?? "").startsWith(RECEIVING_CLOSED_REASON_PREFIX)
  );
}
