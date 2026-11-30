import { describe, it, expect } from "vitest";
import { formatActivityReason, formatDisplayValue } from "@/lib/ui/display-labels";
import { resolvePageTitle } from "@/lib/ui/page-titles";

describe("Return timeline labels & incoming stock page titles", () => {
  it("formats current inspection and receiving activity reasons cleanly", () => {
    expect(
      formatActivityReason("All 2 received line item(s) inspected by Alex. Ready for eBay staff to choose the next step.")
    ).toBe("2 items checked. Ready for an eBay processing decision.");

    expect(
      formatActivityReason("Receiving closed: All expected quantities were received.")
    ).toBe("Check-in finished. Ready for an eBay processing decision.");

    expect(formatActivityReason("Supplier rejected return and refund claim")).toBe(
      "Supplier rejected the return claim."
    );

    expect(formatDisplayValue("INBOUND_SHIPMENT_RECEIPT")).toBe(
      "Incoming stock shipment checked in"
    );
  });

  it("resolves incoming stock route page titles cleanly", () => {
    expect(resolvePageTitle("/inventory/incoming")).toBe("Incoming stock | eBay Management");
    expect(resolvePageTitle("/inventory/incoming/123")).toBe("Incoming shipment | eBay Management");
  });
});
