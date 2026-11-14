/**
 * Outbound Shipment Detail API Route
 * GET /api/shipping/[id] - Get shipment details
 */

import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { assertPermission, ForbiddenError, hasPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { assertAccountAccess } from "@/lib/rbac/scoping";
import { assertShipmentLocationAccess, getShipmentById, ShipmentNotFoundError, ShippingError } from "@/lib/shipping/engine";
import { db } from "@/lib/db";
import { attachments } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { generatePresignedViewUrl, resolveBucketName } from "@/lib/storage/s3";

async function getSession(req: NextRequest) {
  const testUserId = req.headers.get("x-user-id");
  const testUserRole = req.headers.get("x-user-role");
  if (process.env.NODE_ENV === "test" && testUserId && testUserRole) {
    return {
      userId: testUserId,
      sessionId: "test-session",
      role: testUserRole as any,
      email: `${testUserId}@txparts.internal`,
      assignedAccountIds: [],
      assignedLocationIds: [],
    };
  }

  let sessionToken =
    req.headers.get("x-session-token") ||
    await getSessionTokenFromCookies(req.cookies);

  if (!sessionToken) {
    try {
      const cookieStore = await cookies();
      sessionToken =
        await getSessionTokenFromCookies(cookieStore);
    } catch {
      // In test runner outside request scope
    }
  }

  if (!sessionToken) return null;
  return validateAndTouchSession(sessionToken);
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getSession(req);
    if (!session) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    assertPermission(session, PERMISSIONS.SHIPPING_VIEW);

    const { id } = await context.params;
    if (!id) {
      return NextResponse.json({ error: "Choose a shipment." }, { status: 400 });
    }

    const shipment = await getShipmentById(id);
    await assertShipmentLocationAccess(id, session);

    if (hasPermission(session, PERMISSIONS.EBAY_ACCOUNT_VIEW) && !hasPermission(session, PERMISSIONS.RMA_VIEW_ALL_ACCOUNTS)) {
      if (!shipment.ebayAccountId) {
        throw new ForbiddenError("This shipment is not linked to an assigned eBay account.");
      }
      assertAccountAccess(session, shipment.ebayAccountId, "view this shipment");
    }

    let shippingLabelAttachment:
      | (typeof attachments.$inferSelect & { viewUrl: string | null })
      | null = null;
    if (shipment.shippingLabelAttachmentId) {
      const attachment = await db.query.attachments.findFirst({
        where: and(
          eq(attachments.id, shipment.shippingLabelAttachmentId),
          eq(attachments.entityType, "SHIPMENT_ORDER"),
          eq(attachments.entityId, shipment.id),
          eq(attachments.category, "CARRIER_LABEL")
        ),
      });
      if (attachment) {
        try {
          shippingLabelAttachment = {
            ...attachment,
            viewUrl: await generatePresignedViewUrl(resolveBucketName("labels"), attachment.fileKey),
          };
        } catch {
          shippingLabelAttachment = { ...attachment, viewUrl: null };
        }
      }
    }

    return NextResponse.json({
      success: true,
      data: { ...shipment, shippingLabelAttachment },
    });
  } catch (error: any) {
    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }

    if (error instanceof ShipmentNotFoundError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: 404 }
      );
    }

    if (error instanceof ShippingError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.statusCode || 400 }
      );
    }

    return NextResponse.json(
      { error: error.message || "Couldn't load this shipment. Try again." },
      { status: 500 }
    );
  }
}
