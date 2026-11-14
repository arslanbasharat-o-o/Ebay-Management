import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  validateAndTouchSession,
  revokeAllUserSessions,
  setUserAccountStatus,
  resetUserMfa,
} from "@/lib/auth/session-guard";
import { redis } from "@/lib/redis";
import { db } from "@/lib/db";

// Accurate in-memory Redis store replicating exact Redis behavior:
// INCR on non-existent key sets to 0 then increments to 1.
const redisStore = new Map<string, any>();

vi.mock("@/lib/redis", () => ({
  redis: {
    get: vi.fn(async (key: string) => {
      const val = redisStore.get(key);
      return val !== undefined ? String(val) : null;
    }),
    incr: vi.fn(async (key: string) => {
      const current = redisStore.get(key);
      const num = current !== undefined ? parseInt(current, 10) : 0;
      const next = num + 1;
      redisStore.set(key, next.toString());
      return next;
    }),
    hgetall: vi.fn(async (key: string) => {
      return redisStore.get(key) || null;
    }),
    hget: vi.fn(async (key: string, field: string) => {
      const entry = redisStore.get(key);
      return entry ? entry[field] : null;
    }),
    hset: vi.fn(async (key: string, fieldOrData: any, val?: string) => {
      let entry = redisStore.get(key) || {};
      if (typeof fieldOrData === "string" && val !== undefined) {
        entry[fieldOrData] = val;
      } else if (typeof fieldOrData === "object") {
        entry = { ...entry, ...fieldOrData };
      }
      redisStore.set(key, entry);
    }),
    expire: vi.fn(),
    del: vi.fn(async (...keys: string[]) => {
      let deleted = 0;
      for (const k of keys) {
        if (redisStore.delete(k)) deleted++;
      }
      return deleted;
    }),
    smembers: vi.fn(async (key: string) => {
      const set = redisStore.get(key);
      return set instanceof Set ? Array.from(set) : [];
    }),
    sadd: vi.fn(async (key: string, ...members: string[]) => {
      let set = redisStore.get(key);
      if (!(set instanceof Set)) {
        set = new Set();
        redisStore.set(key, set);
      }
      members.forEach((m) => set.add(m));
    }),
    srem: vi.fn(async (key: string, ...members: string[]) => {
      const set = redisStore.get(key);
      if (set instanceof Set) {
        members.forEach((m) => set.delete(m));
      }
    }),
  },
}));

// In-memory mock for PostgreSQL users and sessions tables
const dbUsers = new Map<string, any>();
const dbSessions = new Map<string, any>();

vi.mock("@/lib/db", () => ({
  db: {
    query: {
      sessions: {
        findFirst: vi.fn(async ({ where }: any) => {
          // iterate sessions
          for (const s of dbSessions.values()) {
            const user = dbUsers.get(s.userId);
            return { ...s, user };
          }
          return null;
        }),
      },
    },
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(async () => []),
      })),
    })),
    delete: vi.fn(() => ({
      where: vi.fn(async () => {
        dbSessions.clear();
        return { rowCount: 1 };
      }),
    })),
    update: vi.fn((table: any) => ({
      set: vi.fn((values: any) => ({
        where: vi.fn(async () => {
          // If updating users sessionVersion
          for (const [id, u] of dbUsers.entries()) {
            if (values.status) u.status = values.status;
            if (values.twoFactorEnabled !== undefined) u.twoFactorEnabled = values.twoFactorEnabled;
            // simulate sql`${users.sessionVersion} + 1`
            u.sessionVersion = (u.sessionVersion || 1) + 1;
          }
          return { rowCount: 1 };
        }),
      })),
    })),
  },
}));

