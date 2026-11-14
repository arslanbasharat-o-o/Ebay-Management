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
      return NextResponse.json({ error: "Your session has expired. Sign in again." }, { status: 401 });
    }

    const session = await validateAndTouchSession(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Your session has expired. Sign in again." }, { status: 401 });
    }

    assertPermission(session, PERMISSIONS.INSPECTION_VIEW);

    // Check if ID matches an RMA or an Inspection Session
    try {
      const rmaDetails = await getRmaInspectionDetails(id, session);
      // Resolve photos with presigned URLs
      const enrichedLineItems = await Promise.all(
        rmaDetails.lineItems.map(async (item) => {
          if (!item.defectPhotos || item.defectPhotos.length === 0) return item;
          const photosWithUrls = await Promise.all(
            item.defectPhotos.map(async (photo) => {
              try {
                const bucket = resolveBucketName("photos");
                const viewUrl = await generatePresignedViewUrl(bucket, photo.fileKey);
                return { ...photo, viewUrl };
              } catch {
                return { ...photo, viewUrl: null };
              }
            })
          );
          return { ...item, defectPhotos: photosWithUrls };
        })
      );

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
        const photosWithUrls = await Promise.all(
          sessionDetails.photos.map(async (photo) => {
            try {
              const bucket = resolveBucketName("photos");
              const viewUrl = await generatePresignedViewUrl(bucket, photo.fileKey);
              return { ...photo, viewUrl };
            } catch {
              return { ...photo, viewUrl: null };
            }
          })
        );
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
      { error: error.message || "We couldn't load this inspection. Please try again." },
      { status: 500 }
    );
  }
}
