// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { sessionMock, getInventorySessionMock, getSessionTokenMock, validateSessionMock } = vi.hoisted(() => {
  const session = {
    userId: "dev-1",
    name: "Tester",
    email: "tester@txparts.com",
    role: "DEVELOPER" as const,
    roles: ["DEVELOPER", "ADMIN"] as const,
    status: "ACTIVE" as const,
    twoFactorEnabled: true,
    assignedAccountIds: [],
    assignedLocationIds: [],
    permissionOverrides: {},
  };
  return {
    sessionMock: session,
    getInventorySessionMock: vi.fn(async () => session),
    getSessionTokenMock: vi.fn(async () => "tok-1"),
    validateSessionMock: vi.fn(async () => session),
  };
});

vi.mock("@/lib/inventory/http", () => ({
  getInventorySession: getInventorySessionMock,
}));

vi.mock("@/lib/auth/session-guard", () => ({
  getSessionTokenFromCookies: getSessionTokenMock,
  validateAndTouchSession: validateSessionMock,
}));

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({ get: () => ({ value: "tok-1" }) })),
}));

vi.mock("@/lib/db", () => ({
  db: {},
}));

describe("Mandatory inventory photo, mandatory tracking & mobile print", () => {
  const originalUserAgent = navigator.userAgent;

  beforeEach(() => {
    vi.clearAllMocks();
    getInventorySessionMock.mockResolvedValue(sessionMock);
    validateSessionMock.mockResolvedValue(sessionMock);
  });

  afterEach(() => {
    Object.defineProperty(navigator, "userAgent", {
      value: originalUserAgent,
      configurable: true,
    });
    document.body.innerHTML = "";
    delete document.body.dataset.txpartsPrinting;
    vi.restoreAllMocks();
  });

  it("rejects creating an inventory item without an uploaded photo", async () => {
    const { POST } = await import("@/app/api/inventory/route");
    const response = await POST(
      new NextRequest("http://localhost/api/inventory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sku: "NO-IMAGE-SKU",
          name: "Item Missing Image",
          initialQuantity: 1,
        }),
      })
    );

    expect(response.status).toBe(400);
    const json = await response.json();
    expect(json.error).toMatch(/photo/i);
  });

  it("rejects creating a gift shipment without tracking number or a labeled shipment without tracking", async () => {
    const { POST } = await import("@/app/api/shipping/route");
    const giftResponse = await POST(
      new NextRequest("http://localhost/api/shipping", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          purpose: "GIFT",
          ebayAccountId: "11111111-1111-4111-8111-111111111111",
          externalOrderId: "12-34567-89012",
          carrier: "USPS",
        }),
      })
    );

    expect(giftResponse.status).toBe(400);
    const giftJson = await giftResponse.json();
    expect(giftJson.error).toMatch(/tracking/i);

    const labeledOrderResponse = await POST(
      new NextRequest("http://localhost/api/shipping", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          purpose: "ORDER",
          customerName: "Jane Buyer",
          carrier: "USPS",
          labelAttachment: {
            fileName: "label.pdf",
            fileKey: "shipping/label.pdf",
            mimeType: "application/pdf",
            fileSizeBytes: 1024,
          },
          items: [{ sku: "SKU-1", quantity: 1 }],
        }),
      })
    );

    expect(labeledOrderResponse.status).toBe(400);
    const labeledJson = await labeledOrderResponse.json();
    expect(labeledJson.error).toMatch(/tracking/i);
  });

  it("rejects incoming stock shipments without tracking number", async () => {
    const { POST } = await import("@/app/api/inventory/incoming/route");
    const response = await POST(
      new NextRequest("http://localhost/api/inventory/incoming", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          supplierName: "Vendor Inc",
          carrier: "USPS",
          items: [{ sku: "SKU-1", title: "Part", expectedQuantity: 2 }],
        }),
      })
    );

    expect(response.status).toBe(400);
    const json = await response.json();
    expect(json.error).toMatch(/tracking/i);
  });

  it("prints HTML parcel slips synchronously on mobile via #txparts-print-surface and opens PDFs natively", async () => {
    Object.defineProperty(navigator, "userAgent", {
      value: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15",
      configurable: true,
    });
    const printSpy = vi.fn();
    const openSpy = vi.fn(() => ({} as Window));
    vi.stubGlobal("print", printSpy);
    vi.stubGlobal("open", openSpy);

    const { printShippingParcelSlip, printAttachmentDocument } = await import("@/lib/ui/print-label");

    printShippingParcelSlip({
      orderId: "12-34567-89012",
      carrier: "USPS",
      trackingNumber: "9400111899223190001234",
      recipientName: "Buyer",
      items: [{ sku: "SKU-1", title: "Amp", quantity: 1 }],
    });

    expect(printSpy).toHaveBeenCalledTimes(1);
    expect(document.body.dataset.txpartsPrinting).toBe("true");
    expect(document.getElementById("txparts-print-surface")).not.toBeNull();

    window.dispatchEvent(new Event("afterprint"));
    expect(document.getElementById("txparts-print-surface")).toBeNull();
    expect(document.body.dataset.txpartsPrinting).toBeUndefined();

    printAttachmentDocument({
      url: "/api/storage/attachment/lbl-1",
      fileName: "label.pdf",
      isPdf: true,
    });
    expect(openSpy).toHaveBeenCalledWith("/api/storage/attachment/lbl-1", "_blank", "noopener,noreferrer");
  });
});
