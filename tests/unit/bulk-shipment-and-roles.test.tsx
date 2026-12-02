// @vitest-environment jsdom
import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import InventoryPage from "@/app/(dashboard)/inventory/page";
import ShippingWorkstationDetailPage from "@/app/(dashboard)/shipping/[id]/page";
import { UserManagement } from "@/components/settings/UserManagement";
import { RoleProvider } from "@/components/layout/RoleContext";
import { SidebarProvider } from "@/components/layout/SidebarContext";
import { PERMISSIONS, ROLES } from "@/lib/rbac/roles";
import { canPerformShipmentAction, canTransitionShipment, OPEN_SHIPMENT_STATUSES } from "@/lib/shipping/states";
import { formatDisplayValue } from "@/lib/ui/display-labels";

vi.mock("next/navigation", () => ({
  usePathname: () => "/inventory",
  useParams: () => ({ id: "shp-test-1" }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

vi.mock("next-themes", () => ({
  useTheme: () => ({ theme: "light", setTheme: vi.fn() }),
}));

describe("AWAITING_LABEL shipment workflow states", () => {
  it("supports transitioning picked orders to AWAITING_LABEL and then PACKED on label upload", () => {
    expect(OPEN_SHIPMENT_STATUSES).toContain("AWAITING_LABEL");
    expect(canTransitionShipment("PENDING", "AWAITING_LABEL")).toBe(true);
    expect(canTransitionShipment("PICKING", "AWAITING_LABEL")).toBe(true);
    expect(canTransitionShipment("AWAITING_LABEL", "PACKED")).toBe(true);
    expect(canTransitionShipment("AWAITING_LABEL", "DISPATCHED")).toBe(false);
    expect(canPerformShipmentAction("AWAITING_LABEL", "UPLOAD_LABEL")).toBe(true);
    expect(canPerformShipmentAction("AWAITING_LABEL", "DISPATCH")).toBe(false);
    expect(formatDisplayValue("AWAITING_LABEL")).toBe("Needs label");
    expect(formatDisplayValue("LABEL_CREATOR")).toBe("Label Creator");
  });
});

describe("UserManagement multi-role & Label Creator UI", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("renders multi-role badges and submits multiple roles including Label Creator", async () => {
    const fetchMock = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (url === "/api/admin/users" && (!init || !init.method || init.method === "GET")) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              users: [
                {
                  id: "u-1",
                  name: "Sam Labeler",
                  email: "sam@txparts.test",
                  role: ROLES.EBAY_STAFF,
                  roles: [ROLES.EBAY_STAFF, ROLES.LABEL_CREATOR],
                  status: "ACTIVE",
                  twoFactorEnabled: false,
                  createdAt: "2026-01-01T00:00:00.000Z",
                  permissionOverrides: {},
                },
              ],
            }),
        });
      }
      if (url === "/api/admin/users/u-1" && init?.method === "PATCH") {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ success: true }),
        });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
    });
    global.fetch = fetchMock;

    render(<UserManagement currentUserId="admin-1" canManageAccess />);

    await waitFor(() => {
      expect(screen.getByText("Sam Labeler")).toBeDefined();
      expect(screen.getByText("eBay Staff")).toBeDefined();
      expect(screen.getByText("Label Creator")).toBeDefined();
    });

    fireEvent.click(screen.getByRole("button", { name: "Edit Sam Labeler" }));
    const managerCheckbox = await screen.findByLabelText(/Manager/i);
    fireEvent.click(managerCheckbox);
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      const patchCall = fetchMock.mock.calls.find(
        ([url, init]) => url === "/api/admin/users/u-1" && (init as RequestInit)?.method === "PATCH"
      );
      expect(patchCall).toBeDefined();
      const body = JSON.parse((patchCall![1] as RequestInit).body as string);
      expect(body.roles).toEqual([ROLES.EBAY_STAFF, ROLES.LABEL_CREATOR, ROLES.MANAGER]);
      expect(body.role).toBe(ROLES.EBAY_STAFF);
    });
  });
});

