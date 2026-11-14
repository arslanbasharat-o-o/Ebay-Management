import { describe, expect, it } from "vitest";
import {
  getInspectionLineItemState,
  isInspectionLineItemComplete,
} from "@/lib/inspection/states";

describe("inspection line item states", () => {
  it("keeps an item pending until at least one session is complete", () => {
    expect(getInspectionLineItemState([])).toBe("PENDING");
    expect(getInspectionLineItemState([{ completedAt: null }])).toBe("PENDING");
    expect(isInspectionLineItemComplete([{ completedAt: null }])).toBe(false);
  });

  it("marks an item complete when a completed inspection exists", () => {
    expect(
      getInspectionLineItemState([{ completedAt: new Date("2026-01-01T00:00:00Z") }])
    ).toBe("COMPLETED");
    expect(
      isInspectionLineItemComplete([
        { completedAt: null },
        { completedAt: new Date("2026-01-01T00:00:00Z") },
      ])
    ).toBe(true);
  });
});
