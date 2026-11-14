import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  validateAndTouchSession,
  IDLE_TIMEOUT_SECONDS,
  ABSOLUTE_LIFETIME_SECONDS,
} from "@/lib/auth/session-guard";
import { redis } from "@/lib/redis";
import { db } from "@/lib/db";

const redisStore = new Map<string, any>();
const dbUsers = new Map<string, any>();
const dbSessions = new Map<string, any>();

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
    hgetall: vi.fn(async (key: string) => redisStore.get(key) || null),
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
      for (const k of keys) redisStore.delete(k);
      return keys.length;
    }),
    smembers: vi.fn(async () => []),
    sadd: vi.fn(async () => {}),
    srem: vi.fn(async () => {}),
  },
}));

vi.mock("@/lib/db", () => ({
  db: {
    query: {
      sessions: {
        findFirst: vi.fn(async ({ where }: any) => {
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
    update: vi.fn(() => ({
      set: vi.fn(() => ({
        where: vi.fn(() => ({
          returning: vi.fn(async () => [{ id: Array.from(dbSessions.values())[0]?.id }]),
        })),
      })),
    })),
  },
}));

describe("Adversarial Stress Test: Timeouts, Boundary Conditions & Concurrency", () => {
  const userId = "test-user-boundary-1";
  const token = "boundary-session-token";
  const now = Math.floor(Date.now() / 1000);

  beforeEach(() => {
    redisStore.clear();
    dbUsers.clear();
    dbSessions.clear();
    vi.clearAllMocks();

    dbUsers.set(userId, {
      id: userId,
      email: "boundary@txparts.internal",
      role: "WAREHOUSE_STAFF",
      status: "ACTIVE",
      sessionVersion: 1,
      twoFactorEnabled: true,
      ebayAccountAssignments: [],
      locationAssignments: [],
      permissionOverrides: [],
    });
  });

  it("TIMEOUT-01: Session at exact 30m idle boundary (1800s) survives; at 1801s is strictly rejected", async () => {
    // Exactly 1800s ago
    redisStore.set(`session:${token}`, {
      userId,
      sessionId: "s1",
      role: "WAREHOUSE_STAFF",
      email: "boundary@txparts.internal",
      status: "ACTIVE",
      createdAt: (now - 2000).toString(),
      lastActiveAt: (now - IDLE_TIMEOUT_SECONDS).toString(), // exactly 1800s
      version: "1",
      assignedAccountIds: "[]",
      assignedLocationIds: "[]",
    });
    dbSessions.set(token, {
      id: "s1",
      token,
      userId,
      createdAt: new Date((now - 2000) * 1000),
      updatedAt: new Date((now - IDLE_TIMEOUT_SECONDS) * 1000),
    });

    const sessionExact = await validateAndTouchSession(token);
    expect(sessionExact).not.toBeNull();

    // 1801s ago (idle exceeded by 1s)
    redisStore.set(`session:${token}`, {
      userId,
      sessionId: "s1",
      role: "WAREHOUSE_STAFF",
      email: "boundary@txparts.internal",
      status: "ACTIVE",
      createdAt: (now - 2000).toString(),
      lastActiveAt: (now - IDLE_TIMEOUT_SECONDS - 1).toString(), // 1801s
      version: "1",
      assignedAccountIds: "[]",
      assignedLocationIds: "[]",
    });
    dbSessions.set(token, {
      id: "s1",
      token,
      userId,
      createdAt: new Date((now - 2000) * 1000),
      updatedAt: new Date((now - IDLE_TIMEOUT_SECONDS - 1) * 1000),
    });

    const sessionOver = await validateAndTouchSession(token);
    expect(sessionOver).toBeNull();
  });

  it("TIMEOUT-02: Session at exact 12h absolute boundary (43200s) survives; at 43201s is rejected even with continuous activity", async () => {
    // Exactly 43200s ago, but active 5s ago
    redisStore.set(`session:${token}`, {
      userId,
      sessionId: "s2",
      role: "WAREHOUSE_STAFF",
      email: "boundary@txparts.internal",
      status: "ACTIVE",
      createdAt: (now - ABSOLUTE_LIFETIME_SECONDS).toString(), // exactly 43200s
      lastActiveAt: (now - 5).toString(),
      version: "1",
      assignedAccountIds: "[]",
      assignedLocationIds: "[]",
    });
    dbSessions.set(token, {
      id: "s2",
      token,
      userId,
      createdAt: new Date((now - ABSOLUTE_LIFETIME_SECONDS) * 1000),
      updatedAt: new Date((now - 5) * 1000),
    });

    const sessionExact = await validateAndTouchSession(token);
    expect(sessionExact).not.toBeNull();

    // 43201s ago, active 5s ago
    redisStore.set(`session:${token}`, {
      userId,
      sessionId: "s2",
      role: "WAREHOUSE_STAFF",
      email: "boundary@txparts.internal",
      status: "ACTIVE",
      createdAt: (now - ABSOLUTE_LIFETIME_SECONDS - 1).toString(), // 43201s
      lastActiveAt: (now - 5).toString(),
      version: "1",
      assignedAccountIds: "[]",
      assignedLocationIds: "[]",
    });
    dbSessions.set(token, {
      id: "s2",
      token,
      userId,
      createdAt: new Date((now - ABSOLUTE_LIFETIME_SECONDS - 1) * 1000),
      updatedAt: new Date((now - 5) * 1000),
    });

    const sessionExpired = await validateAndTouchSession(token);
    expect(sessionExpired).toBeNull();
  });

  it("CONCURRENCY-03: 50 concurrent touches on the same session slide window safely without race condition failure", async () => {
    redisStore.set(`session:${token}`, {
      userId,
      sessionId: "s-concurrent",
      role: "WAREHOUSE_STAFF",
      email: "boundary@txparts.internal",
      status: "ACTIVE",
      createdAt: (now - 1000).toString(),
      lastActiveAt: (now - 100).toString(),
      version: "1",
      assignedAccountIds: "[]",
      assignedLocationIds: "[]",
    });
    dbSessions.set(token, {
      id: "s-concurrent",
      token,
      userId,
      createdAt: new Date((now - 1000) * 1000),
      updatedAt: new Date((now - 100) * 1000),
    });

    // Fire 50 concurrent requests
    const promises = Array.from({ length: 50 }).map(() => validateAndTouchSession(token));
    const results = await Promise.all(promises);

    expect(results.every((r) => r !== null && r.userId === userId)).toBe(true);
    expect(redis.expire).toHaveBeenCalled();
  });

  it("MALFORMED-04: Malformed, whitespace, and injection session tokens are safely rejected without throwing", async () => {
    const malformedTokens = [
      "",
      "   ",
      "\t\n",
      "' OR '1'='1",
      "../../etc/passwd",
      "\0nullbyte",
      "x".repeat(10000),
    ];

    for (const badToken of malformedTokens) {
      const res = await validateAndTouchSession(badToken);
      expect(res).toBeNull();
    }
  });
});
