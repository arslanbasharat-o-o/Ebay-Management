import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { getSessionTokenFromCookies, validateAndTouchSession } from "@/lib/auth/session-guard";
import type { UserSessionContext } from "@/lib/rbac/permissions";
import type { Role } from "@/lib/rbac/roles";

export async function getNotificationSession(req: NextRequest): Promise<UserSessionContext | null> {
  const testUserId = req.headers.get("x-user-id");
  const testUserRole = req.headers.get("x-user-role");
  if (process.env.NODE_ENV === "test" && testUserId && testUserRole) {
    const rawAccounts = req.headers.get("x-assigned-accounts");
    return {
      userId: testUserId,
      role: testUserRole as Role,
      email: `${testUserId}@txparts.internal`,
      assignedAccountIds: rawAccounts ? rawAccounts.split(",").map((value) => value.trim()).filter(Boolean) : [],
      assignedLocationIds: [],
    };
  }

  let sessionToken = req.headers.get("x-session-token") || await getSessionTokenFromCookies(req.cookies);
  if (!sessionToken) {
    try {
      sessionToken = await getSessionTokenFromCookies(await cookies());
    } catch {
      // The request cookie reader is unavailable outside an active request.
    }
  }
  if (!sessionToken) return null;

  const validated = await validateAndTouchSession(sessionToken);
  if (!validated) return null;
  return {
    userId: validated.userId,
    role: validated.role,
    roles: validated.roles,
    email: validated.email,
    assignedAccountIds: validated.assignedAccountIds,
    assignedLocationIds: validated.assignedLocationIds,
    permissions: validated.permissions,
  };
}
