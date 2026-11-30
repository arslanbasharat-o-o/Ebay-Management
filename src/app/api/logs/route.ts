import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { desc, ilike, or, and, inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { auditLogs } from "@/lib/db/schema";
import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { hasFullAccessRole, hasPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";

const categoryTypes: Record<string, string[]> = {
  RMA: ["RMA", "RMA_RECORD", "RECEIVING_SESSION", "INSPECTION_SESSION", "DISPOSITION_APPROVAL"],
  INVENTORY: ["INVENTORY", "INVENTORY_ITEM", "INVENTORY_MOVEMENT", "INVENTORY_PRODUCT", "INVENTORY_LISTING", "INBOUND_STOCK_SHIPMENT"],
  PAGE: ["PAGE"],
  SHIPPING: ["SHIPPING", "SHIPMENT_ORDER", "OUTBOUND_SHIPMENT"],
  LOCATION: ["LOCATION", "WAREHOUSE_LOCATION"],
  USER: ["USER", "EBAY_ACCOUNT"],
};

const legacyActions: Record<string, string> = {
  RMA_CREATE: "CREATE_RMA",
  RMA_UPDATED: "UPDATE_RMA",
  PHYSICAL_RECEIVING_CONFIRMED: "RECEIVE_ITEM",
  INSPECTION_SUBMITTED: "COMPLETE_INSPECTION",
  DISPOSITION_APPROVED: "APPROVE_DISPOSITION",
  SHIPMENT_DISPATCHED: "DISPATCH_SHIPMENT",
};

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
    if (!hasPermission(session, PERMISSIONS.AUDIT_LOG_VIEW)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const search = searchParams.get("search")?.trim() || "";
    const category = searchParams.get("category")?.trim() || "";
    const action = searchParams.get("action")?.trim() || "";
    const page = Math.max(1, parseInt(searchParams.get("page") || "1", 10));
    const limit = Math.min(200, Math.max(1, parseInt(searchParams.get("limit") || "50", 10)));
    const offset = (page - 1) * limit;
    const format = searchParams.get("format");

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
      const key = category.toUpperCase();
      conditions.push(inArray(auditLogs.entityType, Object.hasOwn(categoryTypes, key) ? categoryTypes[key]! : [key]));
    }

    if (action && action !== "ALL") {
      const key = action.toUpperCase();
      const legacy = Object.hasOwn(legacyActions, key) ? legacyActions[key] : undefined;
      conditions.push(inArray(auditLogs.action, legacy ? [key, legacy] : [key]));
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
        "Changes",
        "Recorded Data",
        "Metadata",
      ];
      const csvCell = (value: unknown) => `"${String(value ?? "").replace(/"/g, '""')}"`;

      const csvRows = [
        headers.map(csvCell).join(","),
        ...allLogs.map((log) =>
          [
            log.createdAt.toISOString(),
            log.actorEmail,
            log.actorRole,
            log.action,
            log.entityType,
            log.entityId,
            log.requestIp,
            log.userAgent,
            JSON.stringify(log.diff ?? {}),
            JSON.stringify(log.newValues ?? {}),
            JSON.stringify(log.metadata ?? {}),
          ].map(csvCell).join(",")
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

    return NextResponse.json({
      logs,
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

export async function DELETE(req: NextRequest) {
  try {
    const session = await getSession(req);
    if (!session) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }
    if (!hasFullAccessRole(session)) {
      return NextResponse.json({ error: "Only Admins can clear activity logs." }, { status: 403 });
    }

    await db.delete(auditLogs);

    return NextResponse.json({
      success: true,
      message: "Activity logs have been successfully cleared.",
    });
  } catch (error) {
    console.error("[API_LOGS_DELETE] Failed to clear audit logs:", error);
    return NextResponse.json(
      { error: "Failed to clear activity logs." },
      { status: 500 }
    );
  }
}

