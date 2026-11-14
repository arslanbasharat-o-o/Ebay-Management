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
import {
  canUseInventoryMovementReference,
  canUseInventoryMovementTransition,
  INVENTORY_STATES,
  MOVEMENT_TYPES,
  MOVEMENT_REFERENCE_TYPES,
  SERIALIZED_UNIT_TRANSITIONS,
  type InventoryState,
  type MovementType,
  type SourceReferenceType,
} from "./states";

export type { InventoryState, MovementType, SourceReferenceType } from "./states";

// ==============================================================================
// 1. TYPES & ENUMS
// ==============================================================================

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
      `There isn't enough stock for ${details.sku}. ${details.availableQuantity} available, ${details.requestedQuantity} needed.`,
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
      `This item can't move to its next step right now.`,
      409,
      "INVALID_SERIALIZED_TRANSITION"
    );
    this.name = "InvalidSerializedTransitionError";
  }
}

export class InvalidInventoryMovementTransitionError extends LedgerError {
  constructor(
    movementType: string,
    fromState: string | null,
    toState: string | null
  ) {
    super(
      `This stock update can't be made right now. Refresh and try again.`,
      409,
      "INVALID_INVENTORY_MOVEMENT_TRANSITION"
    );
    this.name = "InvalidInventoryMovementTransitionError";
  }
}

export class InvalidInventoryStateError extends LedgerError {
  constructor(state: string, side: "source" | "destination") {
    super(`Check the item status and try again.`, 400, "INVALID_INVENTORY_STATE");
    this.name = "InvalidInventoryStateError";
  }
}

export class InvalidInventoryMovementContractError extends LedgerError {
  constructor(message: string, code: string) {
    super(message, 409, code);
    this.name = "InvalidInventoryMovementContractError";
  }
}

export class DuplicateSerializedUnitError extends LedgerError {
  constructor(message = "Choose each item only once.") {
    super(message, 400, "DUPLICATE_SERIALIZED_UNITS");
    this.name = "DuplicateSerializedUnitError";
  }
}

export class InvalidIdempotencyKeyError extends LedgerError {
  constructor(message = "We couldn't save this change. Refresh the page and try again.") {
    super(message, 400, "INVALID_IDEMPOTENCY_KEY");
    this.name = "InvalidIdempotencyKeyError";
  }
}

export class IdempotencyKeyReuseError extends LedgerError {
  constructor() {
    super(
      "This change conflicts with an earlier update. Refresh the page and try again.",
      409,
      "23505"
    );
    this.name = "IdempotencyKeyReuseError";
  }
}

