import { randomUUID } from "node:crypto";
import { and, desc, eq, ilike, inArray, like, or, sql } from "drizzle-orm";
import { db, type DrizzleTransaction } from "@/lib/db";
import {
  inboundStockShipmentItems,
  inboundStockShipments,
  inventoryProducts,
  inventoryMovements,
  warehouseLocations,
} from "@/lib/db/schema";
import { executeInventoryMovement } from "@/lib/inventory/ledger";
import { recordAuditLog } from "@/lib/audit/logger";
import { publishWorkflowNotification } from "@/lib/notifications/service";
import {
  assertPermission,
  ForbiddenError,
  hasAnyPermission,
  hasPermission,
  type UserSessionContext,
} from "@/lib/rbac/permissions";
import { PERMISSIONS, ROLES } from "@/lib/rbac/roles";
import { assertLocationAccess } from "@/lib/rbac/scoping";
import { getDefaultLocationId } from "@/lib/warehouse/default-location";
import type { Carrier } from "@/lib/shipping/engine";

export type InboundStockStatus =
  | "PENDING"
  | "PARTIALLY_RECEIVED"
  | "RECEIVED"
  | "CANCELLED";

export const INBOUND_STOCK_STATUSES: readonly InboundStockStatus[] = [
  "PENDING",
  "PARTIALLY_RECEIVED",
  "RECEIVED",
  "CANCELLED",
];

export class InboundStockError extends Error {
  constructor(
    message: string,
    public readonly statusCode = 400,
    public readonly code = "INBOUND_STOCK_ERROR"
  ) {
    super(message);
    this.name = "InboundStockError";
  }
}