describe("Inventory page bulk order shipment creation", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("lets eBay staff select multiple inventory items with quantities and create a single shipment", async () => {
    const fetchMock = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (url === "/api/inventory") {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              data: [
                {
                  productId: "p-1",
                  sku: "SKU-ALPHA",
                  name: "Alpha Control Board",
                  description: null,
                  ebayPriceCents: 4500,
                  unitCostCents: null,
                  imageUrl: null,
                  available: 5,
                  onHand: 5,
                  allocated: 0,
                  hold: 0,
                  repair: 0,
                  vendorReturn: 0,
                  scrap: 0,
                  locations: [],
                  listings: [
                    {
                      id: "l-1",
                      ebayAccountId: "acc-1",
                      accountName: "TX Parts Main",
                      accountCode: "TXP",
                      ebayItemId: "111222",
                      listedPriceCents: 4500,
                      isActive: true,
                    },
                  ],
                },
                {
                  productId: "p-2",
                  sku: "SKU-BETA",
                  name: "Beta Sensor Kit",
                  description: null,
                  ebayPriceCents: 2500,
                  unitCostCents: null,
                  imageUrl: null,
                  available: 4,
                  onHand: 4,
                  allocated: 0,
                  hold: 0,
                  repair: 0,
                  vendorReturn: 0,
                  scrap: 0,
                  locations: [],
                  listings: [],
                },
              ],
            }),
        });
      }
      if (url === "/api/accounts") {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              accounts: [{ id: "acc-1", accountName: "TX Parts Main", accountCode: "TXP", isActive: true }],
            }),
        });
      }
      if (url === "/api/shipping" && init?.method === "POST") {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              success: true,
              data: { id: "shp-1", shipmentNumber: "SHIP-2026-000010" },
            }),
        });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
    });
    global.fetch = fetchMock;

    render(
      <RoleProvider
        role={ROLES.EBAY_STAFF}
        roles={[ROLES.EBAY_STAFF]}
        permissions={[PERMISSIONS.INVENTORY_VIEW, PERMISSIONS.INVENTORY_VIEW_STOCK, PERMISSIONS.SHIPPING_CREATE_ORDER, PERMISSIONS.EBAY_ACCOUNT_VIEW]}
      >
        <SidebarProvider>
          <InventoryPage />
        </SidebarProvider>
      </RoleProvider>
    );

    await waitFor(() => {
      expect(screen.getByText("Alpha Control Board")).toBeDefined();
      expect(screen.getByText("Beta Sensor Kit")).toBeDefined();
    });

    fireEvent.click(screen.getByLabelText("Select Alpha Control Board for bulk shipment"));
    fireEvent.click(screen.getByLabelText("Select Beta Sensor Kit for bulk shipment"));
    fireEvent.click(screen.getByRole("button", { name: /Create bulk shipment \(2\)/i }));

    fireEvent.change(await screen.findByLabelText(/Customer name/i), { target: { value: "Jane Buyer" } });
    fireEvent.change(screen.getByLabelText(/eBay order #/i), { target: { value: "12-34567-89012" } });
    fireEvent.click(screen.getByLabelText("Delivery company"));
    fireEvent.click(await screen.findByRole("option", { name: "USPS" }));
    fireEvent.change(screen.getByLabelText(/Tracking number/i), { target: { value: "9400111899223190001234" } });

    const alphaQtyInput = document.getElementById("bulk-qty-SKU-ALPHA") as HTMLInputElement;
    fireEvent.change(alphaQtyInput, { target: { value: "3" } });

    fireEvent.click(screen.getByRole("button", { name: "Create shipment" }));

    await waitFor(() => {
      const postCall = fetchMock.mock.calls.find(
        ([url, init]) => url === "/api/shipping" && (init as RequestInit)?.method === "POST"
      );
      expect(postCall).toBeDefined();
      const body = JSON.parse((postCall![1] as RequestInit).body as string);
      expect(body.purpose).toBe("ORDER");
      expect(body.customerName).toBe("Jane Buyer");
      expect(body.externalOrderId).toBe("12-34567-89012");
      expect(body.carrier).toBe("USPS");
      expect(body.trackingNumber).toBe("9400111899223190001234");
      expect(body.items).toEqual([
        { sku: "SKU-ALPHA", quantity: 3 },
        { sku: "SKU-BETA", quantity: 1 },
      ]);
    });
  });

  it("allows creating a bulk shipment without entering a delivery company or tracking number", async () => {
    const fetchMock = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (url === "/api/inventory") {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              data: [
                {
                  productId: "p-1",
                  sku: "SKU-ALPHA",
                  name: "Alpha Control Board",
                  description: null,
                  ebayPriceCents: 4500,
                  unitCostCents: null,
                  imageUrl: null,
                  available: 5,
                  onHand: 5,
                  allocated: 0,
                  hold: 0,
                  repair: 0,
                  vendorReturn: 0,
                  scrap: 0,
                  locations: [],
                  listings: [
                    {
                      id: "l-1",
                      ebayAccountId: "acc-1",
                      accountName: "TX Parts Main",
                      accountCode: "TXP",
                      ebayItemId: "111222",
                      listedPriceCents: 4500,
                      isActive: true,
                    },
                  ],
                },
              ],
            }),
        });
      }
      if (url === "/api/accounts") {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              accounts: [{ id: "acc-1", accountName: "TX Parts Main", accountCode: "TXP", isActive: true }],
            }),
        });
      }
      if (url === "/api/shipping" && init?.method === "POST") {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              success: true,
              data: { id: "shp-2", shipmentNumber: "SHIP-2026-000011" },
            }),
        });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
    });
    global.fetch = fetchMock;

    render(
      <RoleProvider
        role={ROLES.EBAY_STAFF}
        roles={[ROLES.EBAY_STAFF]}
        permissions={[PERMISSIONS.INVENTORY_VIEW, PERMISSIONS.INVENTORY_VIEW_STOCK, PERMISSIONS.SHIPPING_CREATE_ORDER, PERMISSIONS.EBAY_ACCOUNT_VIEW]}
      >
        <SidebarProvider>
          <InventoryPage />
        </SidebarProvider>
      </RoleProvider>
    );

    await waitFor(() => {
      expect(screen.getByText("Alpha Control Board")).toBeDefined();
    });

    fireEvent.click(screen.getByLabelText("Select Alpha Control Board for bulk shipment"));
    fireEvent.click(screen.getByRole("button", { name: /Create bulk shipment \(1\)/i }));

    fireEvent.change(await screen.findByLabelText(/Customer name/i), { target: { value: "Bulk Buyer" } });
    fireEvent.click(screen.getByRole("button", { name: "Create shipment" }));

    await waitFor(() => {
      const postCall = fetchMock.mock.calls.find(
        ([url, init]) => url === "/api/shipping" && (init as RequestInit)?.method === "POST"
      );
      expect(postCall).toBeDefined();
      const body = JSON.parse((postCall![1] as RequestInit).body as string);
      expect(body.purpose).toBe("ORDER");
      expect(body.customerName).toBe("Bulk Buyer");
      expect(body.carrier).toBeUndefined();
      expect(body.trackingNumber).toBeUndefined();
      expect(body.items).toEqual([{ sku: "SKU-ALPHA", quantity: 1 }]);
    });
  });
});

