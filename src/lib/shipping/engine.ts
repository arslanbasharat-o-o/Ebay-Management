import { buildShipmentReadScopeFilter } from "./scoping";
/**
 * Outbound shipping: order creation, picking, packing, dispatch, and cancellation.
 *
 * Shipment numbers are gapless (SHIP-YYYY-XXXXXX). Creating an order reserves
 * stock, dispatch deducts it, and cancellation releases it.
 */

import { eq, and, sql, inArray, desc } from "drizzle-orm";
import { db, type DrizzleTransaction } from "@/lib/db";
import {
  outboundShipments,
  outboundShipmentItems,
  dispositionItems,
  shipmentPicks,
  inventoryBalances,
  inventoryMovements,
  inventoryMovementSerializedItems,
  serializedUnits,
  warehouseLocations,
  attachments,
} from "@/lib/db/schema";
import {
  executeInventoryMovement,
  transitionSerializedUnitState,
} from "@/lib/inventory/ledger";
import { getNextShipmentNumber } from "@/lib/db/sequences";
import {
  assertPermission,
  hasPermission,
  ForbiddenError,
  type UserSessionContext,
} from "@/lib/rbac/permissions";
import { PERMISSIONS, ROLES } from "@/lib/rbac/roles";
import { assertEbayAccountAccess, assertLocationAccess, isLocationScopedOperationalUser } from "@/lib/rbac/scoping";
import { recordAuditLog } from "@/lib/audit/logger";
import { publishWorkflowNotification } from "@/lib/notifications/service";
import { validateCarrierTrackingNumber } from "@/lib/tracking/validation";
import { TrackingError } from "@/lib/tracking/seventeen-track";
import {
  canPerformShipmentAction,
  canTransitionShipment,
  getShipmentStatusAfterPicking,
  OPEN_SHIPMENT_STATUSES,
  PACKING_DOCUMENT_STATUSES,
  SHIPMENT_RESERVATION_STATUSES,
  type ShipmentAction,
  type ShipmentStatus,
} from "./states";

export type { ShipmentStatus } from "./states";

export class ShippingError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(message: string, statusCode = 400, code = "SHIPPING_ERROR") {
    super(message);
    this.name = "ShippingError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

export class ShipmentNotFoundError extends ShippingError {
  constructor(shipmentId: string) {
    super("Couldn't find this shipment. Reload the page and try again.", 404, "SHIPMENT_NOT_FOUND");
    this.name = "ShipmentNotFoundError";
  }
}

export class PackingBlockedIncompletePickError extends ShippingError {
  constructor(message: string) {
    super(message, 422, "PACKING_BLOCKED_INCOMPLETE_PICK");
    this.name = "PackingBlockedIncompletePickError";
  }
}

export class PartialPickPackingBlockedError extends PackingBlockedIncompletePickError {
  constructor(message: string) {
    super(message);
    this.name = "PartialPickPackingBlockedError";
  }
}

export class SerializedScanRequiredError extends ShippingError {
  constructor(sku: string) {
    super(
      `Scan the serial number for each ${sku} item. Use the item code for items without serial numbers.`,
      422,
      "SERIALIZED_SCAN_REQUIRED"
    );
    this.name = "SerializedScanRequiredError";
  }
}

export class ShipmentNotPackedError extends ShippingError {
  constructor(message: string) {
    super(message, 409, "SHIPMENT_NOT_PACKED");
    this.name = "ShipmentNotPackedError";
  }
}

export class CannotCancelDispatchedShipmentError extends ShippingError {
  constructor(message = "This shipment has already been shipped, so it can't be canceled.") {
    super(message, 409, "CANNOT_CANCEL_DISPATCHED_SHIPMENT");
    this.name = "CannotCancelDispatchedShipmentError";
  }
}

export class InvalidShipmentStateError extends ShippingError {
  constructor(message: string) {
    super(message, 409, "INVALID_SHIPMENT_STATE");
    this.name = "InvalidShipmentStateError";
  }
}

export class InvalidPickBarcodeError extends ShippingError {
  constructor(message: string) {
    super(message, 400, "INVALID_PICK_BARCODE");
    this.name = "InvalidPickBarcodeError";
  }
}

export class DuplicatePickError extends ShippingError {
  constructor(message = "This item has already been gathered for the shipment.") {
    super(message, 409, "DUPLICATE_PICK");
    this.name = "DuplicatePickError";
  }
}

export class PickQuantityExceededError extends ShippingError {
  constructor(message = "You have gathered more items than this shipment needs.") {
    super(message, 400, "PICK_QUANTITY_EXCEEDED");
    this.name = "PickQuantityExceededError";
  }
}

export class InvalidPackageWeightError extends ShippingError {
  constructor(message = "Enter a package weight greater than 0.") {
    super(message, 400, "INVALID_PACKAGE_WEIGHT");
    this.name = "InvalidPackageWeightError";
  }
}

export class MissingTrackingNumberError extends ShippingError {
  constructor(message = "Enter a tracking number before marking this shipment as shipped.") {
    super(message, 400, "MISSING_TRACKING_NUMBER");
    this.name = "MissingTrackingNumberError";
  }
}

export class InvalidCarrierError extends ShippingError {
  constructor(message = "Choose a delivery company.") {
    super(message, 400, "INVALID_CARRIER");
    this.name = "InvalidCarrierError";
  }
}

export type Carrier = "USPS" | "UPS" | "FEDEX" | "DHL" | "OTHER";

export interface ShippingAddress {
  name?: string | null;
  street1?: string | null;
  street2?: string | null;
  city?: string | null;
  state?: string | null;
  postalCode?: string | null;
  country?: string | null;
  phone?: string | null;
}

export interface CreateShipmentItemInput {
  sku: string;
  quantity: number;
  locationId?: string | null;
  serializedUnitIds?: string[];
  isSerialized?: boolean;
}

export interface CreateShipmentParams {
  ebayAccountId?: string | null;
  externalOrderId?: string | null;
  customerName?: string | null;
  shippingAddress?: Partial<ShippingAddress> | null;
  carrier?: Carrier | null;
  trackingNumber?: string | null;
  packageCount?: number;
  notes?: string | null;
  items?: CreateShipmentItemInput[];
  purpose?: "ORDER" | "SUPPLIER_RETURN" | "GIFT";
  actorId: string;
  userContext?: UserSessionContext;
  idempotencyKey?: string | null;
}

export interface ConfirmPackingParams {
  shipmentId: string;
  actorId: string;
  packageCount?: number;
  boxType?: string;
  packageWeight?: number | string;
  packageWeightUnit?: "lbs" | "oz" | "kg" | "g";
  dimensions?: { length: number; width: number; height: number; unit?: "in" | "cm" } | null;
  requestLabel?: boolean;
  notes?: string | null;
  shippingLabelAttachmentId?: string | null;
  packedItems?: Array<{
    itemId: string;
    packedQuantity: number;
  }>;
  userContext?: UserSessionContext;
}

export interface ConfirmDispatchParams {
  shipmentId: string;
  carrier: Carrier;
  trackingNumber: string;
  shippedDate?: Date | string;
  notes?: string | null;
  actorId: string;
  idempotencyKey?: string;
  userContext?: UserSessionContext;
}

export interface CancelShipmentParams {
  shipmentId: string;
  reason: string;
  actorId: string;
  userContext?: UserSessionContext;
}

export interface ShipmentWithItems {
  id: string;
  shipmentNumber: string;
  ebayAccountId: string | null;
  purpose: "ORDER" | "SUPPLIER_RETURN" | "GIFT";
  vendorId: string | null;
  rmaId: string | null;
  dispositionApprovalId: string | null;
  externalOrderId: string | null;
  customerName: string;
  shippingAddress: any;
  carrier: Carrier | null;
  trackingNumber: string | null;
  trackingStatus: string | null;
  trackingStatusDetail: string | null;
  trackingEventAt: Date | null;
  trackingUpdatedAt: Date | null;
  trackingRegisteredAt: Date | null;
  trackingRegistrationError: string | null;
  deliveredAt: Date | null;
  status: ShipmentStatus;
  packageCount: number;
  shippingLabelAttachmentId: string | null;
  notes: string | null;
  idempotencyKey: string | null;
  createdBy: string;
  dispatchedBy: string | null;
  dispatchedAt: Date | null;
  cancelledAt: Date | null;
  cancellationReason: string | null;
  createdAt: Date;
  updatedAt: Date;
  items: Array<{
    id: string;
    shipmentId: string;
    sku: string;
    requestedQuantity: number;
    pickedQuantity: number;
    packedQuantity: number;
    isSerialized: boolean;
    createdAt: Date;
    updatedAt: Date;
    picks?: Array<any>;
    sourceDispositionItem?: any;
  }>;
  ebayAccount?: any;
  vendor?: any;
  rmaRecord?: any;
  createdByUser?: any;
  dispatchedByUser?: any;
  trackingEvents?: Array<any>;
}

function assertShipmentActionAllowed(
  status: ShipmentStatus,
  action: ShipmentAction,
  message?: string
): void {
  if (!canPerformShipmentAction(status, action)) {
    throw new InvalidShipmentStateError(
      message ?? `You can't update this shipment right now.`
    );
  }
}

function assertShipmentTransition(currentStatus: ShipmentStatus, targetStatus: ShipmentStatus): void {
  if (!canTransitionShipment(currentStatus, targetStatus)) {
    throw new InvalidShipmentStateError(
      "This shipment can't move forward right now. Reload and try again."
    );
  }
}

/**
 * Creates an outbound shipment order with gapless sequential SHIP-YYYY-XXXXXX numbering
 * and atomically reserves required inventory (AVAILABLE -> RESERVED_FOR_SHIPMENT)
 * via executeInventoryMovement.
 */
export async function createShipmentOrder(
  params: CreateShipmentParams,
  externalTx?: DrizzleTransaction
): Promise<ShipmentWithItems> {
  // 1. RBAC Guard
  if (params.userContext) {
    assertPermission(params.userContext, PERMISSIONS.SHIPPING_CREATE_ORDER);
    const requiresAssignedAccount = hasPermission(params.userContext, PERMISSIONS.EBAY_ACCOUNT_VIEW) &&
      !hasPermission(params.userContext, PERMISSIONS.RMA_VIEW_ALL_ACCOUNTS);
    if (requiresAssignedAccount && !params.ebayAccountId?.trim()) {
      throw new ShippingError(
        "Choose an eBay account before creating this shipment.",
        400,
        "EBAY_ACCOUNT_REQUIRED"
      );
    }
    if (params.ebayAccountId) {
      assertEbayAccountAccess(params.userContext, params.ebayAccountId);
    }
  }

  // 2. Input Validation
  const resolvedCustomerName =
    params.customerName?.trim() ||
    (params.externalOrderId?.trim() ? `Order ${params.externalOrderId.trim()}` : "Shipment Order");

  if (params.purpose === "GIFT") {
    if (!params.externalOrderId?.trim()) {
      throw new ShippingError("Enter the eBay order number for the gift shipment.", 400, "ORDER_NUMBER_REQUIRED");
    }
    if (!params.ebayAccountId?.trim()) {
      throw new ShippingError("Choose an eBay account for the gift shipment.", 400, "EBAY_ACCOUNT_REQUIRED");
    }
    if (!params.carrier) {
      throw new ShippingError("Select a delivery company for the gift shipment.", 400, "CARRIER_REQUIRED");
    }
    if (!params.trackingNumber?.trim()) {
      throw new ShippingError("Enter a tracking number for the gift shipment.", 400, "TRACKING_NUMBER_REQUIRED");
    }
  } else {
    if (!params.items || !Array.isArray(params.items) || params.items.length === 0) {
      throw new ShippingError("Add at least one item to the shipment.", 400, "EMPTY_LINE_ITEMS");
    }

    for (const item of params.items) {
      if (!item.sku || !item.sku.trim()) {
        throw new ShippingError("Enter an item code for each item.", 400, "INVALID_SKU");
      }
      if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
        throw new ShippingError(
          `Enter a whole-number quantity greater than 0 for ${item.sku}.`,
          400,
          "INVALID_QUANTITY"
        );
      }
    }
  }

