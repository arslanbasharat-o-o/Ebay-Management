/**
 * Outbound Shipment Detail API Route
 * GET /api/shipping/[id] - Get shipment details
 */

import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { validateAndTouchSession } from "@/lib/auth/session-guard";
import { assertPermission, ForbiddenError } from "@/lib/rbac/permissions";
import { PERMISSIONS, ROLES } from "@/lib/rbac/roles";
import { assertAccountAccess } from "@/lib/rbac/scoping";
import {
  getShipmentById,
  ShipmentNotFoundError,
  ShippingError,
} from "@/lib/shipping/engine";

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
    req.cookies.get("txparts_session")?.value ||
    req.cookies.get("better-auth.session_token")?.value;

  if (!sessionToken) {
    try {
      const cookieStore = await cookies();
      sessionToken =
        cookieStore.get("txparts_session")?.value ||
        cookieStore.get("better-auth.session_token")?.value;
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
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    assertPermission(session, PERMISSIONS.SHIPPING_VIEW);

    const { id } = await context.params;
    if (!id) {
      return NextResponse.json({ error: "Shipment ID is required" }, { status: 400 });
    }

    const shipment = await getShipmentById(id);

    if (session.role === ROLES.EBAY_ACCOUNT_OPERATOR) {
      if (!shipment.ebayAccountId) {
        throw new ForbiddenError("This shipment is not linked to an assigned eBay account.");
      }
      assertAccountAccess(session, shipment.ebayAccountId, "view this shipment");
    }

    return NextResponse.json({ success: true, data: shipment });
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
      { error: error.message || "Failed to get shipment details" },
      { status: 500 }
    );
  }
}
