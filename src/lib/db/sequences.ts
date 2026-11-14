/**
 * Gapless Sequential RMA Number Generator
 *
 * Implements F14: Year-partitioned row-level locked sequence generator.
 * Formats numbers as RMA-YYYY-XXXXXX (e.g. RMA-2026-000001) with:
 * - Zero gaps under transaction rollback
 * - Zero race collisions under high concurrency
 * - Clean calendar year rollover
 * - Database check and foreign key constraints
 */

import { sql, eq } from "drizzle-orm";
import type { DrizzleDb, DrizzleTransaction } from "./index";
import { rmaSequences, shipmentSequences } from "./schema";

// ==============================================================================
// CUSTOM ERROR CLASSES
// ==============================================================================

export class InvalidYearError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidYearError";
  }
}

export class InvalidSequenceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidSequenceError";
  }
}

export class InvalidRmaFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidRmaFormatError";
  }
}

export class SequenceAllocationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SequenceAllocationError";
  }
}

export class SequenceOverflowError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SequenceOverflowError";
  }
}

// ==============================================================================
// UTILITY & FORMATTING FUNCTIONS
// ==============================================================================

/**
 * Validates whether the given year is a valid 4-digit calendar year integer.
 */
export function validateYear(year: number): number {
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    throw new InvalidYearError(
      `Invalid RMA sequence year: ${year}. Must be an integer between 2000 and 2100.`
    );
  }
  return year;
}

/**
 * Validates whether the given sequence number is a strictly positive integer.
 */
export function validateSequenceNumber(sequence: number): number {
  if (!Number.isInteger(sequence) || sequence < 1) {
    throw new InvalidSequenceError(
      `Invalid sequence number: ${sequence}. Sequence must be a positive integer >= 1.`
    );
  }
  return sequence;
}

/**
 * Formats calendar year and sequence integer into standard RMA string format:
 * RMA-YYYY-XXXXXX (6-digit zero padding, expandable for >999,999).
 */
export function formatRmaNumber(year: number, sequence: number): string {
  validateYear(year);
  validateSequenceNumber(sequence);
  const paddedSequence = String(sequence).padStart(6, "0");
  return `RMA-${year}-${paddedSequence}`;
}

/**
 * Strict regex pattern for validating RMA number format.
 */
export const RMA_NUMBER_REGEX = /^RMA-(\d{4})-(\d{6,})$/;

/**
 * Parses an RMA number string into its component year and sequence parts.
 * Throws InvalidRmaFormatError if the input does not strictly conform.
 */
export function parseRmaNumber(rmaNumber: string): {
  prefix: "RMA";
  year: number;
  sequence: number;
} {
  if (typeof rmaNumber !== "string") {
    throw new InvalidRmaFormatError("RMA number must be a string.");
  }
  const match = rmaNumber.trim().match(RMA_NUMBER_REGEX);
  if (!match || !match[1] || !match[2]) {
    throw new InvalidRmaFormatError(
      `Invalid RMA number format: "${rmaNumber}". Expected format: RMA-YYYY-XXXXXX (e.g. RMA-2026-000001).`
    );
  }
  const year = parseInt(match[1], 10);
  const sequence = parseInt(match[2], 10);
  validateYear(year);
  validateSequenceNumber(sequence);
  return { prefix: "RMA", year, sequence };
}

/**
 * Returns true if the string strictly conforms to RMA-YYYY-XXXXXX format.
 */
export function isValidRmaNumber(rmaNumber: string): boolean {
  try {
    parseRmaNumber(rmaNumber);
    return true;
  } catch {
    return false;
  }
}

// ==============================================================================
// CORE SEQUENTIAL RMA NUMBER GENERATOR (ROW-LEVEL LOCKED)
// ==============================================================================

/**
 * Allocates the next gapless sequential RMA number for the given calendar year
 * within an active Drizzle transaction.
 *
 * Mechanism:
 * Uses PostgreSQL atomic upsert `INSERT ... ON CONFLICT ("year") DO UPDATE` with `RETURNING`.
 * - If year row does not exist: inserts row with `last_sequence = 1`.
 * - If year row exists: acquires exclusive row lock and increments `last_sequence = last_sequence + 1`.
 * - The row lock is held until the transaction commits or rolls back.
 * - If transaction aborts: sequence increment rolls back, guaranteeing zero gaps.
 * - Under concurrent executions: transactions serialize cleanly in FIFO order without deadlocks.
 *
 * @param tx Active Drizzle transaction client
 * @param year Optional calendar year override (defaults to UTC current year)
 * @returns Promise<string> Formatted RMA number (e.g. "RMA-2026-000001")
 */