describe("Adversarial Stress Test: Instant Session Revocation & Monotonic Version Parity", () => {
  const userId = "victim-user-uuid-999";
  const token = "active-session-token-xyz";
  const now = Math.floor(Date.now() / 1000);

  beforeEach(() => {
    redisStore.clear();
    dbUsers.clear();
    dbSessions.clear();
    vi.clearAllMocks();

    // Set up user initially with default sessionVersion = 1
    dbUsers.set(userId, {
      id: userId,
      email: "victim@txparts.internal",
      role: "OPERATIONS_MANAGER",
      status: "ACTIVE",
      sessionVersion: 1,
      twoFactorEnabled: true,
    });
  });

  it("ADVERSARIAL-REVOCATION-01: Monotonic revocation version check fails to invalidate session when activeUserRevokeVer equals sessionVersion", async () => {
    // 1. User has an active cached session in Redis with version = 1 (matching initial DB sessionVersion)
    redisStore.set(`session:${token}`, {
      userId,
      sessionId: "sess-1",
      role: "OPERATIONS_MANAGER",
      email: "victim@txparts.internal",
      status: "ACTIVE",
      createdAt: (now - 60).toString(),
      lastActiveAt: (now - 10).toString(),
      version: "1", // Session was issued under sessionVersion 1
      assignedAccountIds: "[]",
      assignedLocationIds: "[]",
    });

    // 2. Admin performs instant revocation for the first time.
    // In a distributed or race scenario, suppose the token deletion from Redis is missed or delayed,
    // so the system MUST rely on the monotonic revocation version: user_revoke_ver:${userId}.
    // redis.incr("user_revoke_ver:" + userId) runs on unset key -> returns 1.
    await redis.incr(`user_revoke_ver:${userId}`);
    expect(await redis.get(`user_revoke_ver:${userId}`)).toBe("1");

    // 3. The revoked user now submits their session token to validateAndTouchSession.
    // Requirement R5: "User deactivation or MFA reset must immediately invalidate active sessions."
    // Acceptance Criteria: "Deactivating a user account or resetting user MFA immediately revokes active sessions."
    const validated = await validateAndTouchSession(token);

    // CRITICAL ADVERSARIAL ASSERTION:
    // Because activeUserRevokeVer is 1 and session.version is 1:
    // The check `activeUserRevokeVer > sessionVersion` computes `1 > 1` which is FALSE!
    // As a result, validateAndTouchSession FAILS to revoke the session and returns an active session!
    console.log("ADVERSARIAL RESULT validated:", validated);

    // If the bug exists, validated is NOT null!
    // An adversarial challenge documents this empirical failure:
    expect(validated).toBeNull(); // If this fails, the bug is EMPIRICALLY CONFIRMED!
  });

  it("ADVERSARIAL-REVOCATION-02: Layer 2 PostgreSQL fallback version check is mathematically impossible to trigger", async () => {
    // Suppose Redis session cache expired, so validateAndTouchSession falls back to Layer 2 (DB).
    // In DB, user.sessionVersion was incremented to 2 upon revocation.
    // In Redis, user_revoke_ver was incremented to 1.
    // If sessions table still has a record:
    dbSessions.set(token, {
      id: "sess-1",
      token,
      userId,
      createdAt: new Date(Date.now() - 60000),
      updatedAt: new Date(Date.now() - 10000),
    });

    // Redis user_revoke_ver is 1
    redisStore.set(`user_revoke_ver:${userId}`, "1");
    // DB user sessionVersion is 2
    dbUsers.set(userId, {
      id: userId,
      email: "victim@txparts.internal",
      role: "OPERATIONS_MANAGER",
      status: "ACTIVE",
      sessionVersion: 2,
      twoFactorEnabled: true,
    });

    // In Layer 2:
    // expectedVersion = sessionRecord.user.sessionVersion = 2
    // activeUserRevokeVer = 1
    // if (activeUserRevokeVer > expectedVersion) => (1 > 2) => FALSE!
    const validated = await validateAndTouchSession(token);

    // Because 1 > 2 is false, Layer 2 NEVER triggers USER_SECURITY_STATE_REVOKED!
    console.log("ADVERSARIAL RESULT Layer 2 validated:", validated);
    expect(validated).toBeNull();
  });
});
