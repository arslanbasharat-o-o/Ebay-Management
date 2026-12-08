// @vitest-environment jsdom
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextRequest } from "next/server";
import { PERMISSIONS, ROLES } from "@/lib/rbac/roles";
import {
  canRequestNewCheckinImages,
  formatCheckinImageRequestNotes,
  getLatestCheckinImageRequest,
} from "@/lib/receiving/checkin-image-request";
import { RoleProvider } from "@/components/layout/RoleContext";
import { SidebarProvider } from "@/components/layout/SidebarContext";
import DispositionReviewPage from "@/app/(dashboard)/disposition/[id]/page";
import ReceivingWorkstationPage from "@/app/(dashboard)/receiving/[id]/page";
import ReceivingQueuePage from "@/app/(dashboard)/receiving/page";
import RmaDetailPage from "@/app/(dashboard)/rma/[id]/page";

const routerPushMock = vi.fn();
const routerReplaceMock = vi.fn();
const routerBackMock = vi.fn();
const routerRefreshMock = vi.fn();
const routeParams = { id: "11111111-1111-4111-8111-111111111111" };

vi.mock("next/navigation", () => ({
  usePathname: () => "/receiving",
  useParams: () => routeParams,
  useRouter: () => ({
    push: routerPushMock,
    replace: routerReplaceMock,
    back: routerBackMock,
    refresh: routerRefreshMock,
  }),
}));

vi.mock("next-themes", () => ({
  useTheme: () => ({ theme: "light", setTheme: vi.fn() }),
}));

function buildRmaPayload(overrides: Record<string, unknown> = {}) {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    rmaNumber: "RMA-2026-0091",
    orderId: "22-12345-67890",
    returnRequestId: "5123456789",
    ebayAccountId: "acct-1",
    ebayAccount: { id: "acct-1", accountName: "TX Parts Pro" },
    buyerUsername: "buyer_alpha",
    reasonCategory: "DEFECTIVE",
    priority: "NORMAL",
    intakePath: "WAREHOUSE",
    status: "AWAITING_DISPOSITION_APPROVAL",
    createdAt: "2026-12-08T10:00:00.000Z",
    trackingEvents: [],
    receivingSessions: [
      {
        id: "22222222-2222-4222-8222-222222222222",
        receivingLocationId: "loc-1",
        createdAt: "2026-12-08T11:00:00.000Z",
      },
    ],
    lineItems: [
      {
        id: "line-1",
        lineNumber: 1,
        sku: "SKU-BOARD-1",
        title: "Main Control Board",
        expectedQuantity: 1,
        receivedQuantity: 1,
        isSerialized: false,
        inspectionSessions: [
          {
            id: "insp-1",
            appearanceGrade: "GRADE_B",
            functionalStatus: "PASS",
            inspector: { name: "Alex Dock" },
            photos: [],
          },
        ],
        serializedUnits: [],
      },
    ],
    attachments: [
      {
        id: "33333333-3333-4333-8333-333333333333",
        category: "RECEIVING_PHOTO",
        fileName: "blurry-front.jpg",
        mimeType: "image/jpeg",
        fileSizeBytes: 32000,
        viewUrl: "/api/storage/attachment/33333333-3333-4333-8333-333333333333",
      },
      {
        id: "44444444-4444-4444-8444-444444444444",
        category: "RECEIVING_PHOTO",
        fileName: "clear-box.jpg",
        mimeType: "image/jpeg",
        fileSizeBytes: 28000,
        viewUrl: "/api/storage/attachment/44444444-4444-4444-8444-444444444444",
      },
    ],
    statusHistory: [
      {
        id: "hist-close",
        oldStatus: "RECEIVED",
        newStatus: "AWAITING_DISPOSITION_APPROVAL",
        reason: "Receiving closed: All expected quantities were received.",
        metadata: { receivingClosed: true },
        createdAt: "2026-12-08T11:05:00.000Z",
        actor: { name: "Alex Dock", email: "dock@txparts.com" },
      },
    ],
    dispositionApprovals: [],
    ...overrides,
  };
}

