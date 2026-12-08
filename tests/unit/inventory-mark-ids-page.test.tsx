// @vitest-environment jsdom
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import InventoryPage from "@/app/(dashboard)/inventory/page";
import MarkItemIdsPage from "@/app/(dashboard)/inventory/mark-ids/page";
import { PERMISSIONS } from "@/lib/rbac/roles";

vi.mock("@/components/layout/AppShell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock("@/components/layout/RoleContext", () => ({
  useHasFullAccessRole: () => true,
  useUserPermission: (permission: string) =>
    new Set<string>([
      PERMISSIONS.INVENTORY_VIEW,
      PERMISSIONS.INVENTORY_VIEW_STOCK,
      PERMISSIONS.INVENTORY_ADJUST,
      PERMISSIONS.INVENTORY_MARK_ITEM_ID,
      PERMISSIONS.EBAY_ACCOUNT_VIEW,
      PERMISSIONS.SHIPPING_CREATE_ORDER,
    ]).has(permission),
}));

vi.mock("@/lib/ui/use-workflow-alerts", () => ({
  useWorkflowAlerts: () => ({ counts: { "/inventory/mark-ids": 1 }, unreadCount: 0 }),
  workflowFetch: (...args: Parameters<typeof fetch>) => fetch(...args),
}));

