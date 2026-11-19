// @vitest-environment jsdom
import * as React from "react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { SidebarProvider, useSidebar } from "@/components/layout/SidebarContext";
import { Sidebar } from "@/components/layout/Sidebar";
import { PERMISSIONS, ROLES, type Permission, type Role } from "@/lib/rbac/roles";
import { resolvePermissions } from "@/lib/rbac/permissions";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

describe("Permission-aware sidebar", () => {
  beforeEach(() => {
    localStorage.clear();
    document.cookie = "ebay_sidebar_collapsed_v2=; max-age=0; path=/";
    document.cookie = "rma_sidebar_collapsed=; max-age=0; path=/";
  });

  function renderSidebar(role: Role, permissions?: readonly Permission[]) {
    return render(
      <SidebarProvider defaultCollapsed={false}>
        <Sidebar role={role} permissions={permissions} />
      </SidebarProvider>
    );
  }

  it("persists collapse state when the user toggles it", () => {
    function StateControl() {
      const { isCollapsed, toggleSidebar } = useSidebar();
      return (
        <div>
          <span data-testid="state">{isCollapsed ? "collapsed" : "expanded"}</span>
          <button onClick={toggleSidebar}>Toggle</button>
        </div>
      );
    }

    render(
      <SidebarProvider defaultCollapsed={false}>
        <StateControl />
      </SidebarProvider>
    );

    expect(screen.getByTestId("state").textContent).toBe("expanded");
    fireEvent.click(screen.getByRole("button", { name: "Toggle" }));
    expect(screen.getByTestId("state").textContent).toBe("collapsed");
    expect(localStorage.getItem("ebay_sidebar_collapsed_v2")).toBe("true");
  });

  it("shows warehouse work and hides unrelated accounts and reports", () => {
    renderSidebar(ROLES.WAREHOUSE_STAFF);

    for (const label of ["Overview", "Returns", "Receive & check", "Processing", "Shipping", "Inventory", "Settings"]) {
      expect(screen.getByRole("link", { name: label })).toBeDefined();
    }
    expect(screen.queryByRole("link", { name: "eBay accounts" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Reports" })).toBeNull();
  });

  it("shows eBay work without warehouse intake controls", () => {
    renderSidebar(ROLES.EBAY_STAFF);

    expect(screen.getByRole("link", { name: "Returns" })).toBeDefined();
    expect(screen.getByRole("link", { name: "eBay accounts" })).toBeDefined();
    expect(screen.getByRole("link", { name: "Reports" })).toBeDefined();
    expect(screen.queryByRole("link", { name: "Check in" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Receive & check" })).toBeNull();
  });

  it("shows the merged receive and check page for item-check-only access", () => {
    renderSidebar(ROLES.EBAY_STAFF, [PERMISSIONS.INSPECTION_VIEW]);

    expect(screen.getByRole("link", { name: "Receive & check" })).toBeDefined();
  });

  it("shows only read pages for View Only", () => {
    renderSidebar(ROLES.VIEW_ONLY);

    expect(screen.getByRole("link", { name: "Returns" })).toBeDefined();
    expect(screen.getByRole("link", { name: "Inventory" })).toBeDefined();
    expect(screen.getByRole("link", { name: "Reports" })).toBeDefined();
    expect(screen.queryByRole("link", { name: "Users" })).toBeNull();
  });

  it("uses individual permission changes to show or hide modules", () => {
    const customPermissions = resolvePermissions(ROLES.WAREHOUSE_STAFF, [
      { permission: PERMISSIONS.INVENTORY_VIEW, effect: "REVOKE" },
      { permission: PERMISSIONS.SHIPPING_VIEW, effect: "GRANT" },
    ]);
    renderSidebar(ROLES.WAREHOUSE_STAFF, customPermissions);

    expect(screen.getByRole("link", { name: "Shipping" })).toBeDefined();
    expect(screen.queryByRole("link", { name: "Inventory" })).toBeNull();
  });
});
