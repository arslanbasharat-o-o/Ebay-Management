import { describe, expect, it } from "vitest";
import {
  getInventoryStockStatus,
  getPendingIdMarkingEntries,
  hasPendingItemIdMarking,
} from "@/lib/inventory/status";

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

describe("pending eBay item ID marking helpers", () => {
  it("extracts pending listing IDs with account info and deduplicates against pendingItemIds", () => {
    const item = {
      listings: [
        {
          id: "l-1",
          accountName: "hybrid-sales-inc",
          accountCode: "HYB",
          ebayItemId: " 335995751619 ",
          isActive: true,
          itemIdMarkingPending: true,
        },
        {
          id: "l-2",
          accountName: "hybrid-sales-inc",
          accountCode: "HYB",
          ebayItemId: "999888777",
          isActive: true,
          itemIdMarkingPending: false,
        },
      ],
      pendingItemIds: [
        { id: "l-1", ebayItemId: "335995751619" },
        { id: "l-3", ebayItemId: "111222333" },
      ],
    };

    expect(hasPendingItemIdMarking(item)).toBe(true);
    expect(getPendingIdMarkingEntries(item)).toEqual([
      {
        id: "l-1",
        ebayItemId: "335995751619",
        accountName: "hybrid-sales-inc",
        accountCode: "HYB",
        isActive: true,
      },
      {
        id: "l-3",
        ebayItemId: "111222333",
        accountName: null,
        accountCode: null,
        isActive: true,
      },
    ]);
  });

  it("ignores blank item IDs so items without an ID remain in normal inventory", () => {
    const cleanItem = {
      listings: [
        {
          id: "l-1",
          accountName: "Account",
          accountCode: "ACC",
          ebayItemId: "  ",
          isActive: true,
          itemIdMarkingPending: true,
        },
      ],
      pendingItemIds: [],
    };
    expect(hasPendingItemIdMarking(cleanItem)).toBe(false);
    expect(getPendingIdMarkingEntries(cleanItem)).toEqual([]);
  });
});
