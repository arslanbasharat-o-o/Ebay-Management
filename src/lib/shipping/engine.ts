/**
 * Outbound Warehouse Shipping, Picking, Packing & Dispatch Engine
 *
 * Implements:
 * - F33: Outbound shipment creation with gapless SHIP-YYYY-XXXXXX sequential numbering
 *        and atomic stock reservation (AVAILABLE -> RESERVED_FOR_SHIPMENT).
 * - F34: Item-by-item barcode wedge picking with SKU and IMEI/serial verification.
 * - F35: Partial pick handling (PARTIALLY_PICKED) and strict packing blocking guard (HTTP 409).
 * - F36: Packing workflow with box types, package count, package weight, notes, and label attachments.
 * - F37: Idempotent dispatch confirmation with outbound ledger deduction (RESERVED_FOR_SHIPMENT -> SHIPPED).
 * - F38: Shipment cancellation releasing reserved stock back to AVAILABLE.
 */

import { eq, and, sql, inArray, desc } from "drizzle-orm";
import { db, type DrizzleTransaction } from "@/lib/db";
import {
  outboundShipments,
  outboundShipmentItems,
  shipmentPicks,
  inventoryBalances,
  inventoryMovements,
  inventoryMovementSerializedItems,
  serializedUnits,
  warehouseLocations,
} from "@/lib/db/schema";
import {
  executeInventoryMovement,
  type InventoryState,
} from "@/lib/inventory/ledger";
import { getNextShipmentNumber } from "@/lib/db/sequences";
import { sanitizeBarcodeInput, validateLuhnChecksum } from "@/lib/scanner/barcode";
import {
  assertPermission,
  type UserSessionContext,
} from "@/lib/rbac/permissions";
import { PERMISSIONS, ROLES } from "@/lib/rbac/roles";
import { assertAccountAccess } from "@/lib/rbac/scoping";
import { recordAuditLog } from "@/lib/audit/logger";

// ==============================================================================
// 1. ERROR CLASSES
// ==============================================================================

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
    super(`Shipment order '${shipmentId}' not found.`, 404, "SHIPMENT_NOT_FOUND");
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
      `Line item SKU '${sku}' requires serialized tracking. Please scan the unique unit Serial Number or IMEI, not generic SKU barcode.`,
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
  constructor(message = "Cannot cancel shipment that has already been DISPATCHED.") {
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
  constructor(message = "Item or serialized unit has already been picked for this shipment.") {
    super(message, 409, "DUPLICATE_PICK");
    this.name = "DuplicatePickError";
  }
}

export class PickQuantityExceededError extends ShippingError {
  constructor(message = "Picked quantity exceeds requested quantity for line item.") {
    super(message, 400, "PICK_QUANTITY_EXCEEDED");
    this.name = "PickQuantityExceededError";
  }
}

export class InvalidPackageWeightError extends ShippingError {
  constructor(message = "Package weight must be a positive number.") {
    super(message, 400, "INVALID_PACKAGE_WEIGHT");
    this.name = "InvalidPackageWeightError";
  }
}

export class MissingTrackingNumberError extends ShippingError {
  constructor(message = "Tracking number is required for dispatch confirmation.") {
    super(message, 400, "MISSING_TRACKING_NUMBER");
    this.name = "MissingTrackingNumberError";
  }
}

export class InvalidCarrierError extends ShippingError {
  constructor(message = "Invalid shipping carrier.") {
    super(message, 400, "INVALID_CARRIER");
    this.name = "InvalidCarrierError";
  }
}

// ==============================================================================
// 2. TYPES & INTERFACES
// ==============================================================================

export type Carrier = "USPS" | "UPS" | "FEDEX" | "DHL" | "OTHER";

export type ShipmentStatus =
  | "DRAFT"
  | "PENDING"
  | "PICKING"
  | "PARTIALLY_PICKED"
  | "PACKED"
  | "DISPATCHED"
  | "CANCELLED";

export interface ShippingAddress {
  name?: string | null;
  street1: string;
  street2?: string | null;
  city: string;
  state: string;
  postalCode: string;
  country: string;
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
  customerName: string;
  shippingAddress: ShippingAddress;
  carrier?: Carrier | null;
  trackingNumber?: string | null;
  packageCount?: number;
  notes?: string | null;
  items: CreateShipmentItemInput[];
  actorId: string;
  userContext?: UserSessionContext;
  idempotencyKey?: string | null;
}