describe("Shipping detail dimensions -> Label Creator handoff", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("lets warehouse submit L x W x H dimensions and weight to request a label", async () => {
    const fetchMock = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (url === "/api/shipping/shp-test-1" && (!init || !init.method)) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              data: {
                id: "shp-test-1",
                shipmentNumber: "SHIP-2026-000010",
                status: "PICKING",
                purpose: "ORDER",
                customerName: "Jane Buyer",
                externalOrderId: "12-34567-89012",
                shippingAddress: { street1: "123 Main St", city: "Austin", state: "TX", postalCode: "78701" },
                items: [
                  { id: "line-1", sku: "SKU-ALPHA", requestedQuantity: 2, pickedQuantity: 2, packedQuantity: 0, isSerialized: false },
                ],
              },
            }),
        });
      }
      if (url === "/api/shipping/shp-test-1/pack" && init?.method === "POST") {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ success: true, data: { id: "shp-test-1", status: "AWAITING_LABEL" } }),
        });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
    });
    global.fetch = fetchMock;

    render(
      <RoleProvider
        role={ROLES.WAREHOUSE_STAFF}
        roles={[ROLES.WAREHOUSE_STAFF]}
        permissions={[PERMISSIONS.SHIPPING_VIEW, PERMISSIONS.SHIPPING_PICK, PERMISSIONS.SHIPPING_PACK, PERMISSIONS.SHIPPING_DISPATCH]}
      >
        <SidebarProvider>
          <ShippingWorkstationDetailPage />
        </SidebarProvider>
      </RoleProvider>
    );

    fireEvent.change(await screen.findByLabelText(/Length \*/i), { target: { value: "12" } });
    fireEvent.change(screen.getByLabelText(/Width \*/i), { target: { value: "8" } });
    fireEvent.change(screen.getByLabelText(/Height \*/i), { target: { value: "4" } });
    fireEvent.change(screen.getByLabelText(/Weight \*/i), { target: { value: "3.5" } });

    fireEvent.click(screen.getByRole("button", { name: /Submit measurements & request label/i }));

    await waitFor(() => {
      const packCall = fetchMock.mock.calls.find(
        ([url, init]) => url === "/api/shipping/shp-test-1/pack" && (init as RequestInit)?.method === "POST"
      );
      expect(packCall).toBeDefined();
      const body = JSON.parse((packCall![1] as RequestInit).body as string);
      expect(body.dimensions).toEqual({ length: 12, width: 8, height: 4, unit: "in" });
      expect(body.packageWeight).toBe(3.5);
      expect(body.packageWeightUnit).toBe("lbs");
      expect(body.requestLabel).toBe(true);
    });
  });

  it("shows dimensions & weight to Label Creator and sends label back to warehouse", async () => {
    const fetchMock = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (url === "/api/shipping/shp-test-1" && (!init || !init.method)) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              data: {
                id: "shp-test-1",
                shipmentNumber: "SHIP-2026-000010",
                status: "AWAITING_LABEL",
                purpose: "ORDER",
                customerName: "Jane Buyer",
                externalOrderId: "12-34567-89012",
                dimensions: { length: 12, width: 8, height: 4, unit: "in" },
                packageWeight: "3.5",
                packageWeightUnit: "lbs",
                shippingAddress: { street1: "123 Main St", city: "Austin", state: "TX", postalCode: "78701" },
                shippingLabelAttachmentId: "att-1",
                shippingLabelAttachment: {
                  id: "att-1",
                  fileName: "label.pdf",
                  mimeType: "application/pdf",
                  fileSizeBytes: 2048,
                  viewUrl: "/api/storage/attachment/att-1",
                },
                items: [
                  { id: "line-1", sku: "SKU-ALPHA", requestedQuantity: 2, pickedQuantity: 2, packedQuantity: 2, isSerialized: false },
                ],
              },
            }),
        });
      }
      if (url === "/api/shipping/shp-test-1/label" && init?.method === "POST") {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ success: true, data: { attachmentId: "att-1", status: "PACKED" } }),
        });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
    });
    global.fetch = fetchMock;

    render(
      <RoleProvider
        role={ROLES.LABEL_CREATOR}
        roles={[ROLES.LABEL_CREATOR]}
        permissions={[PERMISSIONS.SHIPPING_VIEW, PERMISSIONS.SHIPPING_CREATE_LABEL]}
      >
        <SidebarProvider>
          <ShippingWorkstationDetailPage />
        </SidebarProvider>
      </RoleProvider>
    );

    await waitFor(() => {
      expect(screen.getAllByText(/12 × 8 × 4 in/).length).toBeGreaterThanOrEqual(1);
      expect(screen.getAllByText(/3.5 lbs/).length).toBeGreaterThanOrEqual(1);
    });
    expect(screen.queryByText("Shipping details")).toBeNull();

    fireEvent.change(screen.getByLabelText(/Tracking number/i), { target: { value: "940011189922334455" } });
    fireEvent.click(screen.getByRole("button", { name: /Send label to warehouse/i }));

    await waitFor(() => {
      const labelCall = fetchMock.mock.calls.find(
        ([url, init]) => url === "/api/shipping/shp-test-1/label" && (init as RequestInit)?.method === "POST"
      );
      expect(labelCall).toBeDefined();
      const body = JSON.parse((labelCall![1] as RequestInit).body as string);
      expect(body.attachmentId).toBe("att-1");
      expect(body.trackingNumber).toBe("940011189922334455");
      expect(body.completeLabelRequest).toBe(true);
    });
  });
});
