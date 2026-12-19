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
import {
  attachments,
  auditLogs,
  inventoryMovements,
  outboundShipmentItems,
  outboundShipments,
  serializedUnits,
  shipmentPicks,
  users,
} from "@/lib/db/schema";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { SHIPMENT_RESERVATION_STATUSES } from "@/lib/shipping/states";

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
      if (shipment.ebayAccountId) {
        if (shipment.purpose !== "GIFT") {
          assertAccountAccess(session, shipment.ebayAccountId, "view this shipment");
        }
      } else if (shipment.purpose !== "GIFT" && (session.assignedAccountIds?.length ?? 0) === 0 && shipment.createdBy !== session.userId) {
        throw new ForbiddenError("This shipment is not linked to an assigned eBay account.");
      }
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
        shippingLabelAttachment = {
          ...attachment,
          viewUrl: `/api/storage/attachment/${attachment.id}`,
        };
      }
    }

    // Serial numbers the picker can offer for lines that still need gathering.
    // The pick engine re-validates every unit, so this list only feeds the UI.
    const availableSerials: Array<{ itemId: string; unitId: string; serialNumber: string }> = [];
    const serializedItems = (shipment.items ?? []).filter(
      (item: any) => item.isSerialized && item.pickedQuantity < item.requestedQuantity
    );
    if (serializedItems.length > 0) {
      const isSupplierReturn = shipment.purpose === "SUPPLIER_RETURN";
      const reservations = await db
        .select({
          idempotencyKey: inventoryMovements.idempotencyKey,
          destinationLocationId: inventoryMovements.destinationLocationId,
          sourceLocationId: inventoryMovements.sourceLocationId,
        })
        .from(inventoryMovements)
        .where(and(
          eq(inventoryMovements.sourceReferenceType, "SHIPMENT"),
          eq(inventoryMovements.sourceReferenceId, shipment.id),
          eq(inventoryMovements.movementType, "SHIPMENT_RESERVATION")
        ));
      const activePicks = await db
        .select({ serializedUnitId: shipmentPicks.serializedUnitId })
        .from(shipmentPicks)
        .innerJoin(outboundShipmentItems, eq(shipmentPicks.shipmentItemId, outboundShipmentItems.id))
        .innerJoin(outboundShipments, eq(outboundShipmentItems.shipmentId, outboundShipments.id))
        .where(inArray(outboundShipments.status, [...SHIPMENT_RESERVATION_STATUSES]));
      const pickedUnitIds = new Set(activePicks.map((pick) => pick.serializedUnitId));

      for (const item of serializedItems) {
        const locationId = isSupplierReturn
          ? item.sourceDispositionItem?.targetLocationId
          : (() => {
              const reservation = reservations.find((row) =>
                row.idempotencyKey.startsWith(`SHIP_RES:${shipment.id}:${item.id}:`)
              );
              return reservation?.destinationLocationId || reservation?.sourceLocationId;
            })();
        if (!locationId) continue;

        const units = await db
          .select({ id: serializedUnits.id, serialNumber: serializedUnits.serialNumber })
          .from(serializedUnits)
          .where(and(
            eq(serializedUnits.currentLocationId, locationId),
            sql`UPPER(${serializedUnits.sku}) = ${item.sku.toUpperCase()}`,
            inArray(
              serializedUnits.currentState,
              isSupplierReturn ? ["VENDOR_RETURN_PENDING"] : ["AVAILABLE", "RESERVED_FOR_SHIPMENT"]
            )
          ));

        for (const unit of units) {
          if (pickedUnitIds.has(unit.id)) continue;
          availableSerials.push({
            itemId: item.id,
            unitId: unit.id,
            serialNumber: unit.serialNumber?.trim() || unit.id.slice(0, 8),
          });
        }
      }
    }

    const labelChangeRows = await db
      .select({
        id: auditLogs.id,
        action: auditLogs.action,
        actorId: auditLogs.actorId,
        actorName: users.name,
        actorEmail: auditLogs.actorEmail,
        actorRole: auditLogs.actorRole,
        oldValues: auditLogs.oldValues,
        newValues: auditLogs.newValues,
        createdAt: auditLogs.createdAt,
      })
      .from(auditLogs)
      .leftJoin(users, eq(auditLogs.actorId, users.id))
      .where(
        and(
          eq(auditLogs.entityType, "SHIPMENT_ORDER"),
          eq(auditLogs.entityId, shipment.id),
          inArray(auditLogs.action, [
            "SHIPMENT_LABEL_CHANGED",
            "SHIPMENT_LABEL_REMOVED",
            "SHIPMENT_TRACKING_UPDATED",
          ])
        )
      )
      .orderBy(desc(auditLogs.createdAt))
      .limit(20);

    const labelChangeEvents = labelChangeRows.map((row) => ({
      id: row.id,
      action: row.action,
      actorId: row.actorId,
      actorName: row.actorName || row.actorEmail || "Unknown user",
      actorEmail: row.actorEmail,
      actorRole: row.actorRole,
      oldValues: row.oldValues,
      newValues: row.newValues,
      createdAt: row.createdAt,
    }));

    return NextResponse.json({
      success: true,
      data: { ...shipment, shippingLabelAttachment, availableSerials, labelChangeEvents },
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
