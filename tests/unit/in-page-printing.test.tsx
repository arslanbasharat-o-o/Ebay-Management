// @vitest-environment jsdom
import * as React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { printReturnParcelSlip, printShippingParcelSlip } from "@/lib/ui/print-label";
import { DocumentPreviewModal, type DocumentPreviewFile } from "@/components/ui/document-preview-modal";

describe("In-Page Printing and Document Preview Suite", () => {
  let appendChildSpy: any;
  let windowOpenSpy: any;

  beforeEach(() => {
    windowOpenSpy = vi.spyOn(window, "open").mockImplementation(() => null);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("printReturnParcelSlip prints via in-page hidden iframe and never opens a new tab", () => {
    appendChildSpy = vi.spyOn(document.body, "appendChild");

    printReturnParcelSlip({
      rmaNumber: "RMA-2026-000001",
      orderId: "14-12345-67890",
      buyerUsername: "test_buyer",
      carrier: "USPS",
      trackingNumber: "9400100000000000000000",
      items: [{ sku: "SKU-001", title: "Test Item", quantity: 1 }],
    });

    // Verify window.open was NEVER called
    expect(windowOpenSpy).not.toHaveBeenCalled();

    // Verify a hidden iframe was appended to the document
    expect(appendChildSpy).toHaveBeenCalled();
    const iframe = appendChildSpy.mock.calls.find((call: any[]) => call[0]?.tagName === "IFRAME")?.[0] as HTMLIFrameElement;
    expect(iframe).toBeDefined();
    expect(iframe.style.position).toBe("fixed");
    expect(iframe.style.width).toBe("0px");
    expect(iframe.style.height).toBe("0px");
  });

  it("printShippingParcelSlip prints via in-page hidden iframe and never opens a new tab", () => {
    appendChildSpy = vi.spyOn(document.body, "appendChild");

    printShippingParcelSlip({
      orderId: "14-99999-00000",
      carrier: "UPS",
      trackingNumber: "1Z9999999999999999",
      items: [{ sku: "SKU-002", title: "Outbound Item", quantity: 2 }],
    });

    // Verify window.open was NEVER called
    expect(windowOpenSpy).not.toHaveBeenCalled();

    // Verify a hidden iframe was appended to the document
    expect(appendChildSpy).toHaveBeenCalled();
    const iframe = appendChildSpy.mock.calls.find((call: any[]) => call[0]?.tagName === "IFRAME")?.[0] as HTMLIFrameElement;
    expect(iframe).toBeDefined();
    expect(iframe.style.position).toBe("fixed");
    expect(iframe.style.visibility).toBe("hidden");
  });

  it("DocumentPreviewModal renders modal dialog without any 'Pop out' or external new tab links", () => {
    const handleClose = vi.fn();
    const file: DocumentPreviewFile = {
      url: "/api/storage/attachment/sample-label-id",
      fileName: "return-label.pdf",
      mimeType: "application/pdf",
      fileSizeBytes: 102400,
      category: "RETURN_LABEL",
    };

    render(
      <DocumentPreviewModal
        file={file}
        isOpen={true}
        onClose={handleClose}
      />
    );

    // Header has the filename and return label badge
    expect(screen.getByText("return-label.pdf")).toBeDefined();
    expect(screen.getByText("Return label")).toBeDefined();

    // No "Pop out" button or links to open in a new window exist
    expect(screen.queryByText(/Pop out/i)).toBeNull();
    expect(screen.queryByText(/Open in new window/i)).toBeNull();

    // Contains in-page Print and Download buttons
    expect(screen.getByRole("button", { name: /Print/i })).toBeDefined();
    expect(screen.getAllByRole("button", { name: /Download/i }).length).toBeGreaterThanOrEqual(1);
  });
});
