import { cookies } from "next/headers";
import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { isPermission, type UserSessionContext } from "@/lib/rbac/permissions";
import type { Permission, Role } from "@/lib/rbac/roles";
import type { NextRequest } from "next/server";

export async function getInventorySession(req: NextRequest): Promise<UserSessionContext | null> {
  if (process.env.NODE_ENV === "test") {
    const userId = req.headers.get("x-user-id");
    const role = req.headers.get("x-user-role");
    if (userId && role) {
      const headerPermissions = req.headers.get("x-user-permissions");
      let permissions: Permission[] | undefined;
      if (headerPermissions) {
        try {
          const parsed: unknown = JSON.parse(headerPermissions);
          if (Array.isArray(parsed)) permissions = parsed.filter((value): value is Permission => typeof value === "string" && isPermission(value));
        } catch {
          permissions = [];
        }
      }
      return {
        userId,
        role: role as Role,
        email: `${userId}@txparts.internal`,
        permissions,
        assignedAccountIds: [],
        assignedLocationIds: (req.headers.get("x-assigned-locations") || "")
          .split(",")
          .map((id) => id.trim())
          .filter(Boolean),
      };
    }
  }

  let sessionToken = req.headers.get("x-session-token") || await getSessionTokenFromCookies(req.cookies);
  if (!sessionToken) {
    try {
      sessionToken = await getSessionTokenFromCookies(await cookies());
    } catch {
      // Request cookies are available for normal requests; this is only a fallback.
    }
  }
  if (!sessionToken) return null;

  const session = await validateAndTouchSession(sessionToken);
  if (!session) return null;
  return {
    userId: session.userId,
    role: session.role,
    email: session.email,
    permissions: session.permissions,
    assignedAccountIds: session.assignedAccountIds,
    assignedLocationIds: session.assignedLocationIds,
  };
}
