import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { desc, ilike, or, and, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { auditLogs } from "@/lib/db/schema";
import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";

async function getSession(req: NextRequest) {
  let sessionToken =
    req.headers.get("x-session-token") ||
    await getSessionTokenFromCookies(req.cookies);

  if (!sessionToken) {
    try {
      const cookieStore = await cookies();
      sessionToken = await getSessionTokenFromCookies(cookieStore);
    } catch {
      // Test environment
    }
  }

  if (!sessionToken) return null;
  const validated = await validateAndTouchSession(sessionToken);
  return validated;
}

export async function GET(req: NextRequest) {
  try {
    const session = await getSession(req);
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const search = searchParams.get("search")?.trim() || "";
    const category = searchParams.get("category")?.trim() || "";
    const action = searchParams.get("action")?.trim() || "";
    const page = Math.max(1, parseInt(searchParams.get("page") || "1", 10));
    const limit = Math.min(200, Math.max(1, parseInt(searchParams.get("limit") || "50", 10)));
    const offset = (page - 1) * limit;
    const format = searchParams.get("format");

    const fallbackIp =
      req.headers.get("x-real-ip") ||
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      "127.0.0.1";

    const conditions = [];

    if (search) {
      const searchPattern = `%${search}%`;
      conditions.push(
        or(
          ilike(auditLogs.actorEmail, searchPattern),
          ilike(auditLogs.action, searchPattern),
          ilike(auditLogs.entityId, searchPattern),
          ilike(auditLogs.entityType, searchPattern),
          ilike(auditLogs.requestIp, searchPattern)
        )
      );
    }

    if (category && category !== "ALL") {
      conditions.push(eq(auditLogs.entityType, category.toUpperCase()));
    }

    if (action && action !== "ALL") {
      conditions.push(eq(auditLogs.action, action.toUpperCase()));
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    // Handle CSV Export
    if (format === "csv") {
      const allLogs = await db
        .select()
        .from(auditLogs)
        .where(whereClause)
        .orderBy(desc(auditLogs.createdAt))
        .limit(2000);

      const headers = [
        "Timestamp",
        "Actor Email",
        "Role",
        "Action",
        "Entity Type",
        "Entity ID",
        "IP Address",
        "User Agent",
      ];

      const csvRows = [
        headers.join(","),
        ...allLogs.map((log) =>
          [
            `"${log.createdAt.toISOString()}"`,
            `"${(log.actorEmail || "").replace(/"/g, '""')}"`,
            `"${log.actorRole || ""}"`,
            `"${log.action || ""}"`,
            `"${log.entityType || ""}"`,
            `"${log.entityId || ""}"`,
            `"${log.requestIp || ""}"`,
            `"${(log.userAgent || "").replace(/"/g, '""')}"`,
          ].join(",")
        ),
      ];

      return new NextResponse(csvRows.join("\n"), {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="activity-logs-${Date.now()}.csv"`,
        },
      });
    }

    // Query Paginated Logs
    const [logs, countResult] = await Promise.all([
      db
        .select()
        .from(auditLogs)
        .where(whereClause)
        .orderBy(desc(auditLogs.createdAt))
        .limit(limit)
        .offset(offset),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(auditLogs)
        .where(whereClause),
    ]);

    const total = countResult[0]?.count ?? 0;
    const totalPages = Math.ceil(total / limit);

    const sanitizedLogs = logs.map((log) => ({
      ...log,
      requestIp: !log.requestIp || log.requestIp === "unknown" ? fallbackIp : log.requestIp,
    }));

    return NextResponse.json({
      logs: sanitizedLogs,
      total,
      page,
      limit,
      totalPages,
    });
  } catch (error) {
    console.error("[API_LOGS_GET] Failed to fetch audit logs:", error);
    return NextResponse.json(
      { error: "Internal server error fetching logs" },
      { status: 500 }
    );
  }
}