async function allocateNextInboundStockNumber(tx: DrizzleTransaction): Promise<string> {
  const year = new Date().getUTCFullYear();
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('inbound_stock_shipment_number'))`);
  const prefix = `STK-${year}-`;
  const [latest] = await tx
    .select({ shipmentNumber: inboundStockShipments.shipmentNumber })
    .from(inboundStockShipments)
    .where(ilike(inboundStockShipments.shipmentNumber, `${prefix}%`))
    .orderBy(desc(inboundStockShipments.shipmentNumber))
    .limit(1);

  const lastSeq = latest?.shipmentNumber
    ? Number.parseInt(latest.shipmentNumber.slice(prefix.length), 10) || 0
    : 0;
  return `${prefix}${String(lastSeq + 1).padStart(6, "0")}`;
}

export async function createInboundStockShipment(params: {
  supplierName: string;
  referenceNumber?: string | null;
  carrier?: Carrier | null;
  trackingNumber?: string | null;
  expectedDate?: string | null;
  notes?: string | null;
  items: Array<{
    sku: string;
    title: string;
    expectedQuantity: number;
    unitCostCents?: number | null;
  }>;
  actor: UserSessionContext;
}) {
  if (
    !hasAnyPermission(params.actor, [
      PERMISSIONS.SHIPPING_CREATE_ORDER,
      PERMISSIONS.INVENTORY_ADJUST,
    ])
  ) {
    assertPermission(params.actor, PERMISSIONS.INVENTORY_ADJUST);
  }

  if (!params.items.length) {
    throw new InboundStockError("Add at least one item to the incoming shipment.");
  }

  if (
    params.items.some((item) => item.unitCostCents != null) &&
    !hasPermission(params.actor, PERMISSIONS.INVENTORY_PRICE_MANAGE)
  ) {
    throw new ForbiddenError("You don't have access to manage product prices or unit costs.");
  }

  const dedupedItems = new Map<
    string,
    { sku: string; title: string; expectedQuantity: number; unitCostCents?: number | null }
  >();
  for (const item of params.items) {
    const cleanSku = item.sku.trim().toUpperCase();
    const cleanTitle = item.title.trim();
    if (!cleanSku || !cleanTitle || !Number.isInteger(item.expectedQuantity) || item.expectedQuantity < 1) {
      throw new InboundStockError("Enter a valid SKU, item name, and whole-number quantity.");
    }
    const existing = dedupedItems.get(cleanSku);
    if (existing) {
      existing.expectedQuantity += item.expectedQuantity;
      if (item.unitCostCents != null) existing.unitCostCents = item.unitCostCents;
    } else {
      dedupedItems.set(cleanSku, {
        sku: cleanSku,
        title: cleanTitle,
        expectedQuantity: item.expectedQuantity,
        unitCostCents: item.unitCostCents ?? null,
      });
    }
  }

  const shipment = await db.transaction(async (tx) => {
    const shipmentNumber = await allocateNextInboundStockNumber(tx);
    const parsedExpectedDate = params.expectedDate ? new Date(params.expectedDate) : null;

    const [created] = await tx
      .insert(inboundStockShipments)
      .values({
        shipmentNumber,
        supplierName: params.supplierName.trim(),
        referenceNumber: params.referenceNumber?.trim() || null,
        carrier: params.carrier || null,
        trackingNumber: params.trackingNumber?.trim() || null,
        expectedDate:
          parsedExpectedDate && !Number.isNaN(parsedExpectedDate.getTime())
            ? parsedExpectedDate
            : null,
        status: "PENDING",
        notes: params.notes?.trim() || null,
        createdBy: params.actor.userId,
      })
      .returning();

    if (!created) {
      throw new InboundStockError("Couldn't create incoming shipment.", 500);
    }

    const skuList = [...dedupedItems.keys()];
    const existingProducts = await tx
      .select()
      .from(inventoryProducts)
      .where(inArray(inventoryProducts.sku, skuList));
    const productBySku = new Map(existingProducts.map((p) => [p.sku.toUpperCase(), p]));

    for (const line of dedupedItems.values()) {
      let product = productBySku.get(line.sku);
      if (!product) {
        const [insertedProduct] = await tx
          .insert(inventoryProducts)
          .values({
            sku: line.sku,
            name: line.title,
            unitCostCents: line.unitCostCents ?? null,
            createdBy: params.actor.userId,
          })
          .onConflictDoNothing({ target: inventoryProducts.sku })
          .returning();
        product = insertedProduct;
        if (!product) {
          const [refetched] = await tx
            .select()
            .from(inventoryProducts)
            .where(eq(inventoryProducts.sku, line.sku))
            .limit(1);
          product = refetched;
        }
      }

      await tx.insert(inboundStockShipmentItems).values({
        shipmentId: created.id,
        productId: product?.id ?? null,
        sku: line.sku,
        title: product?.name || line.title,
        expectedQuantity: line.expectedQuantity,
        receivedQuantity: 0,
        unitCostCents: line.unitCostCents ?? product?.unitCostCents ?? null,
      });
    }

    await recordAuditLog(
      {
        actorId: params.actor.userId,
        actorEmail: params.actor.email,
        actorRole: params.actor.role,
        action: "INBOUND_STOCK_SHIPMENT_CREATED",
        entityType: "INBOUND_STOCK_SHIPMENT",
        entityId: created.id,
        newValues: {
          shipmentNumber,
          supplierName: created.supplierName,
          itemCount: dedupedItems.size,
        },
      },
      tx
    );

    await publishWorkflowNotification(
      {
        category: "INTAKE",
        type: "INBOUND_STOCK_PENDING",
        title: "Incoming stock shipment ready for check-in",
        message: `${shipmentNumber} from ${created.supplierName} (${dedupedItems.size} SKU${dedupedItems.size === 1 ? "" : "s"}) is scheduled for warehouse check-in.`,
        linkUrl: `/inventory/incoming/${created.id}`,
        roles: [ROLES.WAREHOUSE_STAFF, ROLES.MANAGER],
        actorName: params.actor.name,
        excludeUserId: params.actor.userId,
      },
      tx
    );

    return created;
  });

  if (!shipment) {
    throw new InboundStockError("Couldn't create incoming shipment.", 500);
  }
  return getInboundStockShipmentById(shipment.id);
}

export async function listInboundStockShipments(filters: {
  status?: InboundStockStatus | "OPEN";
  search?: string;
  limit?: number;
  offset?: number;
} = {}) {
  const conditions = [];

  if (filters.status === "OPEN") {
    conditions.push(inArray(inboundStockShipments.status, ["PENDING", "PARTIALLY_RECEIVED"]));
  } else if (filters.status) {
    conditions.push(eq(inboundStockShipments.status, filters.status));
  }

  if (filters.search?.trim()) {
    const term = `%${filters.search.trim()}%`;
    conditions.push(
      or(
        ilike(inboundStockShipments.shipmentNumber, term),
        ilike(inboundStockShipments.supplierName, term),
        ilike(inboundStockShipments.referenceNumber, term),
        ilike(inboundStockShipments.trackingNumber, term)
      )!
    );
  }

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const rows = await db.query.inboundStockShipments.findMany({
    where: whereClause,
    orderBy: [desc(inboundStockShipments.createdAt)],
    limit: filters.limit ?? 100,
    offset: filters.offset ?? 0,
    with: {
      createdByUser: { columns: { id: true, name: true, email: true } },
      receivedByUser: { columns: { id: true, name: true, email: true } },
      items: true,
    },
  });

  return rows;
}

export async function getInboundStockShipmentById(id: string) {
  const shipment = await db.query.inboundStockShipments.findFirst({
    where: eq(inboundStockShipments.id, id),
    with: {
      createdByUser: { columns: { id: true, name: true, email: true } },
      receivedByUser: { columns: { id: true, name: true, email: true } },
      items: true,
    },
  });
  if (!shipment) {
    throw new InboundStockError("Couldn't find this incoming shipment.", 404, "INBOUND_STOCK_NOT_FOUND");
  }
  return shipment;
}

export async function receiveInboundStockShipment(params: {
  shipmentId: string;
  items: Array<{
    itemId: string;
    quantityReceived: number;
    discrepancyNotes?: string | null;
  }>;
  receivingNotes?: string | null;
  finishReceiving?: boolean;
  idempotencyKey?: string;
  actor: UserSessionContext;
}) {
  if (
    !hasAnyPermission(params.actor, [
      PERMISSIONS.RECEIVING_CONFIRM,
      PERMISSIONS.INVENTORY_ADJUST,
    ])
  ) {
    assertPermission(params.actor, PERMISSIONS.RECEIVING_CONFIRM);
  }

  if (new Set(params.items.map((item) => item.itemId)).size !== params.items.length) {
    throw new InboundStockError("Submit each shipment item only once.");
  }
  const stockLocationId = await getDefaultLocationId("AVAILABLE_STOCK");
  const checkInToken = params.idempotencyKey ?? randomUUID();
  const receiptKeyPrefix = `inbound-stock:${params.shipmentId}:${checkInToken}:`;

  await db.transaction(async (tx) => {
    const [locked] = await tx
      .select()
      .from(inboundStockShipments)
      .where(eq(inboundStockShipments.id, params.shipmentId))
      .for("update");

    if (!locked) {
      throw new InboundStockError("Couldn't find this incoming shipment.", 404, "INBOUND_STOCK_NOT_FOUND");
    }
    const [stockLocation] = await tx
      .select()
      .from(warehouseLocations)
      .where(and(eq(warehouseLocations.id, stockLocationId), eq(warehouseLocations.isActive, true)))
      .limit(1);

    if (!stockLocation || stockLocation.locationType !== "AVAILABLE_STOCK") {
      throw new InboundStockError("No active available-stock work area is configured.", 500);
    }

    assertLocationAccess(params.actor, stockLocation.id, stockLocation.locationType);

    const [existingReceipt] = await tx.select({ id: inventoryMovements.id })
      .from(inventoryMovements)
      .where(and(
        eq(inventoryMovements.sourceReferenceId, locked.id),
        like(inventoryMovements.idempotencyKey, `${receiptKeyPrefix}%`)
      )).limit(1);
    if (existingReceipt) return;

    if (locked.status === "CANCELLED") {
      throw new InboundStockError("A canceled incoming shipment can't be checked in.", 409);
    }
    if (locked.status === "RECEIVED") {
      throw new InboundStockError("This incoming shipment has already been checked in.", 409);
    }

    const lines = await tx
      .select()
      .from(inboundStockShipmentItems)
      .where(eq(inboundStockShipmentItems.shipmentId, locked.id));

    const lineById = new Map(lines.map((line) => [line.id, line]));
    let totalAddedUnits = 0;

    for (const submitted of params.items) {
      const line = lineById.get(submitted.itemId);
      if (!line) {
        throw new InboundStockError("One of the submitted items doesn't belong to this shipment.", 400);
      }
      if (!Number.isInteger(submitted.quantityReceived) || submitted.quantityReceived < 0) {
        throw new InboundStockError(`Enter a valid quantity for ${line.sku}.`, 400);
      }

      if (submitted.quantityReceived > 0) {
        totalAddedUnits += submitted.quantityReceived;
        await executeInventoryMovement(
          {
            sku: line.sku,
            quantity: submitted.quantityReceived,
            destinationLocationId: stockLocation.id,
            destinationState: "AVAILABLE",
            movementType: "MANUAL_RECEIPT",
            sourceReferenceType: "MANUAL_STOCK_RECEIPT",
            sourceReferenceId: locked.id,
            actorId: params.actor.userId,
            actorEmail: params.actor.email,
            actorRole: params.actor.role,
            reason: `Incoming stock shipment ${locked.shipmentNumber} check-in`,
            notes: params.receivingNotes?.trim() || submitted.discrepancyNotes?.trim() || null,
            idempotencyKey: `${receiptKeyPrefix}${line.id}`,
          },
          tx
        );

        await tx
          .update(inboundStockShipmentItems)
          .set({
            receivedQuantity: line.receivedQuantity + submitted.quantityReceived,
            discrepancyNotes: submitted.discrepancyNotes?.trim() || line.discrepancyNotes,
            updatedAt: new Date(),
          })
          .where(eq(inboundStockShipmentItems.id, line.id));
        line.receivedQuantity += submitted.quantityReceived;
      } else if (submitted.discrepancyNotes?.trim()) {
        await tx
          .update(inboundStockShipmentItems)
          .set({
            discrepancyNotes: submitted.discrepancyNotes.trim(),
            updatedAt: new Date(),
          })
          .where(eq(inboundStockShipmentItems.id, line.id));
      }
    }

    if (totalAddedUnits === 0 && !params.finishReceiving) {
      throw new InboundStockError("Enter at least 1 unit received to check in.", 400);
    }

    const allFulfilled = lines.every((line) => line.receivedQuantity >= line.expectedQuantity);
    const anyReceived = lines.some((line) => line.receivedQuantity > 0);
    const nextStatus: InboundStockStatus =
      params.finishReceiving || allFulfilled
        ? "RECEIVED"
        : anyReceived
          ? "PARTIALLY_RECEIVED"
          : "PENDING";

    const mergedNotes = [locked.receivingNotes, params.receivingNotes?.trim()]
      .filter(Boolean)
      .join(" | ");

    await tx
      .update(inboundStockShipments)
      .set({
        status: nextStatus,
        receivingNotes: mergedNotes || null,
        receivedBy: params.actor.userId,
        receivedAt: nextStatus === "RECEIVED" ? new Date() : locked.receivedAt,
        updatedAt: new Date(),
      })
      .where(eq(inboundStockShipments.id, locked.id));

    await recordAuditLog(
      {
        actorId: params.actor.userId,
        actorEmail: params.actor.email,
        actorRole: params.actor.role,
        action: "INBOUND_STOCK_CHECKED_IN",
        entityType: "INBOUND_STOCK_SHIPMENT",
        entityId: locked.id,
        newValues: {
          shipmentNumber: locked.shipmentNumber,
          addedUnits: totalAddedUnits,
          status: nextStatus,
        },
      },
      tx
    );

    if (totalAddedUnits > 0) {
      await publishWorkflowNotification(
        {
          category: "INTAKE",
          type: "INBOUND_STOCK_RECEIVED",
          title: "Incoming stock added to inventory",
          message: `${locked.shipmentNumber} checked in (${totalAddedUnits} unit${totalAddedUnits === 1 ? "" : "s"} added to available stock).`,
          linkUrl: `/inventory/incoming/${locked.id}`,
          userIds: [locked.createdBy],
          actorName: params.actor.name,
          excludeUserId: params.actor.userId,
        },
        tx
      );
    }
  });

  return getInboundStockShipmentById(params.shipmentId);
}

export async function cancelInboundStockShipment(
  shipmentId: string,
  actor: UserSessionContext
) {
  if (
    !hasAnyPermission(actor, [
      PERMISSIONS.SHIPPING_CREATE_ORDER,
      PERMISSIONS.INVENTORY_ADJUST,
    ])
  ) {
    assertPermission(actor, PERMISSIONS.INVENTORY_ADJUST);
  }

  await db.transaction(async (tx) => {
    const [locked] = await tx
      .select()
      .from(inboundStockShipments)
      .where(eq(inboundStockShipments.id, shipmentId))
      .for("update");

    if (!locked) {
      throw new InboundStockError("Couldn't find this incoming shipment.", 404, "INBOUND_STOCK_NOT_FOUND");
    }
    if (locked.status === "RECEIVED" || locked.status === "PARTIALLY_RECEIVED") {
      throw new InboundStockError("Shipments with checked-in stock can't be canceled.", 409);
    }
    if (locked.status === "CANCELLED") return;

    await tx
      .update(inboundStockShipments)
      .set({ status: "CANCELLED", updatedAt: new Date() })
      .where(eq(inboundStockShipments.id, locked.id));

    await recordAuditLog(
      {
        actorId: actor.userId,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: "INBOUND_STOCK_CANCELLED",
        entityType: "INBOUND_STOCK_SHIPMENT",
        entityId: locked.id,
        newValues: { shipmentNumber: locked.shipmentNumber, status: "CANCELLED" },
      },
      tx
    );
    await publishWorkflowNotification({
      category: "INTAKE", type: "INBOUND_STOCK_CANCELLED", title: "Incoming shipment canceled",
      message: `${locked.shipmentNumber} was canceled.`, linkUrl: `/inventory/incoming/${locked.id}`,
      userIds: [locked.createdBy], excludeUserId: actor.userId,
    }, tx);
  });

  return getInboundStockShipmentById(shipmentId);
}

export function serializeInboundStockShipment<T extends { items: Array<{ unitCostCents: number | null }> }>(
  shipment: T,
  actor: UserSessionContext
): T {
  if (hasPermission(actor, PERMISSIONS.INVENTORY_COST_VIEW)) return shipment;
  return { ...shipment, items: shipment.items.map((item) => ({ ...item, unitCostCents: null })) };
}
