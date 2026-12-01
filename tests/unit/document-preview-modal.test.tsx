// @vitest-environment jsdom
import * as React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { DocumentPreviewModal, type DocumentPreviewFile } from "@/components/ui/document-preview-modal";
import { FilePreviewCard } from "@/components/ui/file-preview-card";

describe("Document and Label Preview Components", () => {
  it("renders FilePreviewCard and handles preview click without target=_blank", () => {
    const handlePreview = vi.fn();
    const handleRemove = vi.fn();

    const file: DocumentPreviewFile = {
      url: "/api/storage/attachment/123",
      fileName: "shipping-label-001.pdf",
      mimeType: "application/pdf",
      fileSizeBytes: 1048576, // 1 MB
      category: "CARRIER_LABEL",
    };

    render(
      <FilePreviewCard
        file={file}
        onPreview={handlePreview}
        onRemove={handleRemove}
      />
    );

    expect(screen.getByText("shipping-label-001.pdf")).toBeDefined();
    expect(screen.getByText("Shipping label")).toBeDefined();
    expect(screen.getByText(/1024 KB/)).toBeDefined();

    // Verify action preview button triggers in-page callback
    const previewBtn = screen.getByRole("button", { name: "Preview" });
    fireEvent.click(previewBtn);
    expect(handlePreview).toHaveBeenCalledTimes(1);

    // Verify thumbnail button also triggers in-page callback
    const thumbnailBtn = screen.getByRole("button", { name: "Preview shipping-label-001.pdf" });
    fireEvent.click(thumbnailBtn);
    expect(handlePreview).toHaveBeenCalledTimes(2);

    // Verify no links with target=_blank exist
    const links = screen.queryAllByRole("link");
    links.forEach((link) => {
      expect(link.getAttribute("target")).not.toBe("_blank");
    });
  });

  it("renders DocumentPreviewModal with zoom and rotate controls for images", () => {
    const handleClose = vi.fn();
    const file: DocumentPreviewFile = {
      url: "/api/storage/attachment/photo-456",
      fileName: "defect-inspection.jpg",
      mimeType: "image/jpeg",
      fileSizeBytes: 204800,
      category: "DEFECT_PHOTO",
    };

    render(
      <DocumentPreviewModal
        file={file}
        isOpen={true}
        onClose={handleClose}
      />
    );

    expect(screen.getByText("defect-inspection.jpg")).toBeDefined();
    expect(screen.getByText("Defect photo")).toBeDefined();
    expect(screen.getByText("200 KB")).toBeDefined();

    // Zoom and rotate controls for images (without label format clutter on item/defect photos)
    const zoomInBtn = screen.getByTitle(/zoom in/i);
    const zoomOutBtn = screen.getByTitle(/zoom out/i);
    const rotateBtn = screen.getByTitle(/Rotate 90/i);
    const rotateLeftBtn = screen.getByTitle(/Rotate counter-clockwise 90/i);
    const fitBtn = screen.getByTitle(/Fit to screen/i);
    const openTabBtn = screen.getByTitle(/Open in new tab/i);

    expect(screen.getByText("100%")).toBeDefined();
    fireEvent.click(zoomInBtn);
    expect(screen.getByText("125%")).toBeDefined();
    fireEvent.click(zoomOutBtn);
    expect(screen.getByText("100%")).toBeDefined();
    expect(fitBtn).toBeDefined();
    expect(rotateLeftBtn).toBeDefined();
    expect(openTabBtn).toBeDefined();
    expect(screen.queryByText("4×6 Thermal")).toBeNull();

    // Rotate
    fireEvent.click(rotateBtn);

    // Close preview via button
    const closeBtn = screen.getByRole("button", { name: /close preview/i });
    fireEvent.click(closeBtn);
    expect(handleClose).toHaveBeenCalled();
  });

  it("renders DocumentPreviewModal with iframe for PDF shipping labels", () => {
    const handleClose = vi.fn();
    const file: DocumentPreviewFile = {
      url: "/api/storage/attachment/label-789",
      fileName: "carrier-label.pdf",
      mimeType: "application/pdf",
      fileSizeBytes: 51200,
      category: "CARRIER_LABEL",
    };

    render(
      <DocumentPreviewModal
        file={file}
        isOpen={true}
        onClose={handleClose}
      />
    );

    expect(screen.getByText("carrier-label.pdf")).toBeDefined();
    expect(screen.getByText("Shipping label")).toBeDefined();

    // Check iframe presence
    const iframe = screen.getByTitle("carrier-label.pdf");
    expect(iframe).toBeDefined();
    expect(iframe.getAttribute("src")).toContain("/api/storage/attachment/label-789");

    // Check print format buttons & document actions
    expect(screen.getByText("4×6 Thermal")).toBeDefined();
    expect(screen.getByText("8.5×11 Sheet")).toBeDefined();
    expect(screen.getByRole("button", { name: /Reload/i })).toBeDefined();
    expect(screen.getAllByRole("button", { name: /Open full view/i }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByTitle(/Open in new tab/i)).toBeDefined();
    expect(screen.getAllByRole("button", { name: /Print/i }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByRole("button", { name: /Download/i }).length).toBeGreaterThanOrEqual(1);
  });
});
