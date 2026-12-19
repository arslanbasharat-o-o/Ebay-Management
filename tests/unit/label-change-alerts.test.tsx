// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import {
  buildLabelChangeSummary,
  buildLabelRemovedSummary,
  formatShipmentRef,
  getRelatedShipmentUserIds,
} from "@/lib/shipping/label-change";
import { isCriticalAlertType } from "@/lib/notifications/critical";
import type { CriticalAlertItem } from "@/lib/notifications/critical";

const mockAlerts: CriticalAlertItem[] = [];
const mockWorkflowFetch = vi.fn();

vi.mock("@/lib/ui/use-workflow-alerts", () => ({
  useWorkflowAlerts: () => ({
    counts: {},
    unreadCount: mockAlerts.length,
    criticalAlerts: mockAlerts,
  }),
  workflowFetch: (...args: unknown[]) => mockWorkflowFetch(...args),
}));

vi.mock("sonner", () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
  },
}));

import { CriticalAlertDrop } from "@/components/layout/CriticalAlertDrop";

describe("label change helpers", () => {
  it("formats shipment references with external order id first", () => {
    expect(formatShipmentRef("23-15480-13174", "SHIP-2026-000058")).toBe("Order #23-15480-13174");
    expect(formatShipmentRef("  ", "SHIP-2026-000058")).toBe("SHIP-2026-000058");
    expect(formatShipmentRef(null, null)).toBe("Shipment");
  });

  it("summarizes file, carrier, and tracking changes", () => {
    expect(
      buildLabelChangeSummary(
        { fileName: "Keith.pdf", carrier: "UPS", trackingNumber: "1Z0B8V360334611456" },
        { fileName: "Keith1.pdf", carrier: "UPS", trackingNumber: "1Z0B8V360323888876" }
      )
    ).toBe(
      "Changed label Keith.pdf → Keith1.pdf, tracking 1Z0B8V360334611456 → 1Z0B8V360323888876. Check the latest label before shipping."
    );
  });

  it("summarizes label removal with filename and tracking", () => {
    expect(
      buildLabelRemovedSummary({ fileName: "Keith.pdf", trackingNumber: "1Z0B8V360334611456" })
    ).toBe("Removed shipping label (Keith.pdf, tracking 1Z0B8V360334611456). Do not ship with the previous label.");
  });

  it("deduplicates related shipment user ids", () => {
    expect(
      getRelatedShipmentUserIds({
        createdBy: "user-1",
        labelUploadedBy: "user-1",
        dispatchedBy: "user-2",
      })
    ).toEqual(["user-1", "user-2"]);
  });

  it("classifies critical alert types", () => {
    expect(isCriticalAlertType("SHIPPING_LABEL_CHANGED")).toBe(true);
    expect(isCriticalAlertType("SHIPPING_LABEL_REMOVED")).toBe(true);
    expect(isCriticalAlertType("SHIPPING_TRACKING_CHANGED")).toBe(true);
    expect(isCriticalAlertType("SHIPPING_LABEL_READY")).toBe(false);
  });
});

describe("CriticalAlertDrop", () => {
  beforeEach(() => {
    mockAlerts.length = 0;
    mockWorkflowFetch.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders nothing when there are no unread critical alerts", () => {
    const { container } = render(<CriticalAlertDrop />);
    expect(container.querySelector('[data-testid="critical-alert-drop"]')).toBeNull();
  });

  it("shows unread critical alerts, expands extras, and acknowledges via PATCH", async () => {
    mockAlerts.push(
      {
        id: "11111111-1111-4111-8111-111111111111",
        type: "SHIPPING_LABEL_CHANGED",
        title: "Label changed: Order #23-15480-13174",
        message: "Updated by Zeeshan Azam. Changed label Keith.pdf → Keith1.pdf.",
        linkUrl: "/shipping/2668263b-6bfc-40de-baf9-ec8e2e1df699",
        createdAt: new Date().toISOString(),
      },
      {
        id: "22222222-2222-4222-8222-222222222222",
        type: "SHIPPING_LABEL_REMOVED",
        title: "Label removed: Order #11-22222-33333",
        message: "Updated by Saud. Removed shipping label (old.pdf).",
        linkUrl: "/shipping/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
        createdAt: new Date().toISOString(),
      }
    );

    mockWorkflowFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ success: true }),
    });

    render(<CriticalAlertDrop />);

    expect(screen.getByTestId("critical-alert-drop")).toBeTruthy();
    expect(screen.getByText("Label changed: Order #23-15480-13174")).toBeTruthy();
    expect(screen.queryByText("Label removed: Order #11-22222-33333")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "+1 more" }));
    expect(screen.getByText("Label removed: Order #11-22222-33333")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: 'Acknowledge "Label changed: Order #23-15480-13174"' }));

    await waitFor(() => {
      expect(mockWorkflowFetch).toHaveBeenCalledWith("/api/notifications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: "11111111-1111-4111-8111-111111111111" }),
      });
    });

    await waitFor(() => {
      expect(screen.queryByText("Label changed: Order #23-15480-13174")).toBeNull();
    });
  });
});
