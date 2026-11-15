import {
  ABSOLUTE_LIFETIME_SECONDS,
  getSessionTokenFromCookies,
  IDLE_TIMEOUT_SECONDS,
  validateAndTouchSession,
} from "@/lib/auth/session-guard";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { and, notInArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { redis } from "@/lib/redis";
import { users, ebayAccounts, warehouseLocations, rmaRecords } from "@/lib/db/schema";
import { hasPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { buildRmaReadScopeFilter } from "@/lib/rbac/scoping";
import { SOD_POLICY_CATALOG } from "@/lib/rbac/sod";
import { TERMINAL_RMA_STATUSES } from "@/lib/rma/states";
import packageMetadata from "../../../../../package.json";

export async function GET(req: NextRequest) {
  try {
    let sessionToken =
      req.headers.get("x-session-token") ||
      (await getSessionTokenFromCookies(req.cookies));

    if (!sessionToken) {
      const cookieStore = await cookies();
      sessionToken = await getSessionTokenFromCookies(cookieStore);
    }

    if (!sessionToken) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    const session = await validateAndTouchSession(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }
    if (!hasPermission(session, PERMISSIONS.USER_VIEW)) {
      return NextResponse.json({ error: "You don't have permission to view application status." }, { status: 403 });
    }

    // Health checks
    let dbStatus: "healthy" | "unhealthy" = "healthy";
    try {
      await db.execute(sql`SELECT 1`);
    } catch {
      dbStatus = "unhealthy";
    }

    let redisStatus: "healthy" | "unhealthy" = "healthy";
    try {
      const pong = await redis.ping();
      if (pong !== "PONG") redisStatus = "unhealthy";
    } catch {
      redisStatus = "unhealthy";
    }

    const canViewOperationalCounts = hasPermission(session, PERMISSIONS.USER_VIEW);

    let counts: {
      usersCount?: number;
      ebayAccountsCount?: number;
      locationsCount?: number;
      activeRmasCount?: number;
    } = {};

    if (canViewOperationalCounts) {
      try {
        const [uCount] = await db.select({ count: sql<number>`count(*)::int` }).from(users);
        const [aCount] = await db.select({ count: sql<number>`count(*)::int` }).from(ebayAccounts);
        const [lCount] = await db.select({ count: sql<number>`count(*)::int` }).from(warehouseLocations);
        const [rCount] = await db
          .select({ count: sql<number>`count(*)::int` })
          .from(rmaRecords)
          .where(
            and(
              notInArray(rmaRecords.status, [...TERMINAL_RMA_STATUSES]),
              buildRmaReadScopeFilter(session, rmaRecords.ebayAccountId)
            )
          );

        counts = {
          usersCount: uCount?.count ?? 0,
          ebayAccountsCount: aCount?.count ?? 0,
          locationsCount: lCount?.count ?? 0,
          activeRmasCount: rCount?.count ?? 0,
        };
      } catch (err) {
        console.warn("Could not query summary counts:", err);
      }
    }

    return NextResponse.json({
      services: {
        database: dbStatus,
        redis: redisStatus,
      },
      system: {
        version: packageMetadata.version,
        environment: process.env.NODE_ENV || "development",
        uptimeSeconds: Math.floor(process.uptime()),
        timestamp: new Date().toISOString(),
        security: {
          idleTimeoutMinutes: IDLE_TIMEOUT_SECONDS / 60,
          absoluteLifetimeHours: ABSOLUTE_LIFETIME_SECONDS / 3600,
        },
        sodPolicies: SOD_POLICY_CATALOG,
      },
      counts,
    });
  } catch (error: unknown) {
    console.error("System settings error:", error);
    return NextResponse.json({ error: "Couldn't load system settings. Try again." }, { status: 500 });
  }
}
