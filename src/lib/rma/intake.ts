/**
 * Multi-Account eBay RMA Intake Engine
 *
 * Implements:
 * - F19: Multi-account eBay support (10-15 manual accounts)
 * - F14: Atomic sequential RMA number generation (RMA-YYYY-XXXXXX)
 * - F21: Account-scoped duplicate return request protection
 * - F22: Duplicate tracking number warning with audited supervisor override
 * - F09: Server-side RBAC account-level scoping enforcement
 * - Multi-line product details and serialized/IMEI unit registration
 * - Initial status history logging and append-only audit trail
 */

import { eq, and, sql, desc, inArray, ilike } from "drizzle-orm";
import { db, type DrizzleTransaction } from "@/lib/db";
import {
  rmaRecords,
  rmaLineItems,
  rmaStatusHistory,
  ebayAccounts,
} from "@/lib/db/schema";
import { getNextRmaNumber, parseRmaNumber } from "@/lib/db/sequences";
import {
  assertAccountAccess,
  buildAccountScopeFilter,
} from "@/lib/rbac/scoping";
import {
  assertPermission,
  ForbiddenError,
  type UserSessionContext,
} from "@/lib/rbac/permissions";
import { PERMISSIONS, ROLES } from "@/lib/rbac/roles";
import { recordAuditLog } from "@/lib/audit/logger";

// ==============================================================================
// 1. DOMAIN ENUMS & TYPES
// ==============================================================================

export type RmaStatus =
  | "DRAFT"
  | "ACCEPTED"
  | "AWAITING_SHIPMENT"
  | "IN_TRANSIT"
  | "DELIVERED_AWAITING_PHYSICAL_RECEIPT"
  | "RECEIVED"
  | "INSPECTION_IN_PROGRESS"
  | "AWAITING_DISPOSITION_APPROVAL"
  | "APPROVED_FOR_PROCESSING"
  | "PROCESSING"
  | "COMPLETED"
  | "CANCELLED";

export type RmaPriority = "LOW" | "NORMAL" | "HIGH" | "URGENT";

export type HardwareCategory =
  | "LCD_ASSEMBLY"
  | "BATTERY"
  | "CHARGING_PORT"
  | "CAMERA"
  | "SPEAKER"
  | "FLEX_CABLE"
  | "BACK_GLASS"
  | "SMALL_PARTS"
  | "COMPLETE_DEVICE";

export type Carrier = "USPS" | "UPS" | "FEDEX" | "DHL" | "OTHER";

export interface SerialInput {
  serialNumber?: string;
  imei1?: string;
  imei2?: string;
}

export interface CreateRmaLineItemInput {
  lineNumber?: number;
  sku: string;
  itemId?: string | null;
  title: string;
  category: HardwareCategory;
  deviceModel: string;
  modelNumber?: string | null;
  variant?: string | null;
  isSerialized?: boolean;
  expectedQuantity: number;
  lineNotes?: string | null;
  serials?: SerialInput[];
}

export interface CreateRmaInput {
  ebayAccountId: string;
  returnRequestId: string;
  orderId: string;
  buyerUsername: string;
  buyerName?: string | null;
  buyerEmail?: string | null;
  carrier?: Carrier | null;
  trackingNumber?: string | null;
  initialStatus?: RmaStatus;
  priority?: RmaPriority;
  reasonCategory: string;
  buyerComments?: string | null;
  internalNotes?: string | null;
  labelAttachmentId?: string | null;
  lineItems: CreateRmaLineItemInput[];
  allowDuplicateTracking?: boolean;
  duplicateResolutionNotes?: string | null;
}

export interface DuplicateTrackingMatch {
  rmaId: string;
  rmaNumber: string;
  status: RmaStatus;
  ebayAccountId: string;
  accountName?: string;
  returnRequestId: string;
  buyerUsername: string;
  createdAt: Date;
}

export interface DuplicateTrackingWarning {
  hasDuplicate: boolean;
  trackingNumber: string;
  matchingRmas: DuplicateTrackingMatch[];
}

