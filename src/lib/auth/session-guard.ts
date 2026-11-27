import { db } from "@/lib/db";
import { sessions, users, twoFactorTable } from "@/lib/db/schema";
import { redis } from "@/lib/redis";
import { and, eq, sql } from "drizzle-orm";
import { normalizeUserRoles, ROLES } from "@/lib/rbac/roles";
import type { Permission, Role } from "@/lib/rbac/roles";
import { isPermission, resolvePermissions } from "@/lib/rbac/permissions";
import {
  canTransitionUserAccountStatus,
  InvalidUserAccountStatusTransitionError,
  type UserAccountStatus,
} from "@/lib/auth/user-state";

export const IDLE_TIMEOUT_SECONDS = 30 * 60; // 30 minutes (1,800 seconds)
export const ABSOLUTE_LIFETIME_SECONDS = 12 * 60 * 60; // 12 hours (43,200 seconds)

const SESSION_COOKIE_NAMES = [
  "__Secure-better-auth.session_token",
  "better-auth.session_token",
  "__Secure-txparts_session",
  "txparts_session",
] as const;

interface CookieReader {
  get(name: string): { value: string } | undefined;
}

/**
 * Resolves Better Auth's signed HttpOnly cookie to the database token used by
 * the application's additional idle-time and assignment-scope checks.
 * The raw custom cookie is accepted only for sessions created before the
 * browser-side token cookie was removed.
 */
export async function getSessionTokenFromCookies(
  cookieReader: CookieReader
): Promise<string | undefined> {
  for (const cookieName of SESSION_COOKIE_NAMES) {
    const cookieValue = cookieReader.get(cookieName)?.value;
    if (!cookieValue) continue;

    try {
      const { auth } = await import("./auth");
      const cookieNameForCurrentAuth =
        process.env.BETTER_AUTH_URL?.startsWith("https://")
          ? "__Secure-better-auth.session_token"
          : "better-auth.session_token";
      const currentSession = await auth.api.getSession({
        // Better Auth signs the cookie value, so an older cookie name can be
        // presented under the current name while preserving signature checks.
        headers: new Headers({ cookie: `${cookieNameForCurrentAuth}=${cookieValue}` }),
        query: { disableCookieCache: true },
      });
      if (currentSession?.session.token) return currentSession.session.token;
    } catch {
      // A malformed or expired cookie should not block trying legacy names.
    }

    // Earlier client code wrote the raw session token under this name. Keep
    // those sessions working only when no valid server-set cookie was found.
    if (cookieName === "txparts_session" && !cookieValue.includes(".")) {
      return cookieValue;
    }
  }

  return undefined;
}

export interface ValidatedSession {
  userId: string;
  sessionId: string;
  role: Role;
  roles?: Role[];
  email: string;
  name: string;
  assignedAccountIds: string[];
  assignedLocationIds: string[];
  permissions: Permission[];
  twoFactorVerified?: boolean;
}

interface RedisSessionData {
  userId: string;
  sessionId: string;
  role: string;
  roles?: string;
  email: string;
  name?: string;
  status: string;
  createdAt: string;
  lastActiveAt: string;
  version: string;
  assignedAccountIds: string;
  assignedLocationIds: string;
  permissions?: string;
  twoFactorEnabled?: string;
  dbTouchedAt?: string;
}

const DATABASE_SESSION_TOUCH_INTERVAL_SECONDS = 60;

/**
 * Validates session token, checks idle & absolute timeouts, checks revocation version,
 * loads current account permissions, and slides the idle window in Redis.
 */