function renderWithRole(
  element: React.ReactElement,
  options: { role?: (typeof ROLES)[keyof typeof ROLES]; permissions?: string[] } = {}
) {
  const role = options.role ?? ROLES.ADMIN;
  const permissions = options.permissions ?? Object.values(PERMISSIONS);
  return render(
    <RoleProvider role={role} roles={[role]} permissions={permissions as any}>
      <SidebarProvider>{element}</SidebarProvider>
    </RoleProvider>
  );
}

describe("Check-in image request helpers", () => {
  it("formats optional presets/notes and extracts the latest request entry", () => {
    expect(
      formatCheckinImageRequestNotes(["SERIAL_TAG", "PACKAGING", "SERIAL_TAG"], "Capture label in focus")
    ).toBe("Serial tag, Packaging — Capture label in focus");
    expect(formatCheckinImageRequestNotes([], "")).toBeNull();

    expect(
      canRequestNewCheckinImages({
        status: "AWAITING_DISPOSITION_APPROVAL",
        intakePath: "WAREHOUSE",
        receivingSessions: [{ id: "rcv-1" }],
      })
    ).toBe(true);
    expect(
      canRequestNewCheckinImages({
        status: "APPROVED_FOR_PROCESSING",
        intakePath: "WAREHOUSE",
        receivingSessions: [{ id: "rcv-1" }],
      })
    ).toBe(false);
    expect(
      canRequestNewCheckinImages({
        status: "AWAITING_DISPOSITION_APPROVAL",
        intakePath: "SUPPLIER",
        receivingSessions: [{ id: "rcv-1" }],
      })
    ).toBe(false);

    const latest = getLatestCheckinImageRequest([
      {
        id: "old",
        newStatus: "REQUIRE_NEW_CHECKIN_IMAGES",
        metadata: { presets: ["PACKAGING"], returnToStatus: "RECEIVED" },
        createdAt: "2026-12-08T10:00:00Z",
        actor: { name: "First Reviewer" },
      },
      {
        id: "newest",
        newStatus: "REQUIRE_NEW_CHECKIN_IMAGES",
        metadata: {
          presets: ["SERIAL_TAG", "DEFECT_CLOSEUP"],
          note: "Need closer serial shot",
          returnToStatus: "AWAITING_DISPOSITION_APPROVAL",
        },
        createdAt: "2026-12-08T12:00:00Z",
        actor: { name: "eBay Reviewer" },
      },
    ]);
    expect(latest).toMatchObject({
      id: "newest",
      actorName: "eBay Reviewer",
      returnToStatus: "AWAITING_DISPOSITION_APPROVAL",
      presetLabels: ["Serial tag", "Defect close-up"],
      note: "Need closer serial shot",
    });
  });
});

