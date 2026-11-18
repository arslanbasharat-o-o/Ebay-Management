import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  validateAndTouchSession: vi.fn(),
  is17TrackConfigured: vi.fn(),
  save17TrackApiKey: vi.fn(),
  recordAuditLog: vi.fn(),
}));

vi.mock("@/lib/auth/session-guard", () => ({
  getSessionTokenFromCookies: vi.fn(),
  validateAndTouchSession: mocks.validateAndTouchSession,
}));
vi.mock("@/lib/tracking/17track-settings", () => ({
  is17TrackConfigured: mocks.is17TrackConfigured,
  save17TrackApiKey: mocks.save17TrackApiKey,
}));
vi.mock("@/lib/audit/logger", () => ({ recordAuditLog: mocks.recordAuditLog }));

import { GET, PATCH } from "@/app/api/settings/integrations/17track/route";

const adminSession = {
  userId: "admin-1",
  sessionId: "session-1",
  role: "ADMIN" as const,
  email: "admin@example.test",
  name: "Admin",
  assignedAccountIds: [],
  assignedLocationIds: [],
};

function request(method: string, body?: unknown): NextRequest {
  return new NextRequest("http://localhost/api/settings/integrations/17track", {
    method,
    headers: {
      "x-session-token": "session-token",
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

describe("17TRACK settings API", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.validateAndTouchSession.mockResolvedValue(adminSession);
    mocks.is17TrackConfigured.mockResolvedValue(false);
    mocks.save17TrackApiKey.mockResolvedValue(undefined);
    mocks.recordAuditLog.mockResolvedValue(undefined);
  });

  it("returns configuration status without returning the saved credential", async () => {
    mocks.is17TrackConfigured.mockResolvedValue(true);

    const response = await GET(request("GET"));

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    await expect(response.json()).resolves.toEqual({ configured: true });
  });

  it("encrypts through the storage service and never echoes the credential", async () => {
    const apiKey = "test-17track-key-value-0123456789";

    const response = await PATCH(request("PATCH", { apiKey }));
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload).toEqual({ success: true, configured: true });
    expect(JSON.stringify(payload)).not.toContain(apiKey);
    expect(mocks.save17TrackApiKey).toHaveBeenCalledWith(apiKey, "admin-1");
    expect(mocks.recordAuditLog).toHaveBeenCalledWith(expect.objectContaining({
      action: "TRACKING_PROVIDER_KEY_UPDATED",
      newValues: { configured: true },
    }));
  });

  it("rejects invalid credentials and users without permission", async () => {
    const invalidResponse = await PATCH(request("PATCH", { apiKey: "short" }));
    expect(invalidResponse.status).toBe(400);
    expect(mocks.save17TrackApiKey).not.toHaveBeenCalled();

    mocks.validateAndTouchSession.mockResolvedValueOnce(null);
    const unauthorizedResponse = await GET(request("GET"));
    expect(unauthorizedResponse.status).toBe(403);
  });
});
