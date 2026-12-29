import { describe, expect, it } from "vitest";
import { extractLabelIdentifiers, isLabelIdentifier, normalizeLabelIdentifier } from "@/lib/rma/label-identifiers";
import { detectLabelFormat } from "@/lib/rma/label-ocr";

describe("return label identifiers", () => {
  it("reads tracking, order, return and RMA numbers from printed text", () => {
    const ids = extractLabelIdentifiers(
      "Tracking number: 1Z999AA10123456784\nOrder ID: 24-15367-37868\nReturn ID: 5334912304\nRMA-2026-000003"
    );
    expect(ids).toEqual(expect.arrayContaining([
      "1Z999AA10123456784", "24-15367-37868", "5334912304", "RMA-2026-000003",
    ]));
  });

  it("normalizes grouped tracking and removes a USPS routing prefix", () => {
    const ids = extractLabelIdentifiers("9400 1002 0030 0400 5006 01\n420100019400100200300400500601");
    expect(ids.map(normalizeLabelIdentifier)).toContain("9400100200300400500601");
    expect(ids.map(normalizeLabelIdentifier).filter((id) => id === "9400100200300400500601")).toHaveLength(1);
  });

  it("reads a single order or tracking number across OCR line breaks", () => {
    expect(extractLabelIdentifiers("Order ID:\n\n24 - 15367 - 37868")).toEqual(["24-15367-37868"]);
    expect(extractLabelIdentifiers("Tracking number:\n9400 1002 0030 0400 5006 01").map(normalizeLabelIdentifier))
      .toContain("9400100200300400500601");
    expect(extractLabelIdentifiers("24 – 15367 – 37868")).toContain("24-15367-37868");
  });

  it("recognizes international postal and DHL tracking numbers", () => {
    expect(extractLabelIdentifiers("AB123456789US GM1234567890123456 T1234567890")).toEqual(
      expect.arrayContaining(["AB123456789US", "GM1234567890123456", "T1234567890"])
    );
  });

  it("rejects empty, short and unsafe identifiers", () => {
    for (const value of ["", "123", "hello", "123%456", "123,456", "123456\n789"]) {
      expect(isLabelIdentifier(value)).toBe(false);
    }
    expect(isLabelIdentifier("1234.5678")).toBe(true);
    expect(extractLabelIdentifiers("Ship to\n123 Main Street\nCA 90210")).toEqual([]);
  });

  it("identifies files by their contents", () => {
    expect(detectLabelFormat(Buffer.from("%PDF-1.7"))).toBe("pdf");
    expect(detectLabelFormat(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe("jpg");
    expect(detectLabelFormat(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))).toBe("png");
    expect(detectLabelFormat(Buffer.from("RIFFxxxxWEBP"))).toBe("webp");
    expect(detectLabelFormat(Buffer.from("<svg>"))).toBeNull();
  });
});