export interface VerifyPickItemParams {
  shipmentId: string;
  scannedBarcode: string;
  actorId: string;
  locationId?: string;
  quantity?: number;
  userContext?: UserSessionContext;
}

export interface PickResult {
  success: boolean;
  shipmentId: string;
  shipmentItemId: string;
  sku: string;
  isSerialized: boolean;
  serializedUnitId?: string | null;
  quantityPicked: number;
  itemPickedQuantity: number;
  itemRequestedQuantity: number;
  isItemFullyPicked: boolean;
  isShipmentFullyPicked: boolean;
  shipmentStatus: ShipmentStatus;
}

export interface ConfirmPackingParams {
  shipmentId: string;
  actorId: string;
  packageCount?: number;
  boxType?: string;
  packageWeight?: number | string;
  dimensions?: { length: number; width: number; height: number; unit?: string } | null;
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
  externalOrderId: string | null;
  customerName: string;
  shippingAddress: any;
  carrier: Carrier | null;
  trackingNumber: string | null;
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
  }>;
  ebayAccount?: any;
  createdByUser?: any;
  dispatchedByUser?: any;
}

// ==============================================================================
// 3. CORE SHIPMENT ORDER CREATION (F33)
// ==============================================================================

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
    if (
      params.userContext.role === ROLES.EBAY_ACCOUNT_OPERATOR &&
      !params.ebayAccountId?.trim()
    ) {
      throw new ShippingError(
        "Select an assigned eBay account before creating this shipment.",
        400,
        "EBAY_ACCOUNT_REQUIRED"
      );
    }
    if (params.ebayAccountId) {
      assertAccountAccess(params.userContext, params.ebayAccountId);
    }
  }

  // 2. Input Validation
  if (!params.customerName || !params.customerName.trim()) {
    throw new ShippingError("Customer name is required.", 400, "MISSING_CUSTOMER_NAME");
  }

  if (
    !params.shippingAddress ||
    !params.shippingAddress.street1?.trim() ||
    !params.shippingAddress.city?.trim() ||
    !params.shippingAddress.state?.trim() ||
    !params.shippingAddress.postalCode?.trim() ||
    !params.shippingAddress.country?.trim()
  ) {
    throw new ShippingError(
      "Valid shipping address with street1, city, state, postalCode, and country is required.",
      400,
      "INVALID_SHIPPING_ADDRESS"
    );
  }

  if (!params.items || !Array.isArray(params.items) || params.items.length === 0) {
    throw new ShippingError("Shipment must contain at least one line item.", 400, "EMPTY_LINE_ITEMS");
  }

  for (const item of params.items) {
    if (!item.sku || !item.sku.trim()) {
      throw new ShippingError("Each item must have a valid SKU.", 400, "INVALID_SKU");
    }
    if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
      throw new ShippingError(
        `Quantity for SKU '${item.sku}' must be a positive integer. Received: ${item.quantity}`,
        400,
        "INVALID_QUANTITY"
      );
    }
  }

  if (params.packageCount !== undefined && (!Number.isInteger(params.packageCount) || params.packageCount < 1)) {
    throw new ShippingError("Package count must be a positive integer >= 1.", 400, "INVALID_PACKAGE_COUNT");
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

    // B. Resolve warehouse location for each line item and verify stock availability
    interface ResolvedItemReservation {
      item: CreateShipmentItemInput;
      locationId: string;
      serializedUnitIds?: string[];
    }

    const resolvedItems: ResolvedItemReservation[] = [];

    for (const item of params.items) {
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

        const candidate = availableRows.find(
          (row) => row.quantityOnHand - row.quantityAllocated >= item.quantity
        );

        if (!candidate) {
          const totalAvailable = availableRows.reduce(
            (acc, r) => acc + (r.quantityOnHand - r.quantityAllocated),
            0
          );
          throw new ShippingError(
            `Insufficient stock for SKU '${normSku}'. Available: ${totalAvailable}, Requested: ${item.quantity}`,
            422,
            "INSUFFICIENT_STOCK"
          );
        }

        targetLocId = candidate.locationId;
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
        customerName: params.customerName.trim(),
        shippingAddress: params.shippingAddress,
        carrier: params.carrier || null,
        trackingNumber: params.trackingNumber?.trim() || null,
        status: "PENDING",
        packageCount: params.packageCount ?? 1,
        notes: params.notes?.trim() || null,
        idempotencyKey: params.idempotencyKey?.trim() || null,
        createdBy: params.actorId,
      })
      .returning();

    if (!shipment) {
      throw new ShippingError("Failed to insert shipment record.", 500);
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
        throw new ShippingError("Failed to insert shipment item record.", 500);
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
        action: "SHIPMENT_CREATED",
        entityType: "SHIPMENT_ORDER",
        entityId: shipment.id,
        newValues: {
          shipmentNumber,
          status: "PENDING",
          customerName: params.customerName,
          itemCount: createdItems.length,
        },
      },
      tx
    );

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

