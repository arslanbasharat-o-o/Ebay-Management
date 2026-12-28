import { createHash, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { redis } from "@/lib/redis";
import { normalizeUserRoles } from "@/lib/rbac/roles";
import { resolvePermissions, type UserSessionContext } from "@/lib/rbac/permissions";
import { ReportingApiError } from "./access";

const hash = (value: string) => createHash("sha256").update(value).digest();

/** Action credentials are separate from read-only reporting keys. */
export async function requireAgentActionAccess(request: NextRequest) {
  const token = process.env.EBAY_AGENT_ACTION_TOKEN;
  const userId = process.env.EBAY_AGENT_ACTION_USER_ID;
  const secret = process.env.EBAY_AGENT_CONFIRMATION_SECRET;
  if (!token || token.length < 32 || !secret || secret.length < 32 || !userId ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)) {
    throw new ReportingApiError(503, "Agent actions are not configured.");
  }
  const supplied = /^Bearer ([^\s]+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!supplied || !timingSafeEqual(hash(supplied), hash(token))) {
    throw new ReportingApiError(401, "A valid action bearer token is required.");
  }
  let count: number;
  try {
    count = Number(await redis.eval(
      "local n = redis.call('INCR', KEYS[1]); if n == 1 then redis.call('EXPIRE', KEYS[1], 60) end; return n",
      1, "agent-actions:rate:" + userId
    ));
  } catch {
    throw new ReportingApiError(503, "Agent actions are temporarily unavailable.");
  }
  if (!Number.isFinite(count)) throw new ReportingApiError(503, "Agent actions are temporarily unavailable.");
  if (count > 30) throw new ReportingApiError(429, "Agent action request limit exceeded.");
  const owner = await db.query.users.findFirst({
    where: (users, { eq }) => eq(users.id, userId),
    with: { ebayAccountAssignments: true, locationAssignments: true, permissionOverrides: true },
  });
  const roles = owner ? normalizeUserRoles(owner.role, owner.roles) : [];
  if (!owner || owner.status !== "ACTIVE" || !roles[0]) {
    throw new ReportingApiError(403, "The action account is unavailable.");
  }
  const user: UserSessionContext = {
    userId: owner.id, email: owner.email, name: owner.name, role: roles[0], roles,
    permissions: resolvePermissions(roles, owner.permissionOverrides),
    assignedAccountIds: owner.ebayAccountAssignments.map(row => row.ebayAccountId),
    assignedLocationIds: owner.locationAssignments.map(row => row.warehouseLocationId),
  };
  return { user, secret };
}