export async function getNextRmaNumber(
  tx: DrizzleTransaction,
  year?: number
): Promise<string> {
  const targetYear = validateYear(year ?? new Date().getUTCFullYear());

  try {
    const [result] = await tx
      .insert(rmaSequences)
      .values({
        year: targetYear,
        lastSequence: 1,
        updatedAt: sql`NOW()`,
      })
      .onConflictDoUpdate({
        target: rmaSequences.year,
        set: {
          lastSequence: sql`${rmaSequences.lastSequence} + 1`,
          updatedAt: sql`NOW()`,
        },
      })
      .returning({ lastSequence: rmaSequences.lastSequence });

    if (!result || typeof result.lastSequence !== "number") {
      throw new SequenceAllocationError(
        `Failed to allocate sequential RMA number for year ${targetYear}: no row returned.`
      );
    }

    return formatRmaNumber(targetYear, result.lastSequence);
  } catch (error: any) {
    if (
      error instanceof InvalidYearError ||
      error instanceof InvalidSequenceError ||
      error instanceof SequenceAllocationError
    ) {
      throw error;
    }
    throw new SequenceAllocationError(
      `Database error allocating RMA sequence for year ${targetYear}: ${error.message}`
    );
  }
}

/**
 * Alternative implementation using explicit SELECT ... FOR UPDATE row-level locking.
 * Provided for compatibility with architectures requiring explicit read-modify-write phases.
 */
export async function getNextRmaNumberWithSelectForUpdate(
  tx: DrizzleTransaction,
  year?: number
): Promise<string> {
  const targetYear = validateYear(year ?? new Date().getUTCFullYear());

  // 1. Ensure year partition row exists safely under concurrency
  await tx
    .insert(rmaSequences)
    .values({
      year: targetYear,
      lastSequence: 0,
      updatedAt: sql`NOW()`,
    })
    .onConflictDoNothing({ target: rmaSequences.year });

  // 2. Acquire exclusive row-level lock
  const [row] = await tx
    .select({ lastSequence: rmaSequences.lastSequence })
    .from(rmaSequences)
    .where(eq(rmaSequences.year, targetYear))
    .for("update");

  if (!row) {
    throw new SequenceAllocationError(
      `Failed to lock sequence row for year ${targetYear}.`
    );
  }

  const nextSequence = row.lastSequence + 1;

  // 3. Update sequence with incremented value
  await tx
    .update(rmaSequences)
    .set({
      lastSequence: nextSequence,
      updatedAt: sql`NOW()`,
    })
    .where(eq(rmaSequences.year, targetYear));

  return formatRmaNumber(targetYear, nextSequence);
}

/**
 * Queries the current sequence counter value for a given year without incrementing.
 */
export async function getCurrentRmaSequence(
  dbOrTx: DrizzleDb | DrizzleTransaction,
  year?: number
): Promise<number> {
  const targetYear = validateYear(year ?? new Date().getUTCFullYear());
  const [row] = await dbOrTx
    .select({ lastSequence: rmaSequences.lastSequence })
    .from(rmaSequences)
    .where(eq(rmaSequences.year, targetYear))
    .limit(1);

  return row?.lastSequence ?? 0;
}

/**
 * Peeks what the next RMA number will be without acquiring a lock or advancing the counter.
 * Note: Non-transactional informational preview only; next allocated number may differ under concurrency.
 */
export async function peekNextRmaNumber(
  dbOrTx: DrizzleDb | DrizzleTransaction,
  year?: number
): Promise<string> {
  const targetYear = validateYear(year ?? new Date().getUTCFullYear());
  const current = await getCurrentRmaSequence(dbOrTx, targetYear);
  return formatRmaNumber(targetYear, current + 1);
}

// ==============================================================================
// GAPLESS SEQUENTIAL SHIPMENT NUMBER GENERATOR (SHIP-YYYY-XXXXXX)
// ==============================================================================

export class InvalidShipmentFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidShipmentFormatError";
  }
}

/**
 * Formats calendar year and sequence integer into standard Shipment string format:
 * SHIP-YYYY-XXXXXX (6-digit zero padding, expandable for >999,999).
 */