vi.mock("@/components/ui/searchable-select", () => ({
  SearchableSelect: ({ options, onChange, ...props }: any) => (
    <select
      aria-label={props["aria-label"] ?? props.placeholder ?? "Select"}
      value={props.value}
      onChange={(event) => onChange(event.target.value)}
    >
      {options.map((option: any) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  ),
}));

function buildInventoryPayload(pending: boolean) {
  return [
    {
      sku: "335995751619",
      productId: "prod-mark-1",
      name: "Banpresto Shanks Figure",
      description: null,
      ebayPriceCents: 1999,
      unitCostCents: null,
      imageUrl: null,
      onHand: 5,
      allocated: 0,
      available: 5,
      returnedQuantity: 0,
      scrappedQuantity: 0,
      stateTotals: { AVAILABLE: 5 },
      locations: [
        { locationId: "loc-1", code: "STOCK", name: "Main storage", locationType: "AVAILABLE_STOCK", state: "AVAILABLE", quantity: 5 },
        { locationId: "loc-1", code: "STOCK", name: "Main storage", locationType: "AVAILABLE_STOCK", state: "SHIPPED", quantity: 1 },
      ],
      listings: [
        {
          id: "list-mark-1",
          ebayAccountId: "acc-1",
          accountName: "hybrid-sales-inc",
          accountCode: "HYB",
          ebayItemId: "335995751619",
          listedPriceCents: 1999,
          isActive: true,
          itemIdMarkingPending: pending,
          itemIdMarkedAt: pending ? null : "2026-12-01T15:00:00.000Z",
        },
      ],
      pendingItemIds: [],
    },
    {
      sku: "NORMAL-SKU-1",
      productId: "prod-normal-1",
      name: "Normal In Stock Part",
      description: null,
      ebayPriceCents: 5000,
      unitCostCents: null,
      imageUrl: null,
      onHand: 2,
      allocated: 0,
      available: 2,
      returnedQuantity: 0,
      scrappedQuantity: 0,
      stateTotals: { AVAILABLE: 2 },
      locations: [{ locationId: "loc-1", code: "STOCK", name: "Stock", locationType: "AVAILABLE_STOCK", state: "AVAILABLE", quantity: 2 }],
      listings: [
        {
          id: "list-normal-1",
          ebayAccountId: "acc-1",
          accountName: "hybrid-sales-inc",
          accountCode: "HYB",
          ebayItemId: "999000111",
          listedPriceCents: 5000,
          isActive: true,
          itemIdMarkingPending: false,
          itemIdMarkedAt: "2026-12-01T10:00:00.000Z",
        },
      ],
      pendingItemIds: [],
    },
  ];
}

describe("Inventory & Mark item IDs workflow split", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("hides pending-marking items from main Inventory and shows top link to /inventory/mark-ids", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((url: string) => {
        if (url === "/api/inventory") {
          return Promise.resolve({
            ok: true,
            json: async () => ({ data: buildInventoryPayload(true) }),
          });
        }
        if (url === "/api/accounts") {
          return Promise.resolve({
            ok: true,
            json: async () => ({ accounts: [] }),
          });
        }
        return Promise.resolve({ ok: true, json: async () => ({}) });
      })
    );

    render(<InventoryPage />);

    await screen.findByText("Normal In Stock Part");
    expect(screen.queryByText("Banpresto Shanks Figure")).toBeNull();
    expect(screen.queryByText("Mark ID on item")).toBeNull();
    expect(screen.queryByRole("button", { name: "Confirm marked" })).toBeNull();

    const markIdsLink = screen.getByRole("link", { name: /Mark item IDs/i });
    expect(markIdsLink.getAttribute("href")).toBe("/inventory/mark-ids");
  });

  it("confirms ID marking on /inventory/mark-ids so the item moves back to inventory", async () => {
    let stillPending = true;
    const fetchMock = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (url === "/api/inventory") {
        return Promise.resolve({
          ok: true,
          json: async () => ({ data: buildInventoryPayload(stillPending) }),
        });
      }
      if (url === "/api/inventory/items/prod-mark-1/listings/list-mark-1" && init?.method === "PATCH") {
        stillPending = false;
        return Promise.resolve({ ok: true, json: async () => ({ data: { id: "list-mark-1", itemIdMarkingPending: false } }) });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<MarkItemIdsPage />);

    await screen.findByText("Banpresto Shanks Figure");
    expect(screen.queryByText("Normal In Stock Part")).toBeNull();
    expect(screen.getByText("Main storage (5)")).toBeDefined();
    expect(screen.queryByText("Main storage (5), Main storage (1)")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Confirm marked" }));

    await waitFor(() => {
      expect(screen.getByText("No items need eBay item ID marking.")).toBeDefined();
    });

    const patchCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        url === "/api/inventory/items/prod-mark-1/listings/list-mark-1" &&
        (init as RequestInit)?.method === "PATCH"
    );
    expect(patchCall).toBeDefined();
    expect(JSON.parse((patchCall![1] as RequestInit).body as string)).toEqual({
      markItemIdComplete: true,
      expectedEbayItemId: "335995751619",
    });
  });

  it("uses check-in photos as fallback preview on /inventory/mark-ids and lets operators flip through multiple shots", async () => {
    const payloadWithCheckinFallback = buildInventoryPayload(true).map((entry) =>
      entry.productId === "prod-mark-1"
        ? {
            ...entry,
            imageUrl: null,
            checkinPhotos: [
              {
                id: "att-chk-1",
                url: "/api/storage/attachment/att-chk-1",
                fileName: "package-front.jpg",
                mimeType: "image/jpeg",
                fileSizeBytes: 18432,
                category: "RECEIVING_PHOTO",
              },
              {
                id: "att-chk-2",
                url: "/api/storage/attachment/att-chk-2",
                fileName: "unit-closeup.jpg",
                mimeType: "image/jpeg",
                fileSizeBytes: 24576,
                category: "RECEIVING_PHOTO",
              },
            ],
          }
        : entry
    );

    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((url: string) => {
        if (url === "/api/inventory") {
          return Promise.resolve({
            ok: true,
            json: async () => ({ data: payloadWithCheckinFallback }),
          });
        }
        return Promise.resolve({ ok: true, json: async () => ({}) });
      })
    );

    render(<MarkItemIdsPage />);

    await screen.findByText("Banpresto Shanks Figure");
    const thumbImg = screen.getByAltText("Check-in photo for Banpresto Shanks Figure");
    expect(thumbImg.getAttribute("src")).toBe("/api/storage/attachment/att-chk-1");
    expect(screen.getByRole("button", { name: "Check-in photos (2)" })).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Inspect check-in photo for Banpresto Shanks Figure" }));

    expect(await screen.findByText("package-front.jpg")).toBeDefined();
    expect(screen.getByText("1 / 2")).toBeDefined();
    expect(screen.getByText("Check-in photo")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Next photo" }));
    expect(await screen.findByText("unit-closeup.jpg")).toBeDefined();
    expect(screen.getByText("2 / 2")).toBeDefined();
  });
});
