// @vitest-environment jsdom
import * as React from "react";
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { Button } from "@/components/ui/button";
import { ContentSkeleton, TableSkeletonRows } from "@/components/ui/skeleton";

describe("shared loading states", () => {
  it("disables a busy button and exposes its current action", () => {
    render(
      <Button loading loadingText="Saving return…">
        Create return
      </Button>
    );

    const button = screen.getByRole("button", { name: "Saving return…" });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(button.getAttribute("aria-busy")).toBe("true");
  });

  it("announces content loading while keeping skeleton shapes decorative", () => {
    render(<ContentSkeleton rows={3} label="Loading suppliers" />);

    const status = screen.getByRole("status");
    expect(status.getAttribute("aria-busy")).toBe("true");
    expect(status.getAttribute("aria-live")).toBe("polite");
    expect(screen.getByText("Loading suppliers").textContent).toBe("Loading suppliers");
    expect(document.querySelectorAll(".skeleton")).toHaveLength(3);
  });

  it("provides an accessible status inside table loading rows", () => {
    render(
      <table>
        <tbody>
          <TableSkeletonRows columns={4} rows={2} label="Loading shipments" />
        </tbody>
      </table>
    );

    expect(screen.getByRole("status").getAttribute("aria-busy")).toBe("true");
    expect(screen.getByText("Loading shipments").textContent).toBe("Loading shipments");
    expect(document.querySelector("td[colspan='4']")).not.toBeNull();
  });
});
