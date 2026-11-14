/**
 * Receiving Session Detail API Route
 * GET /api/receiving/[id]
 */

import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { validateAndTouchSession } from "@/lib/auth/session-guard";
import { assertPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { db } from "@/lib/db";
import { physicalReceivingSessions, attachments } from "@/lib/db/schema";
import { generatePresignedViewUrl, resolveBucketName } from "@/lib/storage/s3";
import { eq } from "drizzle-orm";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const cookieStore = await cookies();
    const sessionToken =
      cookieStore.get("txparts_session")?.value ||
      cookieStore.get("better-auth.session_token")?.value;

    if (!sessionToken) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const session = await validateAndTouchSession(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Invalid session" }, { status: 401 });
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
      return NextResponse.json({ error: "Receiving session not found" }, { status: 404 });
    }

    // Attach condition photos if any
    const photoAttachments = await db.query.attachments.findMany({
      where: eq(attachments.entityId, id),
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
      { error: error.message || "Failed to retrieve receiving session" },
      { status: error.statusCode || 500 }
    );
  }
}
