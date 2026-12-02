// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const ACCOUNT_ID = "11111111-1111-4111-8111-111111111111";
const SHIPMENT_ID = "22222222-2222-4222-8222-222222222222";
const ATTACHMENT_ID = "33333333-3333-4333-8333-333333333333";

const mockUser = {
  userId: "user-1",
  name: "Labeler",
  email: "labeler@txparts.com",
  role: "ADMIN" as const,
  roles: ["ADMIN"] as const,
  status: "ACTIVE" as const,
  twoFactorEnabled: true,
  assignedAccountIds: [],
  assignedLocationIds: [],
  permissionOverrides: {},
};

const {
  createShipmentOrderMock,
  listShipmentsMock,
  get17TrackApiKeyMock,
  verifyUploadedObjectMock,
  shipmentFindFirstMock,
  attachmentFindFirstMock,
} = vi.hoisted(() => ({
  createShipmentOrderMock: vi.fn(),
  listShipmentsMock: vi.fn(),
  get17TrackApiKeyMock: vi.fn(async () => null),
  verifyUploadedObjectMock: vi.fn(async () => true),
  shipmentFindFirstMock: vi.fn(),
  attachmentFindFirstMock: vi.fn(),
}));

vi.mock("@/lib/auth/session-guard", () => ({
  getSessionTokenFromCookies: vi.fn(async () => "tok-1"),
  validateAndTouchSession: vi.fn(async () => mockUser),
}));

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({ get: () => ({ value: "tok-1" }) })),
}));

vi.mock("@/lib/shipping/engine", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/shipping/engine")>();
  return {
    ...actual,
    createShipmentOrder: createShipmentOrderMock,
    listShipments: listShipmentsMock,
  };
});

vi.mock("@/lib/tracking/carrier-tracker", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/tracking/carrier-tracker")>();
  return {
    ...actual,
    get17TrackApiKey: get17TrackApiKeyMock,
  };
});

vi.mock("@/lib/storage/s3", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/storage/s3")>();
  return {
    ...actual,
    verifyUploadedObject: verifyUploadedObjectMock,
  };
});

vi.mock("@/lib/db", () => ({
  db: {
    query: {
      outboundShipments: {
        findFirst: shipmentFindFirstMock,
      },
      attachments: {
        findFirst: attachmentFindFirstMock,
      },
    },
  },
}));