  if (params.packageCount !== undefined && (!Number.isInteger(params.packageCount) || params.packageCount < 1)) {
    throw new ShippingError("Enter a package count of 1 or more.", 400, "INVALID_PACKAGE_COUNT");
  }

  let normalizedInputTracking: string | null = null;
  if (params.trackingNumber?.trim()) {
    try {
      normalizedInputTracking = validateCarrierTrackingNumber(params.trackingNumber, params.carrier);
    } catch (err) {
      if (err instanceof TrackingError) {
        throw new ShippingError(err.message, err.statusCode, "INVALID_TRACKING_NUMBER");
      }
      throw err;
    }
  }

  // 3. Idempotency Check on existing shipment
  if (params.idempotencyKey?.trim()) {
    const existing = await (externalTx ?? db)
      .select()
      .from(outboundShipments)
      .where(eq(outboundShipments.idempotencyKey, params.idempotencyKey.trim()))
      .limit(1);

    if (existing[0]) {
      return getShipmentById(existing[0].id, externalTx);
    }
  }

  // 4. Execution inside Transaction
  const runner = async (tx: DrizzleTransaction): Promise<ShipmentWithItems> => {
    // A. Generate gapless shipment number
    const shipmentNumber = await getNextShipmentNumber(tx);

    if (params.purpose === "GIFT") {
      const [shipment] = await tx
        .insert(outboundShipments)
        .values({
          shipmentNumber,
          ebayAccountId: params.ebayAccountId?.trim() || null,
          externalOrderId: params.externalOrderId?.trim() || null,
          customerName: resolvedCustomerName,
          shippingAddress: params.shippingAddress || {},
          carrier: params.carrier || null,
          trackingNumber: normalizedInputTracking,
          status: "PENDING",
          purpose: "GIFT",
          packageCount: params.packageCount ?? 1,
          notes: params.notes?.trim() || null,
          idempotencyKey: params.idempotencyKey?.trim() || null,
          createdBy: params.actorId,
        })
        .returning();

      if (!shipment) {
        throw new ShippingError("Couldn't create this shipment. Try again.", 500);
      }

      await tx
        .insert(outboundShipmentItems)
        .values({
          shipmentId: shipment.id,
          sku: "GIFT",
          requestedQuantity: 1,
          pickedQuantity: 1,
          packedQuantity: 0,
          isSerialized: false,
        });

      await recordAuditLog(
        {
          actorId: params.actorId,
          actorEmail: params.userContext?.email,
          actorRole: params.userContext?.role,
          action: "SHIPMENT_ORDER_CREATED",
          entityType: "SHIPMENT_ORDER",
          entityId: shipment.id,
          metadata: {
            shipmentNumber,
            purpose: "GIFT",
            ebayAccountId: shipment.ebayAccountId,
            externalOrderId: shipment.externalOrderId,
            customerName: shipment.customerName,
            packageCount: shipment.packageCount,
          },
        },
        tx
      );

      await publishWorkflowNotification({
        category: "SHIPPING", type: "SHIPMENT_READY_TO_PACK", title: "Gift shipment ready to pack",
        message: `${shipmentNumber} (${resolvedCustomerName}) is ready for packing.`,
        linkUrl: `/shipping/${shipment.id}`, excludeUserId: params.actorId,
        requiredPermissions: [PERMISSIONS.SHIPPING_PACK],
      }, tx);
      return getShipmentById(shipment.id, tx);
    }

    // B. Resolve warehouse location for each line item and verify stock availability
    interface ResolvedItemReservation {
      item: CreateShipmentItemInput;
      locationId: string;
      serializedUnitIds?: string[];
    }

    const resolvedItems: ResolvedItemReservation[] = [];
    const plannedByBalance = new Map<string, number>();
    const orderItems = params.items ?? [];

    // Reserve the planned stock for explicitly selected locations first so an
    // earlier auto-allocated line cannot consume stock promised to a later line.
    for (const item of orderItems) {
      const locationId = item.locationId?.trim();
      if (!locationId) continue;

      const [balance] = await tx
        .select()
        .from(inventoryBalances)
        .where(
          and(
            eq(inventoryBalances.sku, item.sku.trim().toUpperCase()),
            eq(inventoryBalances.locationId, locationId),
            eq(inventoryBalances.state, "AVAILABLE")
          )
        );
      if (balance) {
        plannedByBalance.set(
          balance.id,
          (plannedByBalance.get(balance.id) ?? 0) + item.quantity
        );
      }
    }

    for (const item of orderItems) {
      const normSku = item.sku.trim().toUpperCase();

      let targetLocId = item.locationId?.trim();
      if (!targetLocId) {
        // Query balances for this SKU with AVAILABLE state
        const availableRows = await tx
          .select()
          .from(inventoryBalances)
          .where(
            and(
              eq(inventoryBalances.sku, normSku),
              eq(inventoryBalances.state, "AVAILABLE")
            )
          )
          .orderBy(desc(inventoryBalances.quantityOnHand));

        const remainingForRow = (row: (typeof availableRows)[number]) =>
          row.quantityOnHand - row.quantityAllocated - (plannedByBalance.get(row.id) ?? 0);
        const candidate = availableRows.find((row) => remainingForRow(row) >= item.quantity);

        if (!candidate) {
          const totalAvailable = Math.max(0, ...availableRows.map(remainingForRow));
          throw new ShippingError(
            `There isn't enough stock for ${normSku} in one work area. ${totalAvailable} available; ${item.quantity} needed.`,
            422,
            "INSUFFICIENT_STOCK"
          );
        }

        targetLocId = candidate.locationId;
        plannedByBalance.set(
          candidate.id,
          (plannedByBalance.get(candidate.id) ?? 0) + item.quantity
        );
      }

      resolvedItems.push({
        item: { ...item, sku: normSku },
        locationId: targetLocId,
        serializedUnitIds: item.serializedUnitIds,
      });
    }

    // C. Create Outbound Shipment Record
    const [shipment] = await tx
      .insert(outboundShipments)
      .values({
        shipmentNumber,
        ebayAccountId: params.ebayAccountId?.trim() || null,
        externalOrderId: params.externalOrderId?.trim() || null,
        customerName: resolvedCustomerName,
        shippingAddress: params.shippingAddress || {},
        carrier: params.carrier || null,
        trackingNumber: normalizedInputTracking,
        status: "PENDING",
        packageCount: params.packageCount ?? 1,
        notes: params.notes?.trim() || null,
        idempotencyKey: params.idempotencyKey?.trim() || null,
        createdBy: params.actorId,
      })
      .returning();

    if (!shipment) {
      throw new ShippingError("Couldn't create this shipment. Try again.", 500);
    }

    // D. Create Line Items and Execute Inventory Reservations
    const createdItems: Array<typeof outboundShipmentItems.$inferSelect> = [];

    for (const res of resolvedItems) {
      const isSerialized = Boolean(
        res.item.isSerialized || (res.serializedUnitIds && res.serializedUnitIds.length > 0)
      );

      const [lineItem] = await tx
        .insert(outboundShipmentItems)
        .values({
          shipmentId: shipment.id,
          sku: res.item.sku,
          requestedQuantity: res.item.quantity,
          pickedQuantity: 0,
          packedQuantity: 0,
          isSerialized,
        })
        .returning();

      if (!lineItem) {
      throw new ShippingError("Couldn't add an item to this shipment. Try again.", 500);
      }

      createdItems.push(lineItem);

      // Execute atomic reservation movement: AVAILABLE -> RESERVED_FOR_SHIPMENT
      await executeInventoryMovement(
        {
          sku: res.item.sku,
          quantity: res.item.quantity,
          sourceLocationId: res.locationId,
          sourceState: "AVAILABLE",
          destinationLocationId: res.locationId,
          destinationState: "RESERVED_FOR_SHIPMENT",
          movementType: "SHIPMENT_RESERVATION",
          sourceReferenceType: "SHIPMENT",
          sourceReferenceId: shipment.id,
          actorId: params.actorId,
          actorEmail: params.userContext?.email,
          actorRole: params.userContext?.role,
          reason: `Outbound reservation for shipment ${shipmentNumber}`,
          idempotencyKey: `SHIP_RES:${shipment.id}:${lineItem.id}:${res.locationId}`,
          serializedUnitIds: res.serializedUnitIds,
        },
        tx
      );
    }

    // E. Audit Log
    await recordAuditLog(
      {
        actorId: params.actorId,
        actorEmail: params.userContext?.email,
        actorRole: params.userContext?.role,
        action: "SHIPMENT_CREATED",
        entityType: "SHIPMENT_ORDER",
        entityId: shipment.id,
        newValues: {
          shipmentNumber,
          status: "PENDING",
          customerName: resolvedCustomerName,
          ebayAccountId: shipment.ebayAccountId,
          externalOrderId: shipment.externalOrderId,
          carrier: shipment.carrier,
          trackingNumber: shipment.trackingNumber,
          itemCount: createdItems.length,
          items: resolvedItems.map(({ item, locationId }) => ({
            sku: item.sku,
            quantity: item.quantity,
            locationId,
            serializedUnitCount: item.serializedUnitIds?.length ?? 0,
          })),
        },
      },
      tx
    );

    if (shipment.status === "PENDING") {
      await publishWorkflowNotification(
        {
          category: "SHIPPING",
          type: "SHIPMENT_READY_TO_PICK",
          title: "New shipment to pick",
          message: `${shipmentNumber} (${resolvedCustomerName}) is ready to pick and pack.`,
          linkUrl: `/shipping/${shipment.id}`,
          roles: [ROLES.WAREHOUSE_STAFF],
          excludeUserId: params.actorId,
        },
        tx
      );
    }

    return {
      ...shipment,
      status: shipment.status as ShipmentStatus,
      carrier: shipment.carrier as Carrier | null,
      items: createdItems,
    };
  };

