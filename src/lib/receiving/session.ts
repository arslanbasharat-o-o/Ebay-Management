/**
 * Physical Warehouse Receiving Session Engine
 * 
 * Implements:
 * - Decoupling of carrier tracking status (DELIVERED_AWAITING_PHYSICAL_RECEIPT vs RECEIVED)
 * - Explicit physical receipt confirmation by authorized receiving personnel
 * - Package condition inspection (INTACT, DAMAGED, TORN, OPENED_TAPED, WATER_DAMAGE, OTHER)
 * - Line item discrepancy tracking (SHORT, OVER, EXACT, WRONG_ITEM, DAMAGED_IN_TRANSIT)
 * - Optional serial-number tracking for individual units
 * - Atomic placement of received units into QUARANTINE inventory state via executeInventoryMovement
 * - Concurrency control with row-level locks on RMA records and line items
 * - RMA lifecycle state progression to RECEIVED with append-only status history and audit logging
 */

import { eq, and, inArray, notInArray, or, sql } from "drizzle-orm";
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
  inspectionSessions,
  dispositionApprovals,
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
import { recordAuditLog } from "@/lib/audit/logger";
import { publishWorkflowNotification } from "@/lib/notifications/service";
import { ROLES } from "@/lib/rbac/roles";
import { assertValidTransition, canTransitionRmaStatus } from "@/lib/rma/lifecycle";
import { type RmaStatus } from "@/lib/rma/intake";
import {
  DELIVERED_AWAITING_RECEIPT_STATUS,
  isReceivingClosureEvent,
  PHYSICAL_RECEIPT_SOURCE_STATUSES,
  RECEIVING_DOCK_QUEUE_STATUSES,
  RECEIVING_CLOSED_REASON_PREFIX,
} from "./states";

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
  serialNumber: string;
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

export interface SerializedIdentifierInput {
  serialNumber?: string | null;
}

/**
 * Checks serial number uniqueness under transaction-scoped advisory locks.
 * All app paths that insert or edit serialized identifiers must use this
 * helper so simultaneous receipts/inspection edits cannot pass the same check.
 */
export async function findSerialNumberConflict(
  tx: DrizzleTransaction,
  units: SerializedIdentifierInput[],
  excludedUnitIds: string[] = []
): Promise<"serial number" | null> {
  const normalized = units.map((unit) => ({
    serialNumber: unit.serialNumber?.trim().toUpperCase() || null,
  }));
  const serialNumbers = normalized.flatMap((unit) => unit.serialNumber ? [unit.serialNumber] : []);

  if (new Set(serialNumbers).size !== serialNumbers.length) return "serial number";

  for (const serialNumber of [...serialNumbers].sort()) {
    const lockKey = `SERIAL:${serialNumber}`;
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);
  }

  if (serialNumbers.length === 0) return null;

  const conditions = [
    inArray(sql<string>`UPPER(BTRIM(${serializedUnits.serialNumber}))`, serialNumbers),
  ];
  if (excludedUnitIds.length > 0) {
    conditions.push(notInArray(serializedUnits.id, excludedUnitIds));
  }
  const existing = await tx
    .select({ serialNumber: serializedUnits.serialNumber })
    .from(serializedUnits)
    .where(and(...conditions));

  if (existing.some((unit) => unit.serialNumber && serialNumbers.includes(unit.serialNumber.trim().toUpperCase()))) {
    return "serial number";
  }
  return null;
}

const PHYSICAL_RECEIPT_SOURCE_STATUS_SET = new Set<RmaStatus>(PHYSICAL_RECEIPT_SOURCE_STATUSES);

function canRecordPhysicalReceipt(status: RmaStatus): boolean {
  return (
    status === "RECEIVED" ||
    (PHYSICAL_RECEIPT_SOURCE_STATUS_SET.has(status) &&
      canTransitionRmaStatus(status, "RECEIVED"))
  );
}

export type LegacyReceivingRecoveryStatus = {
  state: "NOT_LEGACY" | "CLOSED" | "REOPENABLE" | "ADMIN_REVIEW_REQUIRED";
  reason?: string;
};

