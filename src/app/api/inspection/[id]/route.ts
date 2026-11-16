/**
 * Inspection Workstation / Session Details API Route
 * GET /api/inspection/[id]: Retrieves RMA inspection details or inspection session by ID
 */

import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { assertPermission, ForbiddenError } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import {
  getRmaInspectionDetails,
  getInspectionSessionById,
  InspectionEngineError,
} from "@/lib/inspection/engine";
import { generatePresignedViewUrl, resolveBucketName } from "@/lib/storage/s3";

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
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    const session = await validateAndTouchSession(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    assertPermission(session, PERMISSIONS.INSPECTION_VIEW);

    // Check if ID matches an RMA or an Inspection Session
    try {
      const rmaDetails = await getRmaInspectionDetails(id, session);
      // Resolve persistent attachment view URLs
      const enrichedLineItems = rmaDetails.lineItems.map((item) => {
        if (!item.defectPhotos || item.defectPhotos.length === 0) return item;
        const photosWithUrls = item.defectPhotos.map((photo) => ({
          ...photo,
          viewUrl: `/api/storage/attachment/${photo.id}`,
        }));
        return { ...item, defectPhotos: photosWithUrls };
      });

      return NextResponse.json({
        success: true,
        data: {
          ...rmaDetails,
          lineItems: enrichedLineItems,
        },
      });
    } catch (e: any) {
      if (e.code === "RMA_NOT_FOUND") {
        // Try inspection session by ID
        const sessionDetails = await getInspectionSessionById(id, session);
        const photosWithUrls = sessionDetails.photos.map((photo) => ({
          ...photo,
          viewUrl: `/api/storage/attachment/${photo.id}`,
        }));
        return NextResponse.json({
          success: true,
          data: {
            ...sessionDetails,
            photos: photosWithUrls,
          },
        });
      }
      throw e;
    }
  } catch (error: any) {
    console.error("[GET /api/inspection/[id]] Error:", error);

    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }

    if (error instanceof InspectionEngineError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.statusCode }
      );
    }

    return NextResponse.json(
      { error: error.message || "Couldn't load this item check. Try again." },
      { status: 500 }
    );
  }
}