  if (externalTx) {
    return runner(externalTx);
  }
  return db.transaction(runner);
}

/**
 * Confirms picking for line items directly (e.g. from pick runner workstation).
 */
export async function confirmPickLines(
  params: {
    shipmentId: string;
    picks: Array<{
      itemId: string;
      quantity: number;
      locationId?: string;
      serializedUnitIds?: string[];
    }>;
    actorId: string;
    userContext?: UserSessionContext;
  },
  externalTx?: DrizzleTransaction
): Promise<ShipmentWithItems> {
  if (params.userContext) {
    assertPermission(params.userContext, PERMISSIONS.SHIPPING_PICK);
  }

  const runner = async (tx: DrizzleTransaction): Promise<ShipmentWithItems> => {
    const [lockedShipment] = await tx
      .select()
      .from(outboundShipments)
      .where(eq(outboundShipments.id, params.shipmentId))
      .for("update");
    const shipment = lockedShipment ? await tx.query.outboundShipments.findFirst({
      where: eq(outboundShipments.id, params.shipmentId),
      with: { items: { with: { sourceDispositionItem: true } } },
    }) : undefined;

    if (!shipment) {
      throw new ShipmentNotFoundError(params.shipmentId);
    }
    if (params.userContext) {
      await assertShipmentLocationAccess(shipment.id, params.userContext, tx);
    }
    const isSupplierReturn = shipment.purpose === "SUPPLIER_RETURN";
    if (isSupplierReturn && shipment.status === "DRAFT") {
      throw new InvalidShipmentStateError("Add the supplier-provided return label before warehouse picking.");
    }

    assertShipmentActionAllowed(
      shipment.status as ShipmentStatus,
      "PICK",
      "You can't gather items for this shipment right now."
    );

    const hadUnpickedBefore = shipment.items.some(item => item.pickedQuantity < item.requestedQuantity);
    const pickDetails: Array<Record<string, unknown>> = [];

    for (const pickInput of params.picks) {
      const item = shipment.items.find((i) => i.id === pickInput.itemId);
      if (!item) {
        throw new ShippingError("Couldn't find that item in this shipment. Reload the page and try again.", 404);
      }

      if (pickInput.quantity <= 0) {
        throw new ShippingError("Enter a quantity greater than 0.", 400);
      }
      if (item.isSerialized && (!pickInput.serializedUnitIds || pickInput.serializedUnitIds.length === 0)) {
        throw new SerializedScanRequiredError(item.sku);
      }

      let reservedLocationId: string | null | undefined;
      if (isSupplierReturn) {
        reservedLocationId = item.sourceDispositionItem?.targetLocationId;
      } else {
        const reservations = await tx
          .select()
          .from(inventoryMovements)
          .where(
            and(
              eq(inventoryMovements.sourceReferenceType, "SHIPMENT"),
              eq(inventoryMovements.sourceReferenceId, shipment.id),
              eq(inventoryMovements.sku, item.sku),
              eq(inventoryMovements.movementType, "SHIPMENT_RESERVATION")
            )
          );
        const reservation = reservations.find((movement) =>
          movement.idempotencyKey.startsWith(`SHIP_RES:${shipment.id}:${item.id}:`)
        );
        reservedLocationId = reservation?.destinationLocationId || reservation?.sourceLocationId;
      }
      if (!reservedLocationId) {
        throw new ShippingError(`Couldn't find the work area for ${item.sku}. Reload and try again.`, 400);
      }
      if (pickInput.locationId && pickInput.locationId.toLowerCase() !== reservedLocationId.toLowerCase()) {
        throw new ShippingError("Choose the work area set aside for this shipment.", 400, "PICK_LOCATION_MISMATCH");
      }
      const pickLocationId = reservedLocationId;
      const [location] = await tx
        .select()
        .from(warehouseLocations)
        .where(eq(warehouseLocations.id, pickLocationId))
        .limit(1);
      if (!location) {
        throw new ShippingError("Couldn't find the work area for this shipment. Reload and try again.", 404, "PICK_LOCATION_NOT_FOUND");
      }
      if (params.userContext) assertLocationAccess(params.userContext, pickLocationId, location.locationType);

      const previousPicked = item.pickedQuantity;
      const newPicked = previousPicked + pickInput.quantity;
      if (newPicked > item.requestedQuantity) {
        throw new PickQuantityExceededError(
          `You have gathered ${newPicked} ${item.sku} items, but this shipment needs ${item.requestedQuantity}.`
        );
      }
      item.pickedQuantity = newPicked;

      await tx
        .update(outboundShipmentItems)
        .set({
          pickedQuantity: newPicked,
          updatedAt: new Date(),
        })
        .where(eq(outboundShipmentItems.id, item.id));

      if (pickInput.serializedUnitIds && pickInput.serializedUnitIds.length > 0) {
        if (pickInput.serializedUnitIds.length !== pickInput.quantity) {
          throw new ShippingError(
            "Choose one serial number for each item you gather.",
            400
          );
        }

        for (const sUnitId of pickInput.serializedUnitIds) {
          const [sUnit] = await tx
            .select()
            .from(serializedUnits)
            .where(eq(serializedUnits.id, sUnitId))
            .for("update");

          if (!sUnit) {
            throw new ShippingError("Couldn't find one of the selected items. Reload the page and try again.", 404);
          }

          if (sUnit.sku.toUpperCase() !== item.sku.toUpperCase()) {
            throw new ShippingError(
              "This item doesn't match the shipment details.",
              400
            );
          }
          if (sUnit.currentLocationId !== reservedLocationId) {
            throw new ShippingError(
              "This item is not in the work area set aside for this shipment.",
              400,
              "PICK_LOCATION_MISMATCH"
            );
          }

          // Cross-shipment active pick check
          const activePick = await tx
            .select({
              pickId: shipmentPicks.id,
              shipmentNumber: outboundShipments.shipmentNumber,
            })
            .from(shipmentPicks)
            .innerJoin(outboundShipmentItems, eq(shipmentPicks.shipmentItemId, outboundShipmentItems.id))
            .innerJoin(outboundShipments, eq(outboundShipmentItems.shipmentId, outboundShipments.id))
            .where(
              and(
                eq(shipmentPicks.serializedUnitId, sUnit.id),
                inArray(outboundShipments.status, [...SHIPMENT_RESERVATION_STATUSES])
              )
            )
            .limit(1);

          if (activePick[0]) {
            throw new DuplicatePickError(
              `This item has already been gathered for shipment ${activePick[0].shipmentNumber}.`
            );
          }

          const isValidUnitState = isSupplierReturn
            ? sUnit.currentState === "VENDOR_RETURN_PENDING"
            : sUnit.currentState === "AVAILABLE" || sUnit.currentState === "RESERVED_FOR_SHIPMENT";
          if (!isValidUnitState) {
            throw new InvalidPickBarcodeError(
              "This item can't be shipped right now."
            );
          }

          if (sUnit.currentState === "AVAILABLE") {
            await transitionSerializedUnitState({
              tx,
              serializedUnitId: sUnit.id,
              expectedState: "AVAILABLE",
              targetState: "RESERVED_FOR_SHIPMENT",
            });
          }

          const unitLocId = reservedLocationId;

          await tx.insert(shipmentPicks).values({
            shipmentItemId: item.id,
            serializedUnitId: sUnit.id,
            locationId: unitLocId,
            quantityPicked: 1,
            pickedBy: params.actorId,
            barcodeScanned: sUnit.serialNumber || sUnit.id,
          });
        }
      } else {
        await tx.insert(shipmentPicks).values({
          shipmentItemId: item.id,
          serializedUnitId: null,
          locationId: pickLocationId,
          quantityPicked: pickInput.quantity,
          pickedBy: params.actorId,
          barcodeScanned: item.sku,
        });
      }
      pickDetails.push({
        shipmentItemId: item.id,
        sku: item.sku,
        quantityPicked: pickInput.quantity,
        previousPickedQuantity: previousPicked,
        totalPickedQuantity: newPicked,
        requestedQuantity: item.requestedQuantity,
        locationId: pickLocationId,
        serializedUnitIds: pickInput.serializedUnitIds ?? [],
      });
    }

    // Refresh items to compute status
    const updatedItems = await tx
      .select()
      .from(outboundShipmentItems)
      .where(eq(outboundShipmentItems.shipmentId, shipment.id));

    const totalReq = updatedItems.reduce((acc, i) => acc + i.requestedQuantity, 0);
    const totalPick = updatedItems.reduce((acc, i) => acc + i.pickedQuantity, 0);

    const newStatus = getShipmentStatusAfterPicking(totalReq, totalPick);
    assertShipmentTransition(shipment.status as ShipmentStatus, newStatus);

    await tx
      .update(outboundShipments)
      .set({
        status: newStatus,
        updatedAt: new Date(),
      })
      .where(eq(outboundShipments.id, shipment.id));

    await recordAuditLog({
      actorId: params.actorId,
      actorEmail: params.userContext?.email,
      actorRole: params.userContext?.role,
      action: "SHIPMENT_ITEMS_PICKED",
      entityType: "SHIPMENT_ORDER",
      entityId: shipment.id,
      oldValues: { status: shipment.status },
      newValues: {
        status: newStatus,
        pickedQuantity: totalPick,
        requestedQuantity: totalReq,
        pickedItems: pickDetails,
      },
      metadata: { shipmentNumber: shipment.shipmentNumber },
    }, tx);

    if (totalPick === totalReq && hadUnpickedBefore) {
      await publishWorkflowNotification({
        category: "SHIPPING", type: "SHIPMENT_READY_TO_PACK", title: "Shipment ready to pack",
        message: `${shipment.shipmentNumber} has all items picked and is ready for packing.`,
        linkUrl: `/shipping/${shipment.id}`, excludeUserId: params.actorId,
        requiredPermissions: [PERMISSIONS.SHIPPING_PACK],
      }, tx);
    }
    return getShipmentById(shipment.id, tx);
  };

  if (externalTx) return runner(externalTx);
  return db.transaction(runner);
}

