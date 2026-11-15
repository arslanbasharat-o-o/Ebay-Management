import { describe, expect, it } from "vitest";
import { canUseInventoryMovementReference, canUseInventoryMovementTransition } from "@/lib/inventory/states";

describe("inventory movement contracts", () => {
  it("records manual opening stock as a source-less receipt into available inventory", () => {
    expect(canUseInventoryMovementTransition("MANUAL_RECEIPT", null, "AVAILABLE")).toBe(true);
    expect(canUseInventoryMovementReference("MANUAL_RECEIPT", "MANUAL_STOCK_RECEIPT")).toBe(true);
    expect(canUseInventoryMovementTransition("MANUAL_RECEIPT", "QUARANTINE", "AVAILABLE")).toBe(false);
  });

  it("keeps removed stock as a terminal cleanup state", () => {
    expect(canUseInventoryMovementTransition("CYCLE_COUNT_ADJUSTMENT", "RESERVED_FOR_LISTING", "REMOVED")).toBe(true);
    expect(canUseInventoryMovementTransition("CYCLE_COUNT_ADJUSTMENT", "REMOVED", "AVAILABLE")).toBe(false);
  });
});
