import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  validateAndTouchSession,
  revokeAllUserSessions,
  revokeSingleSession,
  setUserAccountStatus,
  resetUserMfa,
  IDLE_TIMEOUT_SECONDS,
  ABSOLUTE_LIFETIME_SECONDS,
} from "@/lib/auth/session-guard";

// Accurate in-memory Redis mock replicating real Redis semantics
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
      let count = 0;
      for (const k of keys) {
        if (redisStore.delete(k)) count++;
      }
      return count;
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

// In-memory mock for PostgreSQL tables
const dbUsers = new Map<string, any>();
const dbSessions = new Map<string, any>();
const dbTwoFactor = new Map<string, any>();

vi.mock("@/lib/db", () => ({
  db: {
    query: {
      sessions: {
        findFirst: vi.fn(async ({ where }: any) => {
          for (const s of dbSessions.values()) {
            const user = dbUsers.get(s.userId);
            if (user) {
              return { ...s, user };
            }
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
    delete: vi.fn((table: any) => ({
      where: vi.fn(async (clause: any) => {
        // Clear sessions
        dbSessions.clear();
        dbTwoFactor.clear();
        return { rowCount: 1 };
      }),
    })),
    update: vi.fn((table: any) => ({
      set: vi.fn((values: any) => ({
        where: vi.fn(async () => {
          for (const [id, u] of dbUsers.entries()) {
            if (values.status) u.status = values.status;
            if (values.twoFactorEnabled !== undefined) u.twoFactorEnabled = values.twoFactorEnabled;
            if (values.updatedAt) u.updatedAt = values.updatedAt;
            u.sessionVersion = (u.sessionVersion || 1) + 1;
          }
          return { rowCount: 1 };
        }),
      })),
    })),
  },
}));

describe("Challenger Adversarial Stress Harness: Auth, Revocation & 2FA Bypass", () => {
  const userId = "target-user-stress-777";
  const tokenAlpha = "session-token-alpha";
  const tokenBeta = "session-token-beta";
  const now = Math.floor(Date.now() / 1000);

  beforeEach(() => {
    redisStore.clear();
    dbUsers.clear();
    dbSessions.clear();
    dbTwoFactor.clear();
    vi.clearAllMocks();

    dbUsers.set(userId, {
      id: userId,
      email: "engineer@txparts.internal",
      role: "OPERATIONS_MANAGER",
      status: "ACTIVE",
      sessionVersion: 1,
      twoFactorEnabled: true,
      createdAt: new Date(Date.now() - 3600000),
      updatedAt: new Date(Date.now() - 3600000),
    });

    dbTwoFactor.set(userId, {
      id: "2fa-1",
      userId,
      secret: "JBSWY3DPEHPK3PXP",
    });
  });

  // ============================================================================
  // SECTION 1: ADVERSARIAL-REVOCATION-01 & MONOTONIC VERSION STRESS
  // ============================================================================
  describe("Section 1: Monotonic Revocation Version in Layer 1 (Redis)", () => {
    it("REV-01.1: Single epoch revocation: sessionVersion=1 invalidated when activeUserRevokeVer=1", async () => {
      redisStore.set(`session:${tokenAlpha}`, {
        userId,
        sessionId: "sess-1",
        role: "OPERATIONS_MANAGER",
        email: "engineer@txparts.internal",
        status: "ACTIVE",
        createdAt: (now - 60).toString(),
        lastActiveAt: (now - 10).toString(),
        version: "1",
        assignedAccountIds: "[]",
        assignedLocationIds: "[]",
      });

      // Revocation version set to 1
      redisStore.set(`user_revoke_ver:${userId}`, "1");

      const result = await validateAndTouchSession(tokenAlpha);
      expect(result).toBeNull();
      // Token should also be purged from Redis
      expect(redisStore.has(`session:${tokenAlpha}`)).toBe(false);
    });

    it("REV-01.2: Multi-epoch revocation: user revoked 10 times, all historical versions strictly invalidated", async () => {
      // Simulate 10 revocations
      redisStore.set(`user_revoke_ver:${userId}`, "10");

      for (let ver = 1; ver <= 10; ver++) {
        const token = `token-epoch-${ver}`;
        redisStore.set(`session:${token}`, {
          userId,
          sessionId: `sess-${ver}`,
          role: "OPERATIONS_MANAGER",
          email: "engineer@txparts.internal",
          status: "ACTIVE",
          createdAt: (now - 60).toString(),
          lastActiveAt: (now - 10).toString(),
          version: ver.toString(),
          assignedAccountIds: "[]",
          assignedLocationIds: "[]",
        });

        const res = await validateAndTouchSession(token);
        expect(res).toBeNull();
      }
    });

    it("REV-01.3: Post-revocation legitimate session: sessionVersion=2 is accepted when activeUserRevokeVer=1", async () => {
      redisStore.set(`user_revoke_ver:${userId}`, "1");

      // Newly authenticated session issued under epoch 2
      redisStore.set(`session:${tokenBeta}`, {
        userId,
        sessionId: "sess-new-epoch",
        role: "OPERATIONS_MANAGER",
        email: "engineer@txparts.internal",
        status: "ACTIVE",
        createdAt: now.toString(),
        lastActiveAt: now.toString(),
        version: "2",
        assignedAccountIds: "[]",
        assignedLocationIds: "[]",
      });

      const res = await validateAndTouchSession(tokenBeta);
      expect(res).not.toBeNull();
      expect(res?.userId).toBe(userId);
      expect(res?.role).toBe("OPERATIONS_MANAGER");
    });

    it("REV-01.4: Subsequent revocation invalidates the new epoch session", async () => {
      redisStore.set(`user_revoke_ver:${userId}`, "2");

      redisStore.set(`session:${tokenBeta}`, {
        userId,
        sessionId: "sess-new-epoch",
        role: "OPERATIONS_MANAGER",
        email: "engineer@txparts.internal",
        status: "ACTIVE",
        createdAt: now.toString(),
        lastActiveAt: now.toString(),
        version: "2",
        assignedAccountIds: "[]",
        assignedLocationIds: "[]",
      });

      const res = await validateAndTouchSession(tokenBeta);
      expect(res).toBeNull();
    });

    it("REV-01.5: Zero, negative, and large integer version handling", async () => {
      redisStore.set(`user_revoke_ver:${userId}`, "5");

      const edgeCases = ["0", "-1", "00", "04", "5"];
      for (const ver of edgeCases) {
        const token = `token-edge-${ver}`;
        redisStore.set(`session:${token}`, {
          userId,
          sessionId: `sess-${ver}`,
          role: "OPERATIONS_MANAGER",
          email: "engineer@txparts.internal",
          status: "ACTIVE",
          createdAt: (now - 30).toString(),
          lastActiveAt: (now - 10).toString(),
          version: ver,
          assignedAccountIds: "[]",
          assignedLocationIds: "[]",
        });

        const res = await validateAndTouchSession(token);
        expect(res).toBeNull();
      }
    });
  });

  // ============================================================================
  // SECTION 2: ADVERSARIAL-REVOCATION-02 & LAYER 2 POSTGRESQL FALLBACK STRESS
  // ============================================================================
  describe("Section 2: Layer 2 PostgreSQL Fallback & Cache Hydration", () => {
    it("REV-02.1: Cache-miss fallback with session created before user revocation is strictly rejected", async () => {
      const revocationTime = new Date();
      const sessionCreationTime = new Date(revocationTime.getTime() - 10000); // 10s prior

      dbUsers.set(userId, {
        id: userId,
        email: "engineer@txparts.internal",
        role: "OPERATIONS_MANAGER",
        status: "ACTIVE",
        sessionVersion: 2,
        twoFactorEnabled: true,
        updatedAt: revocationTime,
      });

      dbSessions.set(tokenAlpha, {
        id: "sess-db-1",
        token: tokenAlpha,
        userId,
        createdAt: sessionCreationTime,
        updatedAt: sessionCreationTime,
      });

      redisStore.set(`user_revoke_ver:${userId}`, "1");

      const result = await validateAndTouchSession(tokenAlpha);
      expect(result).toBeNull();
    });

    it("REV-02.2: Cache-miss fallback with newly created session hydrates Redis and returns ValidatedSession", async () => {
      const revocationTime = new Date(Date.now() - 60000); // 1m ago
      const newSessionTime = new Date(); // now

      dbUsers.set(userId, {
        id: userId,
        email: "engineer@txparts.internal",
        role: "OPERATIONS_MANAGER",
        status: "ACTIVE",
        sessionVersion: 2,
        twoFactorEnabled: true,
        updatedAt: revocationTime,
      });

      dbSessions.set(tokenBeta, {
        id: "sess-db-2",
        token: tokenBeta,
        userId,
        createdAt: newSessionTime,
        updatedAt: newSessionTime,
      });

      redisStore.set(`user_revoke_ver:${userId}`, "1");

      const result = await validateAndTouchSession(tokenBeta);
      expect(result).not.toBeNull();
      expect(result?.userId).toBe(userId);

      // Verify Redis was hydrated with version 2
      const cached = redisStore.get(`session:${tokenBeta}`);
      expect(cached).toBeDefined();
      expect(cached.version).toBe("2");
    });

    it("REV-02.3: Cache-miss fallback when session record was deleted from DB returns null", async () => {
      // dbSessions is empty
      const result = await validateAndTouchSession("non-existent-token");
      expect(result).toBeNull();
    });
  });

  // ============================================================================
  // SECTION 3: ADVERSARIAL-MFA-01 & 2FA BYPASS PREVENTION STRESS
  // ============================================================================
  describe("Section 3: Mandatory TOTP 2FA Enforcement & MFA Reset Bypass Prevention", () => {
    it("MFA-01.1: resetUserMfa immediately deletes 2FA secret, disables flag, and invalidates active sessions", async () => {
      // Put active session in Redis and DB
      redisStore.set(`session:${tokenAlpha}`, {
        userId,
        sessionId: "sess-1",
        role: "OPERATIONS_MANAGER",
        email: "engineer@txparts.internal",
        status: "ACTIVE",
        createdAt: now.toString(),
        lastActiveAt: now.toString(),
        version: "1",
        twoFactorEnabled: "true",
      });
      dbSessions.set(tokenAlpha, { id: "sess-1", token: tokenAlpha, userId });

      // Admin resets MFA
      await resetUserMfa(userId, "admin-actor-42");

      const user = dbUsers.get(userId);
      expect(user.twoFactorEnabled).toBe(false);
      expect(dbTwoFactor.size).toBe(0);

      // Old session token is now invalid in Redis and DB
      const result = await validateAndTouchSession(tokenAlpha);
      expect(result).toBeNull();
    });

    it("MFA-01.2: After MFA reset, a password-only authenticated session in Layer 1 is rejected", async () => {
      // Attacker gets password-only session with twoFactorEnabled: "false" in Redis
      redisStore.set(`session:${tokenAlpha}`, {
        userId,
        sessionId: "sess-pwd-only",
        role: "OPERATIONS_MANAGER",
        email: "engineer@txparts.internal",
        status: "ACTIVE",
        createdAt: now.toString(),
        lastActiveAt: now.toString(),
        version: "2",
        twoFactorEnabled: "false",
      });

      // Normal request without allowUnenrolledMfa option
      const res = await validateAndTouchSession(tokenAlpha);
      expect(res).toBeNull();
    });

    it("MFA-01.3: After MFA reset, a password-only authenticated session in Layer 2 (DB) is rejected", async () => {
      dbUsers.set(userId, {
        id: userId,
        email: "engineer@txparts.internal",
        role: "OPERATIONS_MANAGER",
        status: "ACTIVE",
        sessionVersion: 2,
        twoFactorEnabled: false,
      });

      dbSessions.set(tokenBeta, {
        id: "sess-pwd-only-db",
        token: tokenBeta,
        userId,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const res = await validateAndTouchSession(tokenBeta);
      expect(res).toBeNull();
    });

    it("MFA-01.4: allowUnenrolledMfa option allows ONLY 2FA enrollment route, strictly blocked elsewhere", async () => {
      redisStore.set(`session:${tokenAlpha}`, {
        userId,
        sessionId: "sess-enrollment",
        role: "OPERATIONS_MANAGER",
        email: "engineer@txparts.internal",
        status: "ACTIVE",
        createdAt: now.toString(),
        lastActiveAt: now.toString(),
        version: "2",
        twoFactorEnabled: "false",
      });

      // Protected route call (no options)
      const protectedCall = await validateAndTouchSession(tokenAlpha);
      expect(protectedCall).toBeNull();

      // Enrollment route call (allowUnenrolledMfa: true) - re-add because previous call revoked it
      redisStore.set(`session:${tokenAlpha}`, {
        userId,
        sessionId: "sess-enrollment",
        role: "OPERATIONS_MANAGER",
        email: "engineer@txparts.internal",
        status: "ACTIVE",
        createdAt: now.toString(),
        lastActiveAt: now.toString(),
        version: "2",
        twoFactorEnabled: "false",
      });

      const enrollmentCall = await validateAndTouchSession(tokenAlpha, {
        allowUnenrolledMfa: true,
      });
      expect(enrollmentCall).not.toBeNull();
      expect(enrollmentCall?.twoFactorVerified).toBe(false);
    });
  });

  // ============================================================================
  // SECTION 4: CONCURRENCY & RACE CONDITIONS
  // ============================================================================
  describe("Section 4: Concurrency & Race Conditions Stress", () => {
    it("CONC-01: 50 concurrent session touches intermingled with revokeAllUserSessions safely converge to null", async () => {
      redisStore.set(`session:${tokenAlpha}`, {
        userId,
        sessionId: "sess-conc",
        role: "OPERATIONS_MANAGER",
        email: "engineer@txparts.internal",
        status: "ACTIVE",
        createdAt: now.toString(),
        lastActiveAt: now.toString(),
        version: "1",
        twoFactorEnabled: "true",
      });

      // Launch 50 concurrent touches and fire revocation midway
      const touchPromises = Array.from({ length: 50 }).map(async (_, idx) => {
        if (idx === 25) {
          // Mid-flight administrative revocation
          await revokeAllUserSessions(userId, "SECURITY_BREACH_SUSPECTED");
        }
        return validateAndTouchSession(tokenAlpha);
      });

      const results = await Promise.all(touchPromises);

      // Verify that after all promises settle, the session is definitely dead
      const postRevokeCheck = await validateAndTouchSession(tokenAlpha);
      expect(postRevokeCheck).toBeNull();

      // At least some results (especially post-revocation) must be null
      const nullCount = results.filter((r) => r === null).length;
      expect(nullCount).toBeGreaterThan(0);
    });

    it("CONC-02: 10 rapid alternating login-revoke-login cycles maintain monotonic consistency", async () => {
      let currentVersion = 1;

      for (let cycle = 1; cycle <= 10; cycle++) {
        const cycleToken = `token-cycle-${cycle}`;

        // Issue session
        redisStore.set(`session:${cycleToken}`, {
          userId,
          sessionId: `sess-cycle-${cycle}`,
          role: "OPERATIONS_MANAGER",
          email: "engineer@txparts.internal",
          status: "ACTIVE",
          createdAt: now.toString(),
          lastActiveAt: now.toString(),
          version: currentVersion.toString(),
          twoFactorEnabled: "true",
        });

        // Valid before revocation
        const validRes = await validateAndTouchSession(cycleToken);
        expect(validRes).not.toBeNull();

        // Administrative revocation
        await revokeAllUserSessions(userId, `REVOCATION_CYCLE_${cycle}`);
        currentVersion++;

        // Invalid immediately after revocation
        const invalidRes = await validateAndTouchSession(cycleToken);
        expect(invalidRes).toBeNull();
      }
    });

    it("CONC-03: Single session revocation deletes token from Redis and user_sessions set cleanly", async () => {
      redisStore.set(`session:${tokenAlpha}`, {
        userId,
        sessionId: "sess-single",
        role: "OPERATIONS_MANAGER",
        email: "engineer@txparts.internal",
        status: "ACTIVE",
        createdAt: now.toString(),
        lastActiveAt: now.toString(),
        version: "1",
        twoFactorEnabled: "true",
      });

      const userSessionsSet = new Set<string>([tokenAlpha, tokenBeta]);
      redisStore.set(`user_sessions:${userId}`, userSessionsSet);

      await revokeSingleSession(tokenAlpha, "USER_MANUAL_LOGOUT");

      expect(redisStore.has(`session:${tokenAlpha}`)).toBe(false);
      expect(userSessionsSet.has(tokenAlpha)).toBe(false);
      expect(userSessionsSet.has(tokenBeta)).toBe(true);
    });
  });

  // ============================================================================
  // SECTION 5: ACCOUNT DEACTIVATION & INACTIVE STATUS
  // ============================================================================
  describe("Section 5: Account Deactivation & Status Invalidation", () => {
    it("STATUS-01: setUserAccountStatus('INACTIVE') immediately revokes all active sessions", async () => {
      redisStore.set(`session:${tokenAlpha}`, {
        userId,
        sessionId: "sess-1",
        role: "OPERATIONS_MANAGER",
        email: "engineer@txparts.internal",
        status: "ACTIVE",
        createdAt: now.toString(),
        lastActiveAt: now.toString(),
        version: "1",
        twoFactorEnabled: "true",
      });

      await setUserAccountStatus(userId, "INACTIVE", "admin-01");

      const user = dbUsers.get(userId);
      expect(user.status).toBe("INACTIVE");

      const res = await validateAndTouchSession(tokenAlpha);
      expect(res).toBeNull();
    });

    it("STATUS-02: Reactivated user cannot use old tokens issued prior to deactivation", async () => {
      // 1. User was deactivated (version incremented)
      await setUserAccountStatus(userId, "INACTIVE", "admin-01");

      // 2. User is reactivated
      await setUserAccountStatus(userId, "ACTIVE", "admin-01");

      // 3. Attacker attempts to use old token issued at version 1
      redisStore.set(`session:${tokenAlpha}`, {
        userId,
        sessionId: "sess-old",
        role: "OPERATIONS_MANAGER",
        email: "engineer@txparts.internal",
        status: "ACTIVE",
        createdAt: (now - 60).toString(),
        lastActiveAt: (now - 10).toString(),
        version: "1",
        twoFactorEnabled: "true",
      });

      const res = await validateAndTouchSession(tokenAlpha);
      expect(res).toBeNull();
    });
  });
});