describe("Contextual shipment tracking rules", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    createShipmentOrderMock.mockResolvedValue({
      id: SHIPMENT_ID,
      shipmentNumber: "SHIP-2026-000100",
      status: "PENDING",
      purpose: "ORDER",
      carrier: null,
      trackingNumber: null,
      items: [],
    });
    attachmentFindFirstMock.mockResolvedValue({
      id: ATTACHMENT_ID,
      entityType: "SHIPMENT_ORDER",
      entityId: SHIPMENT_ID,
      fileName: "label.pdf",
      fileKey: "labels/label.pdf",
      mimeType: "application/pdf",
      fileSizeBytes: 1200,
      category: "CARRIER_LABEL",
    });
  });

  it("allows creating regular and bulk ORDER shipments without a delivery company or tracking number", async () => {
    const { POST } = await import("@/app/api/shipping/route");
    const response = await POST(
      new NextRequest("http://localhost/api/shipping", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          purpose: "ORDER",
          customerName: "Warehouse Bulk",
          items: [
            { sku: "SKU-1", quantity: 1 },
            { sku: "SKU-2", quantity: 2 },
          ],
        }),
      })
    );

    expect(response.status).toBe(201);
    expect(createShipmentOrderMock).toHaveBeenCalledWith(
      expect.objectContaining({
        purpose: "ORDER",
        carrier: undefined,
        trackingNumber: undefined,
      })
    );
  });

  it("requires carrier and tracking number for gift shipments and labeled shipment creation", async () => {
    const { POST } = await import("@/app/api/shipping/route");

    const giftMissingTracking = await POST(
      new NextRequest("http://localhost/api/shipping", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          purpose: "GIFT",
          ebayAccountId: ACCOUNT_ID,
          externalOrderId: "12-34567-89012",
          carrier: "USPS",
        }),
      })
    );
    expect(giftMissingTracking.status).toBe(400);
    expect((await giftMissingTracking.json()).error).toMatch(/tracking/i);

    const giftMissingCarrier = await POST(
      new NextRequest("http://localhost/api/shipping", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          purpose: "GIFT",
          ebayAccountId: ACCOUNT_ID,
          externalOrderId: "12-34567-89012",
          trackingNumber: "9400111899223190001234",
        }),
      })
    );
    expect(giftMissingCarrier.status).toBe(400);
    expect((await giftMissingCarrier.json()).error).toMatch(/delivery company/i);

    const labeledWithoutTracking = await POST(
      new NextRequest("http://localhost/api/shipping", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          purpose: "ORDER",
          carrier: "USPS",
          labelAttachment: {
            fileName: "label.pdf",
            fileKey: "labels/label.pdf",
            mimeType: "application/pdf",
            fileSizeBytes: 1024,
          },
          items: [{ sku: "SKU-1", quantity: 1 }],
        }),
      })
    );
    expect(labeledWithoutTracking.status).toBe(400);
    expect((await labeledWithoutTracking.json()).error).toMatch(/tracking/i);
  });

  it("requires a tracking number when uploading or completing a shipping label on a shipment", async () => {
    const { POST } = await import("@/app/api/shipping/[id]/label/route");

    shipmentFindFirstMock.mockResolvedValue({
      id: SHIPMENT_ID,
      ebayAccountId: null,
      status: "PACKED",
      purpose: "ORDER",
      shipmentNumber: "SHIP-2026-000100",
      carrier: null,
      trackingNumber: null,
    });

    const packedLabelWithoutTracking = await POST(
      new NextRequest(`http://localhost/api/shipping/${SHIPMENT_ID}/label`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fileName: "label.pdf",
          fileKey: "labels/label.pdf",
          mimeType: "application/pdf",
          fileSizeBytes: 1024,
        }),
      }),
      { params: Promise.resolve({ id: SHIPMENT_ID }) }
    );
    expect(packedLabelWithoutTracking.status).toBe(400);
    expect((await packedLabelWithoutTracking.json()).error).toMatch(/tracking/i);

    shipmentFindFirstMock.mockResolvedValue({
      id: SHIPMENT_ID,
      ebayAccountId: null,
      status: "AWAITING_LABEL",
      purpose: "ORDER",
      shipmentNumber: "SHIP-2026-000100",
      carrier: null,
      trackingNumber: null,
    });

    const awaitingLabelCompleteWithoutTracking = await POST(
      new NextRequest(`http://localhost/api/shipping/${SHIPMENT_ID}/label`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          attachmentId: ATTACHMENT_ID,
          completeLabelRequest: true,
        }),
      }),
      { params: Promise.resolve({ id: SHIPMENT_ID }) }
    );
    expect(awaitingLabelCompleteWithoutTracking.status).toBe(400);
    expect((await awaitingLabelCompleteWithoutTracking.json()).error).toMatch(/tracking/i);

    shipmentFindFirstMock.mockResolvedValue({
      id: SHIPMENT_ID,
      ebayAccountId: null,
      status: "DRAFT",
      purpose: "SUPPLIER_RETURN",
      shipmentNumber: "SHIP-2026-000100",
      carrier: null,
      trackingNumber: null,
    });

    const supplierLabelWithoutTracking = await POST(
      new NextRequest(`http://localhost/api/shipping/${SHIPMENT_ID}/label`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fileName: "supplier-label.pdf",
          fileKey: "labels/supplier-label.pdf",
          mimeType: "application/pdf",
          fileSizeBytes: 1024,
        }),
      }),
      { params: Promise.resolve({ id: SHIPMENT_ID }) }
    );
    expect(supplierLabelWithoutTracking.status).toBe(400);
    expect((await supplierLabelWithoutTracking.json()).error).toMatch(/tracking/i);
  });
});
