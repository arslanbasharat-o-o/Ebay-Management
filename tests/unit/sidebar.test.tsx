// @vitest-environment jsdom
import * as React from "react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { SidebarProvider, useSidebar } from "@/components/layout/SidebarContext";
import { Sidebar } from "@/components/layout/Sidebar";
import { Navbar } from "@/components/layout/Navbar";
import { AppShell } from "@/components/layout/AppShell";
import { ROLES } from "@/lib/rbac/roles";

// Mock next/navigation
vi.mock("next/navigation", () => ({
  usePathname: () => "/rma",
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
  }),
}));

// Mock better-auth client
vi.mock("@/lib/auth/auth-client", () => ({
  authClient: {
    signOut: vi.fn(),
  },
}));

describe("Retractable Sidebar", () => {
  beforeEach(() => {
    localStorage.clear();
    document.cookie = "ebay_sidebar_collapsed_v2=; max-age=0; path=/";
    document.cookie = "rma_sidebar_collapsed=; max-age=0; path=/";
  });

  it("defaults to collapsed state (always small by default)", () => {
    function TestComponent() {
      const { isCollapsed } = useSidebar();
      return <div data-testid="state">{isCollapsed ? "collapsed" : "expanded"}</div>;
    }

    render(
      <SidebarProvider>
        <TestComponent />
      </SidebarProvider>
    );

    expect(screen.getByTestId("state").textContent).toBe("collapsed");
  });

  it("toggles state and updates localStorage and document.cookie", () => {
    function TestComponent() {
      const { isCollapsed, toggleSidebar } = useSidebar();
      return (
        <div>
          <span data-testid="state">{isCollapsed ? "collapsed" : "expanded"}</span>
          <button onClick={toggleSidebar} data-testid="toggle-btn">Toggle</button>
        </div>
      );
    }

    render(
      <SidebarProvider>
        <TestComponent />
      </SidebarProvider>
    );

    // Starts collapsed
    expect(screen.getByTestId("state").textContent).toBe("collapsed");

    // Click toggle expands
    fireEvent.click(screen.getByTestId("toggle-btn"));
    expect(screen.getByTestId("state").textContent).toBe("expanded");
    expect(localStorage.getItem("ebay_sidebar_collapsed_v2")).toBe("false");
    expect(document.cookie).toContain("ebay_sidebar_collapsed_v2=false");

    // Click toggle collapses back
    fireEvent.click(screen.getByTestId("toggle-btn"));
    expect(screen.getByTestId("state").textContent).toBe("collapsed");
    expect(localStorage.getItem("ebay_sidebar_collapsed_v2")).toBe("true");
    expect(document.cookie).toContain("ebay_sidebar_collapsed_v2=true");
  });

  it("toggles with Ctrl+B / Cmd+B keyboard shortcut", () => {
    function TestComponent() {
      const { isCollapsed } = useSidebar();
      return <span data-testid="state">{isCollapsed ? "collapsed" : "expanded"}</span>;
    }

    render(
      <SidebarProvider>
        <TestComponent />
      </SidebarProvider>
    );

    // Starts collapsed
    expect(screen.getByTestId("state").textContent).toBe("collapsed");

    // Press Cmd+B (metaKey: true) to expand
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "b", metaKey: true }));
    });
    expect(screen.getByTestId("state").textContent).toBe("expanded");

    // Press Ctrl+B (ctrlKey: true) to collapse
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "b", ctrlKey: true }));
    });
    expect(screen.getByTestId("state").textContent).toBe("collapsed");
  });

  it("renders Sidebar in collapsed mode by default with w-16 and icons", () => {
    render(
      <SidebarProvider>
        <Sidebar role={ROLES.SUPER_ADMIN} />
      </SidebarProvider>
    );

    const aside = screen.getByRole("complementary", { name: /primary navigation/i });
    expect(aside.className).toContain("w-16");

    const toggleBtn = screen.getByTestId("sidebar-toggle-bottom");
    expect(toggleBtn.getAttribute("aria-label")).toContain("Expand sidebar");
  });

  it("renders Sidebar in expanded mode when defaultCollapsed is false", () => {
    render(
      <SidebarProvider defaultCollapsed={false}>
        <Sidebar role={ROLES.SUPER_ADMIN} />
      </SidebarProvider>
    );

    const aside = screen.getByRole("complementary", { name: /primary navigation/i });
    expect(aside.className).toContain("w-64");
    expect(screen.getByText("Returns")).toBeDefined();
    expect(screen.getByText("Operations")).toBeDefined();

    const collapseBtn = screen.getByTestId("sidebar-toggle-bottom");
    expect(collapseBtn.getAttribute("aria-label")).toContain("Collapse sidebar");
  });

  it("allows toggling sidebar from Navbar toggle button", () => {
    render(
      <SidebarProvider>
        <Navbar />
        <Sidebar role={ROLES.SUPER_ADMIN} />
      </SidebarProvider>
    );

    const aside = screen.getByRole("complementary", { name: /primary navigation/i });
    // Starts small/collapsed
    expect(aside.className).toContain("w-16");

    const navToggle = screen.getByTestId("sidebar-toggle-nav");
    fireEvent.click(navToggle);

    expect(aside.className).toContain("w-64");

    fireEvent.click(navToggle);
    expect(aside.className).toContain("w-16");
  });

  it("renders AppShell expanded by default and supports toggling", () => {
    render(
      <AppShell userRole={ROLES.SUPER_ADMIN}>
        <div data-testid="content">Dashboard Content</div>
      </AppShell>
    );

    expect(screen.getByTestId("content")).toBeDefined();
    const navToggle = screen.getByTestId("sidebar-toggle-nav");

    const asides = screen.getAllByRole("complementary", { name: /primary navigation/i });
    const desktopAside = asides[0];
    expect(desktopAside).toBeDefined();
    // The application shell starts expanded for visible navigation labels.
    expect(desktopAside!.className).toContain("w-64");

    fireEvent.click(navToggle);
    expect(desktopAside!.className).toContain("w-16");
  });

  it("respects defaultCollapsed={true} on initial render", () => {
    render(
      <SidebarProvider defaultCollapsed={true}>
        <Sidebar role={ROLES.SUPER_ADMIN} />
      </SidebarProvider>
    );

    const aside = screen.getByRole("complementary", { name: /primary navigation/i });
    expect(aside.className).toContain("w-16");
  });

  it("stays expanded and hides desktop collapse button when forceExpanded is true (mobile dialog mode)", () => {
    render(
      <SidebarProvider defaultCollapsed={true}>
        <Sidebar role={ROLES.SUPER_ADMIN} forceExpanded={true} />
      </SidebarProvider>
    );

    const aside = screen.getByRole("complementary", { name: /primary navigation/i });
    expect(aside.className).toContain("w-64");
    expect(screen.queryByTestId("sidebar-toggle-bottom")).toBeNull();
  });
});
