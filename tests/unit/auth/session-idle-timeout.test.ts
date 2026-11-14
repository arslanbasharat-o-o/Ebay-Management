import { describe, it, expect, vi, beforeEach } from "vitest";
import { validateAndTouchSession, IDLE_TIMEOUT_SECONDS } from "@/lib/auth/session-guard";
import { redis } from "@/lib/redis";
import { db } from "@/lib/db";

vi.mock("@/lib/redis", () => {
  const store = new Map<string, Record<string, string>>();
  return {
    redis: {
      hgetall: vi.fn(async (key: string) => store.get(key) || null),
      hset: vi.fn(async (key: string, fieldOrData: any, val?: string) => {
        const entry = store.get(key) || {};
        if (typeof fieldOrData === "string" && val !== undefined) {
          entry[fieldOrData] = val;
        } else if (typeof fieldOrData === "object") {
          Object.assign(entry, fieldOrData);
        }
        store.set(key, entry);
      }),
      expire: vi.fn(),
      get: vi.fn(async () => null),
      del: vi.fn(async (key: string) => store.delete(key)),
      srem: vi.fn(),
      hget: vi.fn(async () => null),
    },
  };
});

vi.mock("@/lib/db", () => ({
  db: {
    delete: vi.fn(() => ({ where: vi.fn(async () => ({ rowCount: 1 })) })),
    update: vi.fn(() => ({
      set: vi.fn(() => ({
        where: vi.fn(() => ({ returning: vi.fn(async () => [{ id: "session-1" }]) })),
      })),
    })),
    query: {
      sessions: {
        findFirst: vi.fn(async () => null),
      },
    },
  },
}));

describe("F06: 30-Minute Idle Session Sliding Window Guard", () => {
  const token = "test-session-token-idle-123";
  const now = Math.floor(Date.now() / 1000);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("validates and touches session when active within 30 minutes (e.g. 25 minutes)", async () => {
    const twentyFiveMinutesAgo = now - 25 * 60;

    vi.mocked(redis.hgetall).mockResolvedValueOnce({
      userId: "user-test-1",
      sessionId: "session-1",
      role: "MANAGER",
      email: "ops@txparts.internal",
      status: "ACTIVE",
      createdAt: (now - 3600).toString(),
      lastActiveAt: twentyFiveMinutesAgo.toString(),
      version: "1",
      assignedAccountIds: "[]",
      assignedLocationIds: "[]",
    });
    vi.mocked(db.query.sessions.findFirst).mockResolvedValueOnce({
      id: "session-1",
      token,
      userId: "user-test-1",
      createdAt: new Date((now - 3600) * 1000),
      updatedAt: new Date(twentyFiveMinutesAgo * 1000),
      user: {
        id: "user-test-1",
        email: "ops@txparts.internal",
        role: "MANAGER",
        status: "ACTIVE",
        sessionVersion: 1,
        ebayAccountAssignments: [],
        locationAssignments: [],
        permissionOverrides: [],
      },
    } as never);

    const session = await validateAndTouchSession(token);

    expect(session).not.toBeNull();
    expect(session?.userId).toBe("user-test-1");
    expect(redis.hset).toHaveBeenCalledWith(
      `session:${token}`,
      expect.objectContaining({ lastActiveAt: expect.any(String) })
    );
    expect(redis.expire).toHaveBeenCalledWith(`session:${token}`, IDLE_TIMEOUT_SECONDS);
  });

  it("rejects and purges session when idle for more than 30 minutes (e.g. 30 minutes + 1 second)", async () => {
    const thirtyMinutesOneSecondAgo = now - (30 * 60 + 1);

    vi.mocked(redis.hgetall).mockResolvedValueOnce({
      userId: "user-test-1",
      sessionId: "session-1",
      role: "MANAGER",
      email: "ops@txparts.internal",
      status: "ACTIVE",
      createdAt: (now - 3600).toString(),
      lastActiveAt: thirtyMinutesOneSecondAgo.toString(),
      version: "1",
      assignedAccountIds: "[]",
      assignedLocationIds: "[]",
    });
    vi.mocked(db.query.sessions.findFirst).mockResolvedValueOnce({
      id: "session-1",
      token,
      userId: "user-test-1",
      createdAt: new Date((now - 3600) * 1000),
      updatedAt: new Date(thirtyMinutesOneSecondAgo * 1000),
      user: {
        id: "user-test-1",
        email: "ops@txparts.internal",
        role: "MANAGER",
        status: "ACTIVE",
        sessionVersion: 1,
        ebayAccountAssignments: [],
        locationAssignments: [],
        permissionOverrides: [],
      },
    } as never);

    const session = await validateAndTouchSession(token);

    expect(session).toBeNull();
    expect(redis.del).toHaveBeenCalledWith(`session:${token}`);
  });
});
