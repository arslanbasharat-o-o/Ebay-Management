/**
 * Authoritative Immutable Inventory Ledger Engine
 *
 * Implements:
 * - Append-only immutable inventory movement ledger (inventory_movements)
 * - Deterministic row-level locking (SELECT ... FOR UPDATE) ordered canonically by (sku, location, state)
 * - Absolute non-negative balance enforcement (InsufficientStockError + DB check constraint)
 * - Universally unique idempotency key protection against duplicate movements
 * - Serialized unit lifecycle tracking and single-location constraints
 * - Materialized inventory balance cache (inventory_balances)
 * - Strict normalization (whitespace stripping, lowercase location UUIDs, uppercase SKUs and states)
 * - Rejection of identical source and destination location AND state (prevents no-op self-transfers and balance inflation)
 * - Full support for intra-location state changes (e.g. Quarantine -> Available within same physical location)
 * - Transactional composability: works standalone or within an existing outer Drizzle transaction
 */

import { eq, and, sql, inArray } from "drizzle-orm";
import { db, type DrizzleTransaction } from "@/lib/db";
import {
  inventoryBalances,
  inventoryMovements,
  serializedUnits,
  inventoryMovementSerializedItems,
} from "@/lib/db/schema";
import { recordAuditLog } from "@/lib/audit/logger";

// ==============================================================================
// 1. TYPES & ENUMS
// ==============================================================================

export type InventoryState =
  | "AVAILABLE"
  | "QUARANTINE"
  | "RESERVED_FOR_LISTING"
  | "RESERVED_FOR_SHIPMENT"
  | "REPAIR_HOLD"
  | "VENDOR_RETURN_PENDING"
  | "SCRAP_PENDING"
  | "SCRAPPED"
  | "SHIPPED";

export type MovementType =
  | "RECEIVING_INTO_QUARANTINE"
  | "QUARANTINE_TO_INSPECTION"
  | "RESTOCK_AVAILABLE"
  | "RELIST_RESERVED"
  | "RTV_TRANSFER"
  | "REPAIR_TRANSFER"
  | "SCRAP_TRANSFER"
  | "HOLD_TRANSFER"
  | "SHIPMENT_RESERVATION"
  | "SHIPMENT_PICK"
  | "SHIPMENT_DISPATCH"
  | "SHIPMENT_CANCEL_RELEASE"
  | "CYCLE_COUNT_ADJUSTMENT";

export type SourceReferenceType =
  | "RMA_RECEIVING"
  | "DISPOSITION"
  | "SHIPMENT"
  | "CYCLE_COUNT_ADJUSTMENT"
  | "VENDOR_RETURN";

export interface ExecuteMovementParams {
  sku: string;
  quantity: number;
  sourceLocationId?: string | null;
  sourceState?: InventoryState | string | null;
  destinationLocationId?: string | null;
  destinationState?: InventoryState | string | null;
  movementType: MovementType;
  sourceReferenceType: SourceReferenceType;
  sourceReferenceId: string;
  actorId: string;
  approvalReference?: string | null;
  reason: string;
  idempotencyKey: string;
  notes?: string | null;
  serializedUnitIds?: string[];
}

export interface InventoryMovementRecord {
  id: string;
  movementNumber: string;
  sku: string;
  quantity: number;
  sourceLocationId: string | null;
  sourceState: InventoryState | null;
  destinationLocationId: string | null;
  destinationState: InventoryState | null;
  movementType: MovementType;
  sourceReferenceType: string;
  sourceReferenceId: string;
  actorId: string;
  approvalReference: string | null;
  reason: string;
  idempotencyKey: string;
  notes: string | null;
  createdAt: Date;
}

export interface SkuBalanceSummary {
  sku: string;
  totalOnHand: number;
  available: number;
  quarantine: number;
  reservedForListing: number;
  reservedForShipment: number;
  repairHold: number;
  vendorReturnPending: number;
  scrapPending: number;
  scrapped: number;
  shipped: number;
  byLocation: Record<string, { total: number; states: Record<string, number> }>;
}

export interface ReconciliationReport {
  sku: string;
  isConsistent: boolean;
  materializedTotal: number;
  ledgerCalculatedTotal: number;
  discrepancy: number;
  details: {
    inboundTotal: number;
    outboundTotal: number;
    internalTransfersCount: number;
  };
}

