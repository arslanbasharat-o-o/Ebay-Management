/**
 * POST /api/rma/[id]/request-checkin-images
 * Moves an eligible RMA into REQUIRE_NEW_CHECKIN_IMAGES with optional presets/notes.
 */

import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionTokenFromCookies, validateAndTouchSession } from "@/lib/auth/session-guard";
import { ForbiddenError } from "@/lib/rbac/permissions";
import { CHECKIN_IMAGE_REQUEST_PRESET_IDS } from "@/lib/receiving/checkin-image-request";
import { requestNewCheckinImages } from "@/lib/receiving/checkin-images";
import { PhysicalReceivingError } from "@/lib/receiving/session";
import { InvalidRmaTransitionError } from "@/lib/rma/lifecycle";

const rmaIdSchema = z.string().uuid();
const requestImagesSchema = z.object({
  presets: z
    .array(z.enum(CHECKIN_IMAGE_REQUEST_PRESET_IDS as [string, ...string[]]))
    .max(CHECKIN_IMAGE_REQUEST_PRESET_IDS.length)
    .optional(),
  note: z.string().max(1000).optional().nullable(),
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

    const body = await req.json().catch(() => ({}));
    const parseResult = requestImagesSchema.safeParse(body);
    if (!parseResult.success) {
      return NextResponse.json(
        { error: "Check the form and try again.", details: parseResult.error.flatten() },
        { status: 400 }
      );
    }

    const result = await requestNewCheckinImages({
      rmaId: id,
      actor: session,
      presets: parseResult.data.presets,
      note: parseResult.data.note,
    });

    return NextResponse.json({
      success: true,
      data: result,
    });
  } catch (error: unknown) {
    console.error("[POST /api/rma/[id]/request-checkin-images] Error:", error);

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
      { error: "Couldn't request new check-in images. Try again." },
      { status: 500 }
    );
  }
}
