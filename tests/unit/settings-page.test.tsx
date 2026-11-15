// @vitest-environment jsdom
import * as React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import SettingsPage from "@/app/(dashboard)/settings/page";
import { RoleProvider } from "@/components/layout/RoleContext";
import { SidebarProvider } from "@/components/layout/SidebarContext";
import { ROLES } from "@/lib/rbac/roles";

vi.mock("next/navigation", () => ({
  usePathname: () => "/settings",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

vi.mock("@/lib/auth/auth-client", () => ({
  authClient: { signOut: vi.fn() },
}));

vi.mock("next-themes", () => ({
  useTheme: () => ({ theme: "light", setTheme: vi.fn() }),
}));

const mockProfile = {
  user: {
    id: "user-123",
    name: "Alex Warehouse Manager",
    email: "alex@facility.com",
    role: ROLES.ADMIN,
    status: "ACTIVE",
    twoFactorEnabled: true,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
  assignedAccounts: [
    {
      id: "acc-1",
      accountName: "Main Store",
      accountCode: "STORE-01",
      sellerUsername: "seller_main",
    },
  ],
  assignedLocations: [
    {
      id: "loc-1",
      code: "DOCK-01",
      name: "Primary Receiving Dock",
      zone: "RECEIVING",
      locationType: "RECEIVING",
    },
  ],
};

const mockLocations = {
  locations: [
    {
      id: "loc-1",
      code: "DOCK-01",
      name: "Primary Receiving Dock",
      zone: "RECEIVING",
      locationType: "RECEIVING",
      barcode: "LOC-DOCK-01",
      isActive: true,
    },
    {
      id: "loc-2",
      code: "BIN-A1",
      name: "Aisle 1 Bin A",
      zone: "AVAILABLE_STOCK",
      locationType: "AVAILABLE_STOCK",
      barcode: "LOC-BIN-A1",
      isActive: true,
    },
  ],
};

const mockSystem = {
  services: {
    database: "healthy",
    redis: "healthy",
  },
  system: {
    version: "1.0.0",
    environment: "test",
    uptimeSeconds: 7200,
    timestamp: "2026-11-14T22:00:00.000Z",
    security: {
      idleTimeoutMinutes: 30,
      absoluteLifetimeHours: 12,
      passwordAlgorithm: "Argon2id",
      mfaStandard: "RFC 6238 TOTP (30s window)",
    },
    sodPolicies: [
      {
        id: "SOD-01",
        name: "Inspector self-approval",
        rule: "Operators conducting physical testing cannot approve disposition.",
        enforced: true,
      },
      {
        id: "SOD-02",
        name: "Proposer self-approval",
        rule: "Users proposing disposition cannot approve their own proposals.",
        enforced: true,
      },
      {
        id: "SOD-03",
        name: "Scrap authorization",
        rule: "Scrap write-offs require manager sign-off.",
        enforced: true,
      },
      {
        id: "SOD-04",
        name: "Append-only inventory ledger",
        rule: "Inventory transactions are append-only.",
        enforced: true,
      },
    ],
  },
  counts: {
    usersCount: 8,
    ebayAccountsCount: 3,
    locationsCount: 15,
    activeRmasCount: 42,
  },
};

describe("Settings Page UI", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();

    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url === "/api/user/profile") {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve(mockProfile),
        });
      }
      if (url === "/api/locations") {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve(mockLocations),
        });
      }
      if (url === "/api/settings/system") {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve(mockSystem),
        });
      }
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve({}),
      });
    });
  });

  it("renders page header and navigation tabs", async () => {
    render(
      <RoleProvider role={ROLES.ADMIN}>
        <SidebarProvider>
          <SettingsPage />
        </SidebarProvider>
      </RoleProvider>
    );

    expect(screen.getByRole("heading", { name: "Settings" })).toBeDefined();
    expect(screen.getByRole("tab", { name: "Profile" })).toBeDefined();
    expect(screen.getByRole("tab", { name: "Preferences" })).toBeDefined();
    expect(screen.getByRole("tab", { name: /Notifications/i })).toBeDefined();
    expect(screen.getByRole("tab", { name: "Work areas" })).toBeDefined();
    expect(screen.getByRole("tab", { name: "App status" })).toBeDefined();
    expect(screen.getByRole("tab", { name: "Users" })).toBeDefined();
  });

  it("displays user profile details and 2FA status in Profile tab", async () => {
    render(
      <RoleProvider role={ROLES.ADMIN}>
        <SidebarProvider>
          <SettingsPage />
        </SidebarProvider>
      </RoleProvider>
    );

    await waitFor(() => {
      expect(screen.getAllByText("Alex Warehouse Manager").length).toBeGreaterThanOrEqual(1);
      expect(screen.getAllByText("alex@facility.com").length).toBeGreaterThanOrEqual(1);
      expect(screen.getByText("Two-step sign-in is on")).toBeDefined();
      expect(screen.getByText("Main Store (STORE-01)")).toBeDefined();
    });
  });

  it("allows switching to Workstation tab and interacting with preferences", async () => {
    render(
      <RoleProvider role={ROLES.ADMIN}>
        <SidebarProvider>
          <SettingsPage />
        </SidebarProvider>
      </RoleProvider>
    );

    const workstationTab = screen.getByRole("tab", { name: "Preferences" });
    fireEvent.mouseDown(workstationTab, { button: 0, ctrlKey: false });
    fireEvent.click(workstationTab);

    expect(await screen.findByText("Barcode scanner")).toBeDefined();
    expect(screen.getByText("Sound when scanning")).toBeDefined();
    expect(screen.getByText("Submit after scan")).toBeDefined();
    expect(screen.getByText("Save preferences")).toBeDefined();

    // Click Save Preferences
    const saveBtn = screen.getByText("Save preferences");
    fireEvent.click(saveBtn);
    expect(await screen.findByText("Saved")).toBeDefined();
  });

  it("allows switching to Locations tab and viewing warehouse locations", async () => {
    render(
      <RoleProvider role={ROLES.ADMIN}>
        <SidebarProvider>
          <SettingsPage />
        </SidebarProvider>
      </RoleProvider>
    );

    const locationsTab = screen.getByRole("tab", { name: "Work areas" });
    fireEvent.mouseDown(locationsTab, { button: 0, ctrlKey: false });
    fireEvent.click(locationsTab);

    const dockRow = await screen.findByRole("row", { name: /Primary Receiving Dock/ });
    expect(dockRow.textContent).toContain("Primary Receiving Dock");
    expect(dockRow.textContent).toContain("Check-in");
    expect(dockRow.textContent).not.toContain("DOCK-01");
    const stockRow = screen.getByRole("row", { name: /Aisle 1 Bin A/ });
    expect(stockRow.textContent).toContain("Aisle 1 Bin A");
    expect(stockRow.textContent).toContain("Available stock");
    expect(stockRow.textContent).not.toContain("BIN-A1");

    const editBtn = screen.getByRole("button", { name: "Edit Primary Receiving Dock Check-in" });
    expect(editBtn).toBeDefined();
    expect(screen.getByText("Add work area")).toBeDefined();

    // Open edit dialog and verify code & barcode fields are absent
    fireEvent.click(editBtn);
    expect(await screen.findByRole("heading", { name: "Edit work area" })).toBeDefined();
    expect(screen.getByLabelText("Name")).toBeDefined();
    expect(screen.queryByLabelText("Code")).toBeNull();
    expect(screen.queryByLabelText(/Barcode/i)).toBeNull();
    expect(screen.getByText("Save changes")).toBeDefined();
  });

  it("allows switching to App status and viewing health and approval rules", async () => {
    render(
      <RoleProvider role={ROLES.ADMIN}>
        <SidebarProvider>
          <SettingsPage />
        </SidebarProvider>
      </RoleProvider>
    );

    const systemTab = screen.getByRole("tab", { name: "App status" });
    fireEvent.mouseDown(systemTab, { button: 0, ctrlKey: false });
    fireEvent.click(systemTab);

    expect(await screen.findByText("App data")).toBeDefined();
    expect(screen.getByText("Sign-in")).toBeDefined();
    expect(screen.getByText("Inspector self-approval")).toBeDefined();
    expect(screen.getByText("Scrap authorization")).toBeDefined();
    expect(screen.getByText("Append-only inventory ledger")).toBeDefined();
    expect(screen.getByText("Approval rules")).toBeDefined();
  });

  it("hides administrative tabs from View Only", () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ user: { ...mockProfile.user, role: ROLES.VIEW_ONLY } }),
    });
    render(
      <RoleProvider role={ROLES.VIEW_ONLY}>
        <SidebarProvider>
          <SettingsPage />
        </SidebarProvider>
      </RoleProvider>
    );

    expect(screen.getByRole("tab", { name: "Profile" })).toBeDefined();
    expect(screen.getByRole("tab", { name: "Preferences" })).toBeDefined();
    expect(screen.getByRole("tab", { name: "Notifications" })).toBeDefined();
    expect(screen.queryByRole("tab", { name: "App status" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Users" })).toBeNull();
  });
});
