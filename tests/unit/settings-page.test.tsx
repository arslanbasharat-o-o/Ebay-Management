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
    role: ROLES.SUPER_ADMIN,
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
        name: "Inspector Self-Approval Exclusion",
        rule: "Operators conducting physical testing cannot approve disposition.",
        enforced: true,
      },
      {
        id: "SOD-02",
        name: "Proposer Self-Approval Exclusion",
        rule: "Users proposing disposition cannot approve their own proposals.",
        enforced: true,
      },
      {
        id: "SOD-03",
        name: "Scrap Dual-Authorization Rule",
        rule: "Scrap write-offs require manager sign-off.",
        enforced: true,
      },
      {
        id: "SOD-04",
        name: "Immutable Inventory Ledger Rule",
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
      <RoleProvider role={ROLES.SUPER_ADMIN}>
        <SidebarProvider>
          <SettingsPage />
        </SidebarProvider>
      </RoleProvider>
    );

    expect(screen.getByRole("heading", { name: "Settings" })).toBeDefined();
    expect(screen.getByRole("tab", { name: /Profile & Security/i })).toBeDefined();
    expect(screen.getByRole("tab", { name: /Workstation/i })).toBeDefined();
    expect(screen.getByRole("tab", { name: /Notifications/i })).toBeDefined();
    expect(screen.getByRole("tab", { name: /Locations/i })).toBeDefined();
    expect(screen.getByRole("tab", { name: /System & Audit/i })).toBeDefined();
  });

  it("displays user profile details and 2FA status in Profile tab", async () => {
    render(
      <RoleProvider role={ROLES.SUPER_ADMIN}>
        <SidebarProvider>
          <SettingsPage />
        </SidebarProvider>
      </RoleProvider>
    );

    await waitFor(() => {
      expect(screen.getByText("Alex Warehouse Manager")).toBeDefined();
      expect(screen.getAllByText("alex@facility.com").length).toBeGreaterThanOrEqual(1);
      expect(screen.getByText("Active (RFC 6238)")).toBeDefined();
      expect(screen.getByText("Main Store (STORE-01)")).toBeDefined();
    });
  });

  it("allows switching to Workstation tab and interacting with preferences", async () => {
    render(
      <RoleProvider role={ROLES.SUPER_ADMIN}>
        <SidebarProvider>
          <SettingsPage />
        </SidebarProvider>
      </RoleProvider>
    );

    const workstationTab = screen.getByRole("tab", { name: /Workstation/i });
    fireEvent.click(workstationTab);

    expect(await screen.findByText("Barcode Wedge Scanner Station")).toBeDefined();
    expect(screen.getByText("Audio Chime on Scan")).toBeDefined();
    expect(screen.getByText("Auto-submit on Scanner Enter")).toBeDefined();
    expect(screen.getByText("Save Preferences")).toBeDefined();

    // Click Save Preferences
    const saveBtn = screen.getByText("Save Preferences");
    fireEvent.click(saveBtn);
    expect(await screen.findByText("Saved!")).toBeDefined();
  });

  it("allows switching to Locations tab and viewing warehouse locations", async () => {
    render(
      <RoleProvider role={ROLES.SUPER_ADMIN}>
        <SidebarProvider>
          <SettingsPage />
        </SidebarProvider>
      </RoleProvider>
    );

    const locationsTab = screen.getByRole("tab", { name: /Locations/i });
    fireEvent.click(locationsTab);

    expect(await screen.findByText("DOCK-01")).toBeDefined();
    expect(screen.getByText("Primary Receiving Dock")).toBeDefined();
    expect(screen.getByText("BIN-A1")).toBeDefined();
    expect(screen.getByText("Add Location")).toBeDefined();
  });

  it("allows switching to System & Audit tab and viewing service health and SoD rules", async () => {
    render(
      <RoleProvider role={ROLES.SUPER_ADMIN}>
        <SidebarProvider>
          <SettingsPage />
        </SidebarProvider>
      </RoleProvider>
    );

    const systemTab = screen.getByRole("tab", { name: /System & Audit/i });
    fireEvent.click(systemTab);

    expect(await screen.findByText("PostgreSQL Database")).toBeDefined();
    expect(screen.getByText("Redis Cache & Revocation")).toBeDefined();
    expect(screen.getByText("Inspector Self-Approval Exclusion")).toBeDefined();
    expect(screen.getByText("Scrap Dual-Authorization Rule")).toBeDefined();
    expect(screen.getByText("Immutable Inventory Ledger Rule")).toBeDefined();
    expect(screen.getByText("Super Administrator Security Tools")).toBeDefined();
  });
});
