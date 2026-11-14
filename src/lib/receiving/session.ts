/**
 * Physical Warehouse Receiving Session Engine
 * 
 * Implements:
 * - Decoupling of carrier tracking status (DELIVERED_AWAITING_PHYSICAL_RECEIPT vs RECEIVED)
 * - Explicit physical receipt confirmation by authorized receiving personnel
 * - Package condition inspection (INTACT, DAMAGED, TORN, OPENED_TAPED, WATER_DAMAGE, OTHER)
 * - Line item discrepancy tracking (SHORT, OVER, EXACT, WRONG_ITEM, DAMAGED_IN_TRANSIT)
 * - Serialized unit intake with 15-digit IMEI Luhn mod-10 validation
 * - Atomic placement of received units into QUARANTINE inventory state via executeInventoryMovement
 * - Concurrency control with row-level locks on RMA records and line items
 * - RMA lifecycle state progression to RECEIVED with append-only status history and audit logging
 */

import { eq, and, inArray, sql } from "drizzle-orm";
import { db, type DrizzleTransaction } from "@/lib/db";
import {
  rmaRecords,
  rmaLineItems,
  rmaStatusHistory,
  physicalReceivingSessions,
  physicalReceivingItems,
  warehouseLocations,
  serializedUnits,
  attachments,
} from "@/lib/db/schema";
import {
  executeInventoryMovement,
  type InventoryMovementRecord,
} from "@/lib/inventory/ledger";
import {
  assertPhysicalReceiptAuthorized,
} from "@/lib/rbac/sod";
import {
  assertLocationAccess,
} from "@/lib/rbac/scoping";
import {
  type UserSessionContext,
} from "@/lib/rbac/permissions";
import { validateLuhnChecksum } from "@/lib/scanner/barcode";
import { recordAuditLog } from "@/lib/audit/logger";

// ==============================================================================
// 1. TYPES & INTERFACES
// ==============================================================================

export type PackageCondition =
  | "INTACT"
  | "DAMAGED"
  | "TORN"
  | "OPENED_TAPED"
  | "WATER_DAMAGE"
  | "OTHER";

export type DiscrepancyType =
  | "NONE"
  | "SHORT"
  | "OVER"
  | "WRONG_ITEM"
  | "DAMAGED_IN_TRANSIT";

export type Carrier = "USPS" | "UPS" | "FEDEX" | "DHL" | "OTHER";

export interface SerializedUnitIntakeInput {
  serialNumber?: string;
  imei1?: string;
  imei2?: string;
  notes?: string;
}

export interface ReceivedLineItemInput {
  rmaLineItemId: string;
  quantityReceived: number;
  discrepancyType?: DiscrepancyType;
  discrepancyReason?: string;
  conditionNotes?: string;
  serializedUnits?: SerializedUnitIntakeInput[];
}

export interface PhotoAttachmentInput {
  fileName: string;
  fileKey: string;
  mimeType: string;
  fileSizeBytes: number;
}

export interface ConfirmPhysicalReceivingParams {
  rmaId: string;
  actor: UserSessionContext;
  packageCount: number;
  packageCondition: PackageCondition;
  carrier?: Carrier;
  deliveryTrackingNumber?: string;
  receivingLocationId: string;
  receivingNotes?: string;
  attachmentIds?: string[];
  photoAttachments?: PhotoAttachmentInput[];
  items: ReceivedLineItemInput[];
  isCarrierAutomatedUpdate?: boolean;
}

export interface CarrierDeliveryUpdateParams {
  rmaId: string;
  actorId?: string;
  trackingNumber?: string;
  carrier?: Carrier;
  notes?: string;
}

export interface PhysicalReceivingResult {
  sessionId: string;
  rmaId: string;
  rmaNumber: string;
  previousStatus: string;
  newStatus: string;
  packageCount: number;
  packageCondition: PackageCondition;
  receivingLocationId: string;
  itemsReceived: Array<{
    rmaLineItemId: string;
    sku: string;
    quantityExpected: number;
    quantityReceived: number;
    quantityDiscrepancy: number;
    discrepancyType: DiscrepancyType;
    discrepancyReason?: string | null;
  }>;
  movements: InventoryMovementRecord[];
  serializedUnitIds: string[];
}

// ==============================================================================
// 2. ERROR CLASSES
// ==============================================================================