describe("Check-in image request & resubmission APIs", () => {
  afterEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
  });

  it("rejects WAREHOUSE_STAFF image requests with 403 and rejects non-receiving removals on resubmission", async () => {
    vi.doMock("next/headers", () => ({ cookies: async () => new Map() }));
    vi.doMock("@/lib/auth/session-guard", () => ({
      getSessionTokenFromCookies: vi.fn(async () => "tok-wh"),
      validateAndTouchSession: vi.fn(async () => ({
        userId: "wh-1",
        email: "wh@txparts.com",
        role: ROLES.WAREHOUSE_STAFF,
        roles: [ROLES.WAREHOUSE_STAFF],
        permissions: [PERMISSIONS.RMA_VIEW, PERMISSIONS.RECEIVING_VIEW, PERMISSIONS.RECEIVING_CONFIRM],
        assignedAccountIds: [],
        assignedLocationIds: ["loc-1"],
      })),
    }));
    vi.doMock("@/lib/storage/s3", () => ({
      verifyUploadedObject: vi.fn(async () => true),
      resolveBucketName: vi.fn(() => "photos-bucket"),
      deleteStorageObject: vi.fn(async () => {}),
    }));
    vi.doMock("@/lib/db", () => ({
      db: {
        transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
          fn({
            select: vi
              .fn()
              .mockImplementationOnce(() => ({
                from: () => ({
                  where: () => ({
                    for: vi.fn(async () => [
                      {
                        id: routeParams.id,
                        rmaNumber: "RMA-2026-0091",
                        ebayAccountId: "acct-1",
                        status: "REQUIRE_NEW_CHECKIN_IMAGES",
                      },
                    ]),
                  }),
                }),
              }))
              .mockImplementationOnce(() => ({
                from: () => ({
                  innerJoin: () => ({
                    where: () => ({
                      orderBy: vi.fn(async () => [
                        {
                          id: "22222222-2222-4222-8222-222222222222",
                          receivingLocationId: "loc-1",
                          locationType: "RECEIVING",
                        },
                      ]),
                    }),
                  }),
                }),
              }))
              .mockImplementationOnce(() => ({
                from: () => ({
                  where: vi.fn(async () => []),
                }),
              })),
          })
        ),
      },
    }));

    const { POST: requestImages } = await import("@/app/api/rma/[id]/request-checkin-images/route");
    const forbiddenRes = await requestImages(
      new NextRequest(`http://localhost/api/rma/${routeParams.id}/request-checkin-images`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ presets: ["PACKAGING"] }),
      }),
      { params: Promise.resolve({ id: routeParams.id }) }
    );
    expect(forbiddenRes.status).toBe(403);

    const { POST: submitImages } = await import("@/app/api/receiving/[id]/checkin-images/route");
    const badRemovalRes = await submitImages(
      new NextRequest(`http://localhost/api/receiving/${routeParams.id}/checkin-images`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          addedPhotos: [
            {
              fileName: "new.jpg",
              fileKey: "photos/receiving_session/22222222-2222-4222-8222-222222222222/new.jpg",
              mimeType: "image/jpeg",
              fileSizeBytes: 2048,
            },
          ],
          removedAttachmentIds: ["55555555-5555-4555-8555-555555555555"],
        }),
      }),
      { params: Promise.resolve({ id: routeParams.id }) }
    );
    expect(badRemovalRes.status).toBe(400);
    const json = await badRemovalRes.json();
    expect(json.code).toBe("INVALID_CHECKIN_PHOTO_REMOVAL");
  });

  it("blocks generic POST /api/rma/[id]/status jumps to REQUIRE_NEW_CHECKIN_IMAGES", async () => {
    vi.doMock("next/headers", () => ({ cookies: async () => new Map() }));
    vi.doMock("@/lib/auth/session-guard", () => ({
      getSessionTokenFromCookies: vi.fn(async () => "tok-1"),
      validateAndTouchSession: vi.fn(async () => ({
        userId: "ebay-1",
        email: "ebay@txparts.com",
        role: ROLES.EBAY_STAFF,
        roles: [ROLES.EBAY_STAFF],
        permissions: [
          PERMISSIONS.RMA_VIEW,
          PERMISSIONS.RMA_TRANSITION,
          PERMISSIONS.DISPOSITION_PROPOSE,
        ],
        assignedAccountIds: ["acct-1"],
        assignedLocationIds: [],
      })),
    }));
    vi.doMock("@/lib/db", () => ({
      db: {
        query: {
          rmaRecords: {
            findFirst: vi.fn(async () => ({
              id: routeParams.id,
              ebayAccountId: "acct-1",
              status: "AWAITING_DISPOSITION_APPROVAL",
            })),
          },
        },
      },
    }));

    const { POST } = await import("@/app/api/rma/[id]/status/route");
    const response = await POST(
      new NextRequest(`http://localhost/api/rma/${routeParams.id}/status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          toStatus: "REQUIRE_NEW_CHECKIN_IMAGES",
          reason: "Direct bypass attempt",
        }),
      }),
      { params: Promise.resolve({ id: routeParams.id }) }
    );

    expect(response.status).toBe(400);
    const json = await response.json();
    expect(json.code).toBe("CHECKIN_IMAGE_REQUEST_REQUIRED");
  });

  it("transitions RMA to REQUIRE_NEW_CHECKIN_IMAGES with presets/note and notifies receiving staff", async () => {
    const recordAuditLogMock = vi.fn(async () => {});
    const publishNotificationMock = vi.fn(async () => 1);
    const historyValuesMock = vi.fn(async () => {});

    vi.doMock("next/headers", () => ({ cookies: async () => new Map() }));
    vi.doMock("@/lib/auth/session-guard", () => ({
      getSessionTokenFromCookies: vi.fn(async () => "tok-ebay"),
      validateAndTouchSession: vi.fn(async () => ({
        userId: "ebay-1",
        email: "ebay@txparts.com",
        role: ROLES.EBAY_STAFF,
        roles: [ROLES.EBAY_STAFF],
        permissions: [PERMISSIONS.RMA_VIEW, PERMISSIONS.DISPOSITION_PROPOSE, PERMISSIONS.RMA_TRANSITION],
        assignedAccountIds: ["acct-1"],
        assignedLocationIds: [],
      })),
    }));
    vi.doMock("@/lib/audit/logger", () => ({ recordAuditLog: recordAuditLogMock }));
    vi.doMock("@/lib/notifications/service", () => ({
      publishWorkflowNotification: publishNotificationMock,
    }));
    vi.doMock("@/lib/db", () => ({
      db: {
        transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
          fn({
            select: vi
              .fn()
              .mockImplementationOnce(() => ({
                from: () => ({
                  where: () => ({
                    for: vi.fn(async () => [
                      {
                        id: routeParams.id,
                        rmaNumber: "RMA-2026-0091",
                        ebayAccountId: "acct-1",
                        intakePath: "WAREHOUSE",
                        status: "AWAITING_DISPOSITION_APPROVAL",
                      },
                    ]),
                  }),
                }),
              }))
              .mockImplementationOnce(() => ({
                from: () => ({
                  innerJoin: () => ({
                    where: () => ({
                      orderBy: vi.fn(async () => [
                        {
                          id: "rcv-sess-1",
                          receivingLocationId: "loc-1",
                          locationType: "RECEIVING",
                        },
                      ]),
                    }),
                  }),
                }),
              })),
            update: () => ({
              set: () => ({
                where: () => ({
                  returning: vi.fn(async () => [
                    { id: routeParams.id, status: "REQUIRE_NEW_CHECKIN_IMAGES" },
                  ]),
                }),
              }),
            }),
            insert: () => ({ values: historyValuesMock }),
          })
        ),
      },
    }));

    const { POST } = await import("@/app/api/rma/[id]/request-checkin-images/route");
    const response = await POST(
      new NextRequest(`http://localhost/api/rma/${routeParams.id}/request-checkin-images`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          presets: ["SERIAL_TAG"],
          note: "Zoom in on barcode",
        }),
      }),
      { params: Promise.resolve({ id: routeParams.id }) }
    );

    expect(response.status).toBe(200);
    const json = await response.json();
    expect(json.success).toBe(true);
    expect(json.data.returnToStatus).toBe("AWAITING_DISPOSITION_APPROVAL");
    expect(historyValuesMock).toHaveBeenCalledWith(
      expect.objectContaining({
        oldStatus: "AWAITING_DISPOSITION_APPROVAL",
        newStatus: "REQUIRE_NEW_CHECKIN_IMAGES",
        reason: "New check-in images requested",
        notes: "Serial tag — Zoom in on barcode",
      })
    );
    expect(recordAuditLogMock).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "CHECKIN_IMAGES_REQUESTED",
        entityId: routeParams.id,
      }),
      expect.anything()
    );
    expect(publishNotificationMock).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "NEW_CHECKIN_IMAGES_REQUIRED",
        linkUrl: `/receiving/${routeParams.id}`,
        requiredLocationId: "loc-1",
      }),
      expect.anything()
    );
  });

  it("submits replacement check-in photos, deletes removed unclear photos safely, and restores review state", async () => {
    const deleteStorageObjectMock = vi.fn(async () => {});
    const verifyUploadedObjectMock = vi.fn(async () => true);
    const recordAuditLogMock = vi.fn(async () => {});
    const publishNotificationMock = vi.fn(async () => 1);
    const insertCalls: unknown[] = [];

    vi.doMock("next/headers", () => ({ cookies: async () => new Map() }));
    vi.doMock("@/lib/auth/session-guard", () => ({
      getSessionTokenFromCookies: vi.fn(async () => "tok-wh"),
      validateAndTouchSession: vi.fn(async () => ({
        userId: "wh-1",
        email: "wh@txparts.com",
        role: ROLES.WAREHOUSE_STAFF,
        roles: [ROLES.WAREHOUSE_STAFF],
        permissions: [PERMISSIONS.RECEIVING_VIEW, PERMISSIONS.RECEIVING_CONFIRM, PERMISSIONS.RMA_VIEW],
        assignedAccountIds: [],
        assignedLocationIds: ["loc-1"],
      })),
    }));
    vi.doMock("@/lib/storage/s3", () => ({
      verifyUploadedObject: verifyUploadedObjectMock,
      resolveBucketName: vi.fn(() => "photos-bucket"),
      deleteStorageObject: deleteStorageObjectMock,
    }));
    vi.doMock("@/lib/audit/logger", () => ({ recordAuditLog: recordAuditLogMock }));
    vi.doMock("@/lib/notifications/service", () => ({
      publishWorkflowNotification: publishNotificationMock,
    }));
    vi.doMock("@/lib/db", () => ({
      db: {
        transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
          fn({
            select: vi
              .fn()
              .mockImplementationOnce(() => ({
                from: () => ({
                  where: () => ({
                    for: vi.fn(async () => [
                      {
                        id: routeParams.id,
                        rmaNumber: "RMA-2026-0091",
                        ebayAccountId: "acct-1",
                        createdBy: "ebay-creator",
                        status: "REQUIRE_NEW_CHECKIN_IMAGES",
                      },
                    ]),
                  }),
                }),
              }))
              .mockImplementationOnce(() => ({
                from: () => ({
                  innerJoin: () => ({
                    where: () => ({
                      orderBy: vi.fn(async () => [
                        {
                          id: "22222222-2222-4222-8222-222222222222",
                          receivingLocationId: "loc-1",
                          locationType: "RECEIVING",
                        },
                      ]),
                    }),
                  }),
                }),
              }))
              .mockImplementationOnce(() => ({
                from: () => ({
                  where: vi.fn(async () => [
                    {
                      id: "33333333-3333-4333-8333-333333333333",
                      fileName: "blurry-front.jpg",
                      fileKey: "photos/receiving_session/22222222-2222-4222-8222-222222222222/old.jpg",
                    },
                  ]),
                }),
              }))
              .mockImplementationOnce(() => ({
                from: () => ({
                  where: () => ({
                    orderBy: () => ({
                      limit: vi.fn(async () => [
                        {
                          id: "hist-req",
                          newStatus: "REQUIRE_NEW_CHECKIN_IMAGES",
                          actorId: "ebay-requester",
                          metadata: {
                            type: "CHECKIN_IMAGE_REQUEST",
                            returnToStatus: "AWAITING_DISPOSITION_APPROVAL",
                          },
                          createdAt: new Date("2026-12-08T12:00:00.000Z"),
                        },
                      ]),
                    }),
                  }),
                }),
              })),
            delete: () => ({ where: vi.fn(async () => {}) }),
            insert: () => ({
              values: vi.fn(async (val: unknown) => {
                insertCalls.push(val);
              }),
            }),
            update: () => ({
              set: () => ({
                where: () => ({
                  returning: vi.fn(async () => [
                    { id: routeParams.id, status: "AWAITING_DISPOSITION_APPROVAL" },
                  ]),
                }),
              }),
            }),
          })
        ),
      },
    }));

    const { POST } = await import("@/app/api/receiving/[id]/checkin-images/route");
    const response = await POST(
      new NextRequest(`http://localhost/api/receiving/${routeParams.id}/checkin-images`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          addedPhotos: [
            {
              fileName: "clear-serial.jpg",
              fileKey: "photos/receiving_session/22222222-2222-4222-8222-222222222222/new.jpg",
              mimeType: "image/jpg",
              fileSizeBytes: 51200,
            },
          ],
          removedAttachmentIds: ["33333333-3333-4333-8333-333333333333"],
          notes: "Replaced blurry front shot with clear serial close-up",
        }),
      }),
      { params: Promise.resolve({ id: routeParams.id }) }
    );

    expect(response.status).toBe(200);
    const json = await response.json();
    expect(json.success).toBe(true);
    expect(json.data.returnToStatus).toBe("AWAITING_DISPOSITION_APPROVAL");
    expect(json.data.addedCount).toBe(1);
    expect(json.data.removedCount).toBe(1);
    expect(verifyUploadedObjectMock).toHaveBeenCalledWith(
      expect.objectContaining({
        mimeType: "image/jpeg",
        entityId: "22222222-2222-4222-8222-222222222222",
      })
    );
    expect(deleteStorageObjectMock).toHaveBeenCalledWith(
      "photos-bucket",
      "photos/receiving_session/22222222-2222-4222-8222-222222222222/old.jpg"
    );
    expect(publishNotificationMock).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "NEW_CHECKIN_IMAGES_SUBMITTED",
        linkUrl: `/disposition/${routeParams.id}`,
      }),
      expect.anything()
    );
    expect(insertCalls.length).toBeGreaterThanOrEqual(2);
  });

  it("blocks approving or rejecting a pending disposition in /api/disposition/[id]/approve while waiting on new images", async () => {
    vi.doMock("next/headers", () => ({ cookies: async () => new Map() }));
    vi.doMock("@/lib/auth/session-guard", () => ({
      getSessionTokenFromCookies: vi.fn(async () => "tok-ebay-approver"),
      validateAndTouchSession: vi.fn(async () => ({
        userId: "ebay-approver",
        email: "approver@txparts.com",
        role: ROLES.EBAY_STAFF,
        roles: [ROLES.EBAY_STAFF],
        permissions: [PERMISSIONS.DISPOSITION_VIEW, PERMISSIONS.DISPOSITION_APPROVE, PERMISSIONS.RMA_VIEW],
        assignedAccountIds: ["acct-1"],
        assignedLocationIds: [],
      })),
    }));
    vi.doMock("@/lib/db", () => ({
      db: {
        transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
          fn({
            select: vi
              .fn()
              .mockImplementationOnce(() => ({
                from: () => ({
                  where: () => ({
                    for: vi.fn(async () => [
                      {
                        id: "appr-1",
                        rmaId: routeParams.id,
                        status: "PENDING",
                        requestedBy: "ebay-proposer",
                      },
                    ]),
                  }),
                }),
              }))
              .mockImplementationOnce(() => ({
                from: () => ({
                  where: () => ({
                    for: vi.fn(async () => [
                      {
                        id: routeParams.id,
                        rmaNumber: "RMA-2026-0091",
                        ebayAccountId: "acct-1",
                        status: "REQUIRE_NEW_CHECKIN_IMAGES",
                      },
                    ]),
                  }),
                }),
              })),
          })
        ),
      },
    }));

    const { POST } = await import("@/app/api/disposition/[id]/approve/route");
    for (const payload of [
      { action: "REJECT", rejectionReason: "Reject on stale tab" },
      { action: "APPROVE" },
    ]) {
      const response = await POST(
        new NextRequest("http://localhost/api/disposition/appr-1/approve", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }),
        { params: Promise.resolve({ id: "appr-1" }) }
      );
      expect(response.status).toBe(422);
      const json = await response.json();
      expect(json.code).toBe("INVALID_RMA_STATE_FOR_DISPOSITION");
    }
  });
});

