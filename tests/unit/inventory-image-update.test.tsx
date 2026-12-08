// @vitest-environment jsdom
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextRequest } from "next/server";
import InventoryPage from "@/app/(dashboard)/inventory/page";
import { RoleProvider } from "@/components/layout/RoleContext";
import { SidebarProvider } from "@/components/layout/SidebarContext";
import { PERMISSIONS, ROLES } from "@/lib/rbac/roles";

vi.mock("next/navigation", () => ({
  usePathname: () => "/inventory",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

vi.mock("next-themes", () => ({
  useTheme: () => ({ theme: "light", setTheme: vi.fn() }),
}));

function buildInventoryRow(overrides: Record<string, unknown> = {}) {
  return {
    productId: "11111111-1111-4111-8111-111111111111",
    sku: "SKU-ITEM-1",
    name: "Control Board Alpha",
    description: "Main board",
    ebayPriceCents: 4999,
    unitCostCents: 2000,
    imageUrl: "/api/storage/attachment/att-old",
    imageMimeType: "image/jpeg",
    imageFileName: "board-old.jpg",
    imageSizeBytes: 24576,
    available: 3,
    onHand: 3,
    allocated: 0,
    returnedQuantity: 0,
    scrappedQuantity: 0,
    stateTotals: { AVAILABLE: 3 },
    locations: [],
    listings: [],
    ...overrides,
  };
}

function renderInventoryPage() {
  return render(
    <RoleProvider
      role={ROLES.ADMIN}
      roles={[ROLES.ADMIN]}
      permissions={Object.values(PERMISSIONS)}
    >
      <SidebarProvider>
        <InventoryPage />
      </SidebarProvider>
    </RoleProvider>
  );
}

describe("Inventory item image updates", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("updates an item image via Manage -> Change photo using the dedicated modal and normalizes image/jpg", async () => {
    let currentImageUrl = "/api/storage/attachment/att-old";
    const fetchMock = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (url === "/api/inventory") {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            data: [buildInventoryRow({ imageUrl: currentImageUrl })],
          }),
        });
      }
      if (url === "/api/accounts") {
        return Promise.resolve({ ok: true, json: async () => ({ accounts: [] }) });
      }
      if (url === "/api/storage/presign" && init?.method === "POST") {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            success: true,
            data: {
              uploadUrl: "https://storage.example.test/bucket/photos/new.jpg",
              uploadHeaders: { "Content-Type": "image/jpeg" },
              fileKey: "photos/inventory_item/11111111-1111-4111-8111-111111111111/2026/abc12345-replacement.jpg",
            },
          }),
        });
      }
      if (url === "https://storage.example.test/bucket/photos/new.jpg" && init?.method === "PUT") {
        return Promise.resolve({ ok: true, status: 200 });
      }
      if (
        url === "/api/inventory/items/11111111-1111-4111-8111-111111111111/image" &&
        init?.method === "POST"
      ) {
        currentImageUrl = "/api/storage/attachment/att-new";
        return Promise.resolve({
          ok: true,
          json: async () => ({
            success: true,
            data: { attachmentId: "att-new", imageUrl: currentImageUrl },
          }),
        });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });
    vi.stubGlobal("fetch", fetchMock);

    renderInventoryPage();
    await screen.findByText("Control Board Alpha");

    fireEvent.keyDown(screen.getByRole("button", { name: "Manage" }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: /Change photo/i }));

    expect(await screen.findByRole("heading", { name: "Update item photo" })).toBeDefined();

    const fileInput = screen.getByLabelText("Choose replacement item photo") as HTMLInputElement;
    const badFile = new File(["gif"], "animated.gif", { type: "image/gif" });
    fireEvent.change(fileInput, { target: { files: [badFile] } });
    expect(await screen.findByRole("alert")).toBeDefined();

    const jpgFile = new File(["jpeg-bytes"], "replacement.jpg", { type: "image/jpg" });
    fireEvent.change(fileInput, { target: { files: [jpgFile] } });

    fireEvent.click(screen.getByRole("button", { name: "Save photo" }));

    await waitFor(() => {
      expect(screen.getByText("Photo saved for Control Board Alpha.")).toBeDefined();
    });

    const presignCall = fetchMock.mock.calls.find(
      ([url, init]) => url === "/api/storage/presign" && (init as RequestInit)?.method === "POST"
    );
    expect(presignCall).toBeDefined();
    expect(JSON.parse((presignCall![1] as RequestInit).body as string)).toMatchObject({
      fileName: "replacement.jpg",
      mimeType: "image/jpeg",
      entityType: "INVENTORY_ITEM",
      entityId: "11111111-1111-4111-8111-111111111111",
    });

    const imageSaveCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        url === "/api/inventory/items/11111111-1111-4111-8111-111111111111/image" &&
        (init as RequestInit)?.method === "POST"
    );
    expect(imageSaveCall).toBeDefined();
    expect(JSON.parse((imageSaveCall![1] as RequestInit).body as string)).toMatchObject({
      fileName: "replacement.jpg",
      mimeType: "image/jpeg",
    });
  });

  it("opens Update item photo directly from the preview modal Change photo button and empty thumbnails", async () => {
    let itemsPayload = [
      buildInventoryRow({
        productId: "22222222-2222-4222-8222-222222222222",
        sku: "SKU-NO-IMG",
        name: "Uncovered Sensor",
        imageUrl: null,
        imageMimeType: null,
        imageFileName: null,
        imageSizeBytes: null,
      }),
      buildInventoryRow(),
    ];

    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((url: string) => {
        if (url === "/api/inventory") {
          return Promise.resolve({ ok: true, json: async () => ({ data: itemsPayload }) });
        }
        if (url === "/api/accounts") {
          return Promise.resolve({ ok: true, json: async () => ({ accounts: [] }) });
        }
        return Promise.resolve({ ok: true, json: async () => ({}) });
      })
    );

    renderInventoryPage();
    await screen.findByText("Control Board Alpha");

    // Clicking empty thumbnail placeholder for item without photo opens Add item photo dialog
    fireEvent.click(screen.getByRole("button", { name: "Add photo for Uncovered Sensor" }));
    expect(await screen.findByRole("heading", { name: "Add item photo" })).toBeDefined();
    expect(screen.getByText(/SKU-NO-IMG · Uncovered Sensor/)).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    // Clicking existing item thumbnail opens DocumentPreviewModal with zoom/rotate & Change photo
    fireEvent.click(screen.getByTitle("Preview photo of Control Board Alpha"));
    expect(await screen.findByTitle("Zoom in (+)")).toBeDefined();
    const changePhotoBtn = screen.getByRole("button", { name: "Change photo" });
    fireEvent.click(changePhotoBtn);

    expect(await screen.findByRole("heading", { name: "Update item photo" })).toBeDefined();
    expect(screen.getByText(/SKU-ITEM-1 · Control Board Alpha/)).toBeDefined();
  });

  it("keeps Edit details open on image upload failure and shows (optional) when existing item has no photo", async () => {
    const fetchMock = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (url === "/api/inventory") {
        return Promise.resolve({
          ok: true,
          json: async () => ({ data: [buildInventoryRow({ imageUrl: null, imageMimeType: null })] }),
        });
      }
      if (url === "/api/accounts") {
        return Promise.resolve({ ok: true, json: async () => ({ accounts: [] }) });
      }
      if (url === "/api/storage/presign" && init?.method === "POST") {
        return Promise.resolve({
          ok: false,
          json: async () => ({ error: "Storage unavailable" }),
        });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });
    vi.stubGlobal("fetch", fetchMock);

    renderInventoryPage();
    await screen.findByText("Control Board Alpha");

    fireEvent.keyDown(screen.getByRole("button", { name: "Manage" }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: /Edit details/i }));

    expect(await screen.findByRole("heading", { name: "Edit inventory item" })).toBeDefined();
    expect(screen.getByText(/Item photo/)).toBeDefined();
    const optionalLabels = screen.getAllByText("(optional)");
    expect(optionalLabels.length).toBeGreaterThanOrEqual(1);

    const fileInput = screen.getByLabelText("Choose item photo") as HTMLInputElement;
    const pngFile = new File(["png-bytes"], "photo.png", { type: "image/png" });
    fireEvent.change(fileInput, { target: { files: [pngFile] } });

    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    expect(await screen.findByText("Storage unavailable")).toBeDefined();
    expect(screen.getByRole("heading", { name: "Edit inventory item" })).toBeDefined();
  });

  it("renders selected replacement photos onto canvas via createImageBitmap without injecting blob img src", async () => {
    const drawImage = vi.fn();
    const clearRect = vi.fn();
    const close = vi.fn();
    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue({ drawImage, clearRect } as unknown as CanvasRenderingContext2D);
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => ({ width: 128, height: 64, close }) as unknown as ImageBitmap)
    );
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((url: string) => {
        if (url === "/api/inventory") {
          return Promise.resolve({ ok: true, json: async () => ({ data: [buildInventoryRow()] }) });
        }
        if (url === "/api/accounts") {
          return Promise.resolve({ ok: true, json: async () => ({ accounts: [] }) });
        }
        return Promise.resolve({ ok: true, json: async () => ({}) });
      })
    );

    try {
      renderInventoryPage();
      await screen.findByText("Control Board Alpha");

      fireEvent.keyDown(screen.getByRole("button", { name: "Manage" }), { key: "Enter" });
      fireEvent.click(await screen.findByRole("menuitem", { name: /Change photo/i }));

      const currentImg = await screen.findByAltText("Current photo of Control Board Alpha");
      expect(currentImg.getAttribute("src")).toBe("/api/storage/attachment/att-old");

      const fileInput = screen.getByLabelText("Choose replacement item photo") as HTMLInputElement;
      const webpFile = new File(["webp-bytes"], "preview.webp", { type: "image/webp" });
      fireEvent.change(fileInput, { target: { files: [webpFile] } });

      await waitFor(() => {
        expect(drawImage).toHaveBeenCalledTimes(1);
        expect(close).toHaveBeenCalledTimes(1);
      });
      const canvasPreview = screen.getByRole("img", { name: "Preview of the new item photo" });
      expect(canvasPreview.tagName).toBe("CANVAS");
      expect(screen.queryByAltText("Current photo of Control Board Alpha")).toBeNull();
    } finally {
      getContextSpy.mockRestore();
    }
  });
});