export class PhysicalReceivingError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(message: string, statusCode = 400, code = "RECEIVING_ERROR") {
    super(message);
    this.name = "PhysicalReceivingError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

export class InvalidRmaStateForReceivingError extends PhysicalReceivingError {
  constructor(status: string) {
    super(
      `Cannot confirm physical receiving: RMA is in status '${status}'. Physical receiving is only permitted for RMAs awaiting receipt or in transit.`,
      422,
      "INVALID_RMA_STATE_FOR_RECEIVING"
    );
    this.name = "InvalidRmaStateForReceivingError";
  }
}

export class InvalidReceivingLocationError extends PhysicalReceivingError {
  constructor(message: string) {
    super(message, 422, "INVALID_RECEIVING_LOCATION");
    this.name = "InvalidReceivingLocationError";
  }
}

export class LineItemNotFoundError extends PhysicalReceivingError {
  constructor(lineItemId: string, rmaId: string) {
    super(
      `RMA line item '${lineItemId}' not found on RMA '${rmaId}'.`,
      404,
      "LINE_ITEM_NOT_FOUND"
    );
    this.name = "LineItemNotFoundError";
  }
}

export class InvalidReceivedQuantityError extends PhysicalReceivingError {
  constructor(message: string) {
    super(message, 400, "INVALID_RECEIVED_QUANTITY");
    this.name = "InvalidReceivedQuantityError";
  }
}

export class SerializedIntakeMismatchError extends PhysicalReceivingError {
  constructor(message: string) {
    super(message, 422, "SERIALIZED_INTAKE_MISMATCH");
    this.name = "SerializedIntakeMismatchError";
  }
}

export class DuplicateSerialIntakeError extends PhysicalReceivingError {
  constructor(identifier: string) {
    super(
      `Duplicate serial number / IMEI '${identifier}' detected during receiving intake.`,
      409,
      "DUPLICATE_SERIAL_INTAKE"
    );
    this.name = "DuplicateSerialIntakeError";
  }
}

// ==============================================================================
// 3. CORE LOGIC: CARRIER STATUS DECOUPLING
// ==============================================================================

/**
 * Handles carrier delivery status events (e.g. carrier webhook, tracking update).
 * 
 * HARD INVARIANT:
 * Carrier delivery updates ONLY transition RMA status to DELIVERED_AWAITING_PHYSICAL_RECEIPT.
 * They NEVER adjust inventory balances or mark items as physically received!
 */
export async function handleCarrierDeliveryUpdate(
  params: CarrierDeliveryUpdateParams,
  externalTx?: DrizzleTransaction
): Promise<typeof rmaRecords.$inferSelect> {
  const runner = async (tx: DrizzleTransaction) => {
    // 1. Fetch and lock RMA record
    const [rma] = await tx
      .select()
      .from(rmaRecords)
      .where(eq(rmaRecords.id, params.rmaId))
      .for("update");

    if (!rma) {
      throw new PhysicalReceivingError(`RMA '${params.rmaId}' not found.`, 404, "RMA_NOT_FOUND");
    }

    // If already delivered or received, return existing record
    if (
      rma.status === "DELIVERED_AWAITING_PHYSICAL_RECEIPT" ||
      rma.status === "RECEIVED" ||
      rma.status === "INSPECTION_IN_PROGRESS" ||
      rma.status === "AWAITING_DISPOSITION_APPROVAL" ||
      rma.status === "APPROVED_FOR_PROCESSING" ||
      rma.status === "PROCESSING" ||
      rma.status === "COMPLETED"
    ) {
      return rma;
    }

    // Only transition from in-transit or pre-transit states
    if (
      rma.status !== "IN_TRANSIT" &&
      rma.status !== "AWAITING_SHIPMENT" &&
      rma.status !== "ACCEPTED"
    ) {
      throw new InvalidRmaStateForReceivingError(rma.status);
    }

    const previousStatus = rma.status;
    const newStatus = "DELIVERED_AWAITING_PHYSICAL_RECEIPT";
    const actorId = params.actorId ?? rma.createdBy;

    // 2. Update RMA status
    const [updatedRma] = await tx
      .update(rmaRecords)
      .set({
        status: newStatus,
        trackingNumber: params.trackingNumber ?? rma.trackingNumber,
        carrier: params.carrier ?? rma.carrier,
        updatedAt: new Date(),
      })
      .where(eq(rmaRecords.id, rma.id))
      .returning();

    // 3. Append to status history
    await tx.insert(rmaStatusHistory).values({
      rmaId: rma.id,
      oldStatus: previousStatus,
      newStatus,
      actorId,
      reason: `Carrier tracking update: Package marked delivered by carrier. Awaiting physical dock receipt verification.`,
      notes: params.notes ?? null,
      metadata: {
        trackingNumber: params.trackingNumber ?? rma.trackingNumber,
        carrier: params.carrier ?? rma.carrier,
      },
      createdAt: new Date(),
    });

    // 4. Record audit log
    await recordAuditLog(
      {
        actorId,
        action: "RMA_CARRIER_DELIVERY_RECORDED",
        entityType: "RMA_RECORD",
        entityId: rma.id,
        oldValues: { status: previousStatus },
        newValues: { status: newStatus },
        metadata: {
          trackingNumber: params.trackingNumber ?? rma.trackingNumber,
          notes: params.notes ?? null,
        },
      },
      tx
    );

    return updatedRma!;
  };

  if (externalTx) {
    return await runner(externalTx);
  } else {
    return await db.transaction(async (tx) => await runner(tx));
  }
}

// ==============================================================================
// 4. CORE LOGIC: PHYSICAL RECEIVING CONFIRMATION
// ==============================================================================

/**
 * Confirms physical warehouse receipt of an inbound RMA shipment.
 * 
 * Guarantees:
 * 1. Separation of Duties: Blocks carrier automated updates via assertPhysicalReceiptAuthorized.
 * 2. Authorization: Restricted to RECEIVING_OPERATOR, OPERATIONS_MANAGER, SUPER_ADMIN.
 * 3. Location Integrity: Receiving location must be active and in zone/type 'RECEIVING'.
 * 4. Concurrency Locking: Locks RMA and Line Items FOR UPDATE to prevent race collisions.
 * 5. Discrepancy Tracking: Calculates SHORT, OVER, EXACT, or WRONG_ITEM discrepancies.
 * 6. Serialized Tracking: Validates IMEI Luhn checksums and registers units into QUARANTINE.
 * 7. Quarantine Ledger Invariant: Invokes executeInventoryMovement into destinationState QUARANTINE.
 *    Stock is NEVER placed into AVAILABLE stock.
 * 8. State Advancement: Transitions RMA to RECEIVED and records history and audit logs.
 */
export async function confirmPhysicalReceiving(
  params: ConfirmPhysicalReceivingParams,
  externalTx?: DrizzleTransaction
): Promise<PhysicalReceivingResult> {
  // ----------------------------------------------------------------------------
  // STEP 1: SEPARATION OF DUTIES & RBAC GUARDS
  // ----------------------------------------------------------------------------
  assertPhysicalReceiptAuthorized({
    actor: params.actor,
    isCarrierAutomatedUpdate: params.isCarrierAutomatedUpdate,
  });

  // ----------------------------------------------------------------------------
  // STEP 2: PACKAGE INPUT VALIDATION
  // ----------------------------------------------------------------------------
  if (!Number.isInteger(params.packageCount) || params.packageCount <= 0) {
    throw new PhysicalReceivingError(
      `Package count must be a positive integer. Received: ${params.packageCount}`,
      400,
      "INVALID_PACKAGE_COUNT"
    );
  }

  const validConditions: PackageCondition[] = [
    "INTACT",
    "DAMAGED",
    "TORN",
    "OPENED_TAPED",
    "WATER_DAMAGE",
    "OTHER",
  ];
  if (!validConditions.includes(params.packageCondition)) {
    throw new PhysicalReceivingError(
      `Invalid package condition: '${params.packageCondition}'. Allowed: ${validConditions.join(", ")}`,
      400,
      "INVALID_PACKAGE_CONDITION"
    );
  }

  if (!params.items || !Array.isArray(params.items) || params.items.length === 0) {
    throw new PhysicalReceivingError(
      "Receiving session must contain at least one line item.",
      400,
      "NO_ITEMS_PROVIDED"
    );
  }

  const runner = async (tx: DrizzleTransaction): Promise<PhysicalReceivingResult> => {
    // --------------------------------------------------------------------------
    // STEP 3: RECEIVING LOCATION VALIDATION & SCOPING
    // --------------------------------------------------------------------------
    const [location] = await tx
      .select()
      .from(warehouseLocations)
      .where(eq(warehouseLocations.id, params.receivingLocationId));

    if (!location) {
      throw new InvalidReceivingLocationError(
        `Warehouse location '${params.receivingLocationId}' does not exist.`
      );
    }

    if (!location.isActive) {
      throw new InvalidReceivingLocationError(
        `Warehouse location '${location.code}' is inactive.`
      );
    }

    // Enforce receiving zone constraint
    if (location.locationType !== "RECEIVING" && location.zone !== "RECEIVING") {
      throw new InvalidReceivingLocationError(
        `Warehouse location '${location.code}' has type '${location.locationType}' and zone '${location.zone}'. Inbound intake is only permitted in RECEIVING zones.`
      );
    }

    // Enforce location scoping if user has assigned locations
    assertLocationAccess(params.actor, params.receivingLocationId, location.locationType);

    // --------------------------------------------------------------------------
    // STEP 4: RMA CONCURRENCY LOCK & STATUS VERIFICATION
    // --------------------------------------------------------------------------
    const [rma] = await tx
      .select()
      .from(rmaRecords)
      .where(eq(rmaRecords.id, params.rmaId))
      .for("update");

    if (!rma) {
      throw new PhysicalReceivingError(`RMA '${params.rmaId}' not found.`, 404, "RMA_NOT_FOUND");
    }

    // Eligible statuses for physical intake
    const eligibleStatuses = [
      "DELIVERED_AWAITING_PHYSICAL_RECEIPT",
      "IN_TRANSIT",
      "AWAITING_SHIPMENT",
      "RECEIVED", // Permitted for multi-package subsequent partial receipts
    ];

    if (!eligibleStatuses.includes(rma.status)) {
      throw new InvalidRmaStateForReceivingError(rma.status);
    }

    // --------------------------------------------------------------------------
    // STEP 5: RMA LINE ITEMS CONCURRENCY LOCK & RECONCILIATION
    // --------------------------------------------------------------------------
    const lineItems = await tx
      .select()
      .from(rmaLineItems)
      .where(eq(rmaLineItems.rmaId, rma.id))
      .orderBy(rmaLineItems.lineNumber)
      .for("update");

    const lineItemMap = new Map(lineItems.map((li) => [li.id, li]));

    // Validate that every input item references a valid RMA line
    for (const item of params.items) {
      if (!lineItemMap.has(item.rmaLineItemId)) {
        throw new LineItemNotFoundError(item.rmaLineItemId, rma.id);
      }
      if (!Number.isInteger(item.quantityReceived) || item.quantityReceived < 0) {
        throw new InvalidReceivedQuantityError(
          `Received quantity for line item '${item.rmaLineItemId}' must be a non-negative integer. Received: ${item.quantityReceived}`
        );
      }
    }

    // --------------------------------------------------------------------------
    // STEP 6: CREATE PHYSICAL RECEIVING SESSION RECORD
    // --------------------------------------------------------------------------
    const [session] = await tx
      .insert(physicalReceivingSessions)
      .values({
        rmaId: rma.id,
        receivedBy: params.actor.userId,
        packageCount: params.packageCount,
        packageCondition: params.packageCondition,
        carrier: params.carrier ?? rma.carrier,
        deliveryTrackingNumber: params.deliveryTrackingNumber ?? rma.trackingNumber,
        receivingLocationId: params.receivingLocationId,
        receivingNotes: params.receivingNotes?.trim() ?? null,
        createdAt: new Date(),
      })
      .returning();

    if (!session) {
      throw new PhysicalReceivingError("Failed to persist receiving session.", 500);
    }

    // --------------------------------------------------------------------------
    // STEP 7: PROCESS EACH LINE ITEM (DISCREPANCIES, SERIALS, QUARANTINE LEDGER)
    // --------------------------------------------------------------------------
    const itemsResult: PhysicalReceivingResult["itemsReceived"] = [];
    const createdMovements: InventoryMovementRecord[] = [];
    const allGeneratedSerializedUnitIds: string[] = [];

    // Track scanned serials to prevent duplicate intake in this session
    const seenSerialsInSession = new Set<string>();

    for (const itemInput of params.items) {
      const lineItem = lineItemMap.get(itemInput.rmaLineItemId)!;
      const expectedRemaining = Math.max(0, lineItem.expectedQuantity - lineItem.receivedQuantity);
      const qtyReceived = itemInput.quantityReceived;
      const discrepancyQty = qtyReceived - expectedRemaining;

      // Determine discrepancy classification
      let discrepancyType: DiscrepancyType = itemInput.discrepancyType ?? "NONE";
      if (!itemInput.discrepancyType) {
        if (discrepancyQty === 0) {
          discrepancyType = "NONE";
        } else if (discrepancyQty < 0) {
          discrepancyType = "SHORT";
        } else {
          discrepancyType = "OVER";
        }
      }

      // 7a. Serialized Hardware Validation & Intake
      const lineSerializedUnitIds: string[] = [];
      if (lineItem.isSerialized || (itemInput.serializedUnits && itemInput.serializedUnits.length > 0)) {
        if (!itemInput.serializedUnits || itemInput.serializedUnits.length !== qtyReceived) {
          throw new SerializedIntakeMismatchError(
            `Line #${lineItem.lineNumber} (${lineItem.sku}) is serialized. Expected ${qtyReceived} serialized unit entries, received ${itemInput.serializedUnits?.length ?? 0}.`
          );
        }

        for (const sUnit of itemInput.serializedUnits) {
          const serial = sUnit.serialNumber?.trim().toUpperCase();
          const imei1 = sUnit.imei1?.trim();
          const imei2 = sUnit.imei2?.trim();

          if (!serial && !imei1) {
            throw new PhysicalReceivingError(
              `Serialized unit on line #${lineItem.lineNumber} must provide either a serial number or an IMEI.`,
              400,
              "MISSING_SERIAL_OR_IMEI"
            );
          }

          // Validate IMEI Luhn checksum
          if (imei1) {
            if (!/^\d{15}$/.test(imei1)) {
              throw new PhysicalReceivingError(
                `IMEI1 '${imei1}' on line #${lineItem.lineNumber} must be exactly 15 digits.`,
                400,
                "INVALID_IMEI_FORMAT"
              );
            }
            if (!validateLuhnChecksum(imei1)) {
              throw new PhysicalReceivingError(
                `IMEI1 '${imei1}' failed standard Luhn mod-10 checksum validation.`,
                422,
                "INVALID_IMEI_LUHN"
              );
            }
          }

          if (imei2) {
            if (!/^\d{15}$/.test(imei2)) {
              throw new PhysicalReceivingError(
                `IMEI2 '${imei2}' on line #${lineItem.lineNumber} must be exactly 15 digits.`,
                400,
                "INVALID_IMEI_FORMAT"
              );
            }
            if (!validateLuhnChecksum(imei2)) {
              throw new PhysicalReceivingError(
                `IMEI2 '${imei2}' failed standard Luhn mod-10 checksum validation.`,
                422,
                "INVALID_IMEI_LUHN"
              );
            }
          }

          // Session-level duplicate check
          const dedupeKey = serial || imei1!;
          if (seenSerialsInSession.has(dedupeKey)) {
            throw new DuplicateSerialIntakeError(dedupeKey);
          }
          seenSerialsInSession.add(dedupeKey);

          // Insert serialized unit directly into QUARANTINE state
          const [createdUnit] = await tx
            .insert(serializedUnits)
            .values({
              rmaLineItemId: lineItem.id,
              sku: lineItem.sku,
              serialNumber: serial ?? null,
              imei1: imei1 ?? null,
              imei2: imei2 ?? null,
              conditionGrade: "UNTESTED",
              functionalStatus: "UNTESTED",
              currentLocationId: params.receivingLocationId,
              currentState: "QUARANTINE",
              notes: sUnit.notes?.trim() ?? null,
              createdAt: new Date(),
              updatedAt: new Date(),
            })
            .returning();

          if (!createdUnit) {
            throw new PhysicalReceivingError("Failed to register serialized unit in quarantine.", 500);
          }

          lineSerializedUnitIds.push(createdUnit.id);
          allGeneratedSerializedUnitIds.push(createdUnit.id);
        }
      }

      // 7b. Insert physical receiving item record
      await tx.insert(physicalReceivingItems).values({
        receivingSessionId: session.id,
        rmaLineItemId: lineItem.id,
        quantityExpected: expectedRemaining,
        quantityReceived: qtyReceived,
        quantityDiscrepancy: discrepancyQty,
        discrepancyType,
        discrepancyReason: itemInput.discrepancyReason?.trim() ?? null,
        conditionNotes: itemInput.conditionNotes?.trim() ?? null,
        createdAt: new Date(),
      });

      // 7c. Update cumulative received quantity on rma_line_items
      await tx
        .update(rmaLineItems)
        .set({
          receivedQuantity: lineItem.receivedQuantity + qtyReceived,
          updatedAt: new Date(),
        })
        .where(eq(rmaLineItems.id, lineItem.id));

      // 7d. Atomic Quarantine Placement via executeInventoryMovement
      if (qtyReceived > 0) {
        const movement = await executeInventoryMovement(
          {
            sku: lineItem.sku,
            quantity: qtyReceived,
            sourceLocationId: null, // Inbound intake into warehouse
            sourceState: null,
            destinationLocationId: params.receivingLocationId,
            destinationState: "QUARANTINE", // HARD INVARIANT: Stock is NEVER received into AVAILABLE stock!
            movementType: "RECEIVING_INTO_QUARANTINE",
            sourceReferenceType: "RMA_RECEIVING",
            sourceReferenceId: session.id,
            actorId: params.actor.userId,
            reason: `Physical receiving dock intake for RMA ${rma.rmaNumber} line #${lineItem.lineNumber}`,
            idempotencyKey: `RCV-SESSION-${session.id}-LINE-${lineItem.id}`,
            notes: itemInput.conditionNotes ?? null,
            serializedUnitIds: lineSerializedUnitIds.length > 0 ? lineSerializedUnitIds : undefined,
          },
          tx
        );

        createdMovements.push(movement);
      }

      itemsResult.push({
        rmaLineItemId: lineItem.id,
        sku: lineItem.sku,
        quantityExpected: expectedRemaining,
        quantityReceived: qtyReceived,
        quantityDiscrepancy: discrepancyQty,
        discrepancyType,
        discrepancyReason: itemInput.discrepancyReason ?? null,
      });
    }

    // --------------------------------------------------------------------------
    // STEP 8: ASSOCIATE PHOTO ATTACHMENTS (IF PROVIDED)
    // --------------------------------------------------------------------------
    if (params.photoAttachments && params.photoAttachments.length > 0) {
      const photoInserts = params.photoAttachments.map((p) => ({
        entityType: "RECEIVING_SESSION",
        entityId: session.id,
        fileName: p.fileName,
        fileKey: p.fileKey,
        mimeType: p.mimeType,
        fileSizeBytes: p.fileSizeBytes,
        category: "RECEIVING_PHOTO" as const,
        uploadedBy: params.actor.userId,
      }));
      await tx.insert(attachments).values(photoInserts);
    }

    if (params.attachmentIds && params.attachmentIds.length > 0) {
      await tx
        .update(attachments)
        .set({
          entityType: "RECEIVING_SESSION",
          entityId: session.id,
          category: "RECEIVING_PHOTO",
        })
        .where(inArray(attachments.id, params.attachmentIds));
    }

    // --------------------------------------------------------------------------
    // STEP 9: RMA LIFECYCLE ADVANCEMENT TO "RECEIVED"
    // --------------------------------------------------------------------------
    const previousStatus = rma.status;
    const newStatus = "RECEIVED";

    await tx
      .update(rmaRecords)
      .set({
        status: newStatus,
        updatedAt: new Date(),
      })
      .where(eq(rmaRecords.id, rma.id));

    // Record lifecycle status transition history
    const totalReceivedUnits = params.items.reduce((sum, item) => sum + item.quantityReceived, 0);

    await tx.insert(rmaStatusHistory).values({
      rmaId: rma.id,
      oldStatus: previousStatus,
      newStatus,
      actorId: params.actor.userId,
      reason: `Physical warehouse intake confirmed: ${totalReceivedUnits} unit(s) placed into QUARANTINE across ${params.items.length} line(s).`,
      notes: params.receivingNotes ?? null,
      metadata: {
        receivingSessionId: session.id,
        packageCount: params.packageCount,
        packageCondition: params.packageCondition,
        discrepancies: itemsResult.filter((i) => i.discrepancyType !== "NONE"),
      },
      createdAt: new Date(),
    });

    // --------------------------------------------------------------------------
    // STEP 10: AUDIT LOGGING
    // --------------------------------------------------------------------------
    await recordAuditLog(
      {
        actorId: params.actor.userId,
        actorEmail: params.actor.email,
        actorRole: params.actor.role,
        action: "PHYSICAL_RECEIVING_CONFIRMED",
        entityType: "RECEIVING_SESSION",
        entityId: session.id,
        newValues: {
          rmaId: rma.id,
          rmaNumber: rma.rmaNumber,
          packageCount: session.packageCount,
          packageCondition: session.packageCondition,
          totalUnitsReceived: totalReceivedUnits,
          receivingLocationId: params.receivingLocationId,
          discrepancyCount: itemsResult.filter((i) => i.discrepancyType !== "NONE").length,
        },
        metadata: {
          previousStatus,
          newStatus,
          trackingNumber: session.deliveryTrackingNumber,
        },
      },
      tx
    );

    return {
      sessionId: session.id,
      rmaId: rma.id,
      rmaNumber: rma.rmaNumber,
      previousStatus,
      newStatus,
      packageCount: session.packageCount,
      packageCondition: session.packageCondition as PackageCondition,
      receivingLocationId: params.receivingLocationId,
      itemsReceived: itemsResult,
      movements: createdMovements,
      serializedUnitIds: allGeneratedSerializedUnitIds,
    };
  };

  if (externalTx) {
    return await runner(externalTx);
  } else {
    return await db.transaction(async (tx) => await runner(tx));
  }
}

// ==============================================================================
// 5. RECEIVING WORK QUEUE & INQUIRY HELPERS
// ==============================================================================

export interface ReceivingQueueFilters {
  ebayAccountId?: string;
  carrier?: Carrier;
  searchQuery?: string;
  limit?: number;
  offset?: number;
}

export interface ReceivingQueueItem {
  rmaId: string;
  rmaNumber: string;
  ebayAccountId: string;
  ebayAccountName: string;
  orderId: string;
  returnRequestId: string;
  buyerUsername: string;
  carrier: Carrier | null;
  trackingNumber: string | null;
  status: string;
  priority: string;
  createdAt: Date;
  totalExpectedQuantity: number;
  totalReceivedQuantity: number;
  linesCount: number;
}

/**
 * Retrieves the real-time physical receiving dock intake work queue.
 * Filters for RMAs that are in transit or awaiting physical confirmation.
 */
export async function getReceivingWorkQueue(
  filters: ReceivingQueueFilters = {}
): Promise<ReceivingQueueItem[]> {
  const { limit = 50, offset = 0 } = filters;

  const validStatuses = [
    "DELIVERED_AWAITING_PHYSICAL_RECEIPT",
    "IN_TRANSIT",
    "AWAITING_SHIPMENT",
  ];

  const rows = await db
    .select({
      rmaId: rmaRecords.id,
      rmaNumber: rmaRecords.rmaNumber,
      ebayAccountId: rmaRecords.ebayAccountId,
      orderId: rmaRecords.orderId,
      returnRequestId: rmaRecords.returnRequestId,
      buyerUsername: rmaRecords.buyerUsername,
      carrier: rmaRecords.carrier,
      trackingNumber: rmaRecords.trackingNumber,
      status: rmaRecords.status,
      priority: rmaRecords.priority,
      createdAt: rmaRecords.createdAt,
      totalExpectedQuantity: sql<number>`COALESCE(SUM(${rmaLineItems.expectedQuantity}), 0)::int`,
      totalReceivedQuantity: sql<number>`COALESCE(SUM(${rmaLineItems.receivedQuantity}), 0)::int`,
      linesCount: sql<number>`COUNT(${rmaLineItems.id})::int`,
    })
    .from(rmaRecords)
    .leftJoin(rmaLineItems, eq(rmaRecords.id, rmaLineItems.rmaId))
    .where(
      and(
        inArray(rmaRecords.status, validStatuses as any),
        filters.ebayAccountId ? eq(rmaRecords.ebayAccountId, filters.ebayAccountId) : undefined,
        filters.carrier ? eq(rmaRecords.carrier, filters.carrier) : undefined
      )
    )
    .groupBy(rmaRecords.id)
    .orderBy(
      sql`CASE WHEN ${rmaRecords.status} = 'DELIVERED_AWAITING_PHYSICAL_RECEIPT' THEN 0 ELSE 1 END`,
      rmaRecords.createdAt
    )
    .limit(limit)
    .offset(offset);

  return rows.map((r) => ({
    ...r,
    carrier: r.carrier as Carrier | null,
    ebayAccountName: "Linked Account",
  }));
}