/**
 * Confirms packing and sets the shipment to PACKED.
 *
 * Blocked while any line is partially picked or unpicked. Records package
 * count, box type, weight, notes, and an optional label.
 */
export async function confirmPacking(
  params: ConfirmPackingParams,
  externalTx?: DrizzleTransaction
): Promise<ShipmentWithItems> {
  // 1. RBAC Guard
  if (params.userContext) {
    assertPermission(params.userContext, PERMISSIONS.SHIPPING_PACK);
  }

  // 2. Validate package count and weight
  if (params.packageCount !== undefined && (!Number.isInteger(params.packageCount) || params.packageCount < 1)) {
    throw new ShippingError("Enter a package count of 1 or more.", 400, "INVALID_PACKAGE_COUNT");
  }

  if (params.packageWeight !== undefined) {
    const numWeight = Number(params.packageWeight);
    if (isNaN(numWeight) || numWeight <= 0) {
      throw new InvalidPackageWeightError("Enter a package weight greater than 0.");
    }
  }

  let normalizedDimensions: { length: number; width: number; height: number; unit: "in" | "cm" } | undefined;
  if (params.dimensions) {
    const length = Number(params.dimensions.length);
    const width = Number(params.dimensions.width);
    const height = Number(params.dimensions.height);
    if (
      !Number.isFinite(length) || length <= 0 ||
      !Number.isFinite(width) || width <= 0 ||
      !Number.isFinite(height) || height <= 0
    ) {
      throw new ShippingError(
        "Enter package length, width, and height greater than 0.",
        400,
        "INVALID_DIMENSIONS"
      );
    }
    normalizedDimensions = {
      length,
      width,
      height,
      unit: params.dimensions.unit === "cm" ? "cm" : "in",
    };
  }

  if (params.requestLabel) {
    if (!normalizedDimensions) {
      throw new ShippingError(
        "Enter package dimensions (L × W × H) before requesting a label.",
        400,
        "DIMENSIONS_REQUIRED"
      );
    }
    if (params.packageWeight === undefined || Number(params.packageWeight) <= 0) {
      throw new InvalidPackageWeightError(
        "Enter package weight before requesting a label."
      );
    }
  }

  const targetStatus: ShipmentStatus = params.requestLabel ? "AWAITING_LABEL" : "PACKED";

  const runner = async (tx: DrizzleTransaction): Promise<ShipmentWithItems> => {
    // 3. Load shipment with items
    const [lockedShipment] = await tx
      .select()
      .from(outboundShipments)
      .where(eq(outboundShipments.id, params.shipmentId))
      .for("update");
    const shipment = lockedShipment ? await tx.query.outboundShipments.findFirst({
      where: eq(outboundShipments.id, params.shipmentId), with: { items: true },
    }) : undefined;

    if (!shipment) {
      throw new ShipmentNotFoundError(params.shipmentId);
    }
    if (params.userContext) {
      await assertShipmentLocationAccess(shipment.id, params.userContext, tx);
    }

    if (params.shippingLabelAttachmentId) {
      const labelAttachment = await tx.query.attachments.findFirst({
        where: and(
          eq(attachments.id, params.shippingLabelAttachmentId),
          eq(attachments.entityType, "SHIPMENT_ORDER"),
          eq(attachments.entityId, shipment.id),
          eq(attachments.category, "CARRIER_LABEL")
        ),
      });
      if (!labelAttachment) {
        throw new ShippingError(
          "Choose a shipping label uploaded for this shipment.",
          400,
          "INVALID_SHIPPING_LABEL_ATTACHMENT"
        );
      }
    }

    if (shipment.status === "DISPATCHED" || shipment.status === "DELIVERED" || shipment.status === "CANCELLED") {
      throw new InvalidShipmentStateError("You can't pack this shipment right now.");
    }

    // Block packing while any line is partially picked or unpicked.
    let missingTotal = 0;
    const missingLines: string[] = [];

    for (const item of shipment.items) {
      if (item.pickedQuantity < item.requestedQuantity) {
        const diff = item.requestedQuantity - item.pickedQuantity;
        missingTotal += diff;
        missingLines.push(`${item.sku} (${diff} missing)`);
      }
    }

    if (missingTotal > 0) {
      throw new PartialPickPackingBlockedError(
        `This shipment is missing ${missingTotal} items and can't be packed yet. Gather: ${missingLines.join(", ")}.`
      );
    }

    assertShipmentActionAllowed(shipment.status as ShipmentStatus, "PACK");
    assertShipmentTransition(shipment.status as ShipmentStatus, targetStatus);

    // 5. Update packed quantities
    if (params.packedItems !== undefined) {
      if (
        params.packedItems.length !== shipment.items.length ||
        new Set(params.packedItems.map((item) => item.itemId)).size !== shipment.items.length
      ) {
        throw new ShippingError(
          "Add each item once with the number packed.",
          400,
          "INCOMPLETE_PACKED_ITEMS"
        );
      }
      for (const pItem of params.packedItems) {
        const item = shipment.items.find((i) => i.id === pItem.itemId);
        if (!item) {
          throw new ShippingError("Couldn't find that item in this shipment. Reload the page and try again.", 404);
        }
        if (!Number.isInteger(pItem.packedQuantity) || pItem.packedQuantity <= 0) {
          throw new ShippingError(`Enter at least one item for ${item.sku}.`, 400);
        }
        if (pItem.packedQuantity !== item.pickedQuantity) {
          throw new ShippingError(
            `The number packed for ${item.sku} must match the number gathered (${item.pickedQuantity}).`,
            400
          );
        }

        await tx
          .update(outboundShipmentItems)
          .set({
            packedQuantity: pItem.packedQuantity,
            updatedAt: new Date(),
          })
          .where(eq(outboundShipmentItems.id, item.id));
      }
    } else {
      // Default: set packedQuantity = pickedQuantity for all items
      for (const item of shipment.items) {
        await tx
          .update(outboundShipmentItems)
          .set({
            packedQuantity: item.pickedQuantity,
            updatedAt: new Date(),
          })
          .where(eq(outboundShipmentItems.id, item.id));
      }
    }

    // 6. Build packing notes
    const weightUnit = params.packageWeightUnit ?? "lbs";
    const noteParts: string[] = [];
    if (shipment.notes) noteParts.push(shipment.notes);
    if (params.boxType?.trim()) noteParts.push(`Box: ${params.boxType.trim()}`);
    if (normalizedDimensions) {
      noteParts.push(
        `Dimensions: ${normalizedDimensions.length}×${normalizedDimensions.width}×${normalizedDimensions.height} ${normalizedDimensions.unit}`
      );
    }
    if (params.packageWeight !== undefined) noteParts.push(`Weight: ${params.packageWeight} ${weightUnit}`);
    if (params.notes?.trim()) noteParts.push(`Packer Notes: ${params.notes.trim()}`);

    const combinedNotes = noteParts.length > 0 ? noteParts.join(" | ") : null;

    // 7. Update shipment status and package measurements
    await tx
      .update(outboundShipments)
      .set({
        status: targetStatus,
        packageCount: params.packageCount ?? shipment.packageCount ?? 1,
        packageWeight:
          params.packageWeight !== undefined
            ? String(params.packageWeight)
            : shipment.packageWeight,
        packageWeightUnit:
          params.packageWeight !== undefined
            ? weightUnit
            : shipment.packageWeightUnit,
        dimensions: normalizedDimensions ?? shipment.dimensions,
        labelRequestedAt: params.requestLabel ? new Date() : shipment.labelRequestedAt,
        shippingLabelAttachmentId:
          params.shippingLabelAttachmentId ?? shipment.shippingLabelAttachmentId,
        notes: combinedNotes,
        updatedAt: new Date(),
      })
      .where(eq(outboundShipments.id, shipment.id));

    // 8. Audit Log
    await recordAuditLog(
      {
        actorId: params.actorId,
        actorEmail: params.userContext?.email,
        actorRole: params.userContext?.role,
        action: params.requestLabel ? "SHIPMENT_LABEL_REQUESTED" : "SHIPMENT_PACKED",
        entityType: "SHIPMENT_ORDER",
        entityId: shipment.id,
        newValues: {
          status: targetStatus,
          packageCount: params.packageCount ?? shipment.packageCount ?? 1,
          boxType: params.boxType,
          packageWeight: params.packageWeight,
          packageWeightUnit: params.packageWeight !== undefined ? weightUnit : undefined,
          dimensions: normalizedDimensions,
          packingNotes: params.notes?.trim() || null,
          packedItems: shipment.items.map((item) => ({
            sku: item.sku,
            requestedQuantity: item.requestedQuantity,
            pickedQuantity: item.pickedQuantity,
            packedQuantity: item.pickedQuantity,
          })),
        },
      },
      tx
    );

    if (params.requestLabel && normalizedDimensions && shipment.status !== targetStatus) {
      const dimsLabel = `${normalizedDimensions.length}×${normalizedDimensions.width}×${normalizedDimensions.height} ${normalizedDimensions.unit}`;
      const weightLabel = `${params.packageWeight} ${weightUnit}`;
      await publishWorkflowNotification(
        {
          category: "SHIPPING",
          type: "SHIPPING_NEEDS_LABEL",
          title: "Label needed for shipment",
          message: `${shipment.shipmentNumber} (${shipment.customerName}) needs a shipping label — ${dimsLabel}, ${weightLabel}.`,
          linkUrl: `/shipping/${shipment.id}`,
          roles: [ROLES.LABEL_CREATOR],
          excludeUserId: params.actorId,
        },
        tx
      );
    }

    if (targetStatus === "PACKED" && shipment.status !== "PACKED") {
      await publishWorkflowNotification({
        category: "SHIPPING", type: "SHIPPING_READY_TO_DISPATCH", title: "Shipment ready to ship",
        message: `${shipment.shipmentNumber} is packed and ready to dispatch.`,
        linkUrl: `/shipping/${shipment.id}`, excludeUserId: params.actorId,
        requiredPermissions: [PERMISSIONS.SHIPPING_DISPATCH],
      }, tx);
    }
    return getShipmentById(shipment.id, tx);
  };

  if (externalTx) return runner(externalTx);
  return db.transaction(runner);
}

