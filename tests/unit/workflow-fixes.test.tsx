// @vitest-environment jsdom
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import ReceiveAndCheckQueuePage from "@/app/(dashboard)/receiving/page";
import IncomingStockPage from "@/app/(dashboard)/inventory/incoming/page";
import { RoleProvider } from "@/components/layout/RoleContext";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { isDeliveredForReceivingQueue, RECEIVING_QUEUE_STATUSES } from "@/lib/receiving/states";
import { PERMISSIONS, ROLES } from "@/lib/rbac/roles";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/receiving",
}));

vi.mock("@/components/layout/AppShell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

describe("Check-in queue, inline supplier button, and incoming shipment cost gating", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("excludes undelivered ACCEPTED returns from RECEIVING_QUEUE_STATUSES while keeping delivered returns ready", () => {
    expect(RECEIVING_QUEUE_STATUSES).not.toContain("ACCEPTED");
    expect(RECEIVING_QUEUE_STATUSES).not.toContain("AWAITING_SHIPMENT");
    expect(RECEIVING_QUEUE_STATUSES).not.toContain("IN_TRANSIT");
    expect(RECEIVING_QUEUE_STATUSES).toContain("DELIVERED_AWAITING_PHYSICAL_RECEIPT");

    expect(isDeliveredForReceivingQueue({ status: "ACCEPTED", trackingStatus: "LABEL_CREATED" })).toBe(false);
    expect(isDeliveredForReceivingQueue({ status: "ACCEPTED", trackingStatus: null })).toBe(false);
    expect(isDeliveredForReceivingQueue({ status: "ACCEPTED", trackingStatus: "DELIVERED" })).toBe(true);
    expect(isDeliveredForReceivingQueue({ status: "DELIVERED_AWAITING_PHYSICAL_RECEIPT", trackingStatus: "DELIVERED" })).toBe(true);
  });

  it("links Receive & check orders and tracking status to the return detail page", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (url === "/api/receiving") {
          return Promise.resolve({
            ok: true,
            json: async () => ({
              success: true,
              data: [
                {
                  id: "rma-delivered-1",
                  orderId: "12-34567-89012",
                  rmaNumber: "RMA-2026-000010",
                  status: "DELIVERED_AWAITING_PHYSICAL_RECEIPT",
                  carrier: "USPS",
                  trackingNumber: "9400111899223190001234",
                  trackingStatus: "DELIVERED",
                  ebayAccount: { accountName: "txparts-main" },
                  lineItems: [{ id: "li-1" }],
                },
              ],
            }),
          });
        }
        return Promise.resolve({ ok: true, json: async () => ({}) });
      })
    );

    render(
      <RoleProvider role={ROLES.WAREHOUSE_STAFF}>
        <ReceiveAndCheckQueuePage />
      </RoleProvider>
    );

    const orderLink = (await screen.findByRole("link", { name: "Order #12-34567-89012" })) as HTMLAnchorElement;
    expect(orderLink.getAttribute("href")).toBe("/rma/rma-delivered-1");
    expect(screen.getByText(/USPS · Delivered/)).toBeDefined();

    const statusLink = screen.getByRole("link", { name: "Ready to check in" }) as HTMLAnchorElement;
    expect(statusLink.getAttribute("href")).toBe("/rma/rma-delivered-1");

    const checkInLink = screen.getByRole("link", { name: "Check in" }) as HTMLAnchorElement;
    expect(checkInLink.getAttribute("href")).toBe("/receiving/rma-delivered-1");
  });

  it("shows an Add new supplier action inside SearchableSelect when no suppliers exist", async () => {
    const onCreate = vi.fn();
    render(
      <SearchableSelect
        aria-label="Supplier"
        options={[]}
        emptyText="No suppliers added yet."
        footerAction={{
          label: "Add new supplier",
          onClick: onCreate,
        }}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Supplier" }));
    const addButton = await screen.findByRole("button", { name: "Add new supplier" });
    fireEvent.click(addButton);
    expect(onCreate).toHaveBeenCalledTimes(1);
  });

  it("hides unit cost input on Incoming stock when user lacks INVENTORY_PRICE_MANAGE", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (String(url).startsWith("/api/inventory/incoming")) {
          return Promise.resolve({ ok: true, json: async () => ({ success: true, data: [] }) });
        }
        if (String(url) === "/api/inventory") {
          return Promise.resolve({ ok: true, json: async () => ({ data: [] }) });
        }
        return Promise.resolve({ ok: true, json: async () => ({ counts: {}, unreadCount: 0 }) });
      })
    );

    render(
      <RoleProvider
        role={ROLES.EBAY_STAFF}
        permissions={[
          PERMISSIONS.INVENTORY_VIEW,
          PERMISSIONS.INVENTORY_VIEW_STOCK,
          PERMISSIONS.SHIPPING_CREATE_ORDER,
          PERMISSIONS.INVENTORY_ADJUST,
        ]}
      >
        <IncomingStockPage />
      </RoleProvider>
    );

    const newBtn = await screen.findByRole("button", { name: /New incoming shipment/i });
    fireEvent.click(newBtn);

    fireEvent.change(screen.getByPlaceholderText("New SKU"), { target: { value: "SKU-100" } });
    fireEvent.change(screen.getByPlaceholderText("New item name"), { target: { value: "Brake Rotor" } });
    fireEvent.click(screen.getByRole("button", { name: /Add new SKU/i }));

    await waitFor(() => {
      expect(screen.getByLabelText("Expected quantity for SKU-100")).toBeDefined();
    });
    expect(screen.queryByLabelText("Unit cost for SKU-100")).toBeNull();
  });
});
