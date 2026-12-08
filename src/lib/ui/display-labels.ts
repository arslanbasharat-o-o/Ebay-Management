const DISPLAY_LABELS: Record<string, string> = {
  DRAFT: "Draft",
  ACCEPTED: "Accepted",
  AWAITING_SHIPMENT: "Waiting for shipment",
  IN_TRANSIT: "On the way",
  DELIVERED_AWAITING_PHYSICAL_RECEIPT: "Ready to check in",
  RECEIVED: "Checked in",
  INSPECTION_IN_PROGRESS: "Being checked",
  REQUIRE_NEW_CHECKIN_IMAGES: "Require New Check-in Images",
  AWAITING_DISPOSITION_APPROVAL: "Decision needed",
  AWAITING_SUPPLIER_APPROVAL: "Waiting for admin approval",
  APPROVED_FOR_PROCESSING: "Decision approved",
  PROCESSING: "Processing",
  COMPLETED: "Completed",
  CANCELLED: "Canceled",
  PENDING: "Waiting",
  PICKING: "Gathering",
  PARTIALLY_PICKED: "Gathering",
  AWAITING_LABEL: "Needs label",
  PACKED: "Packed",
  DISPATCHED: "Shipped",
  DELIVERED: "Delivered",
  AVAILABLE: "Available",
  QUARANTINE: "On hold",
  RESERVED_FOR_LISTING: "Set aside to list",
  RESERVED_FOR_SHIPMENT: "Set aside to ship",
  REPAIR_HOLD: "Waiting for repair",
  VENDOR_RETURN_PENDING: "Waiting to return to supplier",
  SCRAP_PENDING: "Waiting for disposal",
  SCRAPPED: "Disposed",
  SHIPPED: "Shipped",
  REMOVED: "Removed by data cleanup",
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
  MANUAL_RECEIPT: "Stock received manually",
  INBOUND_SHIPMENT_RECEIPT: "Incoming stock shipment checked in",
  CYCLE_COUNT_ADJUSTMENT: "Stock count corrected",
  ACTIVE: "Active",
  INACTIVE: "Inactive",
  RECEIVING: "Check-in",
  INSPECTION: "Item checks",
  SHIPPING: "Shipping",
  VENDOR_RETURNS: "Supplier returns",
  SHIPPING_DISPATCH: "Shipping",
  RMA_RECEIVING: "Return check-in",
  DISPOSITION: "Processing",
  SHIPMENT: "Shipment",
  VENDOR_RETURN: "Supplier return",
  MANUAL_STOCK_RECEIPT: "Manual stock receipt",
  AVAILABLE_STOCK: "Available stock",
  ZONE_STORAGE: "Storage area",
  DEVELOPER: "Developer",
  ADMIN: "Admin",
  MANAGER: "Manager",
  WAREHOUSE_STAFF: "Warehouse Staff",
  EBAY_STAFF: "eBay Staff",
  LABEL_CREATOR: "Label Creator",
  VIEW_ONLY: "View Only",
};

const IDENTIFIER_LABELS: Record<string, string> = {
  RMA_NUMBER: "Return number",
  RETURN_ID: "eBay return number",
  ORDER_ID: "eBay order number",
  ITEM_ID: "eBay item number",
  SKU: "Item ID",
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

export function formatWarehouseLocationLabel(location: {
  code?: string | null;
  name: string;
  locationType?: string | null;
  zone?: string | null;
}): string {
  return location.name;
}

export function formatActivityReason(reason: string): string {
  if (reason === "Initial RMA intake creation") return "Return created.";
  if (reason.startsWith("Carrier tracking update:")) {
    return "The carrier marked this return as delivered. It is ready for check-in.";
  }
  if (reason.startsWith("Receiving closed: Inspection started by")) {
    return "Check-in finished. Sent for item check.";
  }
  if (reason.startsWith("Receiving closed: All expected quantities were received")) {
    return "Check-in finished. Ready for an eBay processing decision.";
  }
  if (reason.startsWith("Receiving closed:")) {
    return `Check-in finished. ${reason.slice("Receiving closed:".length).trim()}`;
  }
  if (reason.startsWith("Physical receiving dock intake for RMA")) return "Items checked in.";

  const checkInCount = reason.match(/^Physical warehouse intake confirmed: (\d+) unit/);
  if (checkInCount) {
    const count = Number(checkInCount[1]);
    return `${count} item${count === 1 ? "" : "s"} checked in.`;
  }
  if (reason.startsWith("Legacy receiving reopened:")) {
    return `Earlier check-in reopened: ${reason.slice("Legacy receiving reopened:".length).trim()}`;
  }
  if (reason.startsWith("Split disposition proposal submitted")) return "Processing decision submitted for review.";
  if (reason.startsWith("Split disposition approved by")) return "Processing decision approved.";
  if (reason.startsWith("Final eBay decision approved")) return "Final eBay decision approved. Return completed.";
  if (reason.startsWith("Approved item decisions were executed")) return "Approved processing decision applied. Return completed.";
  if (reason.startsWith("All ") && (reason.includes("Inspection recommendations submitted") || reason.includes("inspected by"))) {
    const checkedCount = reason.match(/^All (\d+) received line item/);
    const count = checkedCount ? Number(checkedCount[1]) : undefined;
    return `${count === undefined ? "Items" : `${count} item${count === 1 ? "" : "s"}`} checked. Ready for an eBay processing decision.`;
  }
  if (reason.startsWith("Supplier refund decision:")) return reason;
  if (reason.startsWith("Supplier rejected")) return "Supplier rejected the return claim.";
  if (reason.startsWith("Disposition [")) return "Approved processing decision applied to stock.";
  if (reason === "Inventory ledger stock movements executed for split disposition") {
    return "Stock updated for the processing decision.";
  }

  const shipmentReservation = reason.match(/^Outbound reservation for shipment (.+)$/);
  if (shipmentReservation) return `Items set aside for shipment ${shipmentReservation[1]}.`;

  const shipmentSent = reason.match(/^Outbound dispatch via (.+?) tracking: (.+)$/);
  if (shipmentSent) return `Shipped by ${shipmentSent[1]}. Tracking number: ${shipmentSent[2]}.`;

  if (reason.startsWith("Shipment cancellation stock release:")) {
    return `Items made available after shipment cancellation. ${reason.slice("Shipment cancellation stock release:".length).trim()}`;
  }
  if (reason.startsWith("Locked for eBay relisting on account")) return "Items set aside to list again on eBay.";
  if (reason === "Delisted from eBay: stock returned to available inventory") {
    return "Removed from eBay and returned to stock.";
  }
  if (reason === "New check-in images requested") {
    return "Requested new check-in images.";
  }
  if (reason === "New check-in images submitted") {
    return "Submitted new check-in images.";
  }

  return reason;
}

export function formatReportValue(key: string, value: unknown): unknown {
  if (typeof value !== "string") return value;

  if (key === "reason") return formatActivityReason(value);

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