export interface CreateRmaResult {
  rma: typeof rmaRecords.$inferSelect;
  lineItems: (typeof rmaLineItems.$inferSelect)[];
  statusHistory: typeof rmaStatusHistory.$inferSelect;
  duplicateWarningTriggered: boolean;
  duplicateTrackingMatches?: DuplicateTrackingMatch[];
}

export type RmaWithDetails = typeof rmaRecords.$inferSelect & {
  ebayAccountName?: string;
  lineItems: (typeof rmaLineItems.$inferSelect)[];
  statusHistory: (typeof rmaStatusHistory.$inferSelect)[];
};

export interface ListRmaFilters {
  ebayAccountId?: string;
  status?: RmaStatus | RmaStatus[];
  search?: string;
  carrier?: Carrier;
  priority?: RmaPriority;
  limit?: number;
  offset?: number;
}

// ==============================================================================
// 2. ERROR CLASSES
// ==============================================================================

export class RmaError extends Error {
  public statusCode: number;
  public code: string;

  constructor(message: string, statusCode = 400, code = "RMA_ERROR") {
    super(message);
    this.name = "RmaError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

export class DuplicateReturnRequestError extends RmaError {
  public ebayAccountId: string;
  public returnRequestId: string;
  public existingRmaNumber?: string;

  constructor(ebayAccountId: string, returnRequestId: string, existingRmaNumber?: string) {
    const msg = existingRmaNumber
      ? `Return Request ID '${returnRequestId}' already exists for eBay Account (${ebayAccountId}) under RMA ${existingRmaNumber}. Duplicate returns within the same seller account are strictly prohibited.`
      : `Return Request ID '${returnRequestId}' already exists for eBay Account (${ebayAccountId}). Duplicate returns within the same seller account are strictly prohibited.`;
    super(msg, 409, "DUPLICATE_RETURN_REQUEST");
    this.name = "DuplicateReturnRequestError";
    this.ebayAccountId = ebayAccountId;
    this.returnRequestId = returnRequestId;
    this.existingRmaNumber = existingRmaNumber;
  }
}

export class DuplicateTrackingWarningError extends RmaError {
  public trackingNumber: string;
  public matchingRmas: DuplicateTrackingMatch[];

  constructor(trackingNumber: string, matchingRmas: DuplicateTrackingMatch[]) {
    const rmaList = matchingRmas.map((m) => `${m.rmaNumber} (${m.status})`).join(", ");
    super(
      `Duplicate tracking number detected: '${trackingNumber}' is already associated with active return(s): ${rmaList}. To proceed, a supervisor override is required with allowDuplicateTracking=true and audited resolution notes.`,
      409,
      "DUPLICATE_TRACKING_WARNING"
    );
    this.name = "DuplicateTrackingWarningError";
    this.trackingNumber = trackingNumber;
    this.matchingRmas = matchingRmas;
  }
}

export class RmaValidationError extends RmaError {
  constructor(message: string) {
    super(message, 400, "RMA_VALIDATION_ERROR");
    this.name = "RmaValidationError";
  }
}

export class RmaNotFoundError extends RmaError {
  public identifier: string;

  constructor(identifier: string) {
    super(`RMA record not found: '${identifier}'.`, 404, "RMA_NOT_FOUND");
    this.name = "RmaNotFoundError";
    this.identifier = identifier;
  }
}

// ==============================================================================
// 3. DUPLICATE DETECTION HELPERS
// ==============================================================================

/**
 * Checks if a Return Request ID already exists within the specified eBay account.
 */
export async function checkDuplicateReturnRequest(
  ebayAccountId: string,
  returnRequestId: string,
  tx?: DrizzleTransaction
): Promise<(typeof rmaRecords.$inferSelect) | null> {
  const client = tx ?? db;
  const normalizedReturnId = returnRequestId.trim();

  const [existing] = await client
    .select()
    .from(rmaRecords)
    .where(
      and(
        eq(rmaRecords.ebayAccountId, ebayAccountId),
        eq(rmaRecords.returnRequestId, normalizedReturnId)
      )
    )
    .limit(1);

  return existing ?? null;
}

/**
 * Checks for existing active (non-cancelled) RMAs with the identical tracking number.
 */
export async function checkDuplicateTrackingNumber(
  trackingNumber: string | null | undefined,
  excludeRmaId?: string,
  tx?: DrizzleTransaction
): Promise<DuplicateTrackingWarning> {
  if (!trackingNumber || trackingNumber.trim().length === 0) {
    return { hasDuplicate: false, trackingNumber: "", matchingRmas: [] };
  }

  const client = tx ?? db;
  const normalizedTracking = trackingNumber.trim();

  const query = client
    .select({
      rmaId: rmaRecords.id,
      rmaNumber: rmaRecords.rmaNumber,
      status: rmaRecords.status,
      ebayAccountId: rmaRecords.ebayAccountId,
      returnRequestId: rmaRecords.returnRequestId,
      buyerUsername: rmaRecords.buyerUsername,
      createdAt: rmaRecords.createdAt,
    })
    .from(rmaRecords)
    .where(
      and(
        ilike(rmaRecords.trackingNumber, normalizedTracking),
        sql`${rmaRecords.status} != 'CANCELLED'`
      )
    );

  const rows = await query;
  const matchingRmas = rows
    .filter((r) => !excludeRmaId || r.rmaId !== excludeRmaId)
    .map((r) => ({
      rmaId: r.rmaId,
      rmaNumber: r.rmaNumber,
      status: r.status as RmaStatus,
      ebayAccountId: r.ebayAccountId,
      returnRequestId: r.returnRequestId,
      buyerUsername: r.buyerUsername,
      createdAt: r.createdAt,
    }));

  return {
    hasDuplicate: matchingRmas.length > 0,
    trackingNumber: normalizedTracking,
    matchingRmas,
  };
}

// ==============================================================================
// 4. INPUT VALIDATION
// ==============================================================================

function validateRmaIntakePayload(input: CreateRmaInput): void {
  if (!input.ebayAccountId || input.ebayAccountId.trim().length === 0) {
    throw new RmaValidationError("eBay Account ID is required.");
  }
  if (!input.returnRequestId || input.returnRequestId.trim().length === 0) {
    throw new RmaValidationError("Return Request ID is required.");
  }
  if (!input.orderId || input.orderId.trim().length === 0) {
    throw new RmaValidationError("Order ID is required.");
  }
  if (!input.buyerUsername || input.buyerUsername.trim().length === 0) {
    throw new RmaValidationError("Buyer username is required.");
  }
  if (!input.reasonCategory || input.reasonCategory.trim().length === 0) {
    throw new RmaValidationError("Return reason category is required.");
  }
  if (!Array.isArray(input.lineItems) || input.lineItems.length === 0) {
    throw new RmaValidationError("RMA must contain at least one product line item.");
  }

  const validHardwareCategories: HardwareCategory[] = [
    "LCD_ASSEMBLY",
    "BATTERY",
    "CHARGING_PORT",
    "CAMERA",
    "SPEAKER",
    "FLEX_CABLE",
    "BACK_GLASS",
    "SMALL_PARTS",
    "COMPLETE_DEVICE",
  ];

  for (let i = 0; i < input.lineItems.length; i++) {
    const line = input.lineItems[i];
    if (!line) continue;
    const lineIdx = i + 1;

    if (!line.sku || line.sku.trim().length === 0) {
      throw new RmaValidationError(`Line ${lineIdx}: SKU is required.`);
    }
    if (!line.title || line.title.trim().length === 0) {
      throw new RmaValidationError(`Line ${lineIdx}: Title is required.`);
    }
    if (!line.deviceModel || line.deviceModel.trim().length === 0) {
      throw new RmaValidationError(`Line ${lineIdx}: Device model is required.`);
    }
    if (!validHardwareCategories.includes(line.category)) {
      throw new RmaValidationError(
        `Line ${lineIdx}: Invalid hardware category '${line.category}'. Valid categories: ${validHardwareCategories.join(", ")}.`
      );
    }
    if (
      typeof line.expectedQuantity !== "number" ||
      !Number.isInteger(line.expectedQuantity) ||
      line.expectedQuantity <= 0
    ) {
      throw new RmaValidationError(
        `Line ${lineIdx}: Expected quantity must be a strictly positive integer (> 0). Received: ${line.expectedQuantity}.`
      );
    }
  }
}

// ==============================================================================
// 5. CORE RMA CREATION ENGINE
// ==============================================================================

/**
 * Creates a new multi-line RMA with gapless sequential number generation,
 * account-scoped duplicate return protection, and duplicate tracking warnings.
 */
export async function createRma(
  input: CreateRmaInput,
  actor: UserSessionContext,
  tx?: DrizzleTransaction
): Promise<CreateRmaResult> {
  // 1. RBAC & Account Scoping Assertions
  assertPermission(actor, PERMISSIONS.RMA_CREATE);
  assertAccountAccess(actor, input.ebayAccountId, "create RMA");

  // 2. Structural & Field Validations
  validateRmaIntakePayload(input);

  // 3. Account-Scoped Duplicate Return Request Protection (R1 / F21)
  const existingReturn = await checkDuplicateReturnRequest(
    input.ebayAccountId,
    input.returnRequestId,
    tx
  );
  if (existingReturn) {
    throw new DuplicateReturnRequestError(
      input.ebayAccountId,
      input.returnRequestId,
      existingReturn.rmaNumber
    );
  }

  // 4. Duplicate Tracking Number Warning (R1 / F22)
  const trackingWarning = await checkDuplicateTrackingNumber(
    input.trackingNumber,
    undefined,
    tx
  );

  let duplicateWarningTriggered = false;
  if (trackingWarning.hasDuplicate) {
    if (!input.allowDuplicateTracking) {
      throw new DuplicateTrackingWarningError(
        trackingWarning.trackingNumber,
        trackingWarning.matchingRmas
      );
    }

    // Audited supervisor override
    if (!input.duplicateResolutionNotes || input.duplicateResolutionNotes.trim().length < 5) {
      throw new RmaValidationError(
        "A supervisor override for duplicate tracking requires duplicateResolutionNotes (minimum 5 characters)."
      );
    }

    if (
      actor.role !== ROLES.SUPER_ADMIN &&
      actor.role !== ROLES.OPERATIONS_MANAGER
    ) {
      throw new ForbiddenError(
        `Role '${actor.role}' lacks permission to override duplicate tracking numbers. Operations Manager or Super Admin approval required.`
      );
    }

    duplicateWarningTriggered = true;
  }

  // 5. Atomic Insertion Execution
  const executeCreation = async (activeTx: DrizzleTransaction): Promise<CreateRmaResult> => {
    // a. Allocate gapless sequential RMA number
    const rmaNumber = await getNextRmaNumber(activeTx);
    const { year: sequenceYear, sequence: sequenceNumber } = parseRmaNumber(rmaNumber);

    const initialStatus: RmaStatus = input.initialStatus ?? "DRAFT";

    // b. Insert Core RMA Record
    let insertedRma: typeof rmaRecords.$inferSelect;
    try {
      const [record] = await activeTx
        .insert(rmaRecords)
        .values({
          rmaNumber,
          sequenceYear,
          sequenceNumber,
          ebayAccountId: input.ebayAccountId,
          returnRequestId: input.returnRequestId.trim(),
          orderId: input.orderId.trim(),
          buyerUsername: input.buyerUsername.trim(),
          buyerName: input.buyerName?.trim() ?? null,
          buyerEmail: input.buyerEmail?.trim() ?? null,
          carrier: input.carrier ?? null,
          trackingNumber: input.trackingNumber?.trim() ?? null,
          status: initialStatus,
          priority: input.priority ?? "NORMAL",
          reasonCategory: input.reasonCategory.trim(),
          buyerComments: input.buyerComments?.trim() ?? null,
          internalNotes: input.internalNotes?.trim() ?? null,
          duplicateWarningFlag: duplicateWarningTriggered,
          duplicateResolutionNotes: duplicateWarningTriggered
            ? input.duplicateResolutionNotes?.trim() ?? null
            : null,
          labelAttachmentId: input.labelAttachmentId ?? null,
          createdBy: actor.userId,
        })
        .returning();

      if (!record) {
        throw new RmaError("Failed to insert RMA record.", 500);
      }
      insertedRma = record;
    } catch (err: any) {
      // Catch race-condition DB unique constraint violation on (ebayAccountId, returnRequestId)
      if (err.code === "23505" && err.constraint === "uq_account_return_request") {
        throw new DuplicateReturnRequestError(input.ebayAccountId, input.returnRequestId);
      }
      throw err;
    }

    // c. Insert Line Items
    const lineItemValues = input.lineItems.map((line, idx) => ({
      rmaId: insertedRma.id,
      lineNumber: line.lineNumber ?? idx + 1,
      sku: line.sku.trim().toUpperCase(),
      itemId: line.itemId?.trim() ?? null,
      title: line.title.trim(),
      category: line.category,
      deviceModel: line.deviceModel.trim(),
      modelNumber: line.modelNumber?.trim() ?? null,
      variant: line.variant?.trim() ?? null,
      isSerialized: line.isSerialized ?? false,
      expectedQuantity: line.expectedQuantity,
      receivedQuantity: 0,
      restockedQuantity: 0,
      relistedQuantity: 0,
      returnedQuantity: 0,
      repairedQuantity: 0,
      scrappedQuantity: 0,
      holdQuantity: 0,
      lineNotes: line.lineNotes?.trim() ?? null,
    }));

    const insertedLineItems = await activeTx
      .insert(rmaLineItems)
      .values(lineItemValues)
      .returning();

    // d. Insert Initial RMA Status History Record
    const [insertedHistory] = await activeTx
      .insert(rmaStatusHistory)
      .values({
        rmaId: insertedRma.id,
        oldStatus: null,
        newStatus: initialStatus,
        actorId: actor.userId,
        reason: "Initial RMA intake creation",
        notes: input.internalNotes?.trim() ?? null,
        metadata: {
          duplicateWarningTriggered,
          lineItemCount: insertedLineItems.length,
          carrier: input.carrier,
          trackingNumber: input.trackingNumber,
        },
      })
      .returning();

    if (!insertedHistory) {
      throw new RmaError("Failed to record RMA status history.", 500);
    }

    // e. Append-Only Audit Logging
    await recordAuditLog(
      {
        actorId: actor.userId,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: "RMA_CREATE",
        entityType: "RMA_RECORD",
        entityId: insertedRma.id,
        newValues: {
          rmaNumber: insertedRma.rmaNumber,
          ebayAccountId: insertedRma.ebayAccountId,
          returnRequestId: insertedRma.returnRequestId,
          orderId: insertedRma.orderId,
          status: insertedRma.status,
          carrier: insertedRma.carrier,
          trackingNumber: insertedRma.trackingNumber,
          lineItemCount: insertedLineItems.length,
        },
      },
      activeTx
    );

    if (duplicateWarningTriggered) {
      await recordAuditLog(
        {
          actorId: actor.userId,
          actorEmail: actor.email,
          actorRole: actor.role,
          action: "RMA_DUPLICATE_TRACKING_OVERRIDE",
          entityType: "RMA_RECORD",
          entityId: insertedRma.id,
          metadata: {
            trackingNumber: input.trackingNumber,
            resolutionNotes: input.duplicateResolutionNotes,
            matchingRmaCount: trackingWarning.matchingRmas.length,
          },
        },
        activeTx
      );
    }

    return {
      rma: insertedRma,
      lineItems: insertedLineItems,
      statusHistory: insertedHistory,
      duplicateWarningTriggered,
      duplicateTrackingMatches: trackingWarning.matchingRmas,
    };
  };

  if (tx) {
    return executeCreation(tx);
  }
  return db.transaction((activeTx) => executeCreation(activeTx));
}

// ==============================================================================
// 6. QUERY & RETRIEVAL FUNCTIONS
// ==============================================================================

/**
 * Retrieves full RMA details by ID, applying account scoping.
 */
export async function getRmaById(
  rmaId: string,
  actor?: UserSessionContext,
  tx?: DrizzleTransaction
): Promise<RmaWithDetails | null> {
  const client = tx ?? db;

  const [rma] = await client
    .select({
      rma: rmaRecords,
      ebayAccountName: ebayAccounts.accountName,
    })
    .from(rmaRecords)
    .leftJoin(ebayAccounts, eq(rmaRecords.ebayAccountId, ebayAccounts.id))
    .where(eq(rmaRecords.id, rmaId))
    .limit(1);

  if (!rma) return null;

  if (actor) {
    assertAccountAccess(actor, rma.rma.ebayAccountId, "view RMA");
  }

  const lineItems = await client
    .select()
    .from(rmaLineItems)
    .where(eq(rmaLineItems.rmaId, rmaId))
    .orderBy(rmaLineItems.lineNumber);

  const statusHistory = await client
    .select()
    .from(rmaStatusHistory)
    .where(eq(rmaStatusHistory.rmaId, rmaId))
    .orderBy(desc(rmaStatusHistory.createdAt));

  return {
    ...rma.rma,
    ebayAccountName: rma.ebayAccountName ?? undefined,
    lineItems,
    statusHistory,
  };
}

/**
 * Retrieves full RMA details by formatted RMA number (e.g. RMA-2026-000001).
 */
export async function getRmaByNumber(
  rmaNumber: string,
  actor?: UserSessionContext,
  tx?: DrizzleTransaction
): Promise<RmaWithDetails | null> {
  const client = tx ?? db;

  const [rma] = await client
    .select({ id: rmaRecords.id })
    .from(rmaRecords)
    .where(eq(rmaRecords.rmaNumber, rmaNumber.trim()))
    .limit(1);

  if (!rma) return null;
  return getRmaById(rma.id, actor, tx);
}

/**
 * Lists RMA records with filters and account scoping.
 */
export async function listRmas(
  filters: ListRmaFilters,
  actor: UserSessionContext,
  tx?: DrizzleTransaction
): Promise<{ rmas: (typeof rmaRecords.$inferSelect)[]; total: number }> {
  const client = tx ?? db;

  // Build scoping filter
  const scopeCondition = buildAccountScopeFilter(actor, rmaRecords.ebayAccountId);

  const conditions = [];
  if (scopeCondition) conditions.push(scopeCondition);

  if (filters.ebayAccountId) {
    assertAccountAccess(actor, filters.ebayAccountId, "query RMAs for account");
    conditions.push(eq(rmaRecords.ebayAccountId, filters.ebayAccountId));
  }

  if (filters.status) {
    if (Array.isArray(filters.status)) {
      conditions.push(inArray(rmaRecords.status, filters.status));
    } else {
      conditions.push(eq(rmaRecords.status, filters.status));
    }
  }

  if (filters.carrier) {
    conditions.push(eq(rmaRecords.carrier, filters.carrier));
  }

  if (filters.priority) {
    conditions.push(eq(rmaRecords.priority, filters.priority));
  }

  if (filters.search && filters.search.trim().length > 0) {
    const s = `%${filters.search.trim()}%`;
    conditions.push(
      sql`(${rmaRecords.rmaNumber} ILIKE ${s} OR ${rmaRecords.orderId} ILIKE ${s} OR ${rmaRecords.returnRequestId} ILIKE ${s} OR ${rmaRecords.buyerUsername} ILIKE ${s} OR ${rmaRecords.trackingNumber} ILIKE ${s})`
    );
  }

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const [countResult] = await client
    .select({ count: sql<number>`COUNT(*)::int` })
    .from(rmaRecords)
    .where(whereClause);

  const total = countResult?.count ?? 0;

  const query = client
    .select()
    .from(rmaRecords)
    .where(whereClause)
    .orderBy(desc(rmaRecords.createdAt))
    .limit(filters.limit ?? 50)
    .offset(filters.offset ?? 0);

  const rmas = await query;
  return { rmas, total };
}
