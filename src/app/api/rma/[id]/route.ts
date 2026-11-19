/**
 * Single RMA Detail & Update API Route
 * GET /api/rma/[id]
 * PATCH /api/rma/[id]
 */

import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { assertAccountAccess, assertEbayAccountAccess, assertRmaReadAccess } from "@/lib/rbac/scoping";
import { assertPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { db } from "@/lib/db";
import { rmaRecords, attachments } from "@/lib/db/schema";
import { generatePresignedViewUrl, resolveBucketName } from "@/lib/storage/s3";
import { recordAuditLog } from "@/lib/audit/logger";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { registerRmaTracking } from "@/lib/tracking/17track";

const updateRmaSchema = z.object({
  carrier: z.enum(["USPS", "UPS", "FEDEX", "DHL", "OTHER"]).optional().nullable(),
  trackingNumber: z.string().trim().max(100).optional().nullable(),
  priority: z.enum(["LOW", "NORMAL", "HIGH", "URGENT"]).optional(),
  buyerName: z.string().max(100).optional().nullable(),
  buyerEmail: z.string().email().optional().nullable(),
  internalNotes: z.string().optional().nullable(),
});
const rmaIdSchema = z.string().uuid();

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    if (!rmaIdSchema.safeParse(id).success) {
      return NextResponse.json({ error: "This return link doesn't look right. Check the link and try again." }, { status: 400 });
    }
    const cookieStore = await cookies();
    const sessionToken =
      await getSessionTokenFromCookies(cookieStore);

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
      with: {
        ebayAccount: true,
        lineItems: true,
        statusHistory: {
          with: {
            actor: true,
          },
        },
        receivingSessions: {
          with: {
            items: true,
            receivedByUser: true,
            receivingLocation: true,
          },
        },
        trackingEvents: true,
      },
    });

    if (!rma) {
      return NextResponse.json({ error: "Couldn't find this return. Reload the page and try again." }, { status: 404 });
    }

    assertRmaReadAccess(session, rma.ebayAccountId);

    // Fetch related attachments and set persistent inline view URLs
    const entityAttachments = await db.query.attachments.findMany({
      where: and(
        eq(attachments.entityType, "RMA_RECORD"),
        eq(attachments.entityId, rma.id)
      ),
    });

    const attachmentsWithUrls = entityAttachments.map((att) => ({
      ...att,
      viewUrl: `/api/storage/attachment/${att.id}`,
    }));
    const trackingEvents = [...rma.trackingEvents].sort((left, right) =>
      new Date(right.eventAt ?? right.receivedAt).getTime() - new Date(left.eventAt ?? left.receivedAt).getTime()
    );

    return NextResponse.json({
      success: true,
      data: {
        ...rma,
        trackingEvents,
        attachments: attachmentsWithUrls,
      },
    });
  } catch (error: any) {
    console.error("[GET /api/rma/[id]] Error:", error);
    return NextResponse.json(
      { error: error.message || "Couldn't load this return. Reload the page and try again." },
      { status: error.statusCode || 500 }
    );
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    if (!rmaIdSchema.safeParse(id).success) {
      return NextResponse.json({ error: "This return link doesn't look right. Check the link and try again." }, { status: 400 });
    }
    const cookieStore = await cookies();
    const sessionToken =
      await getSessionTokenFromCookies(cookieStore);

    if (!sessionToken) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    const session = await validateAndTouchSession(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    assertPermission(session, PERMISSIONS.RMA_UPDATE);

    const rma = await db.query.rmaRecords.findFirst({
      where: eq(rmaRecords.id, id),
    });

    if (!rma) {
      return NextResponse.json({ error: "Couldn't find this return. Reload the page and try again." }, { status: 404 });
    }

    assertEbayAccountAccess(session, rma.ebayAccountId, "update this return");

    const body = await req.json().catch(() => undefined);
    const parseResult = updateRmaSchema.safeParse(body);
    if (!parseResult.success) {
      return NextResponse.json(
        { error: "Check the form and try again.", details: parseResult.error.flatten() },
        { status: 400 }
      );
    }

    const updates = parseResult.data;

    // A supplier return's tracking number is the proof the item already left us.
    if (
      rma.intakePath === "SUPPLIER" &&
      updates.trackingNumber !== undefined &&
      !updates.trackingNumber?.trim()
    ) {
      return NextResponse.json(
        { error: "Supplier returns need the tracking number the item was sent with." },
        { status: 400 }
      );
    }

    const [updatedRma] = await db
      .update(rmaRecords)
      .set({
        ...updates,
        updatedAt: new Date(),
      })
      .where(eq(rmaRecords.id, id))
      .returning();

    const trackingChanged = updates.trackingNumber !== undefined &&
      (updates.trackingNumber ?? "").trim().toUpperCase() !== (rma.trackingNumber ?? "").trim().toUpperCase();
    const carrierChanged = updates.carrier !== undefined && updates.carrier !== rma.carrier;
    if (trackingChanged || carrierChanged) {
      if (updatedRma?.trackingNumber) {
        await registerRmaTracking(updatedRma.id, updatedRma.trackingNumber);
      } else if (trackingChanged) {
        await db.update(rmaRecords).set({
          trackingStatus: null,
          trackingStatusDetail: null,
          trackingEventAt: null,
          trackingUpdatedAt: null,
          trackingRegisteredAt: null,
          trackingRegistrationError: null,
          updatedAt: new Date(),
        }).where(eq(rmaRecords.id, id));
      }
    }

    await recordAuditLog({
      actorId: session.userId,
      actorEmail: session.email,
      actorRole: session.role,
      action: "RMA_UPDATED",
      entityType: "RMA_RECORD",
      entityId: id,
      oldValues: {
        carrier: rma.carrier,
        trackingNumber: rma.trackingNumber,
        priority: rma.priority,
        buyerName: rma.buyerName,
        buyerEmail: rma.buyerEmail,
        internalNotes: rma.internalNotes,
      },
      newValues: updates,
    });

    const currentRma = await db.query.rmaRecords.findFirst({ where: eq(rmaRecords.id, id) });
    return NextResponse.json({ success: true, data: currentRma ?? updatedRma });
  } catch (error: any) {
    console.error("[PATCH /api/rma/[id]] Error:", error);
    return NextResponse.json(
      { error: error.message || "Couldn't update this return. Try again." },
      { status: error.statusCode || 500 }
    );
  }
}
