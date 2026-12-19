export interface LabelSnapshot {
  fileName?: string | null;
  carrier?: string | null;
  trackingNumber?: string | null;
}

export function formatShipmentRef(externalOrderId?: string | null, shipmentNumber?: string | null): string {
  const orderId = externalOrderId?.trim();
  if (orderId) return `Order #${orderId}`;
  return shipmentNumber?.trim() || "Shipment";
}

export function buildLabelChangeSummary(previous: LabelSnapshot, next: LabelSnapshot): string {
  const changes: string[] = [];

  if ((previous.fileName ?? null) !== (next.fileName ?? null)) {
    const from = previous.fileName?.trim() || "none";
    const to = next.fileName?.trim() || "removed";
    changes.push(`label ${from} → ${to}`);
  }

  if ((previous.carrier ?? null) !== (next.carrier ?? null)) {
    const from = previous.carrier?.trim() || "none";
    const to = next.carrier?.trim() || "none";
    changes.push(`carrier ${from} → ${to}`);
  }

  if ((previous.trackingNumber ?? null) !== (next.trackingNumber ?? null)) {
    const from = previous.trackingNumber?.trim() || "none";
    const to = next.trackingNumber?.trim() || "none";
    changes.push(`tracking ${from} → ${to}`);
  }

  if (changes.length === 0) return "Updated shipping label details. Check the latest label before shipping.";
  return `Changed ${changes.join(", ")}. Check the latest label before shipping.`;
}

export function buildLabelRemovedSummary(previous: LabelSnapshot): string {
  const parts: string[] = [];
  if (previous.fileName?.trim()) parts.push(previous.fileName.trim());
  if (previous.trackingNumber?.trim()) parts.push(`tracking ${previous.trackingNumber.trim()}`);
  const detail = parts.length > 0 ? ` (${parts.join(", ")})` : "";
  return `Removed shipping label${detail}. Do not ship with the previous label.`;
}

export function getRelatedShipmentUserIds(shipment: {
  createdBy?: string | null;
  labelUploadedBy?: string | null;
  dispatchedBy?: string | null;
}): string[] {
  return [...new Set([shipment.createdBy, shipment.labelUploadedBy, shipment.dispatchedBy].filter(
    (id): id is string => typeof id === "string" && id.trim().length > 0
  ))];
}
