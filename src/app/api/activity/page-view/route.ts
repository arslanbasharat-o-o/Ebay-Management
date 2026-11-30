import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionTokenFromCookies, validateAndTouchSession } from "@/lib/auth/session-guard";
import { recordAuditLog } from "@/lib/audit/logger";

const pageViewSchema = z.object({
  path: z.string().min(1).max(500).regex(/^\/(?!\/)[^?#]*$/),
});

const routeEvents: Record<string, { action: string; entityType: string }> = {
  rma: { action: "RMA_PAGE_VIEWED", entityType: "RMA_RECORD" },
  shipping: { action: "SHIPMENT_PAGE_VIEWED", entityType: "SHIPMENT_ORDER" },
  disposition: { action: "PROCESSING_PAGE_VIEWED", entityType: "RMA_RECORD" },
  inspection: { action: "INSPECTION_PAGE_VIEWED", entityType: "RMA_RECORD" },
  receiving: { action: "RECEIVING_PAGE_VIEWED", entityType: "RMA_RECORD" },
  inventory: { action: "INVENTORY_PAGE_VIEWED", entityType: "INVENTORY" },
};

export async function POST(request: NextRequest) {
  try {
    const parsed = pageViewSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Invalid page path." }, { status: 400 });

    const sessionToken = request.headers.get("x-session-token") ||
      await getSessionTokenFromCookies(request.cookies);
    if (!sessionToken) return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    const session = await validateAndTouchSession(sessionToken);
    if (!session) return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });

    const path = parsed.data.path;
    const [section, routeId] = path.split("/").filter(Boolean);
    const mapped = section ? routeEvents[section] : undefined;
    const isRecordRoute = Boolean(mapped && routeId && /^[0-9a-f-]{36}$/i.test(routeId));
    const event = mapped;
    await recordAuditLog({
      actorId: session.userId,
      actorEmail: session.email,
      actorRole: session.role,
      action: event?.action ?? "PAGE_VIEWED",
      entityType: event?.entityType ?? "PAGE",
      entityId: isRecordRoute ? routeId! : path,
      metadata: { path, section: section ?? "home" },
    });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("[POST /api/activity/page-view]", error instanceof Error ? error.name : "Unknown error");
    return NextResponse.json({ error: "Couldn't record this page view." }, { status: 500 });
  }
}
