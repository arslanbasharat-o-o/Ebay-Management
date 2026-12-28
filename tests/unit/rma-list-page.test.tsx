// @vitest-environment jsdom
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import RmaListPage from "@/app/(dashboard)/rma/page";
import { PERMISSIONS } from "@/lib/rbac/roles";

vi.mock("@/components/layout/AppShell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock("@/components/layout/RoleContext", () => ({
  useHasFullAccessRole: () => true,
  useUserPermission: (permission: string) =>
    [PERMISSIONS.RMA_CREATE, PERMISSIONS.EBAY_ACCOUNT_VIEW].includes(permission as any),
}));

vi.mock("@/components/ui/searchable-select", () => ({
  SearchableSelect: ({ options, value, onChange, "aria-label": ariaLabel }: any) => (
    <select
      aria-label={ariaLabel}
      value={value}
      onChange={(event) => onChange?.(event.target.value)}
    >
      {options.map((opt: any) => (
        <option key={opt.value} value={opt.value}>
          {opt.label}
        </option>
      ))}
    </select>
  ),
}));

vi.mock("@/components/ui/document-preview-modal", () => ({
  DocumentPreviewModal: () => null,
}));

const sampleRmas = [
  {
    id: "rma-1",
    rmaNumber: "RMA-2026-000003",
    orderId: "24-15367-37868",
    returnRequestId: "5334912304",
    buyerUsername: "seas_buyer",
    status: "COMPLETED",
    intakePath: "WAREHOUSE",
    carrier: "USPS",
    trackingNumber: "9400100200300400500601",
    createdAt: "2026-11-30T13:00:00.000Z",
    ebayAccount: { accountName: "sissa-enterprise" },
    lineItems: [{ id: "line-1", sku: "CUSTOM-1", title: "Brake Caliper", expectedQuantity: 2 }],
    decisionSummary: {
      status: "APPROVED",
      primaryLabel: "Relist on eBay",
      secondaryText: "ID: 257879046924",
      channels: ["RELIST"],
      details: [],
      totalQuantity: 2,
      itemIdMarking: {
        status: "MARKED",
        markedCount: 1,
        totalCount: 1,
        markedItemIds: ["257879046924"],
        pendingItemIds: [],
      },
    },
  },
  {
    id: "rma-2",
    rmaNumber: "RMA-2026-000004",
    orderId: "24-15367-37869",
    returnRequestId: "5334912305",
    buyerUsername: "unmarked_buyer",
    status: "COMPLETED",
    intakePath: "WAREHOUSE",
    carrier: "USPS",
    trackingNumber: "9400100200300400500602",
    createdAt: "2026-11-30T14:00:00.000Z",
    ebayAccount: { accountName: "sissa-enterprise" },
    lineItems: [{ id: "line-2", sku: "CUSTOM-2", title: "Alternator", expectedQuantity: 1 }],
    decisionSummary: {
      status: "APPROVED",
      primaryLabel: "Relist on eBay",
      secondaryText: "ID: 257879046925",
      channels: ["RELIST"],
      details: [],
      totalQuantity: 1,
      itemIdMarking: {
        status: "PENDING",
        markedCount: 0,
        totalCount: 1,
        markedItemIds: [],
        pendingItemIds: ["257879046925"],
      },
    },
  },
];

