// @vitest-environment jsdom
import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ReturnLabelSearchDialog } from "@/components/rma/ReturnLabelSearchDialog";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("return label search", () => {
  it("scans a selected image and searches with the extracted identifiers", async () => {
    const onSearch = vi.fn();
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ identifiers: ["9400100200300400500601", "24-15367-37868"] }),
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<ReturnLabelSearchDialog initialIdentifiers={[]} onClose={vi.fn()} onSearch={onSearch} />);

    fireEvent.change(screen.getByLabelText("Choose return label file"), {
      target: { files: [new File(["label"], "label.png", { type: "image/png" })] },
    });
    await waitFor(() => expect(onSearch).toHaveBeenCalledWith(["9400100200300400500601", "24-15367-37868"]));
    expect(fetchMock).toHaveBeenCalledWith("/api/rma/label-search", expect.objectContaining({ method: "POST" }));
  });

  it("allows a manual lookup when a label has no readable identifiers", async () => {
    const onSearch = vi.fn();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ identifiers: [] }) }));
    render(<ReturnLabelSearchDialog initialIdentifiers={[]} onClose={vi.fn()} onSearch={onSearch} />);
    fireEvent.change(screen.getByLabelText("Choose return label file"), {
      target: { files: [new File(["label"], "label.pdf", { type: "application/pdf" })] },
    });
    await screen.findByRole("alert");
    fireEvent.change(screen.getByLabelText("Tracking or order identifiers"), { target: { value: "1Z999AA10123456784" } });
    fireEvent.click(screen.getByRole("button", { name: "Search returns" }));
    expect(onSearch).toHaveBeenCalledWith(["1Z999AA10123456784"]);
  });

  it("searches from a label with only an order number", async () => {
    const onSearch = vi.fn();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ identifiers: ["24-15367-37868"] }) }));
    render(<ReturnLabelSearchDialog initialIdentifiers={[]} onClose={vi.fn()} onSearch={onSearch} />);
    expect(screen.queryByLabelText("Tracking or order identifiers")).toBeNull();
    fireEvent.change(screen.getByLabelText("Choose return label file"), {
      target: { files: [new File(["label"], "label.png", { type: "image/png" })] },
    });
    await waitFor(() => expect(onSearch).toHaveBeenCalledWith(["24-15367-37868"]));
  });

  it("rejects invalid files and identifiers", () => {
    const onSearch = vi.fn();
    render(<ReturnLabelSearchDialog initialIdentifiers={[]} onClose={vi.fn()} onSearch={onSearch} />);
    fireEvent.change(screen.getByLabelText("Choose return label file"), {
      target: { files: [new File(["label"], "label.svg", { type: "image/svg+xml" })] },
    });
    expect(screen.getByRole("alert").textContent).toContain("Choose a PDF");
    fireEvent.click(screen.getByRole("button", { name: "Enter identifiers manually" }));
    fireEvent.change(screen.getByLabelText("Tracking or order identifiers"), { target: { value: "bad" } });
    fireEvent.click(screen.getByRole("button", { name: "Search returns" }));
    expect(onSearch).not.toHaveBeenCalled();
  });
});