// ==============================================================================
// 4. PICKING WORKFLOW (F34, F35)
// ==============================================================================

/**
 * Item-by-item barcode scan verification during picking.
 * Supports scanning SKU or Serial Number / IMEI.
 * Updates picked quantities and transitions status to PARTIALLY_PICKED or PICKING.
 */
export async function verifyPickItem(
  params: VerifyPickItemParams,
  externalTx?: DrizzleTransaction
): Promise<PickResult> {
  // 1. RBAC Guard
  if (params.userContext) {
    assertPermission(params.userContext, PERMISSIONS.SHIPPING_PICK);
  }

  // 2. Barcode sanitization
  const rawBarcode = params.scannedBarcode;
  if (!rawBarcode || !rawBarcode.trim()) {
    throw new InvalidPickBarcodeError("Scanned barcode cannot be empty.");
  }
  const cleanBarcode = sanitizeBarcodeInput(rawBarcode);
  if (!cleanBarcode) {
    throw new InvalidPickBarcodeError("Scanned barcode contains only non-printable characters.");
  }

  // 15-digit IMEI Luhn mod-10 verification
  if (/^\d{15}$/.test(cleanBarcode)) {
    if (!validateLuhnChecksum(cleanBarcode)) {
      throw new InvalidPickBarcodeError(
        `15-digit IMEI '${cleanBarcode}' failed Luhn mod-10 checksum validation.`
      );
    }
  }

  const quantityToPick = params.quantity ?? 1;
  if (!Number.isInteger(quantityToPick) || quantityToPick <= 0) {
    throw new ShippingError("Picked quantity must be a positive integer.", 400, "INVALID_PICK_QUANTITY");
  }

  const runner = async (tx: DrizzleTransaction): Promise<PickResult> => {
    // 3. Load shipment with items
    const shipment = await tx.query.outboundShipments.findFirst({
      where: eq(outboundShipments.id, params.shipmentId),
      with: {
        items: {
          with: {
            picks: true,
          },
        },
      },
    });

    if (!shipment) {
      throw new ShipmentNotFoundError(params.shipmentId);
    }

    if (
      shipment.status === "PACKED" ||
      shipment.status === "DISPATCHED" ||
      shipment.status === "CANCELLED"
    ) {
      throw new InvalidShipmentStateError(
        `Cannot pick items for shipment in '${shipment.status}' status.`
      );
    }

    // 4. Barcode classification & resolution
    // A. Check if scanned barcode is a serialized unit (Serial or IMEI)
    const matchedSerialized = await tx
      .select()
      .from(serializedUnits)
      .where(
        sql`UPPER(${serializedUnits.serialNumber}) = UPPER(${cleanBarcode}) OR UPPER(${serializedUnits.imei1}) = UPPER(${cleanBarcode}) OR UPPER(${serializedUnits.imei2}) = UPPER(${cleanBarcode}) OR ${serializedUnits.id}::text = ${cleanBarcode}`
      )
      .for("update")
      .limit(1);

    let targetItem: (typeof shipment.items)[0] | undefined;
    let serializedUnitId: string | null = null;
    let isSerialized = false;

    if (matchedSerialized[0]) {
      const sUnit = matchedSerialized[0];
      serializedUnitId = sUnit.id;
      isSerialized = true;

      // 1. Cross-shipment duplicate pick check: Reject if already picked for ANY active shipment
      const activePick = await tx
        .select({
          pickId: shipmentPicks.id,
          shipmentNumber: outboundShipments.shipmentNumber,
          shipmentStatus: outboundShipments.status,
        })
        .from(shipmentPicks)
        .innerJoin(outboundShipmentItems, eq(shipmentPicks.shipmentItemId, outboundShipmentItems.id))
        .innerJoin(outboundShipments, eq(outboundShipmentItems.shipmentId, outboundShipments.id))
        .where(
          and(
            eq(shipmentPicks.serializedUnitId, sUnit.id),
            inArray(outboundShipments.status, ["PENDING", "PICKING", "PARTIALLY_PICKED", "PACKED"])
          )
        )
        .limit(1);

      if (activePick[0]) {
        throw new DuplicatePickError(
          `Serialized unit '${sUnit.serialNumber || sUnit.imei1 || sUnit.id}' has already been picked for active shipment '${activePick[0].shipmentNumber}'.`
        );
      }

      // 2. State eligibility guard: Must be AVAILABLE or RESERVED_FOR_SHIPMENT
      if (sUnit.currentState !== "AVAILABLE" && sUnit.currentState !== "RESERVED_FOR_SHIPMENT") {
        throw new InvalidPickBarcodeError(
          `Serialized unit '${cleanBarcode}' is in '${sUnit.currentState}' state and is not eligible for outbound shipment.`
        );
      }

      // Find line item matching the serialized unit's SKU
      targetItem = shipment.items.find(
        (i) =>
          i.sku.toUpperCase() === sUnit.sku.toUpperCase() &&
          i.pickedQuantity < i.requestedQuantity
      );

      if (!targetItem) {
        throw new InvalidPickBarcodeError(
          `Scanned serialized unit '${cleanBarcode}' has SKU '${sUnit.sku}' which is either not required or already fully picked.`
        );
      }

      // 3. Dynamic shelf pick: If unit was in AVAILABLE, transition its state to RESERVED_FOR_SHIPMENT
      if (sUnit.currentState === "AVAILABLE") {
        await tx
          .update(serializedUnits)
          .set({
            currentState: "RESERVED_FOR_SHIPMENT",
            updatedAt: new Date(),
          })
          .where(eq(serializedUnits.id, sUnit.id));
      }
    } else {
      // B. Barcode is SKU barcode
      targetItem = shipment.items.find(
        (i) =>
          i.sku.toUpperCase() === cleanBarcode.toUpperCase() &&
          i.pickedQuantity < i.requestedQuantity
      );

      if (!targetItem) {
        // Check if SKU exists on shipment at all
        const skuExists = shipment.items.some(
          (i) => i.sku.toUpperCase() === cleanBarcode.toUpperCase()
        );
        if (skuExists) {
          throw new PickQuantityExceededError(
            `All required units for SKU '${cleanBarcode.toUpperCase()}' have already been picked.`
          );
        }
        throw new InvalidPickBarcodeError(
          `Scanned barcode '${cleanBarcode}' does not match any pending line item in shipment '${shipment.shipmentNumber}'.`
        );
      }

      // STRICT INVARIANT: Prohibit picking serialized line items via generic SKU barcode scan
      if (targetItem.isSerialized) {
        throw new SerializedScanRequiredError(targetItem.sku);
      }
    }

    if (targetItem.pickedQuantity + quantityToPick > targetItem.requestedQuantity) {
      throw new PickQuantityExceededError(
        `Picking ${quantityToPick} units would exceed requested quantity of ${targetItem.requestedQuantity} for SKU '${targetItem.sku}'.`
      );
    }

    // 5. Determine picking location
    let pickLocationId = params.locationId?.trim();
    if (!pickLocationId && isSerialized && matchedSerialized[0]?.currentLocationId) {
      pickLocationId = matchedSerialized[0].currentLocationId;
    }
    if (!pickLocationId) {
      // Retrieve location from prior reservation movement or default warehouse location
      const movements = await tx
        .select()
        .from(inventoryMovements)
        .where(
          and(
            eq(inventoryMovements.sourceReferenceType, "SHIPMENT"),
            eq(inventoryMovements.sourceReferenceId, shipment.id),
            eq(inventoryMovements.sku, targetItem.sku)
          )
        )
        .limit(1);

      pickLocationId =
        movements[0]?.destinationLocationId ||
        movements[0]?.sourceLocationId ||
        undefined;

      if (!pickLocationId) {
        const firstLoc = await tx.select().from(warehouseLocations).limit(1);
        pickLocationId = firstLoc[0]?.id;
      }
    }

    if (!pickLocationId) {
      throw new ShippingError("Could not resolve location for pick recording.", 400);
    }

    // 6. Record Pick in shipment_picks
    await tx.insert(shipmentPicks).values({
      shipmentItemId: targetItem.id,
      serializedUnitId: serializedUnitId || null,
      locationId: pickLocationId,
      quantityPicked: quantityToPick,
      pickedBy: params.actorId,
      barcodeScanned: cleanBarcode,
    });

    // 7. Update Line Item picked quantity
    const newPickedQty = targetItem.pickedQuantity + quantityToPick;
    await tx
      .update(outboundShipmentItems)
      .set({
        pickedQuantity: newPickedQty,
        updatedAt: new Date(),
      })
      .where(eq(outboundShipmentItems.id, targetItem.id));

    // 8. Recompute shipment status
    let totalRequested = 0;
    let totalPicked = 0;

    for (const item of shipment.items) {
      const qReq = item.requestedQuantity;
      const qPick = item.id === targetItem.id ? newPickedQty : item.pickedQuantity;
      totalRequested += qReq;
      totalPicked += qPick;
    }

    let newStatus: ShipmentStatus;
    if (totalPicked === totalRequested) {
      newStatus = "PICKING"; // 100% picked, ready for packing
    } else if (totalPicked > 0) {
      newStatus = "PARTIALLY_PICKED";
    } else {
      newStatus = "PENDING";
    }

    await tx
      .update(outboundShipments)
      .set({
        status: newStatus,
        updatedAt: new Date(),
      })
      .where(eq(outboundShipments.id, shipment.id));

    // 9. Audit Log
    await recordAuditLog(
      {
        actorId: params.actorId,
        action: "SHIPMENT_PICK_VERIFIED",
        entityType: "SHIPMENT_ORDER",
        entityId: shipment.id,
        newValues: {
          barcodeScanned: cleanBarcode,
          sku: targetItem.sku,
          quantityPicked: quantityToPick,
          totalPicked,
          totalRequested,
          shipmentStatus: newStatus,
        },
      },
      tx
    );

    return {
      success: true,
      shipmentId: shipment.id,
      shipmentItemId: targetItem.id,
      sku: targetItem.sku,
      isSerialized,
      serializedUnitId,
      quantityPicked: quantityToPick,
      itemPickedQuantity: newPickedQty,
      itemRequestedQuantity: targetItem.requestedQuantity,
      isItemFullyPicked: newPickedQty === targetItem.requestedQuantity,
      isShipmentFullyPicked: totalPicked === totalRequested,
      shipmentStatus: newStatus,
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
      barcode?: string;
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
    const shipment = await tx.query.outboundShipments.findFirst({
      where: eq(outboundShipments.id, params.shipmentId),
      with: { items: true },
    });

    if (!shipment) {
      throw new ShipmentNotFoundError(params.shipmentId);
    }

    if (
      shipment.status === "PACKED" ||
      shipment.status === "DISPATCHED" ||
      shipment.status === "CANCELLED"
    ) {
      throw new InvalidShipmentStateError(`Cannot pick items for shipment in '${shipment.status}' status.`);
    }

    const firstLoc = await tx.select().from(warehouseLocations).limit(1);
    const defaultLocId = firstLoc[0]?.id;
    if (!defaultLocId) {
      throw new ShippingError("No warehouse location available for picking.", 400);
    }

    for (const pickInput of params.picks) {
      const item = shipment.items.find((i) => i.id === pickInput.itemId);
      if (!item) {
        throw new ShippingError(`Item '${pickInput.itemId}' not found in shipment.`, 404);
      }

      if (pickInput.quantity <= 0) {
        throw new ShippingError("Pick quantity must be positive.", 400);
      }

      const newPicked = item.pickedQuantity + pickInput.quantity;
      if (newPicked > item.requestedQuantity) {
        throw new PickQuantityExceededError(
          `Picked quantity (${newPicked}) exceeds requested (${item.requestedQuantity}) for SKU '${item.sku}'.`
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
            `Pick quantity (${pickInput.quantity}) does not match serialized unit count (${pickInput.serializedUnitIds.length}).`,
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
            throw new ShippingError(`Serialized unit '${sUnitId}' not found.`, 404);
          }

          if (sUnit.sku.toUpperCase() !== item.sku.toUpperCase()) {
            throw new ShippingError(
              `Serialized unit '${sUnit.id}' SKU '${sUnit.sku}' does not match line item SKU '${item.sku}'.`,
              400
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
                inArray(outboundShipments.status, ["PENDING", "PICKING", "PARTIALLY_PICKED", "PACKED"])
              )
            )
            .limit(1);

          if (activePick[0]) {
            throw new DuplicatePickError(
              `Serialized unit '${sUnit.serialNumber || sUnit.imei1 || sUnit.id}' is already picked for active shipment '${activePick[0].shipmentNumber}'.`
            );
          }

          if (sUnit.currentState !== "AVAILABLE" && sUnit.currentState !== "RESERVED_FOR_SHIPMENT") {
            throw new InvalidPickBarcodeError(
              `Serialized unit '${sUnit.id}' is in '${sUnit.currentState}' state and is not eligible for outbound shipment.`
            );
          }

          if (sUnit.currentState === "AVAILABLE") {
            await tx
              .update(serializedUnits)
              .set({
                currentState: "RESERVED_FOR_SHIPMENT",
                updatedAt: new Date(),
              })
              .where(eq(serializedUnits.id, sUnit.id));
          }

          const unitLocId = sUnit.currentLocationId || pickInput.locationId || defaultLocId;

          await tx.insert(shipmentPicks).values({
            shipmentItemId: item.id,
            serializedUnitId: sUnit.id,
            locationId: unitLocId,
            quantityPicked: 1,
            pickedBy: params.actorId,
            barcodeScanned: sUnit.serialNumber || sUnit.imei1 || sUnit.id,
          });
        }
      } else {
        await tx.insert(shipmentPicks).values({
          shipmentItemId: item.id,
          serializedUnitId: null,
          locationId: pickInput.locationId || defaultLocId,
          quantityPicked: pickInput.quantity,
          pickedBy: params.actorId,
          barcodeScanned: pickInput.barcode || item.sku,
        });
      }
    }

    // Refresh items to compute status
    const updatedItems = await tx
      .select()
      .from(outboundShipmentItems)
      .where(eq(outboundShipmentItems.shipmentId, shipment.id));

    const totalReq = updatedItems.reduce((acc, i) => acc + i.requestedQuantity, 0);
    const totalPick = updatedItems.reduce((acc, i) => acc + i.pickedQuantity, 0);

    const newStatus: ShipmentStatus =
      totalPick === totalReq ? "PICKING" : totalPick > 0 ? "PARTIALLY_PICKED" : "PENDING";

    await tx
      .update(outboundShipments)
      .set({
        status: newStatus,
        updatedAt: new Date(),
      })
      .where(eq(outboundShipments.id, shipment.id));

    return getShipmentById(shipment.id, tx);
  };

  if (externalTx) return runner(externalTx);
  return db.transaction(runner);
}

