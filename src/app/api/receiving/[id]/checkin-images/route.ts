/**
 * POST /api/receiving/[id]/checkin-images
 * Submits new check-in photos (and optional staged removals of unclear check-in photos)
 * for an RMA in REQUIRE_NEW_CHECKIN_IMAGES ([id] is the RMA ID).
 */

import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionTokenFromCookies, validateAndTouchSession } from "@/lib/auth/session-guard";
import { ForbiddenError } from "@/lib/rbac/permissions";
import { submitNewCheckinImages } from "@/lib/receiving/checkin-images";
import { PhysicalReceivingError } from "@/lib/receiving/session";
import { InvalidRmaTransitionError } from "@/lib/rma/lifecycle";
import { resolvePhotoMimeType } from "@/lib/storage/mime";

const rmaIdSchema = z.string().uuid();
const submitImagesSchema = z.object({
  addedPhotos: z
    .array(
      z.object({
        fileName: z.string().min(1).max(255),
        fileKey: z.string().min(1).max(512),
        mimeType: z.string().min(1).max(128),
        fileSizeBytes: z.number().int().positive(),
      })
    )
    .min(1, "Upload at least one new check-in photo before submitting."),
  removedAttachmentIds: z.array(z.string().uuid()).optional(),
  notes: z.string().max(1000).optional().nullable(),
});

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    if (!rmaIdSchema.safeParse(id).success) {
      return NextResponse.json(
        { error: "This return link doesn't look right. Check the link and try again." },
        { status: 400 }
      );
    }

    const cookieStore = await cookies();
    const sessionToken = await getSessionTokenFromCookies(cookieStore);
    if (!sessionToken) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    const session = await validateAndTouchSession(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    const body = await req.json().catch(() => undefined);
    const parseResult = submitImagesSchema.safeParse(body);
    if (!parseResult.success) {
      return NextResponse.json(
        {
          error:
            parseResult.error.issues[0]?.message ||
            "Upload at least one new check-in photo before submitting.",
          details: parseResult.error.flatten(),
        },
        { status: 400 }
      );
    }

    const normalizedPhotos = [];
    for (const photo of parseResult.data.addedPhotos) {
      const normalizedMime = resolvePhotoMimeType(photo.fileName, photo.mimeType);
      if (!normalizedMime) {
        return NextResponse.json(
          { error: "Use a JPG, PNG, or WebP file for check-in photos." },
          { status: 400 }
        );
      }
      normalizedPhotos.push({
        ...photo,
        mimeType: normalizedMime,
      });
    }

    const result = await submitNewCheckinImages({
      rmaId: id,
      actor: session,
      addedPhotos: normalizedPhotos,
      removedAttachmentIds: parseResult.data.removedAttachmentIds,
      notes: parseResult.data.notes,
    });

    return NextResponse.json({
      success: true,
      data: result,
    });
  } catch (error: unknown) {
    console.error("[POST /api/receiving/[id]/checkin-images] Error:", error);

    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    if (error instanceof InvalidRmaTransitionError || error instanceof PhysicalReceivingError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.statusCode }
      );
    }

    return NextResponse.json(
      { error: "Couldn't save the new check-in photos. Try again." },
      { status: 500 }
    );
  }
}
