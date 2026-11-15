// @vitest-environment jsdom
import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ContentSkeleton, TableSkeletonRows } from "@/components/ui/skeleton";

vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

describe("shared loading states", () => {
  it("disables a busy button and exposes its current action", () => {
    render(
      <Button isPending loadingText="Saving return…">
        Create return
      </Button>
    );

    const button = screen.getByRole("button", { name: "Create return" });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(screen.getByRole("status").textContent).toBe("Saving return…");
    expect(button.textContent).toContain("Saving return…");
  });

  it("tracks the lifetime of promise-returning actions and allows retry after an error", async () => {
    let rejectAction: (error: Error) => void = () => undefined;
    const action = vi.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectAction = reject;
        })
    );
    render(
      <Button onClick={action} aria-label="Refresh results">
        Refresh
      </Button>
    );

    const button = screen.getByRole("button", { name: "Refresh results" });
    fireEvent.click(button);
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(screen.getByRole("status").textContent).toBe("Processing");

    await act(async () => {
      rejectAction(new Error("Request failed"));
    });

    expect((button as HTMLButtonElement).disabled).toBe(false);
    expect(toast.error).toHaveBeenCalledExactlyOnceWith("Request failed");
    expect(button.textContent).toBe("Refresh");
    expect(screen.queryByRole("status")).toBeNull();
    fireEvent.click(button);
    expect(action).toHaveBeenCalledTimes(2);
  });

  it("defers to the caller when it already handles errors", async () => {
    vi.mocked(toast.error).mockClear();
    const error = new Error("Request failed");
    const onError = vi.fn();
    render(<Button onClick={() => Promise.reject(error)} onError={onError}>Retry</Button>);

    const button = screen.getByRole("button", { name: "Retry" });
    await act(async () => fireEvent.click(button));

    expect(onError).toHaveBeenCalledExactlyOnceWith(error);
    expect(toast.error).not.toHaveBeenCalled();
    expect(button.textContent).toBe("Retry");
  });

  it("keeps disabled actions inert while preserving their accessible label", () => {
    const action = vi.fn();
    render(
      <Button disabled onClick={action} aria-label="Submit changes">
        Save changes
      </Button>
    );

    const button = screen.getByRole("button", { name: "Submit changes" });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(button.className).toContain("text-muted-foreground");
    fireEvent.click(button);
    expect(action).not.toHaveBeenCalled();
  });

  it("shows brief success feedback and returns to the original label", () => {
    vi.useFakeTimers();
    const { unmount } = render(
      <Button isSuccess successText="Saved" successDuration={900}>
        Save settings
      </Button>
    );

    const button = screen.getByRole("button", { name: "Save settings" });
    expect(button.getAttribute("data-success")).toBe("true");
    expect(screen.getByRole("status").textContent).toBe("Saved");

    act(() => {
      vi.advanceTimersByTime(900);
    });

    expect(button.getAttribute("data-success")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
    unmount();
    vi.useRealTimers();
  });

  it("keeps native button keyboard semantics, focus styling, and full-width sizing", () => {
    render(
      <Button fullWidth variant="outline" aria-label="Search all">
        Search
      </Button>
    );

    const button = screen.getByRole("button", { name: "Search all" }) as HTMLButtonElement;
    expect(button.tagName).toBe("BUTTON");
    expect(button.className).toContain("focus-visible:ring-2");
    expect(button.className).toContain("w-full");
    button.focus();
    expect(document.activeElement).toBe(button);
  });

  it("keeps text content as the accessible name when layout uses display contents", () => {
    render(<Button>Save changes</Button>);

    const button = screen.getByRole("button", { name: "Save changes" });
    expect(button.getAttribute("aria-label")).toBe("Save changes");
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
