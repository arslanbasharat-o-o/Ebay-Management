/**
 * Stock status shown on the inventory list. Non-sellable dispositions (supplier
 * returns, scrap) must not read as a generic "Held" or "Out of stock".
 */
export type InventoryStockStatus =
  | "IN_STOCK"
  | "RETURN_TO_SUPPLIER"
  | "PENDING_DISPOSAL"
  | "HELD"
  | "SCRAPPED"
  | "RETURNED_TO_SUPPLIER"
  | "OUT_OF_STOCK";

interface StockStatusInput {
  available: number;
  onHand: number;
  stateTotals: Record<string, number>;
  returnedQuantity?: number;
  scrappedQuantity?: number;
  hasActiveListings?: boolean;
}

export function getInventoryStockStatus({
  available,
  onHand,
  stateTotals,
  returnedQuantity = 0,
  scrappedQuantity = 0,
  hasActiveListings = false,
}: StockStatusInput): InventoryStockStatus {
  if (available > 0 || (hasActiveListings && onHand > 0)) return "IN_STOCK";
  if ((stateTotals.VENDOR_RETURN_PENDING ?? 0) > 0) return "RETURN_TO_SUPPLIER";
  if ((stateTotals.SCRAP_PENDING ?? 0) > 0) return "PENDING_DISPOSAL";
  if (onHand > 0) return "HELD";
  if (scrappedQuantity > 0) return "SCRAPPED";
  if (returnedQuantity > 0) return "RETURNED_TO_SUPPLIER";
  return "OUT_OF_STOCK";
}
