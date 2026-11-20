import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { eq, desc } from "drizzle-orm";
import { db } from "@/lib/db";
import { rmaRecords, rmaTrackingEvents } from "@/lib/db/schema";
import { getSessionTokenFromCookies, validateAndTouchSession } from "@/lib/auth/session-guard";
import { assertPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { refreshRmaTracking } from "@/lib/tracking/carrier-tracker";
import { assertRmaReadAccess } from "@/lib/rbac/scoping";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const cookieStore = await cookies();
    const sessionToken =
      request.headers.get("x-session-token") ||
      (await getSessionTokenFromCookies(cookieStore));

    if (!sessionToken) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    const session = await validateAndTouchSession(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    assertPermission(session, PERMISSIONS.RMA_VIEW);

    let manualStatus: "DELIVERED" | undefined = undefined;
    try {
      const body = await request.json().catch(() => null);
      if (body?.action === "MARK_DELIVERED") {
        assertPermission(session, PERMISSIONS.RECEIVING_CONFIRM);
        manualStatus = "DELIVERED";
      }
    } catch {
      // Optional body
    }

    const rma = await db.query.rmaRecords.findFirst({
      where: eq(rmaRecords.id, id),
    });

    if (!rma) {
      return NextResponse.json({ error: "Return not found." }, { status: 404 });
    }

    assertRmaReadAccess(session, rma.ebayAccountId);

    if (!rma.trackingNumber?.trim()) {
      return NextResponse.json({ error: "No tracking number is assigned to this return." }, { status: 400 });
    }

    await refreshRmaTracking(rma.id, session.userId, manualStatus);

    const updatedRma = await db.query.rmaRecords.findFirst({
      where: eq(rmaRecords.id, id),
    });

    const events = await db
      .select()
      .from(rmaTrackingEvents)
      .where(eq(rmaTrackingEvents.rmaId, id))
      .orderBy(desc(rmaTrackingEvents.eventAt), desc(rmaTrackingEvents.receivedAt))
      .limit(20);

    return NextResponse.json({
      success: true,
      data: {
        carrier: updatedRma?.carrier,
        trackingNumber: updatedRma?.trackingNumber,
        trackingStatus: updatedRma?.trackingStatus,
        trackingStatusDetail: updatedRma?.trackingStatusDetail,
        trackingEventAt: updatedRma?.trackingEventAt,
        trackingUpdatedAt: updatedRma?.trackingUpdatedAt,
        trackingRegisteredAt: updatedRma?.trackingRegisteredAt,
        trackingRegistrationError: updatedRma?.trackingRegistrationError,
        trackingEvents: events,
      },
    });
  } catch (error) {
    console.error("[POST /api/rma/[id]/track] Error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to refresh carrier tracking." },
      { status: 500 }
    );
  }
}
