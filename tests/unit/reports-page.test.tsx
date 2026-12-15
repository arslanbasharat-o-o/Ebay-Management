// @vitest-environment jsdom
import * as React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import ReportsPage from "@/app/(dashboard)/reports/page";
import { RoleProvider } from "@/components/layout/RoleContext";
import { SidebarProvider } from "@/components/layout/SidebarContext";
import { ROLES } from "@/lib/rbac/roles";

vi.mock("next/navigation", () => ({
  usePathname: () => "/reports",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

vi.mock("@/lib/auth/auth-client", () => ({
  authClient: { signOut: vi.fn() },
}));

describe("Reports Page UI", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes("/api/reports/analytics")) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              analytics: {
                summary: {
                  totalInventoryValuationCents: 150000,
                  totalReturnsValueCents: 45000,
                  restockedRecoveryCents: 12000,
                  supplierCreditsCents: 8000,
                  scrapLossCents: 3000,
                  totalStockUnits: 19,
                  totalReturnsCount: 42,
                  averageReturnValueCents: 1071,
                  recoveryRatePercent: 44,
                },
                trendOverTime: [],
                accountBreakdown: [],
                dispositionBreakdown: [],
                supplierBreakdown: [],
                topReturnedItems: [],
                financialAllocation: {
                  restockedCents: 12000,
                  supplierRefundsCents: 8000,
                  scrapLossCents: 3000,
                  pendingCents: 22000,
                },
              },
            }),
        });
      }
      if (url.includes("/api/reports/")) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              data: [
                { rmaNumber: "RMA-001", status: "PENDING", units: 3 },
                { rmaNumber: "RMA-002", status: "RECEIVED", units: 1 },
              ],
              definition: {
                title: "Returns overview",
                columns: [
                  { key: "rmaNumber", label: "RMA Number" },
                  { key: "status", label: "Status" },
                  { key: "units", label: "Units" },
                ],
              },
            }),
        });
      }
      if (url === "/api/reports") {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              reports: [
                {
                  id: "rma-master",
                  title: "Returns overview",
                  description: "All RMA intake events",
                  category: "RMA",
                  columns: [],
                },
                {
                  id: "item-performance",
                  title: "Results by item",
                  description: "Inspection pass rates",
                  category: "DISPOSITION",
                  columns: [],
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
              accounts: [
                { id: "acc-1", accountName: "Challenger Alpha" },
                { id: "acc-2", accountName: "Challenger Beta" },
              ],
            }),
        });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
    });
  });

  it("renders Reports header, export/print buttons, and filter card cleanly", async () => {
    render(
      <RoleProvider role={ROLES.ADMIN}>
        <SidebarProvider>
          <ReportsPage />
        </SidebarProvider>
      </RoleProvider>
    );

    // Header title
    expect(screen.getByRole("heading", { level: 1, name: "Reports" })).toBeDefined();

    // Export and Print buttons
    expect(screen.getByTestId("export-csv-button")).toBeDefined();
    expect(screen.getByTestId("export-excel-button")).toBeDefined();
    expect(screen.getByTestId("print-report-button")).toBeDefined();

    // Filter triggers and inputs
    expect(screen.getByTestId("report-select-trigger")).toBeDefined();
    expect(screen.getByTestId("account-select-trigger")).toBeDefined();
    expect(screen.getByLabelText("From date")).toBeDefined();
    expect(screen.getByLabelText("To date")).toBeDefined();
    expect(screen.getByTestId("run-report-button")).toBeDefined();

    // Wait for table data and Total returns KPI card to render
    await waitFor(() => {
      expect(screen.getByText("Total returns")).toBeDefined();
      expect(screen.getByText("42")).toBeDefined();
      expect(screen.getByText("RMA-001")).toBeDefined();
      expect(screen.getByText("RMA-002")).toBeDefined();
      expect(screen.getByText("2 rows")).toBeDefined();
    });
  });

  it("triggers report rerun when clicking Run report button", async () => {
    render(
      <RoleProvider role={ROLES.ADMIN}>
        <SidebarProvider>
          <ReportsPage />
        </SidebarProvider>
      </RoleProvider>
    );

    await waitFor(() => {
      expect(screen.getByText("RMA-001")).toBeDefined();
    });

    const runBtn = screen.getByTestId("run-report-button");
    await act(async () => {
      fireEvent.click(runBtn);
    });

    expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining("/api/reports/rma-master"));
  });

  it("updates date inputs when clicking quick presets", async () => {
    render(
      <RoleProvider role={ROLES.ADMIN}>
        <SidebarProvider>
          <ReportsPage />
        </SidebarProvider>
      </RoleProvider>
    );

    const todayBtn = screen.getByRole("button", { name: "Today" });
    await act(async () => {
      fireEvent.click(todayBtn);
    });

    // The preset uses the local calendar date, not UTC.
    const now = new Date();
    const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const fromInput = screen.getByLabelText("From date") as HTMLInputElement;
    const toInput = screen.getByLabelText("To date") as HTMLInputElement;

    expect(fromInput.value).toBe(todayStr);
    expect(toInput.value).toBe(todayStr);
  });
});
