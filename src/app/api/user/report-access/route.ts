import { z } from "zod";
import { and, desc, eq, isNull } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { reportAccessKeys, users } from "@/lib/db/schema";
import { recordAuditLog } from "@/lib/audit/logger";
import { hasPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { listReports } from "@/lib/reports/builder";
import {
  createReportingToken, requireReportingKeyOwner, reportingError, reportingJson,
  ReportingApiError, REPORT_KEY_LIFETIME_DAYS,
} from "@/lib/reporting/access";

export const dynamic = "force-dynamic";

const createBody = z.object({
  name: z.string().trim().min(1).max(80),
  reportIds: z.array(z.string().min(1).max(80)).max(100),
  allowAnalytics: z.boolean(),
}).strict();

function requireMutationHeader(request: NextRequest) {
  // A custom header prevents cross-origin form submissions from changing keys.
  if (request.headers.get("x-requested-with") !== "XMLHttpRequest") {
    throw new ReportingApiError(403, "Invalid request.");
  }
}

export async function GET(request: NextRequest) {
  try {
    const session = await requireReportingKeyOwner(request);
    const keys = await db.select({
      id: reportAccessKeys.id, name: reportAccessKeys.name, tokenHint: reportAccessKeys.tokenHint,
      reportIds: reportAccessKeys.reportIds, allowAnalytics: reportAccessKeys.allowAnalytics,
      createdAt: reportAccessKeys.createdAt, expiresAt: reportAccessKeys.expiresAt,
      lastUsedAt: reportAccessKeys.lastUsedAt,
    }).from(reportAccessKeys).where(and(
      eq(reportAccessKeys.userId, session.userId), isNull(reportAccessKeys.revokedAt)
    )).orderBy(desc(reportAccessKeys.createdAt));
    return reportingJson({
      keys,
      reports: listReports(session).map(({ id, title }) => ({ id, title })),
      analyticsAllowed: hasPermission(session, PERMISSIONS.REPORT_VIEW_ALL),
      lifetimeDays: REPORT_KEY_LIFETIME_DAYS,
    });
  } catch (error) {
    return reportingError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    requireMutationHeader(request);
    const session = await requireReportingKeyOwner(request);
    const parsed = createBody.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new ReportingApiError(400, "Enter a name and select reporting access.");
    const { name, allowAnalytics } = parsed.data;
    const reportIds = [...new Set(parsed.data.reportIds)];
    const available = new Set(listReports(session).map(report => report.id));
    if ((!reportIds.length && !allowAnalytics) || reportIds.some(id => !available.has(id)) ||
        (allowAnalytics && !hasPermission(session, PERMISSIONS.REPORT_VIEW_ALL))) {
      throw new ReportingApiError(403, "Select reports you currently have permission to view.");
    }
    const [owner] = await db.select({ version: users.sessionVersion, status: users.status })
      .from(users).where(eq(users.id, session.userId)).limit(1);
    if (!owner || owner.status !== "ACTIVE") throw new ReportingApiError(401, "Sign in again to continue.");

    const { token, tokenHash, tokenHint } = createReportingToken();
    const expiresAt = new Date(Date.now() + REPORT_KEY_LIFETIME_DAYS * 86_400_000);
    const key = await db.transaction(async tx => {
      const [created] = await tx.insert(reportAccessKeys).values({
        userId: session.userId, name, tokenHash, tokenHint, ownerSessionVersion: owner.version,
        reportIds, allowAnalytics, expiresAt,
      }).returning({ id: reportAccessKeys.id, name: reportAccessKeys.name, expiresAt: reportAccessKeys.expiresAt });
      if (!created) throw new Error("Could not create reporting key.");
      await recordAuditLog({
        actorId: session.userId, actorEmail: session.email, actorRole: session.role,
        action: "REPORT_ACCESS_KEY_CREATED", entityType: "REPORT_ACCESS_KEY", entityId: created.id,
        metadata: { reportIds, allowAnalytics },
      }, tx);
      return created;
    });
    return reportingJson({ key, token }, 201);
  } catch (error) {
    return reportingError(error);
  }
}

export async function DELETE(request: NextRequest) {
  try {
    requireMutationHeader(request);
    const session = await requireReportingKeyOwner(request);
    const id = z.string().uuid().safeParse(request.nextUrl.searchParams.get("id"));
    if (!id.success) throw new ReportingApiError(400, "Choose a valid reporting key.");
    await db.transaction(async tx => {
      const [revoked] = await tx.update(reportAccessKeys).set({ revokedAt: new Date() }).where(and(
        eq(reportAccessKeys.id, id.data), eq(reportAccessKeys.userId, session.userId), isNull(reportAccessKeys.revokedAt)
      )).returning({ id: reportAccessKeys.id });
      if (!revoked) throw new ReportingApiError(404, "Reporting key not found.");
      await recordAuditLog({
        actorId: session.userId, actorEmail: session.email, actorRole: session.role,
        action: "REPORT_ACCESS_KEY_REVOKED", entityType: "REPORT_ACCESS_KEY", entityId: revoked.id,
      }, tx);
    });
    return reportingJson({ success: true });
  } catch (error) {
    return reportingError(error);
  }
}
