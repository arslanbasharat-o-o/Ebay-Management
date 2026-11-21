// @vitest-environment jsdom
import * as React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { Navbar } from "@/components/layout/Navbar";
import { SidebarProvider } from "@/components/layout/SidebarContext";
import { StockAlertsPopover } from "@/components/layout/StockAlertsPopover";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import { ROLES } from "@/lib/rbac/roles";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

vi.mock("@/lib/auth/auth-client", () => ({
  authClient: { signOut: vi.fn() },
}));

describe("Top Bar & Dropdown Menus UI", () => {
  it("renders Navbar with user info, avatar, and dropdown trigger", () => {
    render(
      <SidebarProvider>
        <Navbar
          userRole={ROLES.ADMIN}
          userEmail="arslan@txparts.com"
          userName="Arslan Basharat"
          assignedAccountsCount={2}
        />
      </SidebarProvider>
    );

    expect(screen.getByTestId("user-info")).toBeDefined();
    expect(screen.getByTestId("user-name").textContent).toBe("Arslan Basharat");
    expect(screen.getByText("eBay Management")).toBeDefined();
    // Avatar initial "A" from arslan@txparts.com
    expect(screen.getByText("A")).toBeDefined();
  });

  it("opens user profile dropdown menu and exposes action links and logout", async () => {
    const handleLogout = vi.fn();
    render(
      <SidebarProvider>
        <Navbar
          userRole={ROLES.ADMIN}
          userEmail="arslan@txparts.com"
          onLogout={handleLogout}
        />
      </SidebarProvider>
    );

    const userMenuButton = screen.getByRole("button", { name: /user menu/i });
    fireEvent.keyDown(userMenuButton, { key: "Enter" });

    expect(await screen.findByText("Overview")).toBeDefined();
    expect(await screen.findByText("Returns")).toBeDefined();
    expect(await screen.findByText("Receive & check")).toBeDefined();
    expect(await screen.findByText("eBay Accounts")).toBeDefined();

    const logoutButtons = screen.getAllByTestId("logout-button");
    expect(logoutButtons.length).toBeGreaterThan(0);
    fireEvent.click(logoutButtons[0]!);
    expect(handleLogout).toHaveBeenCalled();
  });

  it("renders custom DropdownMenu primitive cleanly", () => {
    render(
      <DropdownMenu open>
        <DropdownMenuTrigger>Open Menu</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuLabel>Actions</DropdownMenuLabel>
          <DropdownMenuItem>Item 1</DropdownMenuItem>
          <DropdownMenuItem>Item 2</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );

    expect(screen.getByText("Actions")).toBeDefined();
    expect(screen.getByText("Item 1")).toBeDefined();
    expect(screen.getByText("Item 2")).toBeDefined();
  });

  it("renders custom Select primitive cleanly", () => {
    render(
      <Select defaultValue="val1">
        <SelectTrigger aria-label="Choose value">
          <SelectValue placeholder="Select an option" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="val1">Option 1</SelectItem>
          <SelectItem value="val2">Option 2</SelectItem>
        </SelectContent>
      </Select>
    );

    expect(screen.getByRole("combobox", { name: /choose value/i })).toBeDefined();
  });

  it("renders StockAlertsPopover with alert badge and opens details popover", async () => {
    const mockAlerts = {
      success: true,
      totalAlerts: 3,
      summary: {
        stale10DaysCount: 1,
        stale15DaysCount: 2,
        totalValuationTiedUpCents: 150000,
        affectedAccountsCount: 1,
      },
      alerts: [
        {
          id: "list-1-SKU-100",
          sku: "SKU-100",
          title: "Test Unsold Product",
          accountName: "TechStore US",
          accountCode: "TS-US",
          daysWithoutOrder: 16,
          quantityOnHand: 4,
          listedPriceCents: 4999,
          totalValuationCents: 19996,
          tier: "CRITICAL_15_DAYS",
          linkUrl: "/reports?tab=stale&search=SKU-100",
        },
      ],
    };

    const fetchSpy = vi.spyOn(global, "fetch").mockImplementation(() =>
      Promise.resolve({
        ok: true,
        json: () => Promise.resolve(mockAlerts),
      } as any)
    );

    render(<StockAlertsPopover />);

    // Trigger button should have aria-label
    const trigger = await screen.findByRole("button", { name: /stock alerts/i });
    expect(trigger).toBeDefined();

    // Open popover
    fireEvent.click(trigger);

    expect(await screen.findByText("Stock alerts")).toBeDefined();
    expect(await screen.findByText("SKU-100")).toBeDefined();
    expect(await screen.findByText(/16d unsold/i)).toBeDefined();
    expect(await screen.findByText("TechStore US")).toBeDefined();

    fetchSpy.mockRestore();
  });
});