/**
 * Dispatch confirmation workflow.
 * Deducts stock from RESERVED_FOR_SHIPMENT to SHIPPED atomically.
 * Enforces strict idempotency so duplicate/repeated calls never deduct stock twice.
 */
export async function confirmDispatch(
  params: ConfirmDispatchParams,
  externalTx?: DrizzleTransaction
): Promise<ShipmentWithItems> {
  // 1. RBAC Guard
  if (params.userContext) {
    assertPermission(params.userContext, PERMISSIONS.SHIPPING_DISPATCH);
  }

  // 2. Validate input
  if (!params.trackingNumber || !params.trackingNumber.trim()) {
    throw new MissingTrackingNumberError();
  }

  const validCarriers: Carrier[] = ["USPS", "UPS", "FEDEX", "DHL", "OTHER"];
  if (!validCarriers.includes(params.carrier)) {
    throw new InvalidCarrierError("Choose USPS, UPS, FedEx, DHL, or Other as the delivery company.");
  }

  let cleanTracking: string;
  try {
    cleanTracking = validateCarrierTrackingNumber(params.trackingNumber, params.carrier);
  } catch (err) {
    if (err instanceof TrackingError) {
      throw new ShippingError(err.message, err.statusCode, "INVALID_TRACKING_NUMBER");
    }
    throw err;
  }
  const shippedDate = params.shippedDate ? new Date(params.shippedDate) : new Date();

  const runner = async (tx: DrizzleTransaction): Promise<ShipmentWithItems> => {
    // 3. Acquire row-level lock on the shipment to serialize concurrent dispatch confirmations
    const [lockedShipment] = await tx
      .select()
      .from(outboundShipments)
      .where(eq(outboundShipments.id, params.shipmentId))
      .for("update");

    if (!lockedShipment) {
      throw new ShipmentNotFoundError(params.shipmentId);
    }
    if (params.userContext) {
      await assertShipmentLocationAccess(lockedShipment.id, params.userContext, tx);
    }

    // If already dispatched or delivered, return the shipment without deducting stock again.
    if (lockedShipment.status === "DISPATCHED" || lockedShipment.status === "DELIVERED") {
      return getShipmentById(lockedShipment.id, tx);
    }

    if (lockedShipment.status === "CANCELLED") {
      throw new InvalidShipmentStateError("A canceled shipment can't be marked as shipped.");
    }

    // 5. Must be PACKED before dispatch
    if (lockedShipment.status !== "PACKED") {
      throw new ShipmentNotPackedError(
        lockedShipment.status === "AWAITING_LABEL"
          ? "Add the shipping label before marking this shipment as shipped."
          : "Pack this shipment before marking it as shipped."
      );
    }
    assertShipmentActionAllowed(lockedShipment.status as ShipmentStatus, "DISPATCH");
    assertShipmentTransition(lockedShipment.status as ShipmentStatus, "DISPATCHED");

    // Load shipment with items and picks
    const shipment = await tx.query.outboundShipments.findFirst({
      where: eq(outboundShipments.id, params.shipmentId),
      with: {
        items: {
          with: { picks: true, sourceDispositionItem: true },
        },
      },
    });

    if (!shipment) {
      throw new ShipmentNotFoundError(params.shipmentId);
    }

    // 6. Execute outbound ledger deduction.
    for (const item of shipment.items) {
      const quantityToDeduct = item.packedQuantity > 0 ? item.packedQuantity : item.pickedQuantity;
      if (quantityToDeduct <= 0) continue;

      // Collect serialized unit IDs from picks if any
      const serializedUnitIds = item.picks
        ?.map((p) => p.serializedUnitId)
        .filter((id): id is string => Boolean(id)) || [];

      if (shipment.purpose === "GIFT") {
        continue;
      }

      if (shipment.purpose === "SUPPLIER_RETURN") {
        const dispositionItem = item.sourceDispositionItem;
        const locationId = dispositionItem?.targetLocationId;
        if (!dispositionItem || !locationId) {
          throw new ShippingError(`Couldn't find the supplier-return work area for ${item.sku}.`, 409, "INVALID_SUPPLIER_RETURN_SOURCE");
        }
        if (item.isSerialized && serializedUnitIds.length !== quantityToDeduct) {
          throw new ShippingError(`Scan each serialized ${item.sku} item before dispatch.`, 409, "INCOMPLETE_SERIALIZED_PICK");
        }

        await executeInventoryMovement(
          {
            sku: item.sku,
            quantity: item.isSerialized ? serializedUnitIds.length : quantityToDeduct,
            sourceLocationId: locationId,
            sourceState: "VENDOR_RETURN_PENDING",
            destinationLocationId: locationId,
            destinationState: "SHIPPED",
            movementType: "RTV_TRANSFER",
            sourceReferenceType: "VENDOR_RETURN",
            sourceReferenceId: dispositionItem.id,
            actorId: params.actorId,
            actorEmail: params.userContext?.email,
            actorRole: params.userContext?.role,
            reason: `Supplier return dispatch via ${params.carrier} tracking: ${cleanTracking}`,
            idempotencyKey: `RTV_DISPATCH:${shipment.id}:${item.id}`,
            serializedUnitIds: item.isSerialized ? serializedUnitIds : undefined,
          },
          tx
        );
        continue;
      }

      if (serializedUnitIds.length > 0) {
        // Group serialized units by their currentLocationId
        const sUnits = await tx
          .select()
          .from(serializedUnits)
          .where(inArray(serializedUnits.id, serializedUnitIds));

        const locMap = new Map<string, string[]>();
        for (const u of sUnits) {
          const loc = u.currentLocationId;
          const list = locMap.get(loc) || [];
          list.push(u.id);
          locMap.set(loc, list);
        }

        for (const [locId, uIds] of locMap.entries()) {
          await executeInventoryMovement(
            {
              sku: item.sku,
              quantity: uIds.length,
              sourceLocationId: locId,
              sourceState: "RESERVED_FOR_SHIPMENT",
              destinationLocationId: locId,
              destinationState: "SHIPPED",
              movementType: "SHIPMENT_DISPATCH",
              sourceReferenceType: "SHIPMENT",
              sourceReferenceId: shipment.id,
              actorId: params.actorId,
              actorEmail: params.userContext?.email,
              actorRole: params.userContext?.role,
              reason: `Outbound dispatch via ${params.carrier} tracking: ${cleanTracking}`,
              idempotencyKey: `SHIP_DISP:${shipment.id}:${item.id}:${locId}`,
              serializedUnitIds: uIds,
            },
            tx
          );
        }
      } else {
        // Non-serialized line item: Match only this line's reservation movements.
        const allReservationMovements = await tx
          .select()
          .from(inventoryMovements)
          .where(
            and(
              eq(inventoryMovements.sourceReferenceType, "SHIPMENT"),
              eq(inventoryMovements.sourceReferenceId, shipment.id),
              eq(inventoryMovements.sku, item.sku),
              eq(inventoryMovements.movementType, "SHIPMENT_RESERVATION")
            )
          );
        const resMovs = allReservationMovements.filter((movement) =>
          movement.idempotencyKey.startsWith(`SHIP_RES:${shipment.id}:${item.id}:`)
        );

        const reservedQuantity = resMovs.reduce((sum, movement) => sum + movement.quantity, 0);
        if (reservedQuantity < quantityToDeduct || resMovs.length === 0) {
          throw new ShippingError(`Couldn't set aside enough stock for ${item.sku}. Check the gathered items and try again.`, 409, "INSUFFICIENT_SHIPMENT_RESERVATION");
        }
        let remaining = quantityToDeduct;
        for (const resMov of resMovs) {
          if (remaining <= 0) break;
          const locId = resMov.destinationLocationId || resMov.sourceLocationId;
          if (!locId) throw new ShippingError(`Couldn't find the work area for ${item.sku}.`, 409, "INVALID_SHIPMENT_RESERVATION");
          const toDeduct = Math.min(remaining, resMov.quantity);
          remaining -= toDeduct;

          await executeInventoryMovement(
            {
                sku: item.sku,
                quantity: toDeduct,
                sourceLocationId: locId,
                sourceState: "RESERVED_FOR_SHIPMENT",
                destinationLocationId: locId,
                destinationState: "SHIPPED",
                movementType: "SHIPMENT_DISPATCH",
                sourceReferenceType: "SHIPMENT",
                sourceReferenceId: shipment.id,
                actorId: params.actorId,
                actorEmail: params.userContext?.email,
                actorRole: params.userContext?.role,
                reason: `Outbound dispatch via ${params.carrier} tracking: ${cleanTracking}`,
                idempotencyKey: `SHIP_DISP:${shipment.id}:${item.id}:${locId}:${resMov.id}`,
            },
            tx
          );
        }
      }
    }

    // 7. Update shipment status and carrier tracking
    const noteAdd = params.notes?.trim() ? ` | Dispatch Notes: ${params.notes.trim()}` : "";
    const updatedNotes = shipment.notes ? `${shipment.notes}${noteAdd}` : params.notes?.trim() || null;

    await tx
      .update(outboundShipments)
      .set({
        status: "DISPATCHED",
        carrier: params.carrier,
        trackingNumber: cleanTracking,
        dispatchedBy: params.actorId,
        dispatchedAt: shippedDate,
        notes: updatedNotes,
        // Keep the creation key: overwriting it would let a create retry duplicate the shipment.
        updatedAt: new Date(),
      })
      .where(eq(outboundShipments.id, shipment.id));

    // 8. Audit Log
    await recordAuditLog(
      {
        actorId: params.actorId,
        actorEmail: params.userContext?.email,
        actorRole: params.userContext?.role,
        action: "SHIPMENT_DISPATCHED",
        entityType: "SHIPMENT_ORDER",
        entityId: shipment.id,
        newValues: {
          status: "DISPATCHED",
          carrier: params.carrier,
          trackingNumber: cleanTracking,
          dispatchedAt: shippedDate,
        },
      },
      tx
    );

    await publishWorkflowNotification({
      category: "SHIPPING", type: "SHIPMENT_DISPATCHED", title: "Shipment dispatched",
      message: `${shipment.shipmentNumber} was dispatched via ${params.carrier}.`,
      linkUrl: `/shipping/${shipment.id}`, userIds: [shipment.createdBy], excludeUserId: params.actorId,
    }, tx);
    return getShipmentById(shipment.id, tx);
  };

  if (externalTx) return runner(externalTx);
  return db.transaction(runner);
}

