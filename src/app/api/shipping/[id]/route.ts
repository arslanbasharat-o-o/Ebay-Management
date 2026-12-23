/**
 * Outbound Shipment Detail API Route
 * GET /api/shipping/[id] - Get shipment details
 */

import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { assertPermission, ForbiddenError, hasPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { assertAccountAccess, buildRmaReadScopeFilter } from "@/lib/rbac/scoping";
import { assertShipmentLocationAccess, getShipmentById, ShipmentNotFoundError, ShippingError } from "@/lib/shipping/engine";
import { db } from "@/lib/db";
import {
  attachments,
  auditLogs,
  inventoryMovements,
  inventoryProducts,
  outboundShipmentItems,
  outboundShipments,
  physicalReceivingSessions,
  rmaLineItems,
  rmaRecords,
  serializedUnits,
  shipmentPicks,
  users,
} from "@/lib/db/schema";
import { and, desc, eq, gt, inArray, sql } from "drizzle-orm";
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

    const uniqueUpperSkus = [
      ...new Set(
        (shipment.items ?? [])
          .map((item: any) => (typeof item.sku === "string" ? item.sku.trim().toUpperCase() : ""))
          .filter(Boolean)
      ),
    ];

    const productsByUpperSku = new Map<string, { id: string; sku: string; name: string }>();
    const catalogImageByProductId = new Map<string, typeof attachments.$inferSelect>();
    const checkinPhotosByUpperSku = new Map<
      string,
      Array<{
        id: string;
        url: string;
        fileName: string;
        mimeType: string;
        fileSizeBytes: number;
        category: string;
      }>
    >();

    if (uniqueUpperSkus.length > 0) {
      const productRows = await db
        .select({
          id: inventoryProducts.id,
          sku: inventoryProducts.sku,
          name: inventoryProducts.name,
        })
        .from(inventoryProducts)
        .where(inArray(sql`UPPER(${inventoryProducts.sku})`, uniqueUpperSkus));

      for (const product of productRows) {
        productsByUpperSku.set(product.sku.toUpperCase(), product);
      }

      const productIds = productRows.map((product) => product.id);
      if (productIds.length > 0) {
        const imageRows = await db
          .select()
          .from(attachments)
          .where(
            and(
              eq(attachments.entityType, "INVENTORY_ITEM"),
              eq(attachments.category, "OTHER"),
              inArray(attachments.entityId, productIds)
            )
          )
          .orderBy(desc(attachments.createdAt));

        for (const image of imageRows) {
          if (!catalogImageByProductId.has(image.entityId)) {
            catalogImageByProductId.set(image.entityId, image);
          }
        }
      }

      const fallbackUpperSkus = uniqueUpperSkus.filter((upperSku) => {
        const product = productsByUpperSku.get(upperSku);
        return !(product && catalogImageByProductId.has(product.id));
      });

      if (fallbackUpperSkus.length > 0) {
        const canReadRmas = hasPermission(session, PERMISSIONS.RMA_VIEW);
        const fallbackRows = await db
          .select({
            sku: rmaLineItems.sku,
            id: attachments.id,
            fileName: attachments.fileName,
            mimeType: attachments.mimeType,
            fileSizeBytes: attachments.fileSizeBytes,
            category: attachments.category,
          })
          .from(rmaLineItems)
          .innerJoin(rmaRecords, eq(rmaLineItems.rmaId, rmaRecords.id))
          .innerJoin(physicalReceivingSessions, eq(physicalReceivingSessions.rmaId, rmaRecords.id))
          .innerJoin(
            attachments,
            and(
              eq(attachments.entityType, "RECEIVING_SESSION"),
              eq(attachments.entityId, physicalReceivingSessions.id),
              eq(attachments.category, "RECEIVING_PHOTO")
            )
          )
          .where(
            and(
              inArray(sql`UPPER(${rmaLineItems.sku})`, fallbackUpperSkus),
              gt(rmaLineItems.receivedQuantity, 0),
              eq(rmaRecords.isArchived, false),
              canReadRmas ? buildRmaReadScopeFilter(session, rmaRecords.ebayAccountId) : undefined
            )
          )
          .orderBy(desc(rmaRecords.updatedAt), desc(attachments.createdAt));

        const seenByUpperSku = new Map<string, Set<string>>();
        for (const row of fallbackRows) {
          const upperSku = row.sku.toUpperCase();
          const seen = seenByUpperSku.get(upperSku) ?? new Set<string>();
          if (seen.has(row.id) || seen.size >= 10) continue;
          seen.add(row.id);
          seenByUpperSku.set(upperSku, seen);

          const list = checkinPhotosByUpperSku.get(upperSku) ?? [];
          list.push({
            id: row.id,
            url: `/api/storage/attachment/${row.id}`,
            fileName: row.fileName,
            mimeType: row.mimeType,
            fileSizeBytes: row.fileSizeBytes,
            category: row.category,
          });
          checkinPhotosByUpperSku.set(upperSku, list);
        }
      }
    }

    const enrichedItems = (shipment.items ?? []).map((item: any) => {
      const upperSku = typeof item.sku === "string" ? item.sku.trim().toUpperCase() : "";
      const product = productsByUpperSku.get(upperSku);
      const catalogImage = product ? catalogImageByProductId.get(product.id) : undefined;
      const checkinPhotos = catalogImage ? [] : (checkinPhotosByUpperSku.get(upperSku) ?? []);
      const fallbackPhoto = checkinPhotos[0] ?? null;

      return {
        ...item,
        productId: product?.id ?? null,
        title: product?.name ?? null,
        imageUrl: catalogImage
          ? `/api/storage/attachment/${catalogImage.id}`
          : fallbackPhoto?.url ?? null,
        imageFileName: catalogImage?.fileName ?? fallbackPhoto?.fileName ?? null,
        imageMimeType: catalogImage?.mimeType ?? fallbackPhoto?.mimeType ?? null,
        imageSizeBytes: catalogImage?.fileSizeBytes ?? fallbackPhoto?.fileSizeBytes ?? null,
        imageSource: catalogImage ? "CATALOG" : fallbackPhoto ? "CHECKIN" : null,
        checkinPhotos,
      };
    });

    return NextResponse.json({
      success: true,
      data: {
        ...shipment,
        items: enrichedItems,
        shippingLabelAttachment,
        availableSerials,
        labelChangeEvents,
      },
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
