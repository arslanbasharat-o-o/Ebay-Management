/**
 * RMA intake for multiple eBay accounts.
 *
 * Creates the RMA, its line items and serial numbers, and the initial status
 * history in one transaction, with server-side account scoping, duplicate
 * return-request protection, and an audited override for duplicate tracking
 * numbers.
 */

import { eq, and, or, sql, desc, inArray, notInArray } from "drizzle-orm";
import { db, type DrizzleTransaction } from "@/lib/db";
import {
  rmaRecords,
  rmaLineItems,
  rmaStatusHistory,
  ebayAccounts,
  inventoryListings,
  inventoryProducts,
  supplierRefunds,
} from "@/lib/db/schema";
import { getNextRmaNumber, parseRmaNumber } from "@/lib/db/sequences";
import {
  assertAccountAccess,
  assertEbayAccountAccess,
  assertRmaReadAccess,
  buildAccountScopeFilter,
} from "@/lib/rbac/scoping";
import {
  assertPermission,
  ForbiddenError,
  hasPermission,
  type UserSessionContext,
} from "@/lib/rbac/permissions";
import { PERMISSIONS, ROLES } from "@/lib/rbac/roles";
import { recordAuditLog } from "@/lib/audit/logger";
import { publishWorkflowNotification } from "@/lib/notifications/service";
import { TERMINAL_RMA_STATUSES } from "./states";
import type { RmaStatus } from "./states";

export type { RmaStatus } from "./states";

export type RmaPriority = "LOW" | "NORMAL" | "HIGH" | "URGENT";

export type Carrier = "USPS" | "UPS" | "FEDEX" | "DHL" | "OTHER";

export type RmaIntakePath = "WAREHOUSE" | "SUPPLIER" | "DISPOSED";

export interface CreateRmaLineItemInput {
  lineNumber?: number;
  sku?: string;
  itemId?: string | null;
  inventoryProductId?: string | null;
  title: string;
  itemPriceCents?: number | null;
  isSerialized?: boolean;
  expectedQuantity: number;
  lineNotes?: string | null;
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
  intakePath?: RmaIntakePath;
  supplierName?: string | null;
  supplierDecision?: string | null;
  pathNotes?: string | null;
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
      ? `Return request ${returnRequestId} already exists on this eBay account as ${existingRmaNumber}. Each request can only be added once per account.`
      : `Return request ${returnRequestId} already exists on this eBay account. Each request can only be added once per account.`;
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
    const rmaList = matchingRmas
      .map((m) => m.rmaNumber)
      .join(", ");
    super(
      rmaList
        ? `Tracking number ${trackingNumber} is already linked to these returns: ${rmaList}. A manager must approve this exception. Add a note explaining why it should be allowed.`
        : `Tracking number ${trackingNumber} is already linked to another return. A manager must approve this exception. Add a note explaining why it should be allowed.`,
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

/** Collision-safe internal SKU for a custom line that has no catalog SKU. */
function generateCustomSku(): string {
  return `CUSTOM-${crypto.randomUUID().replace(/-/g, "").slice(0, 12).toUpperCase()}`;
}

export class RmaNotFoundError extends RmaError {
  public identifier: string;

  constructor(identifier: string) {
    super("Couldn't find this return. Reload the page and try again.", 404, "RMA_NOT_FOUND");
    this.name = "RmaNotFoundError";
    this.identifier = identifier;
  }
}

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
        // Exact match: a pattern match let "%"/"_" enumerate every RMA.
        sql`lower(${rmaRecords.trackingNumber}) = ${normalizedTracking.toLowerCase()}`,
        notInArray(rmaRecords.status, [...TERMINAL_RMA_STATUSES])
      )
    )
    .limit(10);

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