export async function hasReceivingClosure(
  rmaId: string,
  client: DrizzleTransaction | typeof db = db
): Promise<boolean> {
  const closureRows = await client
    .select({
      oldStatus: rmaStatusHistory.oldStatus,
      newStatus: rmaStatusHistory.newStatus,
      reason: rmaStatusHistory.reason,
      metadata: rmaStatusHistory.metadata,
    })
    .from(rmaStatusHistory)
    .where(
      and(
        eq(rmaStatusHistory.rmaId, rmaId),
        eq(rmaStatusHistory.oldStatus, "RECEIVED"),
        eq(rmaStatusHistory.newStatus, "INSPECTION_IN_PROGRESS")
      )
    );
  return closureRows.some(isReceivingClosureEvent);
}

export async function getLegacyReceivingRecoveryStatus(
  rmaId: string,
  client: DrizzleTransaction | typeof db = db
): Promise<LegacyReceivingRecoveryStatus> {
  const [rma] = await client
    .select({ status: rmaRecords.status })
    .from(rmaRecords)
    .where(eq(rmaRecords.id, rmaId));
  if (!rma || rma.status !== "INSPECTION_IN_PROGRESS") {
    return { state: "NOT_LEGACY" };
  }
  if (await hasReceivingClosure(rmaId, client)) {
    return { state: "CLOSED" };
  }

  const [[inspection], [disposition]] = await Promise.all([
    client
      .select({ id: inspectionSessions.id })
      .from(inspectionSessions)
      .innerJoin(rmaLineItems, eq(inspectionSessions.rmaLineItemId, rmaLineItems.id))
      .where(eq(rmaLineItems.rmaId, rmaId))
      .limit(1),
    client
      .select({ id: dispositionApprovals.id })
      .from(dispositionApprovals)
      .where(eq(dispositionApprovals.rmaId, rmaId))
      .limit(1),
  ]);
  const activity = [
    inspection ? "inspection session records exist" : null,
    disposition ? "disposition approval records exist" : null,
  ].filter(Boolean);

  return activity.length > 0
    ? { state: "ADMIN_REVIEW_REQUIRED", reason: activity.join(" and ") }
    : { state: "REOPENABLE" };
}

export async function reopenLegacyPhysicalReceiving(params: {
  rmaId: string;
  actor: UserSessionContext;
  reason: string;
}): Promise<typeof rmaRecords.$inferSelect> {
  assertPhysicalReceiptAuthorized({ actor: params.actor });
  const reason = params.reason.trim();
  if (!reason) {
    throw new PhysicalReceivingError(
      "Enter a reason to reopen this earlier check-in.",
      400,
      "LEGACY_RECEIVING_REASON_REQUIRED"
    );
  }

  return db.transaction(async (tx) => {
    const [rma] = await tx
      .select()
      .from(rmaRecords)
      .where(eq(rmaRecords.id, params.rmaId))
      .for("update");
    if (!rma) {
      throw new PhysicalReceivingError("Couldn't find this return. Reload the page and try again.", 404, "RMA_NOT_FOUND");
    }

    const recoveryStatus = await getLegacyReceivingRecoveryStatus(rma.id, tx);
    if (recoveryStatus.state !== "REOPENABLE") {
      throw new PhysicalReceivingError(
        recoveryStatus.state === "ADMIN_REVIEW_REQUIRED"
          ? "This earlier check-in needs an administrator's review before it can be reopened."
          : "This check-in can't be reopened right now.",
        recoveryStatus.state === "ADMIN_REVIEW_REQUIRED" ? 409 : 422,
        recoveryStatus.state === "ADMIN_REVIEW_REQUIRED"
          ? "LEGACY_RECEIVING_ADMIN_REVIEW_REQUIRED"
          : "INVALID_LEGACY_RECEIVING_STATE"
      );
    }

    assertValidTransition(rma.status as RmaStatus, "RECEIVED", rma.id, rma.rmaNumber);

    const [updatedRma] = await tx
      .update(rmaRecords)
      .set({ status: "RECEIVED", updatedAt: new Date() })
      .where(eq(rmaRecords.id, rma.id))
      .returning();
    await tx.insert(rmaStatusHistory).values({
      rmaId: rma.id,
      oldStatus: rma.status,
      newStatus: "RECEIVED",
      actorId: params.actor.userId,
      reason: `Legacy receiving reopened: ${reason}`,
      metadata: { legacyReceivingRecovery: true, reason },
      createdAt: new Date(),
    });
    await recordAuditLog(
      {
        actorId: params.actor.userId,
        actorEmail: params.actor.email,
        actorRole: params.actor.role,
        action: "LEGACY_RECEIVING_REOPENED",
        entityType: "RMA_RECORD",
        entityId: rma.id,
        oldValues: { status: rma.status },
        newValues: { status: "RECEIVED" },
        metadata: { reason },
      },
      tx
    );

    await publishWorkflowNotification({
      category: "INTAKE",
      type: "RECEIVING_CLOSED",
      title: "Item checks are ready",
      message: `${rma.rmaNumber} has completed check-in and is ready for inspection.`,
      linkUrl: `/inspection/${rma.id}`,
      roles: [ROLES.MANAGER, ROLES.WAREHOUSE_STAFF, ROLES.ADMIN],
      excludeUserId: params.actor.userId,
    }, tx);

    return updatedRma!;
  });
}

