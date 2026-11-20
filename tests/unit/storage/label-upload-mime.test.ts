import { describe, it, expect } from "vitest";
import { resolveLabelMimeType, ALLOWED_LABEL_MIME_TYPES } from "@/lib/storage/mime";

describe("Shipping label MIME type resolution", () => {
  it("resolves application/pdf correctly", () => {
    expect(resolveLabelMimeType("return-label.pdf", "application/pdf")).toBe("application/pdf");
    expect(resolveLabelMimeType("return-label.pdf", "")).toBe("application/pdf");
    expect(resolveLabelMimeType("LABEL.PDF", null)).toBe("application/pdf");
  });

  it("resolves PNG images correctly", () => {
    expect(resolveLabelMimeType("carrier-label.png", "image/png")).toBe("image/png");
    expect(resolveLabelMimeType("carrier-label.png", "")).toBe("image/png");
    expect(resolveLabelMimeType("LABEL.PNG", undefined)).toBe("image/png");
  });

  it("resolves JPEG and JPG images correctly, normalizing aliases", () => {
    expect(resolveLabelMimeType("label.jpg", "image/jpeg")).toBe("image/jpeg");
    expect(resolveLabelMimeType("label.jpeg", "image/jpeg")).toBe("image/jpeg");
    expect(resolveLabelMimeType("label.jpg", "image/jpg")).toBe("image/jpeg");
    expect(resolveLabelMimeType("label.jpg", "image/pjpeg")).toBe("image/jpeg");
    expect(resolveLabelMimeType("LABEL.JPG", "")).toBe("image/jpeg");
    expect(resolveLabelMimeType("LABEL.JPEG", null)).toBe("image/jpeg");
  });

  it("resolves WebP images correctly", () => {
    expect(resolveLabelMimeType("label.webp", "image/webp")).toBe("image/webp");
    expect(resolveLabelMimeType("label.webp", "")).toBe("image/webp");
    expect(resolveLabelMimeType("LABEL.WEBP", null)).toBe("image/webp");
  });

  it("maps generic image MIME to image/jpeg if extension is ambiguous", () => {
    expect(resolveLabelMimeType("unknown_image", "image/jpeg")).toBe("image/jpeg");
    expect(resolveLabelMimeType("unknown_image", "image/custom")).toBe("image/jpeg");
  });

  it("all resolved types belong to ALLOWED_LABEL_MIME_TYPES", () => {
    const testCases: Array<[string, string]> = [
      ["file.pdf", "application/pdf"],
      ["file.png", "image/png"],
      ["file.jpg", "image/jpeg"],
      ["file.jpeg", "image/jpg"],
      ["file.webp", "image/webp"],
    ];
    for (const [name, mime] of testCases) {
      const resolved = resolveLabelMimeType(name, mime);
      expect(ALLOWED_LABEL_MIME_TYPES).toContain(resolved);
    }
  });
});