// ==============================================================================
// 5. PACKING WORKFLOW (F35, F36)
// ==============================================================================

/**
 * Packing workflow confirmation.
 * Strictly blocks packing if any line items are partially picked or unpicked (F35).
 * Records package count, box type, weight, package notes, and optional label attachment.
 * Sets shipment status to PACKED.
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
    throw new ShippingError("Package count must be a positive integer >= 1.", 400, "INVALID_PACKAGE_COUNT");
  }

  if (params.packageWeight !== undefined) {
    const numWeight = Number(params.packageWeight);
    if (isNaN(numWeight) || numWeight <= 0) {
      throw new InvalidPackageWeightError("Package weight must be a strictly positive number.");
    }
  }

  const runner = async (tx: DrizzleTransaction): Promise<ShipmentWithItems> => {
    // 3. Load shipment with items
    const shipment = await tx.query.outboundShipments.findFirst({
      where: eq(outboundShipments.id, params.shipmentId),
      with: { items: true },
    });

    if (!shipment) {
      throw new ShipmentNotFoundError(params.shipmentId);
    }

    if (shipment.status === "DISPATCHED" || shipment.status === "CANCELLED") {
      throw new InvalidShipmentStateError(`Cannot pack shipment in '${shipment.status}' status.`);
    }

    // 4. BLOCKING CHECK: Strict guard against packing partially picked shipments (F35)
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
        `Packing blocked: shipment '${shipment.shipmentNumber}' is partially picked. Total of ${missingTotal} items missing: ${missingLines.join(", ")}. 100% of line items must be picked before advancing to PACKED.`
      );
    }

    // 5. Update packed quantities
    if (params.packedItems && params.packedItems.length > 0) {
      for (const pItem of params.packedItems) {
        const item = shipment.items.find((i) => i.id === pItem.itemId);
        if (!item) {
          throw new ShippingError(`Item '${pItem.itemId}' not found in shipment.`, 404);
        }
        if (!Number.isInteger(pItem.packedQuantity) || pItem.packedQuantity <= 0) {
          throw new ShippingError(`Packed quantity for '${item.sku}' must be > 0.`, 400);
        }
        if (pItem.packedQuantity > item.pickedQuantity) {
          throw new ShippingError(
            `Packed quantity (${pItem.packedQuantity}) cannot exceed picked quantity (${item.pickedQuantity}) for SKU '${item.sku}'.`,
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
    const noteParts: string[] = [];
    if (shipment.notes) noteParts.push(shipment.notes);
    if (params.boxType?.trim()) noteParts.push(`Box: ${params.boxType.trim()}`);
    if (params.packageWeight !== undefined) noteParts.push(`Weight: ${params.packageWeight}`);
    if (params.notes?.trim()) noteParts.push(`Packer Notes: ${params.notes.trim()}`);

    const combinedNotes = noteParts.length > 0 ? noteParts.join(" | ") : null;

    // 7. Update shipment to PACKED
    await tx
      .update(outboundShipments)
      .set({
        status: "PACKED",
        packageCount: params.packageCount ?? shipment.packageCount ?? 1,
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
        action: "SHIPMENT_PACKED",
        entityType: "SHIPMENT_ORDER",
        entityId: shipment.id,
        newValues: {
          status: "PACKED",
          packageCount: params.packageCount ?? shipment.packageCount ?? 1,
          boxType: params.boxType,
          packageWeight: params.packageWeight,
        },
      },
      tx
    );

    return getShipmentById(shipment.id, tx);
  };

  if (externalTx) return runner(externalTx);
  return db.transaction(runner);
}

// ==============================================================================
// 6. DISPATCH CONFIRMATION (F37)
// ==============================================================================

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
    throw new InvalidCarrierError(`Invalid carrier '${params.carrier}'. Must be one of: ${validCarriers.join(", ")}`);
  }

  const cleanTracking = params.trackingNumber.trim();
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

    // 4. IDEMPOTENCY GUARD: If already DISPATCHED, return existing shipment without double stock movement
    if (lockedShipment.status === "DISPATCHED") {
      return getShipmentById(lockedShipment.id, tx);
    }

    if (lockedShipment.status === "CANCELLED") {
      throw new InvalidShipmentStateError("Cannot dispatch a cancelled shipment.");
    }

    // 5. Must be PACKED before dispatch
    if (lockedShipment.status !== "PACKED") {
      throw new ShipmentNotPackedError(
        `Cannot dispatch shipment: current status is '${lockedShipment.status}'. Shipment must be PACKED before dispatch.`
      );
    }

    // Load shipment with items and picks
    const shipment = await tx.query.outboundShipments.findFirst({
      where: eq(outboundShipments.id, params.shipmentId),
      with: {
        items: {
          with: { picks: true },
        },
      },
    });

    if (!shipment) {
      throw new ShipmentNotFoundError(params.shipmentId);
    }

    // 6. Execute outbound ledger deduction: RESERVED_FOR_SHIPMENT -> SHIPPED
    for (const item of shipment.items) {
      const quantityToDeduct = item.packedQuantity > 0 ? item.packedQuantity : item.pickedQuantity;
      if (quantityToDeduct <= 0) continue;

      // Collect serialized unit IDs from picks if any
      const serializedUnitIds = item.picks
        ?.map((p) => p.serializedUnitId)
        .filter((id): id is string => Boolean(id)) || [];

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
              reason: `Outbound dispatch via ${params.carrier} tracking: ${cleanTracking}`,
              idempotencyKey: `SHIP_DISP:${shipment.id}:${item.id}:${locId}`,
              serializedUnitIds: uIds,
            },
            tx
          );
        }
      } else {
        // Non-serialized line item: Match against reservation movements for this shipment and SKU
        const resMovs = await tx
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

        if (resMovs.length > 0) {
          let remaining = quantityToDeduct;
          for (const resMov of resMovs) {
            if (remaining <= 0) break;
            const locId = resMov.destinationLocationId || resMov.sourceLocationId;
            if (!locId) continue;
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
                reason: `Outbound dispatch via ${params.carrier} tracking: ${cleanTracking}`,
                idempotencyKey: `SHIP_DISP:${shipment.id}:${item.id}:${locId}:${resMov.id}`,
              },
              tx
            );
          }
        } else {
          // Fallback to primary warehouse location
          const firstLoc = await tx.select().from(warehouseLocations).limit(1);
          const locId = firstLoc[0]?.id;
          if (locId) {
            await executeInventoryMovement(
              {
                sku: item.sku,
                quantity: quantityToDeduct,
                sourceLocationId: locId,
                sourceState: "RESERVED_FOR_SHIPMENT",
                destinationLocationId: locId,
                destinationState: "SHIPPED",
                movementType: "SHIPMENT_DISPATCH",
                sourceReferenceType: "SHIPMENT",
                sourceReferenceId: shipment.id,
                actorId: params.actorId,
                reason: `Outbound dispatch via ${params.carrier} tracking: ${cleanTracking}`,
                idempotencyKey: `SHIP_DISP:${shipment.id}:${item.id}:${locId}`,
              },
              tx
            );
          }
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
        idempotencyKey: params.idempotencyKey?.trim() || shipment.idempotencyKey,
        updatedAt: new Date(),
      })
      .where(eq(outboundShipments.id, shipment.id));

    // 8. Audit Log
    await recordAuditLog(
      {
        actorId: params.actorId,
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

    return getShipmentById(shipment.id, tx);
  };

  if (externalTx) return runner(externalTx);
  return db.transaction(runner);
}

// ==============================================================================
// 7. SHIPMENT CANCELLATION (F38)
// ==============================================================================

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
    throw new ShippingError("Cancellation reason is required.", 400, "MISSING_CANCELLATION_REASON");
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

    // 4. IDEMPOTENCY GUARD: Already cancelled returns immediately
    if (lockedShipment.status === "CANCELLED") {
      return getShipmentById(lockedShipment.id, tx);
    }

    // 5. STRICT GUARD: Cannot cancel DISPATCHED shipment
    if (lockedShipment.status === "DISPATCHED") {
      throw new CannotCancelDispatchedShipmentError();
    }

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
        await tx
          .update(serializedUnits)
          .set({
            currentState: "AVAILABLE",
            updatedAt: new Date(),
          })
          .where(
            and(
              inArray(serializedUnits.id, pickedSerIds),
              eq(serializedUnits.currentState, "RESERVED_FOR_SHIPMENT")
            )
          );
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

    return getShipmentById(shipment.id, tx);
  };

  if (externalTx) return runner(externalTx);
  return db.transaction(runner);
}

// ==============================================================================
// 8. QUERY & RETRIEVAL FUNCTIONS
// ==============================================================================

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
        },
      },
      ebayAccount: true,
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
 * Lists outbound shipments with filtering, search, and pagination.
 */
