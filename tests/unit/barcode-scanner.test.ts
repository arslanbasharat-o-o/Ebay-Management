import { describe, it, expect, vi } from "vitest";
import {
  sanitizeBarcodeInput,
  parseWedgeBuffer,
  isValidRmaNumber,
  isValidSku,
  isValidLocationBarcode,
  isValidSerialNumber,
  classifyBarcode,
  attachWedgeScannerListener,
} from "@/lib/scanner/barcode";

describe("Barcode Scanner Utilities", () => {
  describe("Control Character Sanitization & Wedge Parser", () => {
    it("strips ASCII control characters, STX, ETX, and whitespace", () => {
      const dirty = "\x02RMA-2026-000042\x03\r\n";
      expect(sanitizeBarcodeInput(dirty)).toBe("RMA-2026-000042");
    });

    it("detects Enter terminator and control characters correctly in parseWedgeBuffer", () => {
      const result = parseWedgeBuffer("\x02IP14P-OLED-BLK\r\n");
      expect(result.barcode).toBe("IP14P-OLED-BLK");
      expect(result.terminator).toBe("ENTER");
      expect(result.hasControlChars).toBe(true);
    });

    it("detects Tab terminator correctly", () => {
      const result = parseWedgeBuffer("LOC-BIN-A12\t");
      expect(result.barcode).toBe("LOC-BIN-A12");
      expect(result.terminator).toBe("TAB");
    });

    it("handles empty or blank buffer gracefully", () => {
      const result = parseWedgeBuffer("");
      expect(result.barcode).toBe("");
      expect(result.terminator).toBe("NONE");
      expect(result.hasControlChars).toBe(false);
    });
  });

  describe("Format Validators", () => {
    it("validates sequential gapless RMA numbers", () => {
      expect(isValidRmaNumber("RMA-2026-000001")).toBe(true);
      expect(isValidRmaNumber("RMA-2026-999999")).toBe(true);
      expect(isValidRmaNumber("RMA-2026-1000000")).toBe(true);
      expect(isValidRmaNumber("RMA-26-0001")).toBe(false);
      expect(isValidRmaNumber("RMA-2026-1")).toBe(false);
      expect(isValidRmaNumber("RETURN-1234")).toBe(false);
    });

    it("validates SKUs", () => {
      expect(isValidSku("IP14P-OLED-BLK")).toBe(true);
      expect(isValidSku("SAM-S23-BAT")).toBe(true);
      expect(isValidSku("A")).toBe(false); // Too short
    });

    it("validates warehouse location barcodes", () => {
      expect(isValidLocationBarcode("LOC-REC-01")).toBe(true);
      expect(isValidLocationBarcode("BIN-A12-B03")).toBe(true);
      expect(isValidLocationBarcode("DOCK-INBOUND-01")).toBe(true);
      expect(isValidLocationBarcode("SHELF-01")).toBe(true);
      expect(isValidLocationBarcode("SOME-RANDOM-BARCODE")).toBe(false);
    });

    it("validates serial numbers", () => {
      expect(isValidSerialNumber("SN12345678")).toBe(true);
      expect(isValidSerialNumber("ABCD-1234-EFGH")).toBe(true);
      expect(isValidSerialNumber("SHORT")).toBe(false);
    });
  });

  describe("Intelligent Barcode Classifier", () => {
    it("classifies RMA numbers and attaches suggested route", () => {
      const res = classifyBarcode("RMA-2026-000123\r\n");
      expect(res.type).toBe("RMA_NUMBER");
      expect(res.cleanedValue).toBe("RMA-2026-000123");
      expect(res.isValid).toBe(true);
      expect(res.metadata?.suggestedRoute).toBe("/rma/RMA-2026-000123");
    });

    it("classifies location barcodes", () => {
      const res = classifyBarcode("BIN-01-A");
      expect(res.type).toBe("LOCATION");
      expect(res.isValid).toBe(true);
      expect(res.metadata?.locationPrefix).toBe("BIN");
    });

    it("classifies SKUs", () => {
      const res = classifyBarcode("IP14P-OLED-BLK");
      expect(res.type).toBe("SKU");
      expect(res.isValid).toBe(true);
    });

    it("classifies serial numbers", () => {
      const res = classifyBarcode("SER12345678");
      expect(res.type).toBe("SERIAL_NUMBER");
      expect(res.isValid).toBe(true);
    });

    it("classifies unknown strings", () => {
      const res = classifyBarcode("???");
      expect(res.type).toBe("UNKNOWN");
      expect(res.isValid).toBe(false);
    });

    it("classifies empty strings as unknown", () => {
      const res = classifyBarcode("");
      expect(res.type).toBe("UNKNOWN");
      expect(res.isValid).toBe(false);
    });
  });

  describe("attachWedgeScannerListener", () => {
    it("buffers rapid keystrokes (< 50ms) and fires onScan upon Enter", () => {
      const onScanMock = vi.fn();
      const listeners: Record<string, (e: any) => void> = {};

      const mockTarget = {
        addEventListener: vi.fn((event, handler) => {
          listeners[event] = handler;
        }),
        removeEventListener: vi.fn(),
      } as any;

      const cleanup = attachWedgeScannerListener(mockTarget, {
        onScan: onScanMock,
        maxInterKeyMs: 50,
      });

      expect(mockTarget.addEventListener).toHaveBeenCalledWith("keydown", expect.any(Function), true);

      const handler = listeners["keydown"]!;
      // Simulate rapid typing: "LOC-REC-01" + Enter with 5ms delay
      const chars = "LOC-REC-01".split("");
      for (const char of chars) {
        handler({ key: char, preventDefault: vi.fn(), stopPropagation: vi.fn() });
      }

      handler({ key: "Enter", preventDefault: vi.fn(), stopPropagation: vi.fn() });

      expect(onScanMock).toHaveBeenCalledTimes(1);
      expect(onScanMock).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "LOCATION",
          cleanedValue: "LOC-REC-01",
          isValid: true,
        })
      );

      cleanup();
      expect(mockTarget.removeEventListener).toHaveBeenCalledTimes(1);
    });
  });
});