export function formatShipmentNumber(year: number, sequence: number): string {
  validateYear(year);
  validateSequenceNumber(sequence);
  const paddedSequence = String(sequence).padStart(6, "0");
  return `SHIP-${year}-${paddedSequence}`;
}

/**
 * Strict regex pattern for validating Shipment number format.
 */
export const SHIPMENT_NUMBER_REGEX = /^SHIP-(\d{4})-(\d{6,})$/;

/**
 * Parses a Shipment number string into its component year and sequence parts.
 * Throws InvalidShipmentFormatError if the input does not strictly conform.
 */
export function parseShipmentNumber(shipmentNumber: string): {
  prefix: "SHIP";
  year: number;
  sequence: number;
} {
  if (typeof shipmentNumber !== "string") {
    throw new InvalidShipmentFormatError("Shipment number must be a string.");
  }
  const match = shipmentNumber.trim().match(SHIPMENT_NUMBER_REGEX);
  if (!match || !match[1] || !match[2]) {
    throw new InvalidShipmentFormatError(
      `Invalid Shipment number format: "${shipmentNumber}". Expected format: SHIP-YYYY-XXXXXX (e.g. SHIP-2026-000001).`
    );
  }
  const year = parseInt(match[1], 10);
  const sequence = parseInt(match[2], 10);
  validateYear(year);
  validateSequenceNumber(sequence);
  return { prefix: "SHIP", year, sequence };
}

/**
 * Returns true if the string strictly conforms to SHIP-YYYY-XXXXXX format.
 */
export function isValidShipmentNumber(shipmentNumber: string): boolean {
  try {
    parseShipmentNumber(shipmentNumber);
    return true;
  } catch {
    return false;
  }
}

/**
 * Allocates the next gapless sequential Shipment number for the given calendar year
 * within an active Drizzle transaction.
 *
 * Uses PostgreSQL atomic upsert `INSERT ... ON CONFLICT ("year") DO UPDATE` with `RETURNING`.
 */
export async function getNextShipmentNumber(
  tx: DrizzleTransaction,
  year?: number
): Promise<string> {
  const targetYear = validateYear(year ?? new Date().getUTCFullYear());

  try {
    const [result] = await tx
      .insert(shipmentSequences)
      .values({
        year: targetYear,
        lastSequence: 1,
        updatedAt: sql`NOW()`,
      })
      .onConflictDoUpdate({
        target: shipmentSequences.year,
        set: {
          lastSequence: sql`${shipmentSequences.lastSequence} + 1`,
          updatedAt: sql`NOW()`,
        },
      })
      .returning({ lastSequence: shipmentSequences.lastSequence });

    if (!result || typeof result.lastSequence !== "number") {
      throw new SequenceAllocationError(
        `Failed to allocate sequential Shipment number for year ${targetYear}: no row returned.`
      );
    }

    return formatShipmentNumber(targetYear, result.lastSequence);
  } catch (error: any) {
    if (
      error instanceof InvalidYearError ||
      error instanceof InvalidSequenceError ||
      error instanceof SequenceAllocationError
    ) {
      throw error;
    }
    throw new SequenceAllocationError(
      `Database error allocating Shipment sequence for year ${targetYear}: ${error.message}`
    );
  }
}

/**
 * Queries the current shipment sequence counter value for a given year without incrementing.
 */
export async function getCurrentShipmentSequence(
  dbOrTx: DrizzleDb | DrizzleTransaction,
  year?: number
): Promise<number> {
  const targetYear = validateYear(year ?? new Date().getUTCFullYear());
  const [row] = await dbOrTx
    .select({ lastSequence: shipmentSequences.lastSequence })
    .from(shipmentSequences)
    .where(eq(shipmentSequences.year, targetYear))
    .limit(1);

  return row?.lastSequence ?? 0;
}

/**
 * Peeks what the next Shipment number will be without acquiring a lock or advancing the counter.
 */
export async function peekNextShipmentNumber(
  dbOrTx: DrizzleDb | DrizzleTransaction,
  year?: number
): Promise<string> {
  const targetYear = validateYear(year ?? new Date().getUTCFullYear());
  const current = await getCurrentShipmentSequence(dbOrTx, targetYear);
  return formatShipmentNumber(targetYear, current + 1);
}