export async function listShipments(
  filters: {
    status?: ShipmentStatus;
    ebayAccountId?: string;
    search?: string;
    limit?: number;
    offset?: number;
    userContext?: UserSessionContext;
  } = {}
): Promise<{ shipments: ShipmentWithItems[]; total: number }> {
  const conditions = [];

  if (filters.status) {
    conditions.push(eq(outboundShipments.status, filters.status));
  }

  if (filters.ebayAccountId) {
    conditions.push(eq(outboundShipments.ebayAccountId, filters.ebayAccountId));
  }

  if (filters.userContext) {
    if (filters.userContext.role === ROLES.EBAY_ACCOUNT_OPERATOR) {
      const assignedAccountIds = filters.userContext.assignedAccountIds || [];
      conditions.push(
        assignedAccountIds.length > 0
          ? inArray(outboundShipments.ebayAccountId, assignedAccountIds)
          : sql`1 = 0`
      );
    }
  }

  if (filters.search?.trim()) {
    const term = `%${filters.search.trim()}%`;
    conditions.push(
      sql`(${outboundShipments.shipmentNumber} ILIKE ${term} OR ${outboundShipments.customerName} ILIKE ${term} OR ${outboundShipments.trackingNumber} ILIKE ${term} OR ${outboundShipments.externalOrderId} ILIKE ${term})`
    );
  }

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const [countResult] = await db
    .select({ count: sql<number>`count(*)` })
    .from(outboundShipments)
    .where(whereClause);

  const total = Number(countResult?.count ?? 0);

  const rows = await db.query.outboundShipments.findMany({
    where: whereClause,
    orderBy: [desc(outboundShipments.createdAt)],
    limit: filters.limit ?? 50,
    offset: filters.offset ?? 0,
    with: {
      items: {
        with: {
          picks: true,
        },
      },
      ebayAccount: true,
    },
  });

  return {
    shipments: rows as any,
    total,
  };
}