function validateRmaIntakePayload(input: CreateRmaInput): void {
  if (!input.ebayAccountId || input.ebayAccountId.trim().length === 0) {
    throw new RmaValidationError("Choose an eBay account.");
  }
  if (!input.returnRequestId || input.returnRequestId.trim().length === 0) {
    throw new RmaValidationError("Enter the eBay return request number.");
  }
  if (!input.orderId || input.orderId.trim().length === 0) {
    throw new RmaValidationError("Enter the eBay order number.");
  }
  if (!input.buyerUsername || input.buyerUsername.trim().length === 0) {
    throw new RmaValidationError("Enter the buyer's eBay name.");
  }
  if (!input.reasonCategory || input.reasonCategory.trim().length === 0) {
    throw new RmaValidationError("Choose a return reason.");
  }
  if (input.intakePath === "SUPPLIER") {
    if (!input.supplierName?.trim() || !input.supplierDecision?.trim()) {
      throw new RmaValidationError("Enter the supplier and the supplier decision.");
    }
    if (!input.trackingNumber?.trim()) {
      throw new RmaValidationError("Enter the supplier return tracking number.");
    }
  }
  if (input.intakePath === "DISPOSED" && !input.pathNotes?.trim()) {
    throw new RmaValidationError("Enter a note explaining why the return was already disposed of.");
  }
  if (!Array.isArray(input.lineItems) || input.lineItems.length === 0) {
    throw new RmaValidationError("Add at least one product.");
  }

  for (let i = 0; i < input.lineItems.length; i++) {
    const line = input.lineItems[i];
    if (!line) continue;
    const lineIdx = i + 1;

    if (!line.title || line.title.trim().length === 0) {
      throw new RmaValidationError(`Item ${lineIdx}: Enter an item name.`);
    }
    if (line.itemPriceCents != null && (!Number.isInteger(line.itemPriceCents) || line.itemPriceCents < 0)) {
      throw new RmaValidationError(`Item ${lineIdx}: Enter a valid unit price.`);
    }
    if (
      typeof line.expectedQuantity !== "number" ||
      !Number.isInteger(line.expectedQuantity) ||
      line.expectedQuantity <= 0
    ) {
      throw new RmaValidationError(
        `Line ${lineIdx}: Enter a whole-number quantity greater than 0.`
      );
    }
  }
}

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
  assertEbayAccountAccess(actor, input.ebayAccountId, "create this return");

  // 2. Structural & Field Validations
  validateRmaIntakePayload(input);

  // 3. Reject a duplicate return request ID for the same account.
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

  // 4. Warn when the tracking number is already in use.
  const trackingWarning = await checkDuplicateTrackingNumber(
    input.trackingNumber,
    undefined,
    tx
  );

  let duplicateWarningTriggered = false;
  if (trackingWarning.hasDuplicate) {
    if (!input.allowDuplicateTracking) {
      // Only reveal matches this user may see; the warning itself stays global.
      const visibleMatches = trackingWarning.matchingRmas.filter(
        (match) =>
          hasPermission(actor, PERMISSIONS.RMA_VIEW_ALL_ACCOUNTS) ||
          !hasPermission(actor, PERMISSIONS.EBAY_ACCOUNT_VIEW) ||
          actor.assignedAccountIds?.includes(match.ebayAccountId)
      );
      throw new DuplicateTrackingWarningError(
        trackingWarning.trackingNumber,
        visibleMatches
      );
    }

    // Audited supervisor override
    if (!input.duplicateResolutionNotes || input.duplicateResolutionNotes.trim().length < 5) {
      throw new RmaValidationError(
        "Add a note of at least 5 characters explaining why this duplicate tracking number should be allowed."
      );
    }

    assertPermission(actor, PERMISSIONS.RMA_OVERRIDE_DUPLICATE);

    duplicateWarningTriggered = true;
  }

  // 5. Atomic Insertion Execution
  const executeCreation = async (activeTx: DrizzleTransaction): Promise<CreateRmaResult> => {
    const [account] = await activeTx.select({ id: ebayAccounts.id }).from(ebayAccounts)
      .where(and(eq(ebayAccounts.id, input.ebayAccountId), eq(ebayAccounts.isActive, true)))
      .for("share");
    if (!account) throw new RmaValidationError("Choose an active eBay account.");

    // a. Allocate gapless sequential RMA number
    const rmaNumber = await getNextRmaNumber(activeTx);
    const { year: sequenceYear, sequence: sequenceNumber } = parseRmaNumber(rmaNumber);

    const initialStatus: RmaStatus =
      input.initialStatus ??
      (input.intakePath === "DISPOSED"
        ? "COMPLETED"
        : input.intakePath === "SUPPLIER"
          ? "AWAITING_SUPPLIER_APPROVAL"
          : "ACCEPTED");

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
          intakePath: input.intakePath ?? "WAREHOUSE",
          supplierName: input.intakePath === "SUPPLIER" ? input.supplierName?.trim() ?? null : null,
          supplierDecision: input.intakePath === "SUPPLIER" ? input.supplierDecision?.trim() ?? null : null,
          pathNotes: input.intakePath === "WAREHOUSE" ? null : input.pathNotes?.trim() ?? null,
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
        throw new RmaError("Couldn't save this return. Try again.", 500);
      }
      insertedRma = record;
    } catch (err: any) {
      // Catch race-condition DB unique constraint violation on (ebayAccountId, returnRequestId)
      let databaseError = err;
      let isDuplicateReturnRequest = false;
      for (let depth = 0; depth < 4 && databaseError; depth += 1) {
        if (
          databaseError.code === "23505" &&
          databaseError.constraint === "uq_account_return_request"
        ) {
          isDuplicateReturnRequest = true;
          break;
        }
        databaseError = databaseError.cause;
      }
      if (isDuplicateReturnRequest) {
        throw new DuplicateReturnRequestError(input.ebayAccountId, input.returnRequestId);
      }
      throw err;
    }

    // c. Link catalog products by explicit id or matching SKU, then insert line items
    const requestedProductIds = [
      ...new Set(input.lineItems.map((line) => line.inventoryProductId).filter(Boolean)),
    ] as string[];
    const requestedSkus = [
      ...new Set(
        input.lineItems
          .map((line) => line.sku?.trim().toUpperCase())
          .filter((sku): sku is string => Boolean(sku))
      ),
    ];

    const productById = new Map<string, { id: string; sku: string; name: string }>();
    const productBySku = new Map<string, { id: string; sku: string; name: string }>();
    if (requestedProductIds.length > 0 || requestedSkus.length > 0) {
      const catalogRows = await activeTx
        .select({
          id: inventoryProducts.id,
          sku: inventoryProducts.sku,
          name: inventoryProducts.name,
        })
        .from(inventoryProducts)
        .where(
          or(
            requestedProductIds.length > 0
              ? inArray(inventoryProducts.id, requestedProductIds)
              : sql`1 = 0`,
            requestedSkus.length > 0
              ? inArray(inventoryProducts.sku, requestedSkus)
              : sql`1 = 0`
          )
        );
      for (const product of catalogRows) {
        productById.set(product.id, product);
        productBySku.set(product.sku.toUpperCase(), product);
      }
    }

    const selectedListings = requestedProductIds.length > 0
      ? await activeTx.select({
          productId: inventoryListings.inventoryProductId,
          itemId: inventoryListings.ebayItemId,
        }).from(inventoryListings).where(and(
          eq(inventoryListings.ebayAccountId, input.ebayAccountId),
          eq(inventoryListings.isActive, true),
          inArray(inventoryListings.inventoryProductId, requestedProductIds)
        )).for("share")
      : [];
    const listingByProduct = new Map(selectedListings.map((listing) => [listing.productId, listing]));

    const lineItemValues = input.lineItems.map((line, idx) => {
      const productId = line.inventoryProductId?.toLowerCase();
      if (productId && !productById.has(productId)) {
        throw new RmaValidationError(
          `Item ${idx + 1}: That catalog item is no longer available. Choose it again.`
        );
      }
      const listing = productId ? listingByProduct.get(productId) : undefined;
      if (productId && !listing) {
        throw new RmaValidationError(
          `Item ${idx + 1}: Choose an item listed on the selected eBay account or enter a custom item.`
        );
      }
      const linkedProduct =
        (productId ? productById.get(productId) : undefined) ??
        (line.sku ? productBySku.get(line.sku.trim().toUpperCase()) : undefined);
      const submittedSku = line.sku?.trim().toUpperCase();
      if (submittedSku && linkedProduct && submittedSku !== linkedProduct.sku.toUpperCase()) {
        throw new RmaValidationError(
          `Item ${idx + 1}: That SKU does not match the selected catalog item.`
        );
      }
      const sku = linkedProduct?.sku.toUpperCase() || submittedSku || generateCustomSku();

      return {
        rmaId: insertedRma.id,
        lineNumber: line.lineNumber ?? idx + 1,
        sku,
        itemId: listing?.itemId || line.itemId?.trim() || null,
        inventoryProductId: linkedProduct?.id ?? null,
        title: line.title.trim(),
        itemPriceCents: line.itemPriceCents ?? null,
        isSerialized: line.isSerialized ?? true,
        expectedQuantity: line.expectedQuantity,
        receivedQuantity: 0,
        restockedQuantity: 0,
        relistedQuantity: 0,
        returnedQuantity: 0,
        repairedQuantity: 0,
        scrappedQuantity: 0,
        holdQuantity: 0,
        lineNotes: line.lineNotes?.trim() ?? null,
      };
    });

    const insertedLineItems = await activeTx
      .insert(rmaLineItems)
      .values(lineItemValues)
      .returning();

    // Auto-create Supplier Refund record if return is routed directly to supplier
    if (input.intakePath === "SUPPLIER" && input.supplierName?.trim()) {
      const totalExpectedCents = insertedLineItems.reduce(
        (sum, item) => sum + ((item.itemPriceCents ?? 0) * item.expectedQuantity),
        0
      );
      const totalQuantity = insertedLineItems.reduce((sum, item) => sum + item.expectedQuantity, 0);
      const firstLine = insertedLineItems[0];
      await activeTx.insert(supplierRefunds).values({
        rmaId: insertedRma.id,
        ebayAccountId: input.ebayAccountId,
        orderId: input.orderId.trim(),
        vendorName: input.supplierName.trim(),
        carrier: input.carrier ?? null,
        trackingNumber: input.trackingNumber?.trim() ?? null,
        status: "PENDING",
        expectedRefundCents: totalExpectedCents,
        itemTitle: firstLine
          ? (insertedLineItems.length > 1
              ? `${firstLine.title} (+${insertedLineItems.length - 1} more)`
              : firstLine.title)
          : null,
        sku: firstLine?.sku ?? null,
        quantity: totalQuantity,
        notes: input.pathNotes?.trim() ?? (input.supplierDecision ? `Decision: ${input.supplierDecision}` : null),
        createdBy: actor.userId,
      });
    }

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
          intakePath: input.intakePath ?? "WAREHOUSE",
        },
      })
      .returning();

    if (!insertedHistory) {
      throw new RmaError("Couldn't save the return history. Try again.", 500);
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

    if (input.intakePath === "SUPPLIER") {
      await publishWorkflowNotification({
        category: "APPROVALS",
        type: "RMA_SUPPLIER_REVIEW",
        title: "Supplier return awaiting approval",
        message: `${insertedRma.rmaNumber} was already sent to ${input.supplierName?.trim()} and needs admin approval to close.`,
        linkUrl: `/rma/${insertedRma.id}`,
        roles: [ROLES.ADMIN],
        actorName: actor.name,
      }, activeTx);
    } else if (!TERMINAL_RMA_STATUSES.includes(insertedRma.status)) {
      await publishWorkflowNotification({
        category: "INTAKE",
        type: "RMA_ACCEPTED",
        title: "Return request accepted",
        message: `${insertedRma.rmaNumber} is ready for shipment and check-in.`,
        linkUrl: `/rma/${insertedRma.id}`,
        roles: [ROLES.MANAGER, ROLES.WAREHOUSE_STAFF, ROLES.ADMIN],
        actorName: actor.name,
      }, activeTx);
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
    assertRmaReadAccess(actor, rma.rma.ebayAccountId, "view this return");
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
    assertAccountAccess(actor, filters.ebayAccountId, "search returns for this account");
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
