import { describe, it, expect, vi, beforeEach } from "vitest";

describe("Admin Delete Controls & Edit Powers", () => {
  it("validates that inventory stock status considers active eBay listings as in stock", async () => {
    const { getInventoryStockStatus } = await import("@/lib/inventory/status");

    // Item with onHand > 0 and active eBay listings must show IN_STOCK, never HELD
    const statusWithListing = getInventoryStockStatus({
      available: 0,
      onHand: 1,
      stateTotals: { QUARANTINE: 1 },
      hasActiveListings: true,
    });
    expect(statusWithListing).toBe("IN_STOCK");

    // Item without listings and available = 0 defaults to HELD
    const statusWithoutListing = getInventoryStockStatus({
      available: 0,
      onHand: 1,
      stateTotals: { QUARANTINE: 1 },
      hasActiveListings: false,
    });
    expect(statusWithoutListing).toBe("HELD");
  });

  it("checks that RMA statuses include valid lifecycle values", async () => {
    const { RMA_STATUSES } = await import("@/lib/rma/states");
    expect(RMA_STATUSES).toContain("DRAFT");
    expect(RMA_STATUSES).toContain("AWAITING_SHIPMENT");
    expect(RMA_STATUSES).toContain("RECEIVED");
    expect(RMA_STATUSES).toContain("COMPLETED");
    expect(RMA_STATUSES).toContain("CANCELLED");
  });
});
