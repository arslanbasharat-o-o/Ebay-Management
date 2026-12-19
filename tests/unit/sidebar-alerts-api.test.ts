import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const state = vi.hoisted(() => ({ session: { userId: "audit", role: "ADMIN", email: "audit@test.internal", assignedAccountIds: [], assignedLocationIds: [], permissions: [] as string[] } }));
vi.mock("next/headers", () => ({ cookies: vi.fn(async () => ({ get: () => undefined })) }));
vi.mock("@/lib/auth/session-guard", () => ({ getSessionTokenFromCookies: vi.fn(async () => "audit"), validateAndTouchSession: vi.fn(async () => state.session) }));
vi.mock("@/lib/db", () => ({ db: { select: vi.fn(() => { throw new Error("database unavailable"); }) } }));
vi.mock("@/lib/notifications/service", () => ({
  getUserNotifications: vi.fn(async () => ({ unreadCount: 0, notifications: [] })),
  getCriticalAlerts: vi.fn(async () => []),
}));
import { GET } from "@/app/api/sidebar/alerts/route";

describe("sidebar pending-action error reporting", () => {
  beforeEach(() => { state.session.permissions = []; });
  it("returns an empty successful result when no task permissions apply", async () => {
    const response = await GET(new NextRequest("http://localhost/api/sidebar/alerts"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ counts: { "/receiving": 0, "/inventory": 0 }, unreadCount: 0, criticalAlerts: [] });
  });
  it("returns 503 on a failed query so clients retain their previous indicators", async () => {
    state.session.permissions = ["RECEIVING_CONFIRM"];
    const response = await GET(new NextRequest("http://localhost/api/sidebar/alerts"));
    expect(response.status).toBe(503);
    expect(await response.json()).not.toHaveProperty("counts");
  });
});
