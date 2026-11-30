import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { eq, desc } from "drizzle-orm";
import { db } from "@/lib/db";
import { rmaRecords, rmaTrackingEvents } from "@/lib/db/schema";
import { getSessionTokenFromCookies, validateAndTouchSession } from "@/lib/auth/session-guard";
import { assertPermission, ForbiddenError } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { refreshRmaTracking, TrackingError } from "@/lib/tracking/carrier-tracker";
import { assertRmaReadAccess } from "@/lib/rbac/scoping";
import { z } from "zod";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    if (!z.string().uuid().safeParse(id).success) {
      return NextResponse.json({ error: "Invalid return ID." }, { status: 400 });
    }
    const sessionToken = request.headers.get("x-session-token") ||
      await getSessionTokenFromCookies(request.cookies) ||
      await getSessionTokenFromCookies(await cookies());
    if (!sessionToken) return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });

    const session = await validateAndTouchSession(sessionToken);
    if (!session) return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    assertPermission(session, PERMISSIONS.RMA_VIEW);

    const rma = await db.query.rmaRecords.findFirst({ where: eq(rmaRecords.id, id) });
    if (!rma) return NextResponse.json({ error: "Return not found." }, { status: 404 });
    assertRmaReadAccess(session, rma.ebayAccountId);

    const trackingEvents = await db
      .select()
      .from(rmaTrackingEvents)
      .where(eq(rmaTrackingEvents.rmaId, id))
      .orderBy(desc(rmaTrackingEvents.eventAt), desc(rmaTrackingEvents.receivedAt))
      .limit(20);

    return NextResponse.json({
      success: true,
      data: {
        carrier: rma.carrier,
        trackingNumber: rma.trackingNumber,
        trackingStatus: rma.trackingStatus,
        trackingStatusDetail: rma.trackingStatusDetail,
        trackingEventAt: rma.trackingEventAt,
        trackingUpdatedAt: rma.trackingUpdatedAt,
        trackingRegisteredAt: rma.trackingRegisteredAt,
        trackingRegistrationError: rma.trackingRegistrationError,
        trackingEvents,
      },
    });
  } catch (error) {
    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error("[GET /api/rma/[id]/track]", error instanceof Error ? error.name : "Unknown error");
    return NextResponse.json({ error: "Failed to load carrier tracking." }, { status: 500 });
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    if (!z.string().uuid().safeParse(id).success) {
      return NextResponse.json({ error: "Invalid return ID." }, { status: 400 });
    }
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

    const result = await refreshRmaTracking(rma.id, session.userId);
    if (!result.success) return NextResponse.json({ error: result.error }, { status: 400 });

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
    if (error instanceof ForbiddenError || error instanceof TrackingError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error("[POST /api/rma/[id]/track]", error instanceof Error ? error.name : "Unknown error");
    return NextResponse.json(
      { error: "Failed to refresh carrier tracking. Try again." },
      { status: 500 }
    );
  }
}