describe("Returns page decision display & filters", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("displays the return decision, includes Decision needed status, clears stale account filter, and supports pagination", async () => {
    window.sessionStorage.setItem("ui:rma.accountFilter", JSON.stringify("stale-account-id"));

    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url === "/api/accounts") {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            accounts: [{ id: "acc-1", accountName: "Kick Ass Auto", accountCode: "KAA", isActive: true }],
          }),
        });
      }
      if (url.startsWith("/api/rma")) {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            success: true,
            data: sampleRmas,
            pagination: { page: 1, limit: 25, total: 30, totalPages: 2 },
          }),
        });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<RmaListPage />);

    await screen.findByText("ID: 257879046924");
    expect(screen.getByText("Marked")).toBeDefined();
    expect(screen.getByText("Needs ID marking")).toBeDefined();
    expect(screen.getAllByText("Relist on eBay").length).toBeGreaterThanOrEqual(3);
    expect(screen.getByText("Showing 1–25 of 30 returns")).toBeDefined();

    const statusSelect = screen.getByLabelText("Filter returns by status") as HTMLSelectElement;
    const optionValues = Array.from(statusSelect.options).map((option) => option.value);
    expect(optionValues).toContain("AWAITING_DISPOSITION_APPROVAL");
    expect(optionValues).toContain("COMPLETED");
    expect(optionValues).not.toContain("DRAFT");
    expect(optionValues).not.toContain("PROCESSING");

    const decisionSelect = screen.getByLabelText("Filter returns by decision") as HTMLSelectElement;
    const decisionValues = Array.from(decisionSelect.options).map((option) => option.value);
    expect(decisionValues).toContain("RELIST");
    expect(decisionValues).toContain("RETURN_TO_VENDOR");
    expect(decisionValues).toContain("SCRAP");
    expect(decisionValues).not.toContain("RESTOCK");
    expect(decisionValues).not.toContain("REPAIR");
    expect(decisionValues).not.toContain("HOLD");

    // Stale sticky accountFilter resets once /api/accounts resolves
    await waitFor(() => {
      const accountSelect = screen.getByLabelText("Filter returns by eBay account") as HTMLSelectElement;
      expect(accountSelect.value).toBe("ALL");
    });

    // Filtering by tracking sends trackingStatus=DELIVERED
    fireEvent.change(screen.getByLabelText("Filter returns by tracking"), {
      target: { value: "DELIVERED" },
    });

    await waitFor(() => {
      const hasTrackingParam = fetchMock.mock.calls.some(([url]) =>
        typeof url === "string" && url.includes("/api/rma?") && url.includes("trackingStatus=DELIVERED")
      );
      expect(hasTrackingParam).toBe(true);
    });

    // Filtering by decision sends decision=RELIST
    fireEvent.change(screen.getByLabelText("Filter returns by decision"), {
      target: { value: "RELIST" },
    });

    await waitFor(() => {
      const hasDecisionParam = fetchMock.mock.calls.some(([url]) =>
        typeof url === "string" && url.includes("/api/rma?") && url.includes("decision=RELIST")
      );
      expect(hasDecisionParam).toBe(true);
    });

    // Next page sends page=2
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => {
      const hasPage2Param = fetchMock.mock.calls.some(([url]) =>
        typeof url === "string" && url.includes("/api/rma?") && url.includes("page=2")
      );
      expect(hasPage2Param).toBe(true);
    });
  });

  it("replaces existing filters with a label lookup and clears it", async () => {
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url === "/api/rma/label-search") {
        return Promise.resolve({ ok: true, json: async () => ({ identifiers: ["9400100200300400500601"] }) });
      }
      if (url === "/api/accounts") return Promise.resolve({ ok: true, json: async () => ({ accounts: [] }) });
      return Promise.resolve({ ok: true, json: async () => ({ data: sampleRmas, pagination: { page: 1, limit: 25, total: 2, totalPages: 1 } }) });
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<RmaListPage />);
    await screen.findByText("ID: 257879046924");
    fireEvent.change(screen.getByLabelText("Search returns"), { target: { value: "old search" } });
    fireEvent.click(screen.getByRole("button", { name: "Upload label" }));
    fireEvent.change(screen.getByLabelText("Choose return label file"), {
      target: { files: [new File(["label"], "label.png", { type: "image/png" })] },
    });
    await screen.findByText("Label search");
    await waitFor(() => {
      const calls = fetchMock.mock.calls.map(([url]) => String(url));
      expect(calls.some((url) => url.includes("labelIds=9400100200300400500601") && !url.includes("q=old"))).toBe(true);
    });
    fireEvent.click(screen.getByRole("button", { name: "Clear label search" }));
    await waitFor(() => expect(screen.queryByText("Label search")).toBeNull());
  });
});
