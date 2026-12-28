import { createHash, randomBytes } from "node:crypto";
import { and, eq, isNull, lt, or } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { reportAccessKeys } from "@/lib/db/schema";
import { redis } from "@/lib/redis";
import { normalizeUserRoles } from "@/lib/rbac/roles";
import { ForbiddenError, resolvePermissions, type UserSessionContext } from "@/lib/rbac/permissions";
import { getSessionTokenFromCookies, validateAndTouchSession } from "@/lib/auth/session-guard";
import { ReportNotFoundError, ReportValidationError } from "@/lib/reports/builder";
import { AnalyticsValidationError } from "@/lib/reports/analytics";
import { recordAuditLog } from "@/lib/audit/logger";

const TOKEN_PREFIX = "rma_report_";
export const REPORT_KEY_LIFETIME_DAYS = 90;

export class ReportingApiError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
    this.name = "ReportingApiError";
  }
}

export function reportingJson(body: unknown, status = 200, extraHeaders?: Record<string, string>) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store", Vary: "Authorization", ...extraHeaders },
  });
}

export function reportingError(error: unknown) {
  if (error instanceof ReportingApiError) {
    return reportingJson({ error: error.message }, error.status,
      error.status === 429 ? { "Retry-After": "60" } : undefined);
  }
  if (error instanceof ForbiddenError) return reportingJson({ error: error.message }, 403);
  if (error instanceof ReportNotFoundError) return reportingJson({ error: error.message }, 404);
  if (error instanceof ReportValidationError || error instanceof AnalyticsValidationError) {
    return reportingJson({ error: error.message }, 400);
  }
  console.error("[Reporting API]", error instanceof Error ? error.name : "Unknown error");
  return reportingJson({ error: "Could not complete the reporting request." }, 500);
}

export function createReportingToken() {
  const token = TOKEN_PREFIX + randomBytes(32).toString("base64url");
  return { token, tokenHash: hashReportingToken(token), tokenHint: token.slice(-6) };
}

function hashReportingToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

/** Browser session used only for managing the signed-in user's reporting keys. */
export async function requireReportingKeyOwner(request: NextRequest) {
  const token = request.headers.get("x-session-token") || await getSessionTokenFromCookies(request.cookies);
  const session = token ? await validateAndTouchSession(token) : null;
  if (!session) throw new ReportingApiError(401, "Sign in again to continue.");
  return session;
}

/** Reporting tokens are accepted only here and always use the owner's current access. */
export async function requireReportingAccess(request: NextRequest) {
  const authorization = request.headers.get("authorization") ?? "";
  const match = /^Bearer (rma_report_[A-Za-z0-9_-]{43})$/i.exec(authorization);
  const token = match?.[1];
  if (!token) throw new ReportingApiError(401, "A valid reporting bearer token is required.");

  const [key] = await db.select().from(reportAccessKeys)
    .where(eq(reportAccessKeys.tokenHash, hashReportingToken(token))).limit(1);
  if (!key || key.revokedAt || key.expiresAt.getTime() <= Date.now()) {
    throw new ReportingApiError(401, "The reporting token is invalid or expired.");
  }

  // Bound expensive report queries per credential. Fail closed if the limiter is unavailable.
  let requests: number;
  try {
    requests = Number(await redis.eval(
      "local n = redis.call('INCR', KEYS[1]); if n == 1 then redis.call('EXPIRE', KEYS[1], 60) end; return n",
      1, "reporting:rate:" + key.id
    ));
  } catch {
    throw new ReportingApiError(503, "Reporting is temporarily unavailable.");
  }
  if (!Number.isFinite(requests)) throw new ReportingApiError(503, "Reporting is temporarily unavailable.");
  if (requests > 60) throw new ReportingApiError(429, "Reporting request limit exceeded.");

  const owner = await db.query.users.findFirst({
    where: (users, { eq }) => eq(users.id, key.userId),
    with: { ebayAccountAssignments: true, locationAssignments: true, permissionOverrides: true },
  });
  if (!owner || owner.status !== "ACTIVE" || owner.sessionVersion !== key.ownerSessionVersion) {
    throw new ReportingApiError(401, "The reporting token is no longer valid.");
  }
  const roles = normalizeUserRoles(owner.role, owner.roles);
  const role = roles[0];
  if (!role) throw new ReportingApiError(401, "The reporting token is no longer valid.");
  const user: UserSessionContext = {
    userId: owner.id,
    email: owner.email,
    name: owner.name,
    role,
    roles,
    permissions: resolvePermissions(roles, owner.permissionOverrides),
    assignedAccountIds: owner.ebayAccountAssignments.map((row) => row.ebayAccountId),
    assignedLocationIds: owner.locationAssignments.map((row) => row.warehouseLocationId),
  };

  const now = new Date();
  await db.update(reportAccessKeys).set({ lastUsedAt: now }).where(and(
    eq(reportAccessKeys.id, key.id),
    or(isNull(reportAccessKeys.lastUsedAt), lt(reportAccessKeys.lastUsedAt, new Date(now.getTime() - 60_000)))
  ));
  return { key, user };
}

export async function auditReportingRead(
  access: Awaited<ReturnType<typeof requireReportingAccess>>,
  resource: string,
  rowCount?: number
) {
  await recordAuditLog({
    actorId: access.user.userId,
    actorEmail: access.user.email,
    actorRole: access.user.role,
    action: "REPORT_API_READ",
    entityType: "REPORT_ACCESS_KEY",
    entityId: access.key.id,
    metadata: { resource, ...(rowCount === undefined ? {} : { rowCount }) },
  });
}
