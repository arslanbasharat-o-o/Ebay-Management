import { describe, it, expect, vi, beforeEach } from "vitest";
import { validateAndTouchSession } from "@/lib/auth/session-guard";
import { redis } from "@/lib/redis";

vi.mock("@/lib/redis", () => {
  const store = new Map<string, Record<string, string>>();
  return {
    redis: {
      hgetall: vi.fn(async (key: string) => store.get(key) || null),
      hset: vi.fn(),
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
    update: vi.fn(() => ({ set: vi.fn(() => ({ where: vi.fn(async () => ({})) })) })),
    query: {
      sessions: {
        findFirst: vi.fn(async () => null),
      },
    },
  },
}));

describe("F06: 12-Hour Absolute Maximum Session Lifetime Guard", () => {
  const token = "test-session-token-absolute-123";
  const now = Math.floor(Date.now() / 1000);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("permits session accessed recently if created within 12 hours (e.g. 11 hours 55 minutes)", async () => {
    const elevenHoursAgo = now - (11 * 3600 + 55 * 60);
    const twoMinutesAgo = now - 120;

    vi.mocked(redis.hgetall).mockResolvedValueOnce({
      userId: "user-test-2",
      sessionId: "session-2",
      role: "INVENTORY_CONTROLLER",
      email: "inv@txparts.internal",
      status: "ACTIVE",
      createdAt: elevenHoursAgo.toString(),
      lastActiveAt: twoMinutesAgo.toString(),
      version: "1",
      assignedAccountIds: "[]",
      assignedLocationIds: "[]",
    });

    const session = await validateAndTouchSession(token);
    expect(session).not.toBeNull();
  });

  it("strictly rejects and purges session when absolute lifetime exceeds 12 hours despite continuous activity", async () => {
    const twelveHoursOneSecondAgo = now - (12 * 3600 + 1);
    const tenSecondsAgo = now - 10; // Active just 10 seconds ago!

    vi.mocked(redis.hgetall).mockResolvedValueOnce({
      userId: "user-test-2",
      sessionId: "session-2",
      role: "INVENTORY_CONTROLLER",
      email: "inv@txparts.internal",
      status: "ACTIVE",
      createdAt: twelveHoursOneSecondAgo.toString(), // Absolute lifetime exceeded!
      lastActiveAt: tenSecondsAgo.toString(),
      version: "1",
      assignedAccountIds: "[]",
      assignedLocationIds: "[]",
    });

    const session = await validateAndTouchSession(token);

    expect(session).toBeNull();
    expect(redis.del).toHaveBeenCalledWith(`session:${token}`);
  });
});
