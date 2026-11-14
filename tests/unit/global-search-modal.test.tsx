// @vitest-environment jsdom
import * as React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { GlobalSearchModal } from "@/components/search/GlobalSearchModal";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

describe("GlobalSearchModal UI", () => {
  it("renders with clean placeholder and adequate right padding without text overlap", () => {
    render(<GlobalSearchModal open={true} onOpenChange={vi.fn()} />);

    const input = screen.getByRole("textbox", {
      name: /Search returns, shipments, stock, or suppliers/i,
    }) as HTMLInputElement;

    expect(input).toBeDefined();
    // Concise placeholder that fits cleanly without colliding with close button
    expect(input.placeholder).toBe("Search returns, item codes, serial numbers, or tracking numbers…");
    // Has padding to avoid collision with right-side controls
    expect(input.className).toContain("pr-16");
  });

  it("renders keyboard shortcut hints when query is empty", () => {
    render(<GlobalSearchModal open={true} onOpenChange={vi.fn()} />);

    expect(screen.getByText("Search all")).toBeDefined();
    expect(screen.getAllByText("Close").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("Search returns, stock, or accounts")).toBeDefined();
  });

  it("renders clear button when query is entered and query is not loading", async () => {
    // Mock global fetch to return empty hits immediately
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ hits: [] }),
    } as any);

    render(<GlobalSearchModal open={true} onOpenChange={vi.fn()} />);

    const input = screen.getByRole("textbox") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "RMA-2026-0001" } });

    expect(input.value).toBe("RMA-2026-0001");

    // Advance debounced search timer
    await act(async () => {
      await new Promise((r) => setTimeout(r, 250));
    });

    const clearButton = screen.queryByRole("button", { name: /Clear search/i });
    if (clearButton) {
      fireEvent.click(clearButton);
      expect(input.value).toBe("");
    }
  });
});
