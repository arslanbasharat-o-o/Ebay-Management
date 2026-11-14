/**
 * Receiving Session Detail API Route
 * GET /api/receiving/[id]
 */

import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { assertPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { assertLocationAccess, assertRmaReadAccess } from "@/lib/rbac/scoping";
import { db } from "@/lib/db";
import { physicalReceivingSessions, attachments } from "@/lib/db/schema";
import { generatePresignedViewUrl, resolveBucketName } from "@/lib/storage/s3";
import { and, eq } from "drizzle-orm";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const cookieStore = await cookies();
    const sessionToken =
      await getSessionTokenFromCookies(cookieStore);

    if (!sessionToken) {
      return NextResponse.json({ error: "Your session has expired. Sign in again." }, { status: 401 });
    }

    const session = await validateAndTouchSession(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Your session has expired. Sign in again." }, { status: 401 });
    }

    assertPermission(session, PERMISSIONS.RECEIVING_VIEW);

    const receivingSession = await db.query.physicalReceivingSessions.findFirst({
      where: eq(physicalReceivingSessions.id, id),
      with: {
        rmaRecord: true,
        receivedByUser: true,
        receivingLocation: true,
        items: {
          with: {
            rmaLineItem: true,
          },
        },
      },
    });

    if (!receivingSession) {
      return NextResponse.json({ error: "We couldn't find this receiving session. Refresh the page and try again." }, { status: 404 });
    }

    assertLocationAccess(
      session,
      receivingSession.receivingLocationId,
      receivingSession.receivingLocation.locationType
    );
    assertRmaReadAccess(session, receivingSession.rmaRecord.ebayAccountId);

    // Attach condition photos if any
    const photoAttachments = await db.query.attachments.findMany({
      where: and(
        eq(attachments.entityType, "RECEIVING_SESSION"),
        eq(attachments.entityId, id),
        eq(attachments.category, "RECEIVING_PHOTO")
      ),
    });

    const photosWithUrls = await Promise.all(
      photoAttachments.map(async (att) => {
        try {
          const bucket = resolveBucketName("photos");
          const viewUrl = await generatePresignedViewUrl(bucket, att.fileKey);
          return { ...att, viewUrl };
        } catch {
          return { ...att, viewUrl: null };
        }
      })
    );

    return NextResponse.json({
      success: true,
      data: {
        ...receivingSession,
        photos: photosWithUrls,
      },
    });
  } catch (error: any) {
    console.error("[GET /api/receiving/[id]] Error:", error);
    return NextResponse.json(
      { error: error.message || "We couldn't load this receiving session. Please try again." },
      { status: error.statusCode || 500 }
    );
  }
}