/**
 * Shipment cancellation workflow.
 * Atomically releases eligible reserved inventory from RESERVED_FOR_SHIPMENT back to AVAILABLE.
 * Strictly prohibits cancelling already DISPATCHED shipments (409).
 * Idempotent on repeated calls.
 */
export async function cancelShipment(
  params: CancelShipmentParams,
  externalTx?: DrizzleTransaction
): Promise<ShipmentWithItems> {
  // 1. RBAC Guard
  if (params.userContext) {
    assertPermission(params.userContext, PERMISSIONS.SHIPPING_CANCEL);
  }

  // 2. Validate reason
  if (!params.reason || !params.reason.trim()) {
    throw new ShippingError("Add a reason for canceling this shipment.", 400, "MISSING_CANCELLATION_REASON");
  }

  const cleanReason = params.reason.trim();

  const runner = async (tx: DrizzleTransaction): Promise<ShipmentWithItems> => {
    // 3. Acquire row-level lock on the shipment
    const [lockedShipment] = await tx
      .select()
      .from(outboundShipments)
      .where(eq(outboundShipments.id, params.shipmentId))
      .for("update");

    if (!lockedShipment) {
      throw new ShipmentNotFoundError(params.shipmentId);
    }
    if (lockedShipment.purpose === "SUPPLIER_RETURN") {
      throw new InvalidShipmentStateError("An approved supplier return can't be canceled from shipping.");
    }
    if (params.userContext) {
      await assertShipmentLocationAccess(lockedShipment.id, params.userContext, tx);
    }

    // Already cancelled shipments return immediately.
    if (lockedShipment.status === "CANCELLED") {
      return getShipmentById(lockedShipment.id, tx);
    }

    // A dispatched or delivered shipment cannot be cancelled.
    if (lockedShipment.status === "DISPATCHED" || lockedShipment.status === "DELIVERED") {
      throw new CannotCancelDispatchedShipmentError();
    }
    assertShipmentActionAllowed(lockedShipment.status as ShipmentStatus, "CANCEL");
    assertShipmentTransition(lockedShipment.status as ShipmentStatus, "CANCELLED");

    // Load shipment with items
    const shipment = await tx.query.outboundShipments.findFirst({
      where: eq(outboundShipments.id, params.shipmentId),
      with: { items: true },
    });

    if (!shipment) {
      throw new ShipmentNotFoundError(params.shipmentId);
    }

    // 6. Find all reservation movements for this shipment
    const reservationMovements = await tx
      .select()
      .from(inventoryMovements)
      .where(
        and(
          eq(inventoryMovements.sourceReferenceType, "SHIPMENT"),
          eq(inventoryMovements.sourceReferenceId, shipment.id),
          eq(inventoryMovements.movementType, "SHIPMENT_RESERVATION")
        )
      );

    // Find any already released movements to ensure no double-release
    const existingReleases = await tx
      .select()
      .from(inventoryMovements)
      .where(
        and(
          eq(inventoryMovements.sourceReferenceType, "SHIPMENT"),
          eq(inventoryMovements.sourceReferenceId, shipment.id),
          eq(inventoryMovements.movementType, "SHIPMENT_CANCEL_RELEASE")
        )
      );

    const releasedResIds = new Set(
      existingReleases.map((m) => m.notes?.replace("RELEASE_FOR:", ""))
    );

    // 7. For each unreleased reservation movement, release stock back: RESERVED_FOR_SHIPMENT -> AVAILABLE
    for (const resMov of reservationMovements) {
      if (releasedResIds.has(resMov.id)) continue;

      // Find any serialized unit IDs attached to this movement
      const serializedRows = await tx
        .select()
        .from(inventoryMovementSerializedItems)
        .where(eq(inventoryMovementSerializedItems.inventoryMovementId, resMov.id));

      const serializedUnitIds = serializedRows.map((r) => r.serializedUnitId);

      const locId = resMov.destinationLocationId || resMov.sourceLocationId;
      if (!locId) continue;

      await executeInventoryMovement(
        {
          sku: resMov.sku,
          quantity: resMov.quantity,
          sourceLocationId: locId,
          sourceState: "RESERVED_FOR_SHIPMENT",
          destinationLocationId: locId,
          destinationState: "AVAILABLE",
          movementType: "SHIPMENT_CANCEL_RELEASE",
          sourceReferenceType: "SHIPMENT",
          sourceReferenceId: shipment.id,
          actorId: params.actorId,
          actorEmail: params.userContext?.email,
          actorRole: params.userContext?.role,
          reason: `Shipment cancellation stock release: ${cleanReason}`,
          notes: `RELEASE_FOR:${resMov.id}`,
          idempotencyKey: `SHIP_CANCEL_REL:${shipment.id}:${resMov.id}`,
          serializedUnitIds: serializedUnitIds.length > 0 ? serializedUnitIds : undefined,
        },
        tx
      );
    }

    // 7b. Release any dynamically picked serialized units back to AVAILABLE
    const shipmentItemIds = shipment.items.map((i) => i.id);
    if (shipmentItemIds.length > 0) {
      const picksWithSer = await tx
        .select({
          serializedUnitId: shipmentPicks.serializedUnitId,
        })
        .from(shipmentPicks)
        .where(
          and(
            inArray(shipmentPicks.shipmentItemId, shipmentItemIds),
            sql`${shipmentPicks.serializedUnitId} IS NOT NULL`
          )
        );

      const pickedSerIds = picksWithSer
        .map((p) => p.serializedUnitId)
        .filter((id): id is string => Boolean(id));

      if (pickedSerIds.length > 0) {
        for (const serializedUnitId of pickedSerIds) {
          await transitionSerializedUnitState({
            tx,
            serializedUnitId,
            expectedState: "RESERVED_FOR_SHIPMENT",
            targetState: "AVAILABLE",
            allowAlreadyAtTarget: true,
          });
        }
      }
    }

    // 8. Update shipment to CANCELLED
    await tx
      .update(outboundShipments)
      .set({
        status: "CANCELLED",
        cancelledAt: new Date(),
        cancellationReason: cleanReason,
        updatedAt: new Date(),
      })
      .where(eq(outboundShipments.id, shipment.id));

    // 9. Audit Log
    await recordAuditLog(
      {
        actorId: params.actorId,
        actorEmail: params.userContext?.email,
        actorRole: params.userContext?.role,
        action: "SHIPMENT_CANCELLED",
        entityType: "SHIPMENT_ORDER",
        entityId: shipment.id,
        newValues: {
          status: "CANCELLED",
          cancellationReason: cleanReason,
        },
      },
      tx
    );

    await publishWorkflowNotification({
      category: "SHIPPING", type: "SHIPMENT_CANCELLED", title: "Shipment canceled",
      message: `${shipment.shipmentNumber} was canceled. ${cleanReason}`,
      linkUrl: `/shipping/${shipment.id}`, userIds: [shipment.createdBy], excludeUserId: params.actorId,
    }, tx);
    return getShipmentById(shipment.id, tx);
  };

  if (externalTx) return runner(externalTx);
  return db.transaction(runner);
}