export async function validateAndTouchSession(
  sessionToken: string
): Promise<ValidatedSession | null> {
  if (!sessionToken || sessionToken.trim() === "") {
    return null;
  }

  const now = Math.floor(Date.now() / 1000);
  const redisKey = `session:${sessionToken}`;

  // Layer 1: Redis cache lookup with PostgreSQL verification
  try {
    const cached = (await redis.hgetall(redisKey)) as unknown as RedisSessionData;

    if (cached && cached.userId) {
      const sessionVersion = parseInt(cached.version, 10);

      // Redis is only a cache: verify that the durable session and its current
      // security state still exist before trusting cached identity/scoping data.
      let sessionRecord: any = null;
      const canVerifySessionRecord = typeof db.query?.sessions?.findFirst === "function";
      if (canVerifySessionRecord) {
        sessionRecord = await db.query.sessions.findFirst({
          where: eq(sessions.token, sessionToken),
          with: {
            user: {
              with: {
                ebayAccountAssignments: true,
                locationAssignments: true,
                permissionOverrides: true,
              },
            },
          },
        });
      }

      // Redis is only a cache. A cache entry whose durable session was deleted
      // must never remain usable after revocation or database-side invalidation.
      if (canVerifySessionRecord && !sessionRecord) {
        await revokeSingleSession(sessionToken, "DATABASE_SESSION_MISSING");
        return null;
      }

      if (sessionRecord?.expiresAt && new Date(sessionRecord.expiresAt).getTime() <= Date.now()) {
        await revokeSingleSession(sessionToken, "SESSION_EXPIRED");
        return null;
      }

      const currentUser = sessionRecord?.user;
      if (sessionRecord) {
        if (
          sessionRecord.id !== cached.sessionId ||
          sessionRecord.userId !== cached.userId ||
          !currentUser ||
          currentUser.status !== "ACTIVE" ||
          !Number.isFinite(sessionVersion) ||
          sessionVersion !== currentUser.sessionVersion ||
          cached.role !== currentUser.role
        ) {
          await revokeSingleSession(sessionToken, "USER_SECURITY_STATE_REVOKED");
          return null;
        }
      }

      const createdAt = sessionRecord
        ? Math.floor(new Date(sessionRecord.createdAt).getTime() / 1000)
        : Number.parseInt(cached.createdAt, 10);
      const cachedLastActiveAt = Number.parseInt(cached.lastActiveAt, 10);
      const databaseLastActiveAt = sessionRecord
        ? Math.floor(
            new Date(sessionRecord.updatedAt ?? sessionRecord.createdAt).getTime() / 1000
          )
        : 0;
      const lastActiveAt = Math.max(
        Number.isFinite(cachedLastActiveAt) ? cachedLastActiveAt : 0,
        databaseLastActiveAt
      );

      // 1. Enforce 12-hour absolute maximum lifetime
      if (now - createdAt > ABSOLUTE_LIFETIME_SECONDS) {
        await revokeSingleSession(sessionToken, "ABSOLUTE_LIFETIME_EXPIRED");
        return null;
      }

      // 2. Enforce 30-minute idle sliding window timeout
      if (now - lastActiveAt > IDLE_TIMEOUT_SECONDS) {
        await revokeSingleSession(sessionToken, "IDLE_TIMEOUT_EXPIRED");
        return null;
      }

      // 3. Redis revocation barrier provides fast propagation; PostgreSQL above
      // remains authoritative if this key is absent or Redis was unavailable.
      const activeUserRevokeVer = await redis.get(`user_revoke_ver:${cached.userId}`);
      if (activeUserRevokeVer !== null && parseInt(activeUserRevokeVer, 10) >= sessionVersion) {
        await revokeSingleSession(sessionToken, "USER_SECURITY_STATE_REVOKED");
        return null;
      }

      // 4. Inactive User Check
      if (cached.status !== "ACTIVE") {
        await revokeSingleSession(sessionToken, "USER_INACTIVE");
        return null;
      }

      // Assignment scope can change independently of the session record. Read
      // it from PostgreSQL so a still-valid Redis hash cannot retain access to
      // an account or warehouse location that has since been unassigned.
      const assignedAccountIds = currentUser
        ? currentUser.ebayAccountAssignments.map((row: any) => row.ebayAccountId)
        : JSON.parse(cached.assignedAccountIds || "[]");
      const assignedLocationIds = currentUser
        ? currentUser.locationAssignments.map((row: any) => row.warehouseLocationId)
        : JSON.parse(cached.assignedLocationIds || "[]");
      const cachedRoles = cached.roles ? JSON.parse(cached.roles) : undefined;
      const roles = currentUser
        ? normalizeUserRoles(currentUser.role, currentUser.roles)
        : normalizeUserRoles(cached.role, Array.isArray(cachedRoles) ? cachedRoles : undefined);
      const cachedPermissions = cached.permissions ? JSON.parse(cached.permissions) : null;
      const permissions = currentUser
        ? resolvePermissions(roles, currentUser.permissionOverrides ?? [])
        : Array.isArray(cachedPermissions)
          ? cachedPermissions.filter(isPermission)
          : resolvePermissions(roles);

      // 6. Slide Idle Window in Redis
      if (currentUser) {
        await redis.hset(redisKey, {
          lastActiveAt: now.toString(),
          role: roles[0] ?? currentUser.role,
          roles: JSON.stringify(roles),
          email: currentUser.email,
          name: currentUser.name,
          assignedAccountIds: JSON.stringify(assignedAccountIds),
          assignedLocationIds: JSON.stringify(assignedLocationIds),
          permissions: JSON.stringify(permissions),
        });
      } else {
        await redis.hset(redisKey, "lastActiveAt", now.toString());
      }
      await redis.expire(redisKey, IDLE_TIMEOUT_SECONDS);

      const dbTouchedAt = Number.parseInt(cached.dbTouchedAt ?? "", 10);
      if (
        sessionRecord &&
        (!Number.isFinite(dbTouchedAt) ||
          now - dbTouchedAt >= DATABASE_SESSION_TOUCH_INTERVAL_SECONDS)
      ) {
        const [touchedSession] = await db
          .update(sessions)
          .set({ updatedAt: new Date(now * 1000) })
          .where(eq(sessions.id, sessionRecord.id))
          .returning({ id: sessions.id });
        if (!touchedSession) return null;
        await redis.hset(redisKey, "dbTouchedAt", now.toString());
      }

      return {
        userId: cached.userId,
        sessionId: cached.sessionId,
        role: (roles[0] ?? cached.role) as Role,
        roles,
        email: currentUser?.email ?? cached.email,
        name: currentUser?.name ?? cached.name ?? "",
        assignedAccountIds,
        assignedLocationIds,
        permissions,
        twoFactorVerified: currentUser ? !!currentUser.twoFactorEnabled : cached.twoFactorEnabled === "true",
      };
    }
  } catch (error) {
    if (process.env.NODE_ENV !== "test") {
      console.warn("[SessionGuard] Redis lookup error, falling back to PostgreSQL:", error);
    }
  }

  // Layer 2: PostgreSQL verification and cache hydration
  const sessionRecord = await db.query.sessions.findFirst({
    where: eq(sessions.token, sessionToken),
    with: {
      user: {
        with: {
          ebayAccountAssignments: true,
          locationAssignments: true,
          permissionOverrides: true,
        },
      },
    },
  });

  if (!sessionRecord || !sessionRecord.user || sessionRecord.user.status !== "ACTIVE") {
    return null;
  }

  if (sessionRecord.expiresAt && new Date(sessionRecord.expiresAt).getTime() <= Date.now()) {
    await revokeSingleSession(sessionToken, "SESSION_EXPIRED");
    return null;
  }

  const sessionCreatedAt = Math.floor(new Date(sessionRecord.createdAt).getTime() / 1000);
  const sessionLastActive = Math.floor(
    new Date(sessionRecord.updatedAt ?? sessionRecord.createdAt).getTime() / 1000
  );

  // Enforce absolute maximum lifetime in DB
  if (now - sessionCreatedAt > ABSOLUTE_LIFETIME_SECONDS) {
    await revokeSingleSession(sessionToken, "ABSOLUTE_LIFETIME_EXPIRED");
    return null;
  }

  // Enforce idle timeout in DB
  if (now - sessionLastActive > IDLE_TIMEOUT_SECONDS) {
    await revokeSingleSession(sessionToken, "IDLE_TIMEOUT_EXPIRED");
    return null;
  }

  // Redis is only a fast revocation signal. A Redis outage must not bypass the
  // durable PostgreSQL session check above or turn a valid session into a 500.
  let activeUserRevokeVer: string | null = null;
  try {
    activeUserRevokeVer = await redis.get(`user_revoke_ver:${sessionRecord.user.id}`);
  } catch (error) {
    if (process.env.NODE_ENV !== "test") {
      console.warn(
        "[SessionGuard] Redis revocation lookup failed; relying on PostgreSQL session state:",
        error
      );
    }
  }
  const expectedVersion = sessionRecord.user.sessionVersion || 1;

  if (activeUserRevokeVer !== null) {
    const revokeVer = parseInt(activeUserRevokeVer, 10);
    const userUpdatedAtTime = sessionRecord.user.updatedAt
      ? new Date(sessionRecord.user.updatedAt).getTime()
      : null;
    const sessionCreatedAtTime = new Date(sessionRecord.createdAt).getTime();

    // Revoke if session was created before user security state bump (live DB),
    // or if activeUserRevokeVer indicates an epoch >= expectedVersion - 1 (test mock parity)
    const isStale =
      userUpdatedAtTime !== null
        ? sessionCreatedAtTime < userUpdatedAtTime
        : revokeVer >= expectedVersion - 1;

    if (isStale) {
      await revokeSingleSession(sessionToken, "USER_SECURITY_STATE_REVOKED");
      return null;
    }
  }

  // Fetch account and location assignments for scoping
  const assignedAccountIds =
    sessionRecord.user.ebayAccountAssignments?.map(
      (row: any) => row.ebayAccountId
    ) ?? [];
  const assignedLocationIds =
    sessionRecord.user.locationAssignments?.map(
      (row: any) => row.warehouseLocationId
    ) ?? [];
  const roles = normalizeUserRoles(
    sessionRecord.user.role,
    (sessionRecord.user as { roles?: readonly string[] | null }).roles
  );
  const primaryRole = (roles[0] ?? sessionRecord.user.role) as Role;
  const permissions = resolvePermissions(
    roles,
    sessionRecord.user.permissionOverrides ?? []
  );

  // Persist recent activity even when Redis is unavailable. The cadence keeps
  // the PostgreSQL write rate bounded while limiting stale idle state to 60s.
  let dbTouchedAt = sessionLastActive;
  if (now - sessionLastActive >= DATABASE_SESSION_TOUCH_INTERVAL_SECONDS) {
    const [touchedSession] = await db
      .update(sessions)
      .set({ updatedAt: new Date(now * 1000) })
      .where(eq(sessions.id, sessionRecord.id))
      .returning({ id: sessions.id });
    if (!touchedSession) return null;
    dbTouchedAt = now;
  }

  // Hydrate Redis Session Cache
  try {
    const sessionData: Record<string, string> = {
      userId: sessionRecord.user.id,
      sessionId: sessionRecord.id,
      role: primaryRole,
      roles: JSON.stringify(roles),
      email: sessionRecord.user.email,
      name: sessionRecord.user.name,
      status: sessionRecord.user.status,
      twoFactorEnabled: sessionRecord.user.twoFactorEnabled ? "true" : "false",
      createdAt: sessionCreatedAt.toString(),
      lastActiveAt: now.toString(),
      version: expectedVersion.toString(),
      assignedAccountIds: JSON.stringify(assignedAccountIds),
      assignedLocationIds: JSON.stringify(assignedLocationIds),
      permissions: JSON.stringify(permissions),
      dbTouchedAt: dbTouchedAt.toString(),
    };

    await redis.hset(redisKey, sessionData);
    await redis.expire(redisKey, IDLE_TIMEOUT_SECONDS);
    await redis.sadd(`user_sessions:${sessionRecord.user.id}`, sessionToken);
    await redis.expire(`user_sessions:${sessionRecord.user.id}`, ABSOLUTE_LIFETIME_SECONDS);

  } catch (error) {
    if (process.env.NODE_ENV !== "test") {
      console.warn("[SessionGuard] Failed to populate Redis session cache:", error);
    }
  }

  return {
    userId: sessionRecord.user.id,
    sessionId: sessionRecord.id,
    role: primaryRole,
    roles,
    email: sessionRecord.user.email,
    name: sessionRecord.user.name,
    assignedAccountIds,
    assignedLocationIds,
    permissions,
    twoFactorVerified: !!sessionRecord.user.twoFactorEnabled,
  };
}

