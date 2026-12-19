import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { getSessionTokenFromCookies, validateAndTouchSession } from "@/lib/auth/session-guard";
import { getPendingActionCounts } from "@/lib/workflow/pending";
import { getCriticalAlerts, getUserNotifications } from "@/lib/notifications/service";

async function resolveSession(req: NextRequest) {
  let sessionToken =
    req.headers.get("x-session-token") ||
    await getSessionTokenFromCookies(req.cookies);
  if (!sessionToken) {
    try {
      sessionToken = await getSessionTokenFromCookies(await cookies());
    } catch {
      // Request cookies only fallback
    }
  }
  if (!sessionToken) return null;
  return validateAndTouchSession(sessionToken);
}

export async function GET(req: NextRequest) {
  try {
    const session = await resolveSession(req);
    if (!session) return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    const [counts, notifications, criticalAlerts] = await Promise.all([
      getPendingActionCounts(session),
      getUserNotifications(session, { unreadOnly: true, limit: 1 }),
      getCriticalAlerts(session, 10),
    ]);
    return NextResponse.json(
      { counts, unreadCount: notifications.unreadCount, criticalAlerts },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (error) {
    console.error("[GET /api/sidebar/alerts] Error:", error);
    return NextResponse.json({ error: "Couldn't load pending actions." }, { status: 503 });
  }
}