// ==============================================================================
// 2. TYPED ERROR HIERARCHY
// ==============================================================================

export class LedgerError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(message: string, statusCode = 400, code = "LEDGER_ERROR") {
    super(message);
    this.name = "LedgerError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

export class InsufficientStockError extends LedgerError {
  public readonly details: {
    sku: string;
    locationId: string;
    state: InventoryState;
    availableQuantity: number;
    requestedQuantity: number;
  };

  constructor(details: {
    sku: string;
    locationId: string;
    state: InventoryState;
    availableQuantity: number;
    requestedQuantity: number;
  }) {
    super(
      `Insufficient stock for SKU '${details.sku}' at location '${details.locationId}' in state '${details.state}'. Available: ${details.availableQuantity}, Requested: ${details.requestedQuantity}`,
      422,
      "INSUFFICIENT_STOCK"
    );
    this.name = "InsufficientStockError";
    this.details = details;
  }
}

export class InvalidMovementQuantityError extends LedgerError {
  constructor(message: string) {
    super(message, 400, "INVALID_MOVEMENT_QUANTITY");
    this.name = "InvalidMovementQuantityError";
  }
}

export class IdenticalSourceDestinationError extends LedgerError {
  constructor(message: string) {
    super(message, 400, "IDENTICAL_SOURCE_DESTINATION");
    this.name = "IdenticalSourceDestinationError";
  }
}

export class MissingLocationOrStateError extends LedgerError {
  constructor(message: string) {
    super(message, 400, "MISSING_LOCATION_OR_STATE");
    this.name = "MissingLocationOrStateError";
  }
}

export class SerializedCountMismatchError extends LedgerError {
  constructor(message: string) {
    super(message, 400, "SERIALIZED_COUNT_MISMATCH");
    this.name = "SerializedCountMismatchError";
  }
}

export class SerializedUnitNotFoundError extends LedgerError {
  constructor(message: string) {
    super(message, 404, "SERIALIZED_UNIT_NOT_FOUND");
    this.name = "SerializedUnitNotFoundError";
  }
}

export class SerializedSkuMismatchError extends LedgerError {
  constructor(message: string) {
    super(message, 409, "SERIALIZED_SKU_MISMATCH");
    this.name = "SerializedSkuMismatchError";
  }
}

export class SerializedLocationMismatchError extends LedgerError {
  constructor(message: string) {
    super(message, 409, "SERIALIZED_LOCATION_MISMATCH");
    this.name = "SerializedLocationMismatchError";
  }
}

export class SerializedStateMismatchError extends LedgerError {
  constructor(message: string) {
    super(message, 409, "SERIALIZED_STATE_MISMATCH");
    this.name = "SerializedStateMismatchError";
  }
}

export class InvalidSerializedTransitionError extends LedgerError {
  constructor(fromState: string, toState: string) {
    super(
      `This item can't move from ${fromState.toLowerCase().replaceAll("_", " ")} to ${toState.toLowerCase().replaceAll("_", " ")} right now.`,
      409,
      "INVALID_SERIALIZED_TRANSITION"
    );
    this.name = "InvalidSerializedTransitionError";
  }
}

export class DuplicateSerializedUnitError extends LedgerError {
  constructor(message = "Duplicate serialized unit IDs provided in movement request.") {
    super(message, 400, "DUPLICATE_SERIALIZED_UNITS");
    this.name = "DuplicateSerializedUnitError";
  }
}

export class InvalidIdempotencyKeyError extends LedgerError {
  constructor(message = "Idempotency key must be a non-empty string.") {
    super(message, 400, "INVALID_IDEMPOTENCY_KEY");
    this.name = "InvalidIdempotencyKeyError";
  }
}

export class IdempotencyKeyReuseError extends LedgerError {
  constructor() {
    super(
      "Idempotency key is already associated with a different inventory movement.",
      409,
      "23505"
    );
    this.name = "IdempotencyKeyReuseError";
  }
}

export class InvalidSkuError extends LedgerError {
  constructor(message = "Enter a SKU.") {
    super(message, 400, "INVALID_SKU");
    this.name = "InvalidSkuError";
  }
}

// ==============================================================================
// 3. DETERMINISTIC ROW-LOCKING HELPER
// ==============================================================================

/**
 * Returns a globally deterministic canonical string key for row locking.
 * Ordering lexicographically guarantees that all concurrent transactions
 * acquire locks in the exact same sequence, eliminating 40P01 deadlocks.
 */
export function getCanonicalBalanceKey(
  sku: string,
  locationId: string,
  state: string
): string {
  return `${sku.trim().toUpperCase()}:::${locationId.trim().toLowerCase()}:::${state.trim().toUpperCase()}`;
}

// ==============================================================================
// 4. SERIALIZED STATE MACHINE VALIDATOR
// ==============================================================================

const VALID_SERIALIZED_TRANSITIONS: Record<InventoryState, InventoryState[]> = {
  QUARANTINE: [
    "AVAILABLE",
    "RESERVED_FOR_LISTING",
    "REPAIR_HOLD",
    "VENDOR_RETURN_PENDING",
    "SCRAP_PENDING",
    "QUARANTINE", // Re-routing between quarantine bins
  ],
  AVAILABLE: [
    "RESERVED_FOR_SHIPMENT",
    "REPAIR_HOLD",
    "SCRAP_PENDING",
    "QUARANTINE",
  ],
  RESERVED_FOR_LISTING: [
    "AVAILABLE", // Delisted
    "RESERVED_FOR_SHIPMENT", // Sold
  ],
  RESERVED_FOR_SHIPMENT: [
    "SHIPPED", // Dispatch confirmed
    "AVAILABLE", // Shipment cancelled
  ],
  REPAIR_HOLD: [
    "QUARANTINE", // Repaired, awaiting reinspection
    "SCRAP_PENDING", // Unrepairable defect
    "AVAILABLE", // Bench fix certified
  ],
  VENDOR_RETURN_PENDING: [
    "SHIPPED", // Dispatched to vendor
    "QUARANTINE", // Return cancelled
  ],
  SCRAP_PENDING: [
    "SCRAPPED", // Authorized scrap approver approved write-off
    "QUARANTINE", // Scrap rejected, sent for re-triage
  ],
  SCRAPPED: [], // Terminal state
  SHIPPED: [], // Terminal state
};

export function assertValidSerializedTransition(
  fromState: InventoryState | string | null | undefined,
  toState: InventoryState | string | null | undefined
): void {
  const normFrom = fromState ? (fromState.trim().toUpperCase() as InventoryState) : null;
  const normTo = toState ? (toState.trim().toUpperCase() as InventoryState) : null;

  // Initial unit intake (e.g. from dock intake)
  if (!normFrom) {
    if (normTo !== "QUARANTINE") {
      throw new InvalidSerializedTransitionError("NEW_INTAKE", normTo ?? "UNKNOWN");
    }
    return;
  }

  if (!normTo) {
    throw new InvalidSerializedTransitionError(normFrom, "NULL_DESTINATION");
  }

  const allowed = VALID_SERIALIZED_TRANSITIONS[normFrom] || [];
  if (!allowed.includes(normTo)) {
    throw new InvalidSerializedTransitionError(normFrom, normTo);
  }
}

// ==============================================================================
// 5. AUTHORITATIVE MOVEMENT ENGINE
// ==============================================================================

/**
 * Generates sequential human-readable movement number (e.g. MOV-20261113-ABC123)
 */
function generateMovementNumber(): string {
  const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const randomSuffix = Math.random().toString(36).substring(2, 8).toUpperCase();
  return `MOV-${dateStr}-${randomSuffix}`;
}

/**
 * Executes an authoritative, immutable inventory movement.
 *
 * Guarantees:
 * 1. Idempotency: Duplicate calls with identical idempotencyKey return existing movement without double-adjusting balances.
 * 2. Deterministic Row Locking: Rows in inventory_balances are locked in strict canonical key order, guaranteeing deadlock freedom.
 * 3. Non-Negative Balance: Aborts with InsufficientStockError if source balance < requested quantity.
 * 4. Serialized Invariants: Updates serialized_units atomically with single-location single-state guarantee.
 * 5. Append-Only Ledger: Appends record to inventory_movements and triggers immutable audit logging.
 * 6. Normalization & Edge-Case Guards: Trims whitespace, canonicalizes UUIDs (lowercase) and states/SKUs (uppercase),
 *    strictly blocks identical source & destination transfers, and fully supports intra-location state changes.
 */
export async function executeInventoryMovement(
  params: ExecuteMovementParams,
  externalTx?: DrizzleTransaction
): Promise<InventoryMovementRecord> {
  const runner = async (tx: DrizzleTransaction): Promise<InventoryMovementRecord> => {
    // --------------------------------------------------------------------------
    // A. VALIDATION & NORMALIZATION
    // --------------------------------------------------------------------------
    // 1. SKU validation
    if (!params.sku || typeof params.sku !== "string" || !params.sku.trim()) {
      throw new InvalidSkuError("Enter a SKU.");
    }
    const normSku = params.sku.trim().toUpperCase();

    // 2. Idempotency key validation
    if (
      !params.idempotencyKey ||
      typeof params.idempotencyKey !== "string" ||
      !params.idempotencyKey.trim()
    ) {
      throw new InvalidIdempotencyKeyError(
        "Idempotency key must be a non-empty string."
      );
    }
    const normIdempotencyKey = params.idempotencyKey.trim();

    // 3. Quantity validation
    if (!Number.isInteger(params.quantity) || params.quantity <= 0) {
      throw new InvalidMovementQuantityError(
        "Enter a whole-number movement quantity greater than 0."
      );
    }

    // 4. Serialized units validation
    let normSerializedIds: string[] | undefined = undefined;
    if (params.serializedUnitIds) {
      if (!Array.isArray(params.serializedUnitIds)) {
        throw new LedgerError(
          "Choose valid items for this inventory movement.",
          400,
          "INVALID_SERIALIZED_UNIT_IDS"
        );
      }
      normSerializedIds = params.serializedUnitIds.map((id) =>
        typeof id === "string" ? id.trim().toLowerCase() : ""
      );

      if (normSerializedIds.some((id) => !id)) {
        throw new LedgerError(
          "Serialized unit ID cannot be empty or whitespace.",
          400,
          "INVALID_SERIALIZED_UNIT_ID"
        );
      }

      if (new Set(normSerializedIds).size !== normSerializedIds.length) {
        throw new DuplicateSerializedUnitError(
          "Duplicate serialized unit IDs provided in movement request."
        );
      }

      if (normSerializedIds.length > 0 && normSerializedIds.length !== params.quantity) {
        throw new SerializedCountMismatchError(
          `Movement quantity (${params.quantity}) must match the number of serializedUnitIds provided (${normSerializedIds.length}).`
        );
      }
    }

    // 5. Source / Destination presence & normalization
    const rawSourceLoc = params.sourceLocationId?.trim();
    const rawSourceState = params.sourceState?.trim();
    const rawDestLoc = params.destinationLocationId?.trim();
    const rawDestState = params.destinationState?.trim();

    // Guard: Partial location/state specification is invalid
    if (Boolean(rawSourceLoc) !== Boolean(rawSourceState)) {
      throw new MissingLocationOrStateError(
        "Source requires both sourceLocationId and sourceState when specified."
      );
    }

    if (rawDestLoc && !rawDestState) {
      throw new MissingLocationOrStateError(
        "Destination requires destinationState when destinationLocationId is specified."
      );
    }

    const hasSource = Boolean(rawSourceLoc && rawSourceState);
    const hasDestination = Boolean(rawDestLoc && rawDestState);

    if (!hasSource && !hasDestination) {
      throw new MissingLocationOrStateError(
        "Movement requires at least one valid source (location + state) or destination (location + state)."
      );
    }

    const normSourceLoc = hasSource ? rawSourceLoc!.toLowerCase() : null;
    const normSourceState = hasSource ? (rawSourceState!.toUpperCase() as InventoryState) : null;
    const normDestLoc = hasDestination ? rawDestLoc!.toLowerCase() : null;
    const normDestState = rawDestState ? (rawDestState.toUpperCase() as InventoryState) : null;

    if (
      hasSource &&
      !hasDestination &&
      normDestState !== "SHIPPED" &&
      normDestState !== "SCRAPPED"
    ) {
      throw new MissingLocationOrStateError(
        "A source-only movement must end in SHIPPED or SCRAPPED; other destination states require a destination location."
      );
    }

    // 6. Source and Destination Equality Check
    // Rejects if source and destination resolve to the identical balance row (same location AND same state).
    // Note: Intra-location state changes (same location, different states) have different canonical keys and are permitted.
    const sourceKey = hasSource
      ? getCanonicalBalanceKey(normSku, normSourceLoc!, normSourceState!)
      : null;
    const destKey = hasDestination
      ? getCanonicalBalanceKey(normSku, normDestLoc!, normDestState!)
      : null;

    if (sourceKey && destKey && sourceKey === destKey) {
      throw new IdenticalSourceDestinationError(
        `Source and destination are identical: Location '${normSourceLoc}', State '${normSourceState}'.`
      );
    }

    // --------------------------------------------------------------------------
    // B. IDEMPOTENCY PRE-CHECK
    // --------------------------------------------------------------------------
    // Serialize retries by idempotency key before checking or mutating balances.
    // Hash collisions only cause unrelated keys to wait; they cannot merge movements.
    if (typeof (tx as any).execute === "function") {
      await (tx as any).execute(
        sql`SELECT pg_advisory_xact_lock(hashtext(${normIdempotencyKey}))`
      );
    }

    const existing = await tx
      .select()
      .from(inventoryMovements)
      .where(eq(inventoryMovements.idempotencyKey, normIdempotencyKey))
      .limit(1);

    if (existing.length > 0) {
      // Idempotent return: already executed, do not re-apply stock changes
      return existing[0] as InventoryMovementRecord;
    }

    // --------------------------------------------------------------------------
    // C. DETERMINISTIC CANONICAL ROW LOCKING
    // --------------------------------------------------------------------------
    interface LockTarget {
      role: "SOURCE" | "DESTINATION";
      sku: string;
      locationId: string;
      state: InventoryState;
      canonicalKey: string;
    }

    const targets: LockTarget[] = [];

    if (hasSource) {
      targets.push({
        role: "SOURCE",
        sku: normSku,
        locationId: normSourceLoc!,
        state: normSourceState!,
        canonicalKey: sourceKey!,
      });
    }

    if (hasDestination) {
      targets.push({
        role: "DESTINATION",
        sku: normSku,
        locationId: normDestLoc!,
        state: normDestState!,
        canonicalKey: destKey!,
      });
    }

    // Sort canonically by canonicalKey to mathematically eliminate deadlock cycles
    targets.sort((a, b) => a.canonicalKey.localeCompare(b.canonicalKey));

    const lockedBalances = new Map<string, typeof inventoryBalances.$inferSelect>();

    for (const target of targets) {
      // 1. Ensure row exists via upsert (ON CONFLICT DO NOTHING)
      await tx
        .insert(inventoryBalances)
        .values({
          sku: target.sku,
          locationId: target.locationId,
          state: target.state,
          quantityOnHand: 0,
          updatedAt: new Date(),
        })
        .onConflictDoNothing();

      // 2. Lock row with SELECT ... FOR UPDATE
      const rows = await tx
        .select()
        .from(inventoryBalances)
        .where(
          and(
            eq(inventoryBalances.sku, target.sku),
            eq(inventoryBalances.locationId, target.locationId),
            eq(inventoryBalances.state, target.state)
          )
        )
        .for("update");

      const row = rows[0];
      if (row) {
        lockedBalances.set(target.canonicalKey, row);
      }
    }

    // --------------------------------------------------------------------------
    // D. BALANCE VERIFICATION & MUTATION
    // --------------------------------------------------------------------------
    if (hasSource) {
      const sourceRow = lockedBalances.get(sourceKey!);
      const availableQty = sourceRow ? sourceRow.quantityOnHand : 0;

      if (availableQty < params.quantity) {
        throw new InsufficientStockError({
          sku: normSku,
          locationId: normSourceLoc!,
          state: normSourceState!,
          availableQuantity: availableQty,
          requestedQuantity: params.quantity,
        });
      }

      const updatedSourceQty = availableQty - params.quantity;
      await tx
        .update(inventoryBalances)
        .set({
          quantityOnHand: updatedSourceQty,
          updatedAt: new Date(),
        })
        .where(eq(inventoryBalances.id, sourceRow!.id));
    }

    if (hasDestination) {
      const destRow = lockedBalances.get(destKey!);
      const currentDestQty = destRow ? destRow.quantityOnHand : 0;
      const updatedDestQty = currentDestQty + params.quantity;

      await tx
        .update(inventoryBalances)
        .set({
          quantityOnHand: updatedDestQty,
          updatedAt: new Date(),
        })
        .where(eq(inventoryBalances.id, destRow!.id));
    }

    // --------------------------------------------------------------------------
    // E. SERIALIZED UNITS ATOMIC STATE TRANSITION
    // --------------------------------------------------------------------------
    if (normSerializedIds && normSerializedIds.length > 0) {
      // Sort IDs canonically to eliminate lock inversion deadlocks on serialized units
      const sortedIds = [...normSerializedIds].sort();

      const units = await tx
        .select()
        .from(serializedUnits)
        .where(inArray(serializedUnits.id, sortedIds))
        .for("update");

      if (units.length !== sortedIds.length) {
        const foundSet = new Set(units.map((u) => u.id));
        const missing = sortedIds.filter((id) => !foundSet.has(id));
        throw new SerializedUnitNotFoundError(
          "We couldn't find one or more selected items. Refresh the page and try again."
        );
      }

      for (const unit of units) {
        // Validate SKU
        if (unit.sku.toUpperCase() !== normSku) {
          throw new SerializedSkuMismatchError(
            `Serialized unit '${unit.id}' SKU '${unit.sku}' does not match movement SKU '${normSku}'.`
          );
        }

        // Validate Source Location & State
        if (hasSource) {
          if (unit.currentLocationId?.toLowerCase() !== normSourceLoc) {
            throw new SerializedLocationMismatchError(
              `Serialized unit '${unit.id}' location '${unit.currentLocationId}' does not match movement source '${normSourceLoc}'.`
            );
          }
          if (unit.currentState?.toUpperCase() !== normSourceState) {
            throw new SerializedStateMismatchError(
              `Serialized unit '${unit.id}' state '${unit.currentState}' does not match movement source state '${normSourceState}'.`
            );
          }
        }

        // Validate transition
        assertValidSerializedTransition(
          unit.currentState as InventoryState,
          normDestState
        );

        // Update serialized unit's state and location
        if (hasDestination) {
          await tx
            .update(serializedUnits)
            .set({
              currentLocationId: normDestLoc!,
              currentState: normDestState!,
              updatedAt: new Date(),
            })
            .where(eq(serializedUnits.id, unit.id));
        } else if (normDestState === "SHIPPED" || normDestState === "SCRAPPED") {
          await tx
            .update(serializedUnits)
            .set({
              currentState: normDestState,
              updatedAt: new Date(),
            })
            .where(eq(serializedUnits.id, unit.id));
        }
      }
    }

    // --------------------------------------------------------------------------
    // F. APPEND-ONLY MOVEMENT RECORD CREATION
    // --------------------------------------------------------------------------
    const movementNumber = generateMovementNumber();

    const [createdMovement] = await tx
      .insert(inventoryMovements)
      .values({
        movementNumber,
        sku: normSku,
        quantity: params.quantity,
        sourceLocationId: normSourceLoc,
        sourceState: normSourceState,
        destinationLocationId: normDestLoc,
        destinationState: normDestState,
        movementType: params.movementType,
        sourceReferenceType: params.sourceReferenceType,
        sourceReferenceId: params.sourceReferenceId.trim(),
        actorId: params.actorId.trim(),
        approvalReference: params.approvalReference?.trim() ?? null,
        reason: params.reason.trim(),
        idempotencyKey: normIdempotencyKey,
        notes: params.notes?.trim() ?? null,
        createdAt: new Date(),
      })
      .returning();

    if (!createdMovement) {
      throw new LedgerError("We couldn't record this inventory movement. Please try again.", 500);
    }

    // Link serialized units in junction table
    if (normSerializedIds && normSerializedIds.length > 0) {
      const junctionValues = normSerializedIds.map((unitId) => ({
        inventoryMovementId: createdMovement.id,
        serializedUnitId: unitId,
        createdAt: new Date(),
      }));
      await tx.insert(inventoryMovementSerializedItems).values(junctionValues);
    }

    // --------------------------------------------------------------------------
    // G. AUDIT TRAIL LOGGING
    // --------------------------------------------------------------------------
    await recordAuditLog(
      {
        actorId: params.actorId.trim(),
        action: `INVENTORY_MOVEMENT_${params.movementType}`,
        entityType: "INVENTORY_MOVEMENT",
        entityId: createdMovement.id,
        newValues: {
          movementNumber: createdMovement.movementNumber,
          sku: createdMovement.sku,
          quantity: createdMovement.quantity,
          movementType: createdMovement.movementType,
          sourceLocationId: createdMovement.sourceLocationId,
          sourceState: createdMovement.sourceState,
          destinationLocationId: createdMovement.destinationLocationId,
          destinationState: createdMovement.destinationState,
          idempotencyKey: createdMovement.idempotencyKey,
          serializedUnitIds: normSerializedIds ?? [],
        },
        metadata: {
          sourceReferenceType: params.sourceReferenceType,
          sourceReferenceId: params.sourceReferenceId.trim(),
          reason: params.reason.trim(),
          approvalReference: params.approvalReference?.trim() ?? null,
        },
      },
      tx
    );

    return createdMovement as InventoryMovementRecord;
  };

  // Run inside provided external transaction or create a new dedicated transaction
  if (externalTx) {
    return await runner(externalTx);
  } else {
    return await db.transaction(async (tx) => {
      return await runner(tx);
    });
  }
}

// ==============================================================================
// 6. BALANCE INQUIRIES, RECONCILIATION & HELPERS
// ==============================================================================

/**
 * Returns the exact materialized quantity on hand for a SKU at a given location and state.
 * Normalizes inputs to ensure robust lookup.
 */
export async function getInventoryBalance(
  sku: string,
  locationId: string,
  state: InventoryState | string,
  tx?: DrizzleTransaction
): Promise<number> {
  const normSku = sku.trim().toUpperCase();
  const normLoc = locationId.trim().toLowerCase();
  const normState = state.trim().toUpperCase() as InventoryState;

  const client = tx ?? db;
  const rows = await client
    .select({ quantityOnHand: inventoryBalances.quantityOnHand })
    .from(inventoryBalances)
    .where(
      and(
        eq(inventoryBalances.sku, normSku),
        eq(inventoryBalances.locationId, normLoc),
        eq(inventoryBalances.state, normState)
      )
    )
    .limit(1);

  const first = rows[0];
  return first ? first.quantityOnHand : 0;
}

/**
 * Aggregates all balances across all locations and states for a given SKU.
 * Normalizes SKU to uppercase trimmed format.
 */
export async function getAggregatedSkuBalance(
  sku: string,
  tx?: DrizzleTransaction
): Promise<SkuBalanceSummary> {
  const normSku = sku.trim().toUpperCase();
  const client = tx ?? db;
  const rows = await client
    .select()
    .from(inventoryBalances)
    .where(eq(inventoryBalances.sku, normSku));

  const summary: SkuBalanceSummary = {
    sku: normSku,
    totalOnHand: 0,
    available: 0,
    quarantine: 0,
    reservedForListing: 0,
    reservedForShipment: 0,
    repairHold: 0,
    vendorReturnPending: 0,
    scrapPending: 0,
    scrapped: 0,
    shipped: 0,
    byLocation: {},
  };

  for (const row of rows) {
    const qty = row.quantityOnHand;
    summary.totalOnHand += qty;

    switch (row.state) {
      case "AVAILABLE":
        summary.available += qty;
        break;
      case "QUARANTINE":
        summary.quarantine += qty;
        break;
      case "RESERVED_FOR_LISTING":
        summary.reservedForListing += qty;
        break;
      case "RESERVED_FOR_SHIPMENT":
        summary.reservedForShipment += qty;
        break;
      case "REPAIR_HOLD":
        summary.repairHold += qty;
        break;
      case "VENDOR_RETURN_PENDING":
        summary.vendorReturnPending += qty;
        break;
      case "SCRAP_PENDING":
        summary.scrapPending += qty;
        break;
      case "SCRAPPED":
        summary.scrapped += qty;
        break;
      case "SHIPPED":
        summary.shipped += qty;
        break;
    }

    let loc = summary.byLocation[row.locationId];
    if (!loc) {
      loc = { total: 0, states: {} };
      summary.byLocation[row.locationId] = loc;
    }
    loc.total += qty;
    loc.states[row.state] = (loc.states[row.state] || 0) + qty;
  }

  return summary;
}

/**
 * Reconciles the materialized balance cache against the immutable transaction ledger.
 * Sum(Inbound) - Sum(Outbound) must equal Materialized Balance.
 */
export async function reconcileInventoryBalances(
  sku: string,
  tx?: DrizzleTransaction
): Promise<ReconciliationReport> {
  const normSku = sku.trim().toUpperCase();
  const client = tx ?? db;

  // 1. Materialized total
  const matRows = await client
    .select({ total: sql<number>`COALESCE(SUM(${inventoryBalances.quantityOnHand}), 0)` })
    .from(inventoryBalances)
    .where(eq(inventoryBalances.sku, normSku));
  const materializedTotal = Number(matRows[0]?.total ?? 0);

  // 2. Ledger inbound movements (initial intake / additions with null source)
  const inboundRows = await client
    .select({ total: sql<number>`COALESCE(SUM(${inventoryMovements.quantity}), 0)` })
    .from(inventoryMovements)
    .where(
      and(
        eq(inventoryMovements.sku, normSku),
        sql`${inventoryMovements.sourceLocationId} IS NULL`
      )
    );
  const inboundTotal = Number(inboundRows[0]?.total ?? 0);

  // 3. Ledger outbound movements (scrapped / shipped with null destination)
  const outboundRows = await client
    .select({ total: sql<number>`COALESCE(SUM(${inventoryMovements.quantity}), 0)` })
    .from(inventoryMovements)
    .where(
      and(
        eq(inventoryMovements.sku, normSku),
        sql`${inventoryMovements.destinationLocationId} IS NULL`
      )
    );
  const outboundTotal = Number(outboundRows[0]?.total ?? 0);

  // 4. Internal transfer count
  const transferRows = await client
    .select({ count: sql<number>`COUNT(*)` })
    .from(inventoryMovements)
    .where(
      and(
        eq(inventoryMovements.sku, normSku),
        sql`${inventoryMovements.sourceLocationId} IS NOT NULL AND ${inventoryMovements.destinationLocationId} IS NOT NULL`
      )
    );
  const internalTransfersCount = Number(transferRows[0]?.count ?? 0);

  const ledgerCalculatedTotal = inboundTotal - outboundTotal;
  const discrepancy = materializedTotal - ledgerCalculatedTotal;

  return {
    sku: normSku,
    isConsistent: discrepancy === 0,
    materializedTotal,
    ledgerCalculatedTotal,
    discrepancy,
    details: {
      inboundTotal,
      outboundTotal,
      internalTransfersCount,
    },
  };
}

/**
 * Returns a single serialized unit by ID.
 */
export async function getSerializedUnit(
  unitId: string,
  tx?: DrizzleTransaction
) {
  const normUnitId = unitId.trim();
  const client = tx ?? db;
  const rows = await client
    .select()
    .from(serializedUnits)
    .where(eq(serializedUnits.id, normUnitId))
    .limit(1);
  return rows[0] || null;
}

/**
 * Lists movements with optional filters.
 */
export async function listInventoryMovements(
  filter: { sku?: string; sourceReferenceId?: string; limit?: number; offset?: number },
  tx?: DrizzleTransaction
) {
  const client = tx ?? db;
  const conditions = [];
  if (filter.sku) conditions.push(eq(inventoryMovements.sku, filter.sku.trim().toUpperCase()));
  if (filter.sourceReferenceId) conditions.push(eq(inventoryMovements.sourceReferenceId, filter.sourceReferenceId.trim()));

  const query = client.select().from(inventoryMovements);
  if (conditions.length > 0) {
    return await query.where(and(...conditions)).limit(filter.limit ?? 50).offset(filter.offset ?? 0);
  }
  return await query.limit(filter.limit ?? 50).offset(filter.offset ?? 0);
}
