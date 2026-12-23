// @vitest-environment jsdom
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import ShippingWorkstationDetailPage from "@/app/(dashboard)/shipping/[id]/page";
import { RoleProvider } from "@/components/layout/RoleContext";
import { SidebarProvider } from "@/components/layout/SidebarContext";
import { PERMISSIONS, ROLES } from "@/lib/rbac/roles";

vi.mock("next/navigation", () => ({
  usePathname: () => "/shipping/ship-1",
  useParams: () => ({ id: "ship-1" }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

vi.mock("next-themes", () => ({
  useTheme: () => ({ theme: "light", setTheme: vi.fn() }),
}));

function buildShipment(itemOverrides: Record<string, unknown> = {}, shipmentOverrides: Record<string, unknown> = {}) {
  return {
    id: "ship-1",
    shipmentNumber: "SHIP-2026-000115",
    externalOrderId: "25-15571-70629",
    customerName: "Jane Buyer",
    purpose: "ORDER",
    status: "PENDING",
    createdAt: new Date().toISOString(),
    ebayAccount: { id: "acc-1", accountName: "Test Store" },
    shippingAddress: { city: "Austin", state: "TX", country: "US" },
    availableSerials: [],
    labelChangeEvents: [],
    items: [
      {
        id: "line-1",
        sku: "900145263511",
        productId: "prod-1",
        title: "ACDelco PF47E Oil Filter",
        isSerialized: false,
        requestedQuantity: 1,
        pickedQuantity: 0,
        packedQuantity: 0,
        imageUrl: "/api/storage/attachment/att-1",
        imageFileName: "filter.jpg",
        imageMimeType: "image/jpeg",
        imageSizeBytes: 12345,
        imageSource: "CATALOG",
        checkinPhotos: [],
        ...itemOverrides,
      },
    ],
    ...shipmentOverrides,
  };
}

function renderShippingDetail() {
  return render(
    <RoleProvider
      role={ROLES.WAREHOUSE_STAFF}
      roles={[ROLES.WAREHOUSE_STAFF]}
      permissions={[
        PERMISSIONS.SHIPPING_VIEW,
        PERMISSIONS.SHIPPING_PICK,
        PERMISSIONS.SHIPPING_PACK,
        PERMISSIONS.SHIPPING_DISPATCH,
        PERMISSIONS.INVENTORY_VIEW,
      ]}
    >
      <SidebarProvider>
        <ShippingWorkstationDetailPage />
      </SidebarProvider>
    </RoleProvider>
  );
}

describe("Shipping detail Gather items photos", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("renders item photo thumbnail, title, and allows gathering when photo exists", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((url: string) => {
        if (url === "/api/shipping/ship-1") {
          return Promise.resolve({ ok: true, json: async () => ({ success: true, data: buildShipment() }) });
        }
        return Promise.resolve({ ok: true, json: async () => ({ counts: {}, unreadCount: 0, criticalAlerts: [] }) });
      })
    );

    renderShippingDetail();

    expect(await screen.findByText("ACDelco PF47E Oil Filter")).toBeDefined();
    const img = screen.getByAltText("ACDelco PF47E Oil Filter") as HTMLImageElement;
    expect(img.getAttribute("src")).toBe("/api/storage/attachment/att-1");

    const gatherBtn = screen.getByRole("button", { name: "Gather item" }) as HTMLButtonElement;
    expect(gatherBtn.disabled).toBe(false);
  });

  it("blocks gathering without a photo and unlocks after warehouse staff uploads one", async () => {
    let hasPhoto = false;
    const fetchMock = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (url === "/api/shipping/ship-1") {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            success: true,
            data: buildShipment(
              hasPhoto
                ? { imageUrl: "/api/storage/attachment/att-new", imageSource: "CATALOG" }
                : { imageUrl: null, imageFileName: null, imageMimeType: null, imageSizeBytes: null, imageSource: null }
            ),
          }),
        });
      }
      if (url === "/api/storage/presign" && init?.method === "POST") {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            success: true,
            data: {
              uploadUrl: "https://storage.example.test/photos/new.jpg",
              uploadHeaders: { "Content-Type": "image/jpeg" },
              fileKey: "photos/inventory_item/prod-1/2026/new.jpg",
            },
          }),
        });
      }
      if (url === "https://storage.example.test/photos/new.jpg" && init?.method === "PUT") {
        return Promise.resolve({ ok: true, status: 200 });
      }
      if (url === "/api/inventory/items/prod-1/image" && init?.method === "POST") {
        hasPhoto = true;
        return Promise.resolve({
          ok: true,
          json: async () => ({ success: true, data: { attachmentId: "att-new" } }),
        });
      }
      return Promise.resolve({ ok: true, json: async () => ({ counts: {}, unreadCount: 0, criticalAlerts: [] }) });
    });
    vi.stubGlobal("fetch", fetchMock);

    renderShippingDetail();

    const gatherBtn = (await screen.findByRole("button", { name: "Gather item" })) as HTMLButtonElement;
    expect(gatherBtn.disabled).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Add photo *" }));
    expect(await screen.findByRole("heading", { name: "Add item photo" })).toBeDefined();

    const input = screen.getByLabelText("Choose item photo", { selector: "input" }) as HTMLInputElement;
    fireEvent.change(input, {
      target: { files: [new File(["jpeg"], "filter.jpg", { type: "image/jpg" })] },
    });

    await waitFor(() => {
      expect(screen.getByText("Photo saved for 900145263511.")).toBeDefined();
    });

    await waitFor(() => {
      const updatedGatherBtn = screen.getByRole("button", { name: "Gather item" }) as HTMLButtonElement;
      expect(updatedGatherBtn.disabled).toBe(false);
    });
  });

  it("keeps Gather item enabled for GIFT shipments without a photo", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((url: string) => {
        if (url === "/api/shipping/ship-1") {
          return Promise.resolve({
            ok: true,
            json: async () => ({
              success: true,
              data: buildShipment(
                { sku: "GIFT", productId: null, title: null, imageUrl: null, imageSource: null },
                { purpose: "GIFT" }
              ),
            }),
          });
        }
        return Promise.resolve({ ok: true, json: async () => ({ counts: {}, unreadCount: 0, criticalAlerts: [] }) });
      })
    );

    renderShippingDetail();

    const gatherBtn = (await screen.findByRole("button", { name: "Gather item" })) as HTMLButtonElement;
    expect(gatherBtn.disabled).toBe(false);
  });
});