export class InvalidSkuError extends LedgerError {
  constructor(message = "Enter an item code.") {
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

  const allowed = SERIALIZED_UNIT_TRANSITIONS[normFrom] || [];
  if (!allowed.includes(normTo)) {
    throw new InvalidSerializedTransitionError(normFrom, normTo);
  }
}

export function assertValidInventoryMovementTransition(
  movementType: MovementType,
  fromState: InventoryState | string | null | undefined,
  toState: InventoryState | string | null | undefined
): void {
  const normalizedFrom = fromState ? fromState.trim().toUpperCase() : null;
  const normalizedTo = toState ? toState.trim().toUpperCase() : null;

  if (!MOVEMENT_TYPES.includes(movementType)) {
    throw new InvalidInventoryMovementContractError(
      "We couldn't update stock. Refresh the page and try again.",
      "INVALID_MOVEMENT_TYPE"
    );
  }
  if (
    (normalizedFrom && !INVENTORY_STATES.includes(normalizedFrom as InventoryState)) ||
    (normalizedTo && !INVENTORY_STATES.includes(normalizedTo as InventoryState))
  ) {
    throw new InvalidInventoryStateError(
      normalizedFrom && !INVENTORY_STATES.includes(normalizedFrom as InventoryState)
        ? normalizedFrom
        : normalizedTo ?? "UNKNOWN",
      normalizedFrom && !INVENTORY_STATES.includes(normalizedFrom as InventoryState)
        ? "source"
        : "destination"
    );
  }

  if (
    !canUseInventoryMovementTransition(
      movementType,
      normalizedFrom as InventoryState | null,
      normalizedTo as InventoryState | null
    )
  ) {
    throw new InvalidInventoryMovementTransitionError(
      movementType,
      normalizedFrom,
      normalizedTo
    );
  }
}

export function assertValidInventoryMovementReference(
  movementType: MovementType,
  referenceType: SourceReferenceType
): void {
  if (!MOVEMENT_REFERENCE_TYPES.includes(referenceType)) {
    throw new InvalidInventoryMovementContractError(
      "Choose a valid inventory movement reference type.",
      "INVALID_MOVEMENT_REFERENCE_TYPE"
    );
  }
  if (!canUseInventoryMovementReference(movementType, referenceType)) {
    throw new InvalidInventoryMovementContractError(
      `Movement type ${movementType} can't reference ${referenceType} records.`,
      "INVALID_MOVEMENT_REFERENCE"
    );
  }
}

function movementRequestMatchesRecord(
  existing: typeof inventoryMovements.$inferSelect,
  expected: {
    sku: string;
    quantity: number;
    sourceLocationId: string | null;
    sourceState: InventoryState | null;
    destinationLocationId: string | null;
    destinationState: InventoryState | null;
    movementType: MovementType;
    sourceReferenceType: SourceReferenceType;
    sourceReferenceId: string;
    actorId: string;
    approvalReference: string | null;
    reason: string;
    idempotencyKey: string;
    notes: string | null;
  }
): boolean {
  return (
    existing.sku === expected.sku &&
    existing.quantity === expected.quantity &&
    (existing.sourceLocationId?.toLowerCase() ?? null) === expected.sourceLocationId &&
    existing.sourceState === expected.sourceState &&
    (existing.destinationLocationId?.toLowerCase() ?? null) === expected.destinationLocationId &&
    existing.destinationState === expected.destinationState &&
    existing.movementType === expected.movementType &&
    existing.sourceReferenceType === expected.sourceReferenceType &&
    normalizeOptionalText(existing.sourceReferenceId) === expected.sourceReferenceId &&
    normalizeOptionalText(existing.actorId) === expected.actorId &&
    normalizeOptionalText(existing.approvalReference) === expected.approvalReference &&
    normalizeOptionalText(existing.reason) === expected.reason &&
    existing.idempotencyKey === expected.idempotencyKey &&
    normalizeOptionalText(existing.notes) === expected.notes
  );
}

function normalizeOptionalText(value?: string | null): string | null {
  const normalized = value?.trim();
  return normalized ? normalized : null;
}

function sameStringSet(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false;
  const normalizedLeft = [...left].sort();
  const normalizedRight = [...right].sort();
  return normalizedLeft.every((value, index) => value === normalizedRight[index]);
}

/**
 * Applies a serialized-unit state change that accompanies an aggregate ledger
 * movement already recorded for the unit's containing shipment line.
 */
export async function transitionSerializedUnitState(params: {
  tx: DrizzleTransaction;
  serializedUnitId: string;
  expectedState: InventoryState;
  targetState: InventoryState;
  allowAlreadyAtTarget?: boolean;
}): Promise<void> {
  const [unit] = await params.tx
    .select()
    .from(serializedUnits)
    .where(eq(serializedUnits.id, params.serializedUnitId))
    .for("update");

  if (!unit) {
    throw new SerializedUnitNotFoundError(
      "We couldn't find this item. Refresh the page and try again."
    );
  }
  if (params.allowAlreadyAtTarget && unit.currentState === params.targetState) {
    return;
  }
  if (unit.currentState !== params.expectedState) {
    throw new SerializedStateMismatchError(
      `Serialized unit '${unit.id}' is in '${unit.currentState}', not '${params.expectedState}'.`
    );
  }
  assertValidSerializedTransition(unit.currentState, params.targetState);

  const [updated] = await params.tx
    .update(serializedUnits)
    .set({ currentState: params.targetState, updatedAt: new Date() })
    .where(
      and(
        eq(serializedUnits.id, unit.id),
        eq(serializedUnits.currentState, params.expectedState)
      )
    )
    .returning({ id: serializedUnits.id });

  if (!updated) {
    throw new SerializedStateMismatchError(
      `Serialized unit '${unit.id}' changed state while this operation was being applied.`
    );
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
      throw new InvalidSkuError("Enter an item code.");
    }
    const normSku = params.sku.trim().toUpperCase();

    const normSourceReferenceId =
      typeof params.sourceReferenceId === "string" ? params.sourceReferenceId.trim() : "";
    const normActorId = typeof params.actorId === "string" ? params.actorId.trim() : "";
    const normReason = typeof params.reason === "string" ? params.reason.trim() : "";
    const normApprovalReference = normalizeOptionalText(params.approvalReference);
    const normNotes = normalizeOptionalText(params.notes);
    if (!normSourceReferenceId || !normActorId || !normReason) {
      throw new LedgerError(
        "We couldn't update stock. Refresh the page and try again.",
        400,
        "INVALID_MOVEMENT_METADATA"
      );
    }

    // 2. Idempotency key validation
    if (
      !params.idempotencyKey ||
      typeof params.idempotencyKey !== "string" ||
      !params.idempotencyKey.trim()
    ) {
      throw new InvalidIdempotencyKeyError(
        "We couldn't save this change. Refresh the page and try again."
      );
    }
    const normIdempotencyKey = params.idempotencyKey.trim();

    // 3. Quantity validation
    if (!Number.isInteger(params.quantity) || params.quantity <= 0) {
      throw new InvalidMovementQuantityError(
        "Enter a whole number greater than 0."
      );
    }

    // 4. Serialized units validation
    let normSerializedIds: string[] | undefined = undefined;
    if (params.serializedUnitIds) {
      if (!Array.isArray(params.serializedUnitIds)) {
        throw new LedgerError(
          "Choose valid items and try again.",
          400,
          "INVALID_SERIALIZED_UNIT_IDS"
        );
      }
      normSerializedIds = params.serializedUnitIds.map((id) =>
        typeof id === "string" ? id.trim().toLowerCase() : ""
      );

      if (normSerializedIds.some((id) => !id)) {
        throw new LedgerError(
          "Choose a valid item.",
          400,
          "INVALID_SERIALIZED_UNIT_ID"
        );
      }

      if (new Set(normSerializedIds).size !== normSerializedIds.length) {
        throw new DuplicateSerializedUnitError(
          "Choose each item only once."
        );
      }

      if (normSerializedIds.length > 0 && normSerializedIds.length !== params.quantity) {
        throw new SerializedCountMismatchError(
          `The number of serial numbers must match the number of items.`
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
        "Choose both the current work area and item status."
      );
    }

    if (rawDestLoc && !rawDestState) {
      throw new MissingLocationOrStateError(
        "Choose an item status for the next step."
      );
    }

    const hasSource = Boolean(rawSourceLoc && rawSourceState);
    const hasDestination = Boolean(rawDestLoc && rawDestState);

    if (!hasSource && !hasDestination) {
      throw new MissingLocationOrStateError(
        "We couldn't update this item's stock. Refresh and try again."
      );
    }

    const normSourceLoc = hasSource ? rawSourceLoc!.toLowerCase() : null;
    const normSourceState = hasSource ? (rawSourceState!.toUpperCase() as InventoryState) : null;
    const normDestLoc = hasDestination ? rawDestLoc!.toLowerCase() : null;
    const normDestState = rawDestState ? (rawDestState.toUpperCase() as InventoryState) : null;

    assertValidInventoryMovementTransition(
      params.movementType,
      normSourceState,
      normDestState
    );
    assertValidInventoryMovementReference(
      params.movementType,
      params.sourceReferenceType
    );

    if (
      hasSource &&
      !hasDestination &&
      normDestState !== "SHIPPED" &&
      normDestState !== "SCRAPPED"
    ) {
      throw new MissingLocationOrStateError(
        "We couldn't update this item's stock. Refresh and try again."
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
      const existingMovement = existing[0] as typeof inventoryMovements.$inferSelect;
      const sameRequest = movementRequestMatchesRecord(existingMovement, {
        sku: normSku,
        quantity: params.quantity,
        sourceLocationId: normSourceLoc,
        sourceState: normSourceState,
        destinationLocationId: normDestLoc,
        destinationState: normDestState,
        movementType: params.movementType,
        sourceReferenceType: params.sourceReferenceType,
        sourceReferenceId: normSourceReferenceId,
        actorId: normActorId,
        approvalReference: normApprovalReference,
        reason: normReason,
        idempotencyKey: normIdempotencyKey,
        notes: normNotes,
      });
      const existingSerializedUnits = await tx
        .select({ serializedUnitId: inventoryMovementSerializedItems.serializedUnitId })
        .from(inventoryMovementSerializedItems)
        .where(eq(inventoryMovementSerializedItems.inventoryMovementId, existingMovement.id));
      const sameSerializedUnits = sameStringSet(
        existingSerializedUnits.map((row) => row.serializedUnitId.toLowerCase()),
        normSerializedIds ?? []
      );

      if (!sameRequest || !sameSerializedUnits) {
        throw new IdempotencyKeyReuseError();
      }

      // Exact request replay: do not re-apply stock changes.
      return existingMovement as InventoryMovementRecord;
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

        // The movement contract validates state-preserving movement types; the
        // unit transition validator handles actual per-unit state changes.
        if (unit.currentState !== normDestState) {
          assertValidSerializedTransition(
            unit.currentState as InventoryState,
            normDestState
          );
        }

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
        sourceReferenceId: normSourceReferenceId,
        actorId: normActorId,
        approvalReference: normApprovalReference,
        reason: normReason,
        idempotencyKey: normIdempotencyKey,
        notes: normNotes,
        createdAt: new Date(),
      })
      .returning();

    if (!createdMovement) {
      throw new LedgerError("We couldn't update stock. Please try again.", 500);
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
        actorId: normActorId,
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
          sourceReferenceId: normSourceReferenceId,
          reason: normReason,
          approvalReference: normApprovalReference,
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