/**
 * Retrieves a complete shipment record by ID, including line items and picks.
 */
export async function getShipmentById(
  shipmentId: string,
  externalTx?: DrizzleTransaction
): Promise<ShipmentWithItems> {
  const client = externalTx ?? db;
  const shipment = await client.query.outboundShipments.findFirst({
    where: eq(outboundShipments.id, shipmentId),
    with: {
      items: {
        with: {
          picks: true,
          sourceDispositionItem: { with: { targetLocation: true } },
        },
      },
      trackingEvents: {
        orderBy: (events, { desc: descOrder }) => [descOrder(events.eventAt), descOrder(events.receivedAt)],
        limit: 20,
      },
      ebayAccount: true,
      vendor: true,
      rmaRecord: true,
      createdByUser: true,
      dispatchedByUser: true,
    },
  });

  if (!shipment) {
    throw new ShipmentNotFoundError(shipmentId);
  }

  return shipment as any;
}

/**
 * Restricts shipment detail reads to shipments whose reservations and picks
 * are entirely within a shipping operator's assigned warehouse locations.
 */
export async function assertShipmentLocationAccess(
  shipmentId: string,
  user: UserSessionContext,
  transaction?: DrizzleTransaction
): Promise<void> {
  if (!isLocationScopedOperationalUser(user)) return;

  const client = transaction ?? db;
  const [lockedShipment] = await client
    .select({ purpose: outboundShipments.purpose })
    .from(outboundShipments)
    .where(eq(outboundShipments.id, shipmentId))
    .limit(1);

  if (lockedShipment?.purpose === "GIFT") {
    return;
  }

  const assigned = user.assignedLocationIds || [];
  if (assigned.length === 0) {
    throw new ForbiddenError("Assign a warehouse work area before accessing shipments.");
  }

  const reservations = await client
    .select({ locationId: inventoryMovements.sourceLocationId })
    .from(inventoryMovements)
    .where(and(
      eq(inventoryMovements.sourceReferenceType, "SHIPMENT"),
      eq(inventoryMovements.sourceReferenceId, shipmentId),
      eq(inventoryMovements.movementType, "SHIPMENT_RESERVATION")
    ));
  const supplierReturnLocations = await client
    .select({ locationId: dispositionItems.targetLocationId })
    .from(outboundShipmentItems)
    .innerJoin(dispositionItems, eq(outboundShipmentItems.sourceDispositionItemId, dispositionItems.id))
    .innerJoin(outboundShipments, eq(outboundShipmentItems.shipmentId, outboundShipments.id))
    .where(and(
      eq(outboundShipmentItems.shipmentId, shipmentId),
      eq(outboundShipments.purpose, "SUPPLIER_RETURN")
    ));
  const picks = await client
    .select({ locationId: shipmentPicks.locationId })
    .from(shipmentPicks)
    .innerJoin(outboundShipmentItems, eq(shipmentPicks.shipmentItemId, outboundShipmentItems.id))
    .where(eq(outboundShipmentItems.shipmentId, shipmentId));
  const locations = [...reservations, ...supplierReturnLocations, ...picks].map((row) => row.locationId);
  if (locations.length === 0 || locations.some((locationId) => !locationId || !assigned.includes(locationId))) {
    throw new ForbiddenError("You don't have access to this shipment's work area.");
  }
}

