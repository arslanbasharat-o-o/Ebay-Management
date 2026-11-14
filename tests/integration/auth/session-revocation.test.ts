import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  revokeAllUserSessions,
  setUserAccountStatus,
  resetUserMfa,
  validateAndTouchSession,
} from "@/lib/auth/session-guard";
import { redis } from "@/lib/redis";
import { db } from "@/lib/db";

vi.mock("@/lib/redis", () => {
  let versionCounter = 1;
  const tokens = new Set<string>(["token-alpha", "token-beta"]);
  return {
    redis: {
      incr: vi.fn(async () => ++versionCounter),
      get: vi.fn(async () => versionCounter.toString()),
      smembers: vi.fn(async () => Array.from(tokens)),
      del: vi.fn(async () => 1),
      srem: vi.fn(async () => 1),
      hgetall: vi.fn(),
      hset: vi.fn(),
      expire: vi.fn(),
      hget: vi.fn(),
      sadd: vi.fn(),
    },
  };
});

vi.mock("@/lib/db", () => ({
  db: {
    delete: vi.fn(() => ({ where: vi.fn(async () => ({ rowCount: 2 })) })),
    update: vi.fn(() => ({ set: vi.fn(() => ({ where: vi.fn(async () => ({})) })) })),
    query: {
      sessions: {
        findFirst: vi.fn(async () => null),
      },
    },
  },
}));

describe("F07: Dual-Layer Instant Session Revocation Engine", () => {
  const userId = "target-user-uuid-100";

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("revokeAllUserSessions increments Redis version, clears active Redis keys, and deletes DB sessions", async () => {
    await revokeAllUserSessions(userId, "ADMIN_FORCE_LOGOUT");

    expect(redis.incr).toHaveBeenCalledWith(`user_revoke_ver:${userId}`);
    expect(redis.smembers).toHaveBeenCalledWith(`user_sessions:${userId}`);
    expect(redis.del).toHaveBeenCalledWith("session:token-alpha", "session:token-beta");
    expect(redis.del).toHaveBeenCalledWith(`user_sessions:${userId}`);
    expect(db.delete).toHaveBeenCalled();
    expect(db.update).toHaveBeenCalled();
  });

  it("rejects a Redis session cache entry when its durable database session is gone", async () => {
    const now = Math.floor(Date.now() / 1000).toString();
    vi.mocked(redis.hgetall).mockResolvedValueOnce({
      userId: "revoked-user",
      sessionId: "revoked-session",
      role: "ADMIN",
      email: "admin@example.test",
      status: "ACTIVE",
      createdAt: now,
      lastActiveAt: now,
      version: "1",
      assignedAccountIds: "[]",
      assignedLocationIds: "[]",
    });
    vi.mocked(db.query.sessions.findFirst).mockResolvedValueOnce(null as never);

    await expect(validateAndTouchSession("revoked-token")).resolves.toBeNull();
    expect(redis.del).toHaveBeenCalledWith("session:revoked-token");
  });

  it("setUserAccountStatus to INACTIVE immediately revokes all active sessions", async () => {
    await setUserAccountStatus(userId, "INACTIVE", "super-admin-01");

    expect(db.update).toHaveBeenCalled();
    expect(redis.incr).toHaveBeenCalledWith(`user_revoke_ver:${userId}`);
  });

  it("resetUserMfa deletes 2FA record, resets flag, and instantly revokes active sessions", async () => {
    await resetUserMfa(userId, "super-admin-01");

    expect(db.delete).toHaveBeenCalled();
    expect(db.update).toHaveBeenCalled();
    expect(redis.incr).toHaveBeenCalledWith(`user_revoke_ver:${userId}`);
  });
});