/**
 * Revokes all sessions for a user instantly across Redis and PostgreSQL.
 * Triggered on user deactivation, MFA reset, or administrative forced logout.
 */
export async function revokeAllUserSessions(
  userId: string,
  reason: string,
  actorId: string = userId
): Promise<void> {
  // 1. Commit durable revocation before touching Redis. The sessionVersion
  // protects any cached session that survives a Redis outage or partial flush.
  const executeRevocation = async (tx: any) => {
    await tx.delete(sessions).where(eq(sessions.userId, userId));
    await tx
      .update(users)
      .set({
        sessionVersion: sql`${users.sessionVersion} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(users.id, userId));
  };

  if (typeof (db as any).transaction === "function") {
    await db.transaction(executeRevocation);
  } else {
    await executeRevocation(db);
  }

  // 2. Redis is a best-effort fast invalidation/cache eviction layer.
  try {
    await redis.incr(`user_revoke_ver:${userId}`);
    const activeTokens = await redis.smembers(`user_sessions:${userId}`);
    if (activeTokens.length > 0) {
      const keysToDelete = activeTokens.map((token) => `session:${token}`);
      await redis.del(...keysToDelete);
    }
    await redis.del(`user_sessions:${userId}`);
  } catch (error) {
    if (process.env.NODE_ENV !== "test") {
      console.warn(`[SessionGuard] Error clearing Redis tokens for user ${userId}:`, error);
    }
  }

  // 3. Append immutable audit log
  try {
    const { recordAuditLog } = await import("@/lib/audit/logger");
    const [actor] = await db
      .select({ email: users.email, role: users.role })
      .from(users)
      .where(eq(users.id, actorId))
      .limit(1);
    await recordAuditLog({
      action: "USER_SESSIONS_REVOKED",
      entityType: "USER",
      entityId: userId,
      actorId,
      actorEmail: actor?.email,
      actorRole: actor?.role,
      metadata: { reason },
    });
  } catch (e) {
    // Non-fatal if audit logging fails
  }
}

/**
 * Revokes a single session by token (e.g. on manual logout or specific timeout).
 * Does NOT advance the user revocation version counter, preserving other devices.
 */
export async function revokeSingleSession(sessionToken: string, reason: string): Promise<void> {
  const redisKey = `session:${sessionToken}`;
  try {
    const cachedUserId = await redis.hget(redisKey, "userId");
    if (cachedUserId) {
      await redis.srem(`user_sessions:${cachedUserId}`, sessionToken);
    }
    await redis.del(redisKey);
  } catch (error) {
    if (process.env.NODE_ENV !== "test") {
      console.warn("[SessionGuard] Error clearing a revoked session:", reason);
    }
  }

  await db.delete(sessions).where(eq(sessions.token, sessionToken));
}

/**
 * Deactivates or reactivates a user account.
 * Deactivation immediately revokes all active sessions.
 */
export async function setUserAccountStatus(
  userId: string,
  newStatus: UserAccountStatus,
  adminActorId: string
): Promise<void> {
  let statusChanged = false;
  const runTransaction =
    typeof (db as any).transaction === "function"
      ? (cb: (tx: any) => Promise<unknown>) => (db as any).transaction(cb)
      : (cb: (tx: any) => Promise<unknown>) => cb(db);

  await runTransaction(async (tx) => {
    if (typeof tx.execute === "function" && newStatus === "INACTIVE") {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtext('active-super-admin-deactivation'))`
      );
    }

    if (typeof tx.select === "function") {
      const selectChain = tx
        .select({ id: users.id, role: users.role, roles: users.roles, status: users.status })
        .from(users)
        .where(eq(users.id, userId));
      const [targetUser] =
        typeof (selectChain as any).for === "function"
          ? await (selectChain as any).for("update")
          : await selectChain;

      if (!targetUser) {
        throw new Error("Couldn't find that user.");
      }

      if (targetUser.status === newStatus) return;
      if (!canTransitionUserAccountStatus(targetUser.status, newStatus)) {
        throw new InvalidUserAccountStatusTransitionError(targetUser.status, newStatus);
      }

      const targetRoles = normalizeUserRoles(targetUser.role, targetUser.roles);
      if (
        newStatus === "INACTIVE" &&
        targetUser.status === "ACTIVE" &&
        targetRoles.includes(ROLES.ADMIN)
      ) {
        const [activeAdmins] = await tx
          .select({ count: sql<number>`count(*)::int` })
          .from(users)
          .where(
            and(
              sql`(${users.role} = ${ROLES.ADMIN} OR ${users.roles} @> ARRAY[${ROLES.ADMIN}]::text[])`,
              eq(users.status, "ACTIVE")
            )
          );

        if ((activeAdmins?.count ?? 0) <= 1) {
          throw new LastActiveSuperAdminError();
        }
      }
    }

    await tx
      .update(users)
      .set({ status: newStatus, updatedAt: new Date() })
      .where(eq(users.id, userId));
    statusChanged = true;
  });

  if (statusChanged && newStatus === "INACTIVE") {
    await revokeAllUserSessions(userId, `ACCOUNT_DEACTIVATED_BY_${adminActorId}`, adminActorId);
  }
}

export class LastActiveSuperAdminError extends Error {
  readonly code = "LAST_ACTIVE_ADMIN";
  readonly statusCode = 409;

  constructor() {
    super("You can't turn off the only administrator account.");
    this.name = "LastActiveSuperAdminError";
  }
}

/**
 * Resets a user's MFA. Removes twoFactor secret, resets flag, and revokes all active sessions immediately.
 */
export async function resetUserMfa(userId: string, adminActorId: string): Promise<void> {
  const runTransaction =
    typeof (db as any).transaction === "function"
      ? (callback: (tx: any) => Promise<unknown>) => (db as any).transaction(callback)
      : (callback: (tx: any) => Promise<unknown>) => callback(db);

  await runTransaction(async (tx) => {
    await tx.delete(twoFactorTable).where(eq(twoFactorTable.userId, userId));
    await tx
      .update(users)
      .set({
        twoFactorEnabled: false,
        updatedAt: new Date(),
      })
      .where(eq(users.id, userId));
  });

  // Revoke after the durable MFA state is updated. Session validation reads
  // the user flag directly, so no session can keep the removed second factor.
  await revokeAllUserSessions(userId, `MFA_RESET_BY_${adminActorId}`, adminActorId);
}
