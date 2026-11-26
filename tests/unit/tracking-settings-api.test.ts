import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET, POST, DELETE } from "@/app/api/settings/integrations/17track/route";
import { resolvePermissions } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";

const mocks = vi.hoisted(() => {
  const upsert = vi.fn(async () => undefined);
  const remove = vi.fn(async () => undefined);
  const update = vi.fn(() => ({ set: vi.fn(() => ({ where: vi.fn(async () => undefined) })) }));
  const tx = { insert: vi.fn(() => ({ values: vi.fn(() => ({ onConflictDoUpdate: upsert })) })), delete: vi.fn(() => ({ where: remove })), update };
  return { session: vi.fn(), row: vi.fn(), transaction: vi.fn(async (fn) => fn(tx)), verify: vi.fn(), audit: vi.fn(), encrypt: vi.fn(() => "encrypted-only"), getKey: vi.fn(), poll: vi.fn(async () => undefined), upsert, remove, update };
});
vi.mock("@/lib/auth/session-guard", () => ({ getSessionTokenFromCookies: vi.fn(async () => "token"), validateAndTouchSession: mocks.session }));
vi.mock("@/lib/db", () => ({ db: { query: { integrationSettings: { findFirst: mocks.row } }, transaction: mocks.transaction } }));
vi.mock("@/lib/settings/integration-secret", () => ({ encryptIntegrationSecret: mocks.encrypt }));
vi.mock("@/lib/audit/logger", () => ({ recordAuditLog: mocks.audit }));
vi.mock("@/lib/tracking/seventeen-track", async (original) => ({ ...await original<typeof import("@/lib/tracking/seventeen-track")>(), validate17TrackApiKey: mocks.verify }));
vi.mock("@/lib/tracking/carrier-tracker", () => ({ get17TrackApiKey: mocks.getKey }));
vi.mock("@/lib/tracking/poller", () => ({ pollReturnTracking: mocks.poll }));
const admin = { userId: "admin", role: "ADMIN", email: "admin@test.internal" };
const req = (body?: unknown) => new NextRequest("http://localhost/api/settings/integrations/17track", { method: "POST", body: JSON.stringify(body) });

describe("17TRACK settings credential controls", () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.session.mockResolvedValue(admin); mocks.row.mockResolvedValue(undefined); mocks.getKey.mockResolvedValue(null); mocks.verify.mockResolvedValue({ quotaTotal: 200, quotaUsed: 0, quotaRemain: 200, maxTrackDaily: 0 }); });
  it("returns status without exposing the stored secret", async () => {
    mocks.row.mockResolvedValue({ encryptedValue: "private-secret", updatedAt: new Date() });
    mocks.getKey.mockResolvedValue("decrypted-secret");
    const result = await GET(req());
    const text = await result.text();
    expect(text).toContain('"source":"database"'); expect(text).toContain('"quotaRemain":200'); expect(text).not.toContain("private-secret");
  });
  it("verifies before encrypting and saves with an audit entry that contains no key", async () => {
    const result = await POST(req({ apiKey: "valid-key" }));
    expect(result.status).toBe(200);
    expect(mocks.verify).toHaveBeenCalledWith("valid-key");
    expect(mocks.encrypt).toHaveBeenCalledWith("valid-key");
    expect(mocks.upsert).toHaveBeenCalled();
    expect(mocks.update).toHaveBeenCalled();
    expect(mocks.poll).toHaveBeenCalled();
    expect(JSON.stringify(mocks.audit.mock.calls)).not.toContain("valid-key");
  });
  it("does not overwrite the saved credential when provider verification fails", async () => {
    mocks.verify.mockRejectedValueOnce(new Error("provider unavailable"));
    expect((await POST(req({ apiKey: "candidate-key" }))).status).toBe(500);
    expect(mocks.encrypt).not.toHaveBeenCalled(); expect(mocks.transaction).not.toHaveBeenCalled();
  });
  it.each([null, "", "bad key", "x".repeat(513)])("rejects malformed key %s", async (apiKey) => {
    expect((await POST(req({ apiKey }))).status).toBe(400); expect(mocks.verify).not.toHaveBeenCalled();
  });
  it("uses effective permissions, including an explicit management grant", async () => {
    mocks.session.mockResolvedValue({ ...admin, role: "WAREHOUSE_STAFF", permissions: resolvePermissions("WAREHOUSE_STAFF", [{ permission: PERMISSIONS.USER_MANAGE, effect: "GRANT" }]) });
    expect((await POST(req({ apiKey: "allowed-key" }))).status).toBe(200);
  });
  it("blocks users without management permission and expired sessions", async () => {
    mocks.session.mockResolvedValue({ ...admin, role: "VIEW_ONLY" });
    expect((await POST(req({ apiKey: "key" }))).status).toBe(403);
    mocks.session.mockResolvedValue(null);
    expect((await GET(req())).status).toBe(401);
  });
  it("audits removal without returning a credential", async () => {
    expect((await DELETE(req())).status).toBe(200);
    expect(mocks.remove).toHaveBeenCalled(); expect(mocks.audit).toHaveBeenCalled();
  });
});
