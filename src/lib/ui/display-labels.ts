const DISPLAY_LABELS: Record<string, string> = {
  DRAFT: "Draft",
  ACCEPTED: "Accepted",
  AWAITING_SHIPMENT: "Waiting for shipment",
  IN_TRANSIT: "On the way",
  DELIVERED_AWAITING_PHYSICAL_RECEIPT: "Ready to check in",
  RECEIVED: "Received",
  INSPECTION_IN_PROGRESS: "Being checked",
  AWAITING_DISPOSITION_APPROVAL: "Waiting for approval",
  APPROVED_FOR_PROCESSING: "Approved",
  PROCESSING: "In progress",
  COMPLETED: "Complete",
  CANCELLED: "Canceled",
  PENDING: "Waiting to be picked",
  PICKING: "Being gathered",
  PARTIALLY_PICKED: "Some items gathered",
  PACKED: "Packed",
  DISPATCHED: "Shipped",
  AVAILABLE: "Available",
  QUARANTINE: "On hold",
  RESERVED_FOR_LISTING: "Set aside to list",
  RESERVED_FOR_SHIPMENT: "Set aside to ship",
  REPAIR_HOLD: "Waiting for repair",
  VENDOR_RETURN_PENDING: "Waiting to return to supplier",
  SCRAP_PENDING: "Waiting for disposal",
  SCRAPPED: "Disposed",
  SHIPPED: "Shipped",
  RESTOCK: "Return to stock",
  RELIST: "List on eBay",
  RETURN_TO_VENDOR: "Send back to supplier",
  REPAIR: "Send for repair",
  SCRAP: "Dispose",
  HOLD: "Set aside",
  GRADE_A: "Like new",
  GRADE_B: "Light wear",
  GRADE_C: "Visible wear or damage",
  DEFECTIVE: "Damaged",
  UNTESTED: "Not tested",
  PASS: "Works",
  PARTIAL_FAIL: "Works with issues",
  FAIL: "Does not work",
  SHORT: "Items missing",
  OVER: "Extra items",
  WRONG_ITEM: "Wrong item",
  DAMAGED_IN_TRANSIT: "Damaged in delivery",
  NONE: "None",
  RECEIVING_INTO_QUARANTINE: "Checked in and set aside",
  QUARANTINE_TO_INSPECTION: "Sent for an item check",
  RESTOCK_AVAILABLE: "Returned to stock",
  RELIST_RESERVED: "Set aside to list again",
  RTV_TRANSFER: "Sent back to supplier",
  REPAIR_TRANSFER: "Sent for repair",
  SCRAP_TRANSFER: "Sent for disposal",
  HOLD_TRANSFER: "Set aside",
  SHIPMENT_RESERVATION: "Set aside for shipping",
  SHIPMENT_PICK: "Picked for shipping",
  SHIPMENT_DISPATCH: "Shipped",
  SHIPMENT_CANCEL_RELEASE: "Available after cancellation",
  CYCLE_COUNT_ADJUSTMENT: "Stock count corrected",
  RMA_RECEIVING: "Return check-in",
  DISPOSITION: "Next step",
  SHIPMENT: "Shipment",
  VENDOR_RETURN: "Supplier return",
  AVAILABLE_STOCK: "Available stock",
  ZONE_STORAGE: "Storage area",
  EBAY_ACCOUNT_OPERATOR: "eBay staff",
  RECEIVING_OPERATOR: "Check-in staff",
  INSPECTOR: "Item checker",
  INVENTORY_CONTROLLER: "Stock manager",
  SHIPPING_OPERATOR: "Shipping staff",
  VIEWER_AUDITOR: "View only",
  SUPER_ADMIN: "Administrator",
  OPERATIONS_MANAGER: "Operations manager",
};

const IDENTIFIER_LABELS: Record<string, string> = {
  RMA_NUMBER: "Return number",
  RETURN_ID: "eBay return number",
  ORDER_ID: "eBay order number",
  ITEM_ID: "eBay item number",
  SKU: "Item code",
  INBOUND_TRACKING: "Return tracking number",
  OUTBOUND_TRACKING: "Shipping tracking number",
  SERIAL: "Serial number",
  SHIPMENT_NUMBER: "Shipment number",
  VENDOR_RMA: "Supplier return number",
  VENDOR_NAME: "Supplier",
};

export function formatDisplayValue(value: string): string {
  const key = value.trim().toUpperCase();
  const knownLabel = DISPLAY_LABELS[key];
  if (knownLabel) return knownLabel;

  const words = value.replace(/_/g, " ").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function formatIdentifierLabel(value: string): string {
  return IDENTIFIER_LABELS[value] ?? formatDisplayValue(value);
}

export function formatReportValue(key: string, value: unknown): unknown {
  if (typeof value !== "string") return value;

  const displayKeys = new Set([
    "status",
    "currentStatus",
    "state",
    "sourceState",
    "destinationState",
    "inventoryState",
    "movementType",
    "sourceReferenceType",
    "discrepancyType",
    "conditionGrade",
    "appearanceGrade",
    "functionalStatus",
    "dispositionChannel",
    "channel",
    "trackingType",
    "role",
    "agingTier",
  ]);

  if (!displayKeys.has(key) || !/^[A-Z0-9_]+$/.test(value)) return value;
  return formatDisplayValue(value);
}