/**
 * Lists outbound shipments with filtering, search, and pagination.
 */
export async function listShipments(
  filters: {
    status?: ShipmentStatus | "OPEN";
    ebayAccountId?: string;
    search?: string;
    limit?: number;
    offset?: number;
    packingOnly?: boolean;
    userContext?: UserSessionContext;
  } = {}
): Promise<{ shipments: ShipmentWithItems[]; total: number }> {
  const conditions = [];

  if (filters.status === "OPEN") {
    conditions.push(inArray(outboundShipments.status, [...OPEN_SHIPMENT_STATUSES]));
  } else if (filters.status) {
    conditions.push(eq(outboundShipments.status, filters.status));
  }

  if (filters.packingOnly) {
    conditions.push(inArray(outboundShipments.status, [...PACKING_DOCUMENT_STATUSES]));
  }

  if (filters.ebayAccountId) {
    conditions.push(eq(outboundShipments.ebayAccountId, filters.ebayAccountId));
  }

  if (filters.userContext) conditions.push(buildShipmentReadScopeFilter(filters.userContext));

  if (filters.search?.trim()) {
    const term = `%${filters.search.trim()}%`;
    conditions.push(
      sql`(${outboundShipments.shipmentNumber} ILIKE ${term} OR ${outboundShipments.customerName} ILIKE ${term} OR ${outboundShipments.trackingNumber} ILIKE ${term} OR ${outboundShipments.externalOrderId} ILIKE ${term})`
    );
  }

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const [countResultList, matchedIdRows] = await Promise.all([
    db
      .select({ count: sql<number>`count(*)` })
      .from(outboundShipments)
      .where(whereClause),
    db
      .select({ id: outboundShipments.id })
      .from(outboundShipments)
      .where(whereClause)
      .orderBy(desc(outboundShipments.createdAt), desc(outboundShipments.id))
      .limit(filters.limit ?? 50)
      .offset(filters.offset ?? 0),
  ]);

  const total = Number(countResultList[0]?.count ?? 0);
  const matchedIds = matchedIdRows.map((row) => row.id);

  const rows =
    matchedIds.length === 0
      ? []
      : await db.query.outboundShipments.findMany({
          where: inArray(outboundShipments.id, matchedIds),
          orderBy: [desc(outboundShipments.createdAt), desc(outboundShipments.id)],
          with: {
            items: {
              with: {
                picks: true,
                sourceDispositionItem: { with: { targetLocation: true } },
              },
            },
            ebayAccount: true,
          },
        });

  const labelIds = rows
    .map((r) => r.shippingLabelAttachmentId)
    .filter((id): id is string => Boolean(id));

  let labelAttachmentMap: Record<string, any> = {};
  if (labelIds.length > 0) {
    const atts = await db.query.attachments.findMany({
      where: inArray(attachments.id, labelIds),
    });
    labelAttachmentMap = Object.fromEntries(
      atts.map((a) => [
        a.id,
        {
          id: a.id,
          fileName: a.fileName,
          mimeType: a.mimeType,
          fileSizeBytes: a.fileSizeBytes,
          category: a.category,
          viewUrl: `/api/storage/attachment/${a.id}`,
        },
      ])
    );
  }

  const shipments = rows.map((r) => ({
    ...r,
    shippingLabelAttachment: r.shippingLabelAttachmentId
      ? labelAttachmentMap[r.shippingLabelAttachmentId] || null
      : null,
  }));

  return {
    shipments: shipments as any,
    total,
  };
}
