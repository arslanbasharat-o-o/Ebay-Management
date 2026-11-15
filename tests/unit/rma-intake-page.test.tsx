// @vitest-environment jsdom
import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import NewRmaPage from "@/app/(dashboard)/rma/new/page";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), back: vi.fn() }),
}));

vi.mock("@/components/layout/AppShell", () => ({
  AppShell: ({ children }: { children: import("react").ReactNode }) => children,
}));

describe("New return form validation", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows a styled inline error instead of the browser validation popup", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const data = String(input) === "/api/accounts"
          ? { accounts: [{ id: "account-1", accountName: "Store", accountCode: "STORE", isActive: true }] }
          : { data: [] };
        return Promise.resolve({ ok: true, json: () => Promise.resolve(data) });
      })
    );

    render(<NewRmaPage />);
    const accountSelect = screen.getByLabelText("eBay account") as HTMLSelectElement;
    await waitFor(() => expect(accountSelect.disabled).toBe(false));

    const form = accountSelect.closest("form");
    expect(form?.noValidate).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Create return" }));

    expect((await screen.findByRole("alert")).textContent).toContain(
      "Choose an eBay account before creating the return."
    );
    expect(form?.getAttribute("data-validation-attempted")).toBe("true");
  });
});