export async function closePhysicalReceiving(params: {
  rmaId: string;
  actor: UserSessionContext;
  reason?: string;
}): Promise<typeof rmaRecords.$inferSelect> {
  assertPhysicalReceiptAuthorized({ actor: params.actor });
  const reason = params.reason?.trim();

  return db.transaction(async (tx) => {
    const [rma] = await tx
      .select()
      .from(rmaRecords)
      .where(eq(rmaRecords.id, params.rmaId))
      .for("update");

    if (!rma) {
      throw new PhysicalReceivingError("Couldn't find this return. Reload the page and try again.", 404, "RMA_NOT_FOUND");
    }
    if (rma.status !== "RECEIVED" || await hasReceivingClosure(rma.id, tx)) {
      throw new InvalidRmaStateForReceivingError(rma.status);
    }
    assertValidTransition(rma.status as RmaStatus, "INSPECTION_IN_PROGRESS", rma.id, rma.rmaNumber);

    const lineItems = await tx
      .select()
      .from(rmaLineItems)
      .where(eq(rmaLineItems.rmaId, rma.id))
      .for("update");
    const receivingLocations = await tx
      .select({
        id: warehouseLocations.id,
        locationType: warehouseLocations.locationType,
      })
      .from(physicalReceivingSessions)
      .innerJoin(
        warehouseLocations,
        eq(physicalReceivingSessions.receivingLocationId, warehouseLocations.id)
      )
      .where(eq(physicalReceivingSessions.rmaId, rma.id));
    if (receivingLocations.length === 0) {
      throw new PhysicalReceivingError(
        "Add the package and item details before finishing check-in.",
        409,
        "RECEIVING_SESSION_REQUIRED"
      );
    }
    for (const location of receivingLocations) {
      assertLocationAccess(params.actor, location.id, location.locationType);
    }

    const totalReceivedQuantity = lineItems.reduce(
      (sum, line) => sum + (line.receivedQuantity ?? 0),
      0
    );
    if (totalReceivedQuantity <= 0) {
      throw new PhysicalReceivingError(
        "Check in at least one item before finishing check-in.",
        422,
        "NO_RECEIVED_UNITS_TO_CLOSE"
      );
    }

    const remainingQuantity = lineItems.reduce(
      (sum, line) => sum + Math.max(0, line.expectedQuantity - (line.receivedQuantity ?? 0)),
      0
    );
    if (remainingQuantity > 0 && !reason) {
      throw new PhysicalReceivingError(
        "Add a reason for finishing check-in before all expected items arrive.",
        400,
        "RECEIVING_CLOSURE_REASON_REQUIRED"
      );
    }

    const closureReason = reason || "All expected quantities were received.";
    const newStatus = "INSPECTION_IN_PROGRESS";
    const [updatedRma] = await tx
      .update(rmaRecords)
      .set({ status: newStatus, updatedAt: new Date() })
      .where(eq(rmaRecords.id, rma.id))
      .returning();

    await tx.insert(rmaStatusHistory).values({
      rmaId: rma.id,
      oldStatus: rma.status,
      newStatus,
      actorId: params.actor.userId,
      reason: `${RECEIVING_CLOSED_REASON_PREFIX} ${closureReason}`,
      metadata: { receivingClosed: true, remainingQuantity, closureReason },
      createdAt: new Date(),
    });

    await recordAuditLog(
      {
        actorId: params.actor.userId,
        actorEmail: params.actor.email,
        actorRole: params.actor.role,
        action: "PHYSICAL_RECEIVING_CLOSED",
        entityType: "RMA_RECORD",
        entityId: rma.id,
        oldValues: { status: rma.status },
        newValues: { status: newStatus },
        metadata: { remainingQuantity, reason: closureReason },
      },
      tx
    );

    return updatedRma!;
  });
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
      status === "RECEIVING_CLOSED"
        ? "Check-in is finished for this return. Reopen it before adding more items."
        : "You can't check in items for this return right now.",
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
      "Couldn't find this item on the return. Reload the page and try again.",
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
      `This ${identifier} has already been checked in. Check the number and try again.`,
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
      throw new PhysicalReceivingError("Couldn't find this return. Reload the page and try again.", 404, "RMA_NOT_FOUND");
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

    const newStatus = "DELIVERED_AWAITING_PHYSICAL_RECEIPT" as const;
    if (!canTransitionRmaStatus(rma.status as RmaStatus, newStatus)) {
      throw new InvalidRmaStateForReceivingError(rma.status);
    }

    const previousStatus = rma.status;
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
 * 2. Authorization: Restricted to WAREHOUSE_STAFF, MANAGER, ADMIN.
 * 3. Location Integrity: Receiving location must be active and in zone/type 'RECEIVING'.
 * 4. Concurrency Locking: Locks RMA and Line Items FOR UPDATE to prevent race collisions.
 * 5. Discrepancy Tracking: Calculates SHORT, OVER, EXACT, or WRONG_ITEM discrepancies.
 * 6. Serialized Tracking: Validates serial numbers and registers units into QUARANTINE.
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
      "Enter at least one package.",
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
      "Choose the package condition.",
      400,
      "INVALID_PACKAGE_CONDITION"
    );
  }

  if (!params.items || !Array.isArray(params.items) || params.items.length === 0) {
    throw new PhysicalReceivingError(
      "Add at least one item before finishing check-in.",
      400,
      "NO_ITEMS_PROVIDED"
    );
  }

  if (new Set(params.items.map((item) => item.rmaLineItemId)).size !== params.items.length) {
    throw new PhysicalReceivingError(
      "Add each item only once per check-in.",
      400,
      "DUPLICATE_RECEIVING_LINE_ITEM"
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
        "Couldn't find that work area. Choose another area and try again."
      );
    }

    if (!location.isActive) {
      throw new InvalidReceivingLocationError(
        "That work area isn't available. Choose another area."
      );
    }

    // Enforce receiving zone constraint
    if (location.locationType !== "RECEIVING" && location.zone !== "RECEIVING") {
      throw new InvalidReceivingLocationError(
        "Choose an area used for check-in."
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
      throw new PhysicalReceivingError("Couldn't find this return. Reload the page and try again.", 404, "RMA_NOT_FOUND");
    }

    // Additional intake sessions may occur while the RMA remains RECEIVED.
    if (!canRecordPhysicalReceipt(rma.status as RmaStatus)) {
      throw new InvalidRmaStateForReceivingError(rma.status);
    }
    if (await hasReceivingClosure(rma.id, tx)) {
      throw new InvalidRmaStateForReceivingError("RECEIVING_CLOSED");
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
          "Enter a whole-number quantity of 0 or more."
        );
      }
    }

    const incomingSerializedUnits = params.items.flatMap((item) => item.serializedUnits ?? []);
    const identifierConflict = await findSerialNumberConflict(tx, incomingSerializedUnits);
    if (identifierConflict) {
      throw new DuplicateSerialIntakeError(identifierConflict);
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
      throw new PhysicalReceivingError("Couldn't save this check-in. Try again.", 500);
    }

    // --------------------------------------------------------------------------
    // STEP 7: PROCESS EACH LINE ITEM (DISCREPANCIES, SERIALS, QUARANTINE LEDGER)
    // --------------------------------------------------------------------------
    const itemsResult: PhysicalReceivingResult["itemsReceived"] = [];
    const createdMovements: InventoryMovementRecord[] = [];
    const allGeneratedSerializedUnitIds: string[] = [];

    for (const itemInput of params.items) {
      const lineItem = lineItemMap.get(itemInput.rmaLineItemId)!;
      const expectedRemaining = Math.max(0, lineItem.expectedQuantity - lineItem.receivedQuantity);
      const qtyReceived = itemInput.quantityReceived;
      const discrepancyQty = qtyReceived - expectedRemaining;

      // Determine discrepancy classification
      const calculatedDiscrepancyType: DiscrepancyType =
        discrepancyQty === 0 ? "NONE" : discrepancyQty < 0 ? "SHORT" : "OVER";
      const discrepancyType: DiscrepancyType =
        itemInput.discrepancyType && itemInput.discrepancyType !== "NONE"
          ? itemInput.discrepancyType
          : calculatedDiscrepancyType;

      // 7a. Serialized Unit Validation & Intake
      const lineSerializedUnitIds: string[] = [];
      if (lineItem.isSerialized || (itemInput.serializedUnits && itemInput.serializedUnits.length > 0)) {
        if (!itemInput.serializedUnits || itemInput.serializedUnits.length !== qtyReceived) {
          throw new SerializedIntakeMismatchError(
            `Enter one serial number for each of the ${qtyReceived} items on line ${lineItem.lineNumber}.`
          );
        }

        for (const sUnit of itemInput.serializedUnits) {
          const serial = sUnit.serialNumber?.trim().toUpperCase();

          if (!serial) {
            throw new PhysicalReceivingError(
              `Enter a serial number for each item on line ${lineItem.lineNumber}.`,
              400,
              "MISSING_SERIAL_NUMBER"
            );
          }

          // Insert serialized unit directly into QUARANTINE state
          const [createdUnit] = await tx
            .insert(serializedUnits)
            .values({
              rmaLineItemId: lineItem.id,
              sku: lineItem.sku,
              serialNumber: serial ?? null,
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
            throw new PhysicalReceivingError("Couldn't save this item. Try again.", 500);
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
    const totalReceivedUnits = params.items.reduce((sum, item) => sum + item.quantityReceived, 0);

    if (previousStatus !== newStatus) {
      assertValidTransition(previousStatus as RmaStatus, newStatus, rma.id, rma.rmaNumber);
      await tx
        .update(rmaRecords)
        .set({ status: newStatus, updatedAt: new Date() })
        .where(eq(rmaRecords.id, rma.id));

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
    }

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

    await publishWorkflowNotification({
      category: "INTAKE",
      type: "RMA_PHYSICALLY_RECEIVED",
      title: "Return checked in",
      message: `${rma.rmaNumber}: ${totalReceivedUnits} item(s) were checked in and are in quarantine.`,
      linkUrl: `/receiving/${rma.id}`,
      roles: [ROLES.MANAGER, ROLES.WAREHOUSE_STAFF, ROLES.ADMIN],
      excludeUserId: params.actor.userId,
    }, tx);

    const discrepantItems = itemsResult.filter((item) => item.discrepancyType !== "NONE");
    if (discrepantItems.length > 0) {
      await publishWorkflowNotification({
        category: "DISCREPANCY",
        type: "RMA_RECEIVING_DISCREPANCY",
        title: "Check-in needs review",
        message: `${rma.rmaNumber} has ${discrepantItems.length} item line(s) with a quantity or condition discrepancy.`,
        linkUrl: `/receiving/${rma.id}`,
        roles: [ROLES.MANAGER, ROLES.ADMIN],
      }, tx);
    }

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

  const validStatuses = RECEIVING_DOCK_QUEUE_STATUSES;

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
      sql`CASE WHEN ${rmaRecords.status} = ${DELIVERED_AWAITING_RECEIPT_STATUS} THEN 0 ELSE 1 END`,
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
