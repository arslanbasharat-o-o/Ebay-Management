export const PHYSICAL_RECEIPT_SOURCE_STATUSES = [
  "ACCEPTED",
  "AWAITING_SHIPMENT",
  "IN_TRANSIT",
  "DELIVERED_AWAITING_PHYSICAL_RECEIPT",
] as const;

export const RECEIVING_QUEUE_STATUSES = [
  ...PHYSICAL_RECEIPT_SOURCE_STATUSES,
  "RECEIVED",
  "INSPECTION_IN_PROGRESS",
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
    history.newStatus !== "INSPECTION_IN_PROGRESS"
  ) {
    return false;
  }

  const metadata = history.metadata as { receivingClosed?: unknown } | null;
  return (
    metadata?.receivingClosed === true ||
    String(history.reason ?? "").startsWith(RECEIVING_CLOSED_REASON_PREFIX)
  );
}