describe("POST /api/inventory/items/[id]/image & presign normalization", () => {
  afterEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
  });

  it("replaces an item image, logs INVENTORY_IMAGE_UPDATED, and removes the replaced object", async () => {
    const deleteStorageObjectMock = vi.fn(async () => {});
    const verifyUploadedObjectMock = vi.fn(async () => true);
    const recordAuditLogMock = vi.fn(async () => {});
    const txDeleteWhere = vi.fn(async () => {});
    const txInsertReturning = vi.fn(async () => [{ id: "att-new-1" }]);

    vi.doMock("@/lib/inventory/http", () => ({
      getInventorySession: vi.fn(async () => ({
        userId: "admin-1",
        email: "admin@txparts.com",
        role: ROLES.ADMIN,
        roles: [ROLES.ADMIN],
        permissions: Object.values(PERMISSIONS),
        assignedAccountIds: [],
        assignedLocationIds: [],
      })),
    }));
    vi.doMock("@/lib/audit/logger", () => ({
      recordAuditLog: recordAuditLogMock,
    }));
    vi.doMock("@/lib/storage/s3", () => ({
      verifyUploadedObject: verifyUploadedObjectMock,
      resolveBucketName: vi.fn(() => "photos-bucket"),
      deleteStorageObject: deleteStorageObjectMock,
    }));
    vi.doMock("@/lib/db", () => ({
      db: {
        query: {
          inventoryProducts: {
            findFirst: vi.fn(async () => ({
              id: "prod-1",
              sku: "SKU-1",
              name: "Widget",
            })),
          },
        },
        select: vi.fn(() => ({
          from: () => ({
            where: vi.fn(async () => [
              {
                id: "att-old-1",
                fileKey: "photos/inventory_item/prod-1/2026/old.jpg",
                fileName: "old.jpg",
                mimeType: "image/jpeg",
                fileSizeBytes: 1200,
              },
            ]),
          }),
        })),
        transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
          fn({
            delete: () => ({ where: txDeleteWhere }),
            insert: () => ({
              values: () => ({ returning: txInsertReturning }),
            }),
          })
        ),
      },
    }));

    const { POST } = await import("@/app/api/inventory/items/[id]/image/route");
    const response = await POST(
      new NextRequest("http://localhost/api/inventory/items/prod-1/image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fileName: "new.webp",
          fileKey: "photos/inventory_item/prod-1/2026/new.webp",
          mimeType: "image/webp",
          fileSizeBytes: 4096,
        }),
      }),
      { params: Promise.resolve({ id: "prod-1" }) }
    );

    expect(response.status).toBe(200);
    const json = await response.json();
    expect(json.success).toBe(true);
    expect(json.data).toEqual({
      attachmentId: "att-new-1",
      imageUrl: "/api/storage/attachment/att-new-1",
      imageMimeType: "image/webp",
      imageFileName: "new.webp",
      imageSizeBytes: 4096,
    });
    expect(verifyUploadedObjectMock).toHaveBeenCalledTimes(1);
    expect(recordAuditLogMock).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "INVENTORY_IMAGE_UPDATED",
        entityId: "prod-1",
      }),
      expect.anything()
    );
    expect(deleteStorageObjectMock).toHaveBeenCalledWith(
      "photos-bucket",
      "photos/inventory_item/prod-1/2026/old.jpg"
    );
  });
});