describe("Check-in image request & resubmission UI workflows", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    routerPushMock.mockReset();
    routerReplaceMock.mockReset();
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("requests new images from Processing review with optional presets/notes and pauses disposition actions", async () => {
    let rmaState = buildRmaPayload();
    const fetchMock = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (url === `/api/disposition/${routeParams.id}`) {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            data: {
              rma: rmaState,
              approval: null,
              ebayAccounts: [],
              vendors: [],
              isViewerInspector: false,
              isViewerRequester: false,
              canAdminSelfApprove: true,
              canPropose: true,
              canApprove: true,
            },
          }),
        });
      }
      if (url === `/api/rma/${routeParams.id}/request-checkin-images` && init?.method === "POST") {
        rmaState = buildRmaPayload({
          status: "REQUIRE_NEW_CHECKIN_IMAGES",
          statusHistory: [
            {
              id: "hist-req",
              oldStatus: "AWAITING_DISPOSITION_APPROVAL",
              newStatus: "REQUIRE_NEW_CHECKIN_IMAGES",
              reason: "New check-in images requested",
              notes: "Serial tag — Capture barcode clearly",
              metadata: {
                type: "CHECKIN_IMAGE_REQUEST",
                returnToStatus: "AWAITING_DISPOSITION_APPROVAL",
                presets: ["SERIAL_TAG"],
                note: "Capture barcode clearly",
              },
              createdAt: "2026-12-08T12:00:00.000Z",
              actor: { name: "eBay Reviewer" },
            },
            ...(rmaState.statusHistory as unknown[]),
          ],
        });
        return Promise.resolve({ ok: true, json: async () => ({ success: true }) });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });
    vi.stubGlobal("fetch", fetchMock);

    renderWithRole(<DispositionReviewPage />, {
      role: ROLES.EBAY_STAFF,
      permissions: [
        PERMISSIONS.DISPOSITION_VIEW,
        PERMISSIONS.DISPOSITION_PROPOSE,
        PERMISSIONS.DISPOSITION_APPROVE,
        PERMISSIONS.RMA_TRANSITION,
      ],
    });

    await screen.findByText("Choose processing decision");
    const requestButtons = screen.getAllByRole("button", { name: "Request new images" });
    fireEvent.click(requestButtons[0]!);

    expect(await screen.findByRole("heading", { name: "Request new check-in images" })).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Serial tag" }));
    fireEvent.change(screen.getByPlaceholderText("Describe what should be visible in the new photos"), {
      target: { value: "Capture barcode clearly" },
    });

    const dialogButtons = screen.getAllByRole("button", { name: "Request new images" });
    fireEvent.click(dialogButtons[dialogButtons.length - 1]!);

    await waitFor(() => {
      expect(screen.getByText("Waiting for new check-in images")).toBeDefined();
    });
    expect(screen.getByText("Capture barcode clearly")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Approve and complete return" })).toBeNull();
  });

  it("shows Upload new photos action on Receiving queue and submits photo-only updates without re-counting stock", async () => {
    const queueFetch = vi.fn().mockImplementation((url: string) => {
      if (url === "/api/receiving") {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            data: [
              buildRmaPayload({
                status: "REQUIRE_NEW_CHECKIN_IMAGES",
                receivingClosed: true,
                needsNewCheckinImages: true,
              }),
            ],
          }),
        });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });
    vi.stubGlobal("fetch", queueFetch);

    renderWithRole(<ReceivingQueuePage />, {
      role: ROLES.WAREHOUSE_STAFF,
      permissions: [PERMISSIONS.RECEIVING_VIEW, PERMISSIONS.RECEIVING_CONFIRM],
    });

    expect(await screen.findByText("Require New Check-in Images")).toBeDefined();
    expect(screen.getByRole("link", { name: "Upload new photos" })).toBeDefined();

    cleanup();
    const createObjectUrlSpy = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:preview-new");

    const rmaWaitingPhotos = buildRmaPayload({
      status: "REQUIRE_NEW_CHECKIN_IMAGES",
      statusHistory: [
        {
          id: "hist-req",
          oldStatus: "AWAITING_DISPOSITION_APPROVAL",
          newStatus: "REQUIRE_NEW_CHECKIN_IMAGES",
          reason: "New check-in images requested",
          notes: "Packaging — Show corner dent",
          metadata: {
            type: "CHECKIN_IMAGE_REQUEST",
            returnToStatus: "AWAITING_DISPOSITION_APPROVAL",
            presets: ["PACKAGING"],
            note: "Show corner dent",
          },
          createdAt: "2026-12-08T12:00:00.000Z",
          actor: { name: "eBay Reviewer" },
        },
        ...(buildRmaPayload().statusHistory as unknown[]),
      ],
    });

    const workstationFetch = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (url === `/api/rma/${routeParams.id}`) {
        return Promise.resolve({ ok: true, json: async () => ({ data: rmaWaitingPhotos }) });
      }
      if (url === `/api/receiving/legacy/${routeParams.id}`) {
        return Promise.resolve({ ok: true, json: async () => ({ data: { state: "CLOSED" } }) });
      }
      if (url === "/api/storage/presign" && init?.method === "POST") {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            success: true,
            data: {
              uploadUrl: "https://storage.example.test/photos/replacement.jpg",
              uploadHeaders: { "Content-Type": "image/jpeg" },
              fileKey: "photos/receiving_session/22222222-2222-4222-8222-222222222222/replacement.jpg",
            },
          }),
        });
      }
      if (url === "https://storage.example.test/photos/replacement.jpg" && init?.method === "PUT") {
        return Promise.resolve({ ok: true, status: 200 });
      }
      if (url === `/api/receiving/${routeParams.id}/checkin-images` && init?.method === "POST") {
        return Promise.resolve({ ok: true, json: async () => ({ success: true }) });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });
    vi.stubGlobal("fetch", workstationFetch);

    renderWithRole(<ReceivingWorkstationPage />, {
      role: ROLES.WAREHOUSE_STAFF,
      permissions: [PERMISSIONS.RECEIVING_VIEW, PERMISSIONS.RECEIVING_CONFIRM, PERMISSIONS.RMA_VIEW],
    });

    expect(await screen.findByText(/Upload new check-in photos/)).toBeDefined();
    expect(screen.getByText("Show corner dent")).toBeDefined();
    expect(screen.queryByText("Check the items")).toBeNull();

    // Mark blurry photo for removal
    fireEvent.click(screen.getByRole("button", { name: "Remove blurry-front.jpg" }));
    expect(screen.getByText("1 kept · 1 marked to remove")).toBeDefined();

    // Upload replacement photo
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const replacementFile = new File(["jpg-bytes"], "corner-dent.jpg", { type: "image/jpeg" });
    fireEvent.change(fileInput, { target: { files: [replacementFile] } });

    await waitFor(() => {
      const submitBtn = screen.getByRole("button", { name: "Submit new check-in photos" });
      expect((submitBtn as HTMLButtonElement).disabled).toBe(false);
    });

    fireEvent.click(screen.getByRole("button", { name: "Submit new check-in photos" }));

    await waitFor(() => {
      const submitCall = workstationFetch.mock.calls.find(
        ([url, init]) =>
          url === `/api/receiving/${routeParams.id}/checkin-images` &&
          (init as RequestInit)?.method === "POST"
      );
      expect(submitCall).toBeDefined();
      expect(JSON.parse((submitCall![1] as RequestInit).body as string)).toMatchObject({
        removedAttachmentIds: ["33333333-3333-4333-8333-333333333333"],
        addedPhotos: [
          expect.objectContaining({
            fileName: "corner-dent.jpg",
            fileKey: "photos/receiving_session/22222222-2222-4222-8222-222222222222/replacement.jpg",
          }),
        ],
      });
    });

    await waitFor(() => {
      expect(routerReplaceMock).toHaveBeenCalledWith(`/rma/${routeParams.id}`);
    });
    createObjectUrlSpy.mockRestore();
  });

  it("displays active image request banner and Upload new photos CTA on RMA detail", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((url: string) => {
        if (url === `/api/rma/${routeParams.id}`) {
          return Promise.resolve({
            ok: true,
            json: async () => ({
              data: buildRmaPayload({
                status: "REQUIRE_NEW_CHECKIN_IMAGES",
                statusHistory: [
                  {
                    id: "hist-req",
                    oldStatus: "RECEIVED",
                    newStatus: "REQUIRE_NEW_CHECKIN_IMAGES",
                    reason: "New check-in images requested",
                    metadata: {
                      type: "CHECKIN_IMAGE_REQUEST",
                      returnToStatus: "RECEIVED",
                      presets: ["ALL_ANGLES"],
                      note: "Show back side",
                    },
                    createdAt: "2026-12-08T12:00:00.000Z",
                    actor: { name: "eBay Reviewer" },
                  },
                ],
              }),
            }),
          });
        }
        return Promise.resolve({ ok: true, json: async () => ({}) });
      })
    );

    renderWithRole(<RmaDetailPage />, {
      role: ROLES.ADMIN,
      permissions: Object.values(PERMISSIONS),
    });

    expect(await screen.findByText("Show back side")).toBeDefined();
    expect(screen.getAllByText("Require New Check-in Images").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByRole("link", { name: "Upload new photos" }).length).toBeGreaterThanOrEqual(1);
  });
});
