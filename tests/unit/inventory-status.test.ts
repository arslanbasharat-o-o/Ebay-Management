import { describe, expect, it } from "vitest";
import { getInventoryStockStatus } from "@/lib/inventory/status";

const base = { available: 0, onHand: 0, stateTotals: {} as Record<string, number> };

describe("getInventoryStockStatus", () => {
  it("reports sellable stock first", () => {
    expect(getInventoryStockStatus({ ...base, available: 2, onHand: 2 })).toBe("IN_STOCK");
  });

  it("distinguishes supplier returns and pending disposal from a plain hold", () => {
    expect(
      getInventoryStockStatus({ ...base, onHand: 3, stateTotals: { VENDOR_RETURN_PENDING: 3 } })
    ).toBe("RETURN_TO_SUPPLIER");
    expect(
      getInventoryStockStatus({ ...base, onHand: 1, stateTotals: { SCRAP_PENDING: 1 } })
    ).toBe("PENDING_DISPOSAL");
    expect(
      getInventoryStockStatus({ ...base, onHand: 2, stateTotals: { QUARANTINE: 2 } })
    ).toBe("HELD");
  });

  it("does not report scrapped or returned history while units are still on hand", () => {
    expect(
      getInventoryStockStatus({ ...base, onHand: 2, scrappedQuantity: 3, stateTotals: { QUARANTINE: 2 } })
    ).toBe("HELD");
  });

  it("labels fully disposed and fully returned items correctly", () => {
    expect(getInventoryStockStatus({ ...base, scrappedQuantity: 4 })).toBe("SCRAPPED");
    expect(getInventoryStockStatus({ ...base, returnedQuantity: 4 })).toBe("RETURNED_TO_SUPPLIER");
    expect(getInventoryStockStatus(base)).toBe("OUT_OF_STOCK");
  });
});
