/**
 * Split Disposition Approval & Inventory Movement Engine
 *
 * Implements:
 * - F28: Split Disposition Matrix across 6 channels (Restock, Relist, Vendor Return, Repair, Scrap, Hold)
 * - F29: Conservation of Quantity Invariant: sum(Q_disp) <= Q_received across all channels per line item
 * - F30: Separation of Duties (SoD) Inspector Self-Approval Prohibition (HTTP 409 SoD error)
 * - F31: Designated Authorized Scrap Approver (Operations Manager or Super Admin) & audited write-off
 * - F32: Double-Selling Prevention on Relist: Inventory moved to RESERVED_FOR_LISTING state
 * - F15: Authoritative Immutable Inventory Ledger: Atomic movements via executeInventoryMovement
 * - F17: Universal unique idempotency keys preventing duplicate restocking or repeated stock adjustments
 * - F20: RMA Lifecycle progression: AWAITING_DISPOSITION_APPROVAL -> APPROVED_FOR_PROCESSING -> PROCESSING
 * - Full transactional composability with PostgreSQL row-level locks
 */

import { eq, and, inArray, isNotNull, sql } from "drizzle-orm";
import { db, type DrizzleTransaction } from "@/lib/db";
import {
  rmaRecords,
  rmaLineItems,
  dispositionApprovals,
  dispositionItems,
  inspectionSessions,
  warehouseLocations,
  ebayAccounts,
  externalVendors,
  serializedUnits,
  physicalReceivingSessions,
  physicalReceivingItems,
} from "@/lib/db/schema";
import {
  executeInventoryMovement,
  type InventoryMovementRecord,
  type InventoryState,
  type MovementType,
} from "@/lib/inventory/ledger";
import {
  assertInspectorCannotApprove,
  assertScrapApprovalAuthorized,
  SoDViolationError,
} from "@/lib/rbac/sod";
import {
  assertEbayAccountAccess,
} from "@/lib/rbac/scoping";
import {
  assertPermission,
  hasPermission,
  ForbiddenError,
  type UserSessionContext,
} from "@/lib/rbac/permissions";
import { PERMISSIONS, ROLES, type Role } from "@/lib/rbac/roles";
import { transitionRmaStatus } from "@/lib/rma/lifecycle";
import { canTransitionRmaStatus } from "@/lib/rma/states";
import { hasReceivingClosure } from "@/lib/receiving/session";
import { recordAuditLog } from "@/lib/audit/logger";
import { publishWorkflowNotification } from "@/lib/notifications/service";
import {
  canTransitionDispositionApproval,
  DISPOSITION_ELIGIBLE_RMA_STATUSES,
  type DispositionApprovalStatus,
} from "./states";

export {
  canTransitionDispositionApproval,
  VALID_DISPOSITION_APPROVAL_TRANSITIONS,
} from "./states";
export type { DispositionApprovalStatus } from "./states";

// ==============================================================================
// 1. TYPES & ENUMS
// ==============================================================================

export type DispositionChannel =
  | "RESTOCK"
  | "RELIST"
  | "RETURN_TO_VENDOR"
  | "REPAIR"
  | "SCRAP"
  | "HOLD";

export type CosmeticGrade =
  | "GRADE_A"
  | "GRADE_B"
  | "GRADE_C"
  | "DEFECTIVE"
  | "UNTESTED";

/**
 * Channel metadata mapping configuration
 */
export interface ChannelMappingConfig {
  targetState: InventoryState;
  movementType: MovementType;
  allowedZones: string[];
  description: string;
}

export const DISPOSITION_CHANNEL_CONFIG: Record<DispositionChannel, ChannelMappingConfig> = {
  RESTOCK: {
    targetState: "AVAILABLE",
    movementType: "RESTOCK_AVAILABLE",
    allowedZones: ["AVAILABLE_STOCK", "ZONE-STORAGE"],
    description: "Restock unit into available warehouse stock after passing inspection grading",
  },
  RELIST: {
    targetState: "RESERVED_FOR_LISTING",
    movementType: "RELIST_RESERVED",
    allowedZones: ["AVAILABLE_STOCK", "ZONE-STORAGE"],
    description: "Lock unit in Reserved for Listing to prevent double-selling on eBay",
  },
  RETURN_TO_VENDOR: {
    targetState: "VENDOR_RETURN_PENDING",
    movementType: "RTV_TRANSFER",
    allowedZones: ["VENDOR_RETURNS", "ZONE-VND-RTM"],
    description: "Transfer defective/surplus part to vendor return staging lane",
  },
  REPAIR: {
    targetState: "REPAIR_HOLD",
    movementType: "REPAIR_TRANSFER",
    allowedZones: ["REPAIR", "ZONE-REPAIR"],
    description: "Route damaged items to the repair station",
  },
  SCRAP: {
    targetState: "SCRAP_PENDING",
    movementType: "SCRAP_TRANSFER",
    allowedZones: ["SCRAP", "ZONE-SCRAP"],
    description: "Stage condemned/unrepairable item in locked scrap cage pending authorized write-off",
  },
  HOLD: {
    targetState: "QUARANTINE",
    movementType: "HOLD_TRANSFER",
    allowedZones: ["HOLD", "RECEIVING", "ZONE-RCV", "INSPECTION", "ZONE-INSP"],
    description: "Place inventory on administrative hold pending management or buyer review",
  },
};

/**
 * Input definition for a single channel allocation in a split disposition
 */
export interface DispositionItemInput {
  rmaLineItemId: string;
  channel: DispositionChannel | "VENDOR_RETURN"; // Accept VENDOR_RETURN as alias for RETURN_TO_VENDOR
  quantity: number;
  targetLocationId: string;
  sourceLocationId?: string; // Optional: overrides default quarantine intake location
  conditionGrade?: CosmeticGrade;
  serializedUnitIds?: string[]; // Mandatory for serialized items
  // Channel-specific metadata
  relistEbayAccountId?: string; // Required for RELIST
  relistNewItemId?: string;     // Optional new eBay Item ID
  vendorId?: string;            // Required for RETURN_TO_VENDOR
  vendorRmaNumber?: string;     // Required for RETURN_TO_VENDOR
  vendorTrackingNumber?: string;
  repairWorkOrderId?: string;   // Required for REPAIR
  repairTechnicianId?: string;  // Required for REPAIR
  scrapReason?: string;         // Required for SCRAP
  holdReason?: string;          // Required for HOLD
  notes?: string;
}

export interface CreateDispositionProposalParams {
  rmaId: string;
  requester: UserSessionContext;
  items: DispositionItemInput[];
  notes?: string;
}

export interface ApproveDispositionParams {
  dispositionApprovalId: string;
  approver: UserSessionContext;
  rejectionReason?: string;
  executeMovements?: boolean; // Defaults to true
}

export interface DispositionApprovalResult {
  dispositionApprovalId: string;
  rmaId: string;
  rmaNumber: string;
  status: DispositionApprovalStatus;
  approvedBy?: string;
  approvedAt?: Date;
  rejectionReason?: string;
  executedMovements: InventoryMovementRecord[];
  lineItemSummaries: Array<{
    lineItemId: string;
    sku: string;
    receivedQuantity: number;
    disposedQuantityTotal: number;
    remainingEligibleQuantity: number;
    channelBreakdown: {
      restocked: number;
      relisted: number;
      returned: number;
      repaired: number;
      scrapped: number;
      hold: number;
    };
  }>;
}

// ==============================================================================
// 2. ERROR CLASSES
// ==============================================================================

export class DispositionError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(message: string, statusCode = 400, code = "DISPOSITION_ERROR") {
    super(message);
    this.name = "DispositionError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

export class ConservationOfQuantityViolationError extends DispositionError {
  public readonly details: {
    lineItemId: string;
    sku: string;
    receivedQuantity: number;
    alreadyDisposedQuantity: number;
    requestedQuantity: number;
    excessQuantity: number;
  };

  constructor(details: {
    lineItemId: string;
    sku: string;
    receivedQuantity: number;
    alreadyDisposedQuantity: number;
    requestedQuantity: number;
    excessQuantity: number;
  }) {
    super(
      `You can't choose more items for ${details.sku} than were checked in. ${details.receivedQuantity} checked in, ${details.alreadyDisposedQuantity} already chosen, and this change would add ${details.requestedQuantity} more.`,
      422,
      "CONSERVATION_OF_QUANTITY_VIOLATION"
    );
    this.name = "ConservationOfQuantityViolationError";
    this.details = details;
  }
}

export class NoReceivedStockError extends DispositionError {
  constructor(lineItemId: string, sku: string) {
    super(
      `${sku} hasn't been checked in yet. Check in the item before choosing what happens next.`,
      422,
      "NO_RECEIVED_STOCK"
    );
    this.name = "NoReceivedStockError";
  }
}

export class InvalidDispositionQuantityError extends DispositionError {
  constructor(message: string) {
    super(message, 400, "INVALID_DISPOSITION_QUANTITY");
    this.name = "InvalidDispositionQuantityError";
  }
}

export class InvalidDispositionChannelError extends DispositionError {
  constructor(channel: string) {
    super(
      "Choose what happens to each item.",
      400,
      "INVALID_DISPOSITION_CHANNEL"
    );
    this.name = "InvalidDispositionChannelError";
  }
}

export class MissingChannelMetadataError extends DispositionError {
  constructor(channel: DispositionChannel, missingField: string, message?: string) {
    super(
      message || "Fill in the details for the next step.",
      400,
      "MISSING_CHANNEL_METADATA"
    );
    this.name = "MissingChannelMetadataError";
  }
}

export class DispositionNotFoundError extends DispositionError {
  constructor(approvalId: string) {
    super("Couldn't find these choices. Reload the page and try again.", 404, "DISPOSITION_NOT_FOUND");
    this.name = "DispositionNotFoundError";
  }
}

export class DispositionAlreadyProcessedError extends DispositionError {
  constructor(approvalId: string, currentStatus: string) {
    super(
      "These choices have already changed. Reload to see the latest status.",
      409,
      "DISPOSITION_ALREADY_PROCESSED"
    );
    this.name = "DispositionAlreadyProcessedError";
  }
}

function assertDispositionApprovalTransition(
  approvalId: string,
  currentStatus: DispositionApprovalStatus,
  targetStatus: DispositionApprovalStatus
): void {
  if (!canTransitionDispositionApproval(currentStatus, targetStatus)) {
    throw new DispositionAlreadyProcessedError(approvalId, currentStatus);
  }
}

export class InvalidRmaStateForDispositionError extends DispositionError {
  constructor(status: string, rmaNumber?: string) {
    super(
      "You can't choose next steps for this return right now.",
      422,
      "INVALID_RMA_STATE_FOR_DISPOSITION"
    );
    this.name = "InvalidRmaStateForDispositionError";
  }
}

export class SerializedDispositionMismatchError extends DispositionError {
  constructor(message: string) {
    super(message, 422, "SERIALIZED_DISPOSITION_MISMATCH");
    this.name = "SerializedDispositionMismatchError";
  }
}

function assertRmaAccountAccess(
  actor: UserSessionContext,
  ebayAccountId: string,
  actionDescription = "choose next steps"
): void {
  if (hasPermission(actor, PERMISSIONS.RMA_VIEW_ALL_ACCOUNTS)) return;

  if (!actor.assignedAccountIds?.includes(ebayAccountId)) {
    throw new ForbiddenError(
      `You don't have access to this eBay account, so you can't ${actionDescription}.`
    );
  }
}

async function validateOperationalDestination(
  tx: DrizzleTransaction,
  channel: DispositionChannel,
  item: { relistEbayAccountId?: string | null; vendorId?: string | null },
  actor?: UserSessionContext
): Promise<void> {
  if (channel === "RELIST" && item.relistEbayAccountId) {
    const [account] = await tx
      .select({ id: ebayAccounts.id, isActive: ebayAccounts.isActive })
      .from(ebayAccounts)
      .where(eq(ebayAccounts.id, item.relistEbayAccountId))
      .limit(1);

    if (!account?.isActive) {
      throw new DispositionError(
        "The selected eBay account isn't available. Choose another account.",
        422,
        "INVALID_RELIST_ACCOUNT"
      );
    }

    if (actor) {
      assertEbayAccountAccess(actor, account.id, "list these items again on this eBay account");
    }
  }

  if (channel === "RETURN_TO_VENDOR" && item.vendorId) {
    const [vendor] = await tx
      .select({ id: externalVendors.id, isActive: externalVendors.isActive })
      .from(externalVendors)
      .where(eq(externalVendors.id, item.vendorId))
      .limit(1);

    if (!vendor?.isActive) {
      throw new DispositionError(
        "Choose an available supplier.",
        422,
        "INVALID_VENDOR"
      );
    }
  }
}

// ==============================================================================
// 3. CHANNEL NORMALIZATION & VALIDATION HELPERS
// ==============================================================================

/**
 * Normalizes input channel string to canonical Postgres enum
 */
export function normalizeChannel(channel: string): DispositionChannel {
  const upper = (channel || "").trim().toUpperCase();
  if (upper === "VENDOR_RETURN" || upper === "RETURN_TO_VENDOR") {
    return "RETURN_TO_VENDOR";
  }
  if (upper in DISPOSITION_CHANNEL_CONFIG) {
    return upper as DispositionChannel;
  }
  throw new InvalidDispositionChannelError(channel);
}

/**
 * Validates channel-specific required metadata before DB insertion
 */
export function validateChannelMetadata(
  channel: DispositionChannel,
  item: DispositionItemInput,
  approverRole?: Role
): void {
  switch (channel) {
    case "RESTOCK":
      if (!item.conditionGrade) {
        throw new MissingChannelMetadataError("RESTOCK", "conditionGrade", "Add the item condition before returning it to stock.");
      }
      break;

    case "RELIST":
      if (!item.relistEbayAccountId || !item.relistEbayAccountId.trim()) {
        throw new MissingChannelMetadataError("RELIST", "relistEbayAccountId", "Choose the eBay account where these items will be listed again.");
      }
      break;

    case "RETURN_TO_VENDOR":
      if (!item.vendorId || !item.vendorId.trim()) {
        throw new MissingChannelMetadataError("RETURN_TO_VENDOR", "vendorId", "Choose a supplier for these items.");
      }
      if (!item.vendorRmaNumber || !item.vendorRmaNumber.trim()) {
        throw new MissingChannelMetadataError("RETURN_TO_VENDOR", "vendorRmaNumber", "Enter the supplier return number.");
      }
      break;

    case "REPAIR":
      if (!item.repairWorkOrderId || !item.repairWorkOrderId.trim()) {
        throw new MissingChannelMetadataError("REPAIR", "repairWorkOrderId", "Enter the repair job number.");
      }
      if (!item.repairTechnicianId || !item.repairTechnicianId.trim()) {
        throw new MissingChannelMetadataError("REPAIR", "repairTechnicianId", "Choose a repairer.");
      }
      break;

    case "SCRAP":
      if (!item.scrapReason || !item.scrapReason.trim()) {
        throw new MissingChannelMetadataError("SCRAP", "scrapReason", "Add a reason for disposing of these items.");
      }
      break;

    case "HOLD":
      if (!item.holdReason || !item.holdReason.trim()) {
        throw new MissingChannelMetadataError("HOLD", "holdReason", "Add a reason for setting these items aside.");
      }
      break;
  }
}

async function validateTargetLocation(
  tx: DrizzleTransaction,
  channel: DispositionChannel,
  targetLocationId: string
): Promise<void> {
  const [location] = await tx
    .select({
      id: warehouseLocations.id,
      code: warehouseLocations.code,
      zone: warehouseLocations.zone,
      locationType: warehouseLocations.locationType,
      isActive: warehouseLocations.isActive,
    })
    .from(warehouseLocations)
    .where(eq(warehouseLocations.id, targetLocationId))
    .limit(1);

  const config = DISPOSITION_CHANNEL_CONFIG[channel];
  const isAllowed = Boolean(
    location?.isActive &&
      (config.allowedZones.includes(location.zone) || config.allowedZones.includes(location.locationType))
  );

  if (!isAllowed) {
    throw new DispositionError(
      location
        ? `This work area can't be used for these items. Choose another area.`
        : "Couldn't find that work area. Choose another area.",
      422,
      "INVALID_DISPOSITION_LOCATION"
    );
  }
}

// ==============================================================================
// 4. CORE ENGINE FUNCTIONS
// ==============================================================================

async function assertRmaReadyForDisposition(
  rmaId: string,
  rmaNumber: string,
  action: "proposed" | "approved",
  tx: DrizzleTransaction
): Promise<void> {
  const [hasReceivingItem] = await tx
    .select({ id: physicalReceivingItems.id })
    .from(physicalReceivingItems)
    .innerJoin(rmaLineItems, eq(physicalReceivingItems.rmaLineItemId, rmaLineItems.id))
    .where(eq(rmaLineItems.rmaId, rmaId))
    .limit(1);

  if (hasReceivingItem && !(await hasReceivingClosure(rmaId, tx))) {
    throw new DispositionError(
      `Finish check-in for return ${rmaNumber} before you ${action === "proposed" ? "send" : "approve"} these choices.`,
      422,
      "RECEIVING_NOT_CLOSED"
    );
  }

  const receivedLines = await tx
    .select({ id: rmaLineItems.id })
    .from(rmaLineItems)
    .where(and(eq(rmaLineItems.rmaId, rmaId), sql`${rmaLineItems.receivedQuantity} > 0`));
  const receivedLineIds = receivedLines.map((line) => line.id);
  const completedInspections = await tx
    .select({ rmaLineItemId: inspectionSessions.rmaLineItemId })
    .from(inspectionSessions)
    .where(
      and(
        inArray(inspectionSessions.rmaLineItemId, receivedLineIds),
        isNotNull(inspectionSessions.completedAt)
      )
    );
  const completedLineIds = new Set(
    completedInspections.map((inspection) => inspection.rmaLineItemId)
  );

  if (receivedLineIds.some((lineId) => !completedLineIds.has(lineId))) {
    const actionLabel = action === "proposed" ? "submit" : "approve";
    throw new DispositionError(
      `Check every item in return ${rmaNumber} before you ${actionLabel} these choices.`,
      422,
      "INSPECTION_INCOMPLETE"
    );
  }
}

/**
 * PHASE 1: Create Disposition Proposal
 *
 * Validates:
 * - RMA existence and status eligibility
 * - Positive integer quantities (q > 0)
 * - Conservation of quantity invariant: sum(Q_existing + Q_new) <= Q_received
 * - Channel-specific metadata presence
 * - Serialized unit presence and QUARANTINE state checks
 *
 * Persists a disposition_approvals row in PENDING status with child disposition_items.
 */
export async function createDispositionProposal(
  params: CreateDispositionProposalParams,
  externalTx?: DrizzleTransaction
): Promise<{ dispositionApprovalId: string; rmaId: string; itemCount: number }> {
  const runner = async (tx: DrizzleTransaction) => {
    const { rmaId, requester, items, notes } = params;

    assertPermission(requester, PERMISSIONS.DISPOSITION_PROPOSE);

    if (!items || !Array.isArray(items) || items.length === 0) {
      throw new DispositionError("Choose what happens to at least one item.", 400, "EMPTY_DISPOSITION_ITEMS");
    }

    // 1. Fetch and row-lock RMA record
    const [rma] = await tx
      .select()
      .from(rmaRecords)
      .where(eq(rmaRecords.id, rmaId))
      .for("update");

    if (!rma) {
      throw new DispositionError(`Couldn't find this return. Reload the page and try again.`, 404, "RMA_NOT_FOUND");
    }

    assertRmaAccountAccess(requester, rma.ebayAccountId, "send next steps for approval");

    if (!DISPOSITION_ELIGIBLE_RMA_STATUSES.includes(rma.status)) {
      throw new InvalidRmaStateForDispositionError(rma.status, rma.rmaNumber);
    }
    await assertRmaReadyForDisposition(rma.id, rma.rmaNumber, "proposed", tx);

    // 2. Fetch and row-lock all RMA Line Items in canonical order
    const lineItemIds = Array.from(new Set(items.map((i) => i.rmaLineItemId)));
    const lines = await tx
      .select()
      .from(rmaLineItems)
      .where(and(eq(rmaLineItems.rmaId, rma.id), inArray(rmaLineItems.id, lineItemIds)))
      .orderBy(rmaLineItems.lineNumber)
      .for("update");

    const lineMap = new Map(lines.map((l) => [l.id, l]));

    // Check all requested line items belong to this RMA
    for (const itemId of lineItemIds) {
      if (!lineMap.has(itemId)) {
        throw new DispositionError(
          `Couldn't find one of the selected items on return ${rma.rmaNumber}. Reload the page and try again.`,
          404,
          "LINE_ITEM_NOT_FOUND"
        );
      }
    }

    // 3. Group requested allocations by line item and validate conservation of quantity
    const requestedPerLine = new Map<string, number>();
    for (const item of items) {
      // Validate quantity
      if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
        throw new InvalidDispositionQuantityError(
          `Enter a whole-number quantity greater than 0.`
        );
      }

      const channel = normalizeChannel(item.channel);
      await validateTargetLocation(tx, channel, item.targetLocationId);
      validateChannelMetadata(channel, item);
      await validateOperationalDestination(tx, channel, item, requester);

      requestedPerLine.set(
        item.rmaLineItemId,
        (requestedPerLine.get(item.rmaLineItemId) || 0) + item.quantity
      );
    }

    // Enforce Invariant: sum(Q_disp) <= Q_received
    for (const [lineId, deltaQty] of requestedPerLine.entries()) {
      const line = lineMap.get(lineId)!;

      if (line.receivedQuantity <= 0) {
        throw new NoReceivedStockError(line.id, line.sku);
      }

      const currentDisposedTotal =
        line.restockedQuantity +
        line.relistedQuantity +
        line.returnedQuantity +
        line.repairedQuantity +
        line.scrappedQuantity +
        line.holdQuantity;

      const newDisposedTotal = currentDisposedTotal + deltaQty;

      if (newDisposedTotal > line.receivedQuantity) {
        throw new ConservationOfQuantityViolationError({
          lineItemId: line.id,
          sku: line.sku,
          receivedQuantity: line.receivedQuantity,
          alreadyDisposedQuantity: currentDisposedTotal,
          requestedQuantity: deltaQty,
          excessQuantity: newDisposedTotal - line.receivedQuantity,
        });
      }
    }

    // 4. Validate Serialized Units (if line is serialized)
    for (const item of items) {
      const line = lineMap.get(item.rmaLineItemId)!;
      if (line.isSerialized) {
        if (!item.serializedUnitIds || item.serializedUnitIds.length !== item.quantity) {
          throw new SerializedDispositionMismatchError(
            `Choose one serial number for each of the ${item.quantity} ${line.sku} items.`
          );
        }

        // Verify serialized units exist, belong to this line item, and are in QUARANTINE
        const units = await tx
          .select()
          .from(serializedUnits)
          .where(
            and(
              eq(serializedUnits.rmaLineItemId, line.id),
              inArray(serializedUnits.id, item.serializedUnitIds)
            )
          );

        if (units.length !== item.serializedUnitIds.length) {
          throw new SerializedDispositionMismatchError(
            `Couldn't find one or more ${line.sku} items. Reload the page and try again.`
          );
        }

        for (const u of units) {
          if (u.currentState !== "QUARANTINE") {
            throw new SerializedDispositionMismatchError(
              "This item isn't ready for its next step yet."
            );
          }
        }
      }
    }

    // 5. Persist disposition approval parent record (status: PENDING)
    const [approval] = await tx
      .insert(dispositionApprovals)
      .values({
        rmaId: rma.id,
        requestedBy: requester.userId,
        status: "PENDING",
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .returning();

    if (!approval) {
      throw new DispositionError("Couldn't save these choices. Try again.", 500, "APPROVAL_CREATION_FAILED");
    }

    // 6. Persist disposition items
    for (const item of items) {
      const channel = normalizeChannel(item.channel);
      const config = DISPOSITION_CHANNEL_CONFIG[channel];

      // If serialized with multiple units, create one row per serialized unit if unit IDs provided
      if (item.serializedUnitIds && item.serializedUnitIds.length > 0) {
        for (const unitId of item.serializedUnitIds) {
          await tx.insert(dispositionItems).values({
            dispositionApprovalId: approval.id,
            rmaLineItemId: item.rmaLineItemId,
            serializedUnitId: unitId,
            dispositionChannel: channel,
            quantity: 1,
            targetInventoryState: config.targetState,
            targetLocationId: item.targetLocationId,
            conditionGrade: item.conditionGrade ?? null,
            relistEbayAccountId: item.relistEbayAccountId ?? null,
            relistNewItemId: item.relistNewItemId ?? null,
            vendorId: item.vendorId ?? null,
            vendorRmaNumber: item.vendorRmaNumber ?? null,
            vendorTrackingNumber: item.vendorTrackingNumber ?? null,
            repairWorkOrderId: item.repairWorkOrderId ?? null,
            repairTechnicianId: item.repairTechnicianId ?? null,
            scrapReason: item.scrapReason ?? null,
            holdReason: item.holdReason ?? null,
            notes: item.notes ?? notes ?? null,
            isExecuted: false,
            createdAt: new Date(),
            updatedAt: new Date(),
          });
        }
      } else {
        await tx.insert(dispositionItems).values({
          dispositionApprovalId: approval.id,
          rmaLineItemId: item.rmaLineItemId,
          dispositionChannel: channel,
          quantity: item.quantity,
          targetInventoryState: config.targetState,
          targetLocationId: item.targetLocationId,
          conditionGrade: item.conditionGrade ?? null,
          relistEbayAccountId: item.relistEbayAccountId ?? null,
          relistNewItemId: item.relistNewItemId ?? null,
          vendorId: item.vendorId ?? null,
          vendorRmaNumber: item.vendorRmaNumber ?? null,
          vendorTrackingNumber: item.vendorTrackingNumber ?? null,
          repairWorkOrderId: item.repairWorkOrderId ?? null,
          repairTechnicianId: item.repairTechnicianId ?? null,
          scrapReason: item.scrapReason ?? null,
          holdReason: item.holdReason ?? null,
          notes: item.notes ?? notes ?? null,
          isExecuted: false,
          createdAt: new Date(),
          updatedAt: new Date(),
        });
      }
    }

    // 7. Transition RMA status to AWAITING_DISPOSITION_APPROVAL if currently RECEIVED, INSPECTION_IN_PROGRESS, or APPROVED_FOR_PROCESSING
    if (canTransitionRmaStatus(rma.status, "AWAITING_DISPOSITION_APPROVAL")) {
      await transitionRmaStatus({
        rmaId: rma.id,
        toStatus: "AWAITING_DISPOSITION_APPROVAL",
        actorId: requester.userId,
        reason: "Split disposition proposal submitted for supervisor approval",
        actorUser: requester,
      }, tx);
    }

    // 8. Audit Log
    await recordAuditLog(
      {
        actorId: requester.userId,
        actorEmail: requester.email,
        actorRole: requester.role,
        action: "DISPOSITION_PROPOSAL_CREATED",
        entityType: "DISPOSITION_APPROVAL",
        entityId: approval.id,
        newValues: {
          rmaId: rma.id,
          rmaNumber: rma.rmaNumber,
          itemCount: items.length,
          status: "PENDING",
        },
      },
      tx
    );

    await publishWorkflowNotification({
      category: "APPROVALS",
      type: "DISPOSITION_SUBMITTED",
      title: "Next steps submitted for approval",
      message: `${rma.rmaNumber} has ${items.length} item decision(s) waiting for manager review.`,
      linkUrl: `/disposition/${rma.id}`,
      roles: [ROLES.MANAGER, ROLES.ADMIN],
      excludeUserId: requester.userId,
    }, tx);

    return {
      dispositionApprovalId: approval.id,
      rmaId: rma.id,
      itemCount: items.length,
    };
  };

  return externalTx ? runner(externalTx) : db.transaction(runner);
}

/**
 * PHASE 2: Approve and Execute Split Disposition
 *
 * Enforces:
 * 1. Role Authorization: Approver must possess DISPOSITION_APPROVE permission (Operations Manager or Super Admin).
 * 2. Separation of Duties (F30): Inspector who submitted any inspection checklist for this RMA CANNOT self-approve (HTTP 409 SoD error).
 * 3. Separation of Duties (Requester): Requester who proposed the disposition CANNOT self-approve (HTTP 409 SoD error).
 * 4. Dedicated Scrap Approver (F31): Any SCRAP allocation requires authorized role (MANAGER or ADMIN).
 * 5. Conservation of Quantity (F29): Cumulative sum across all channels <= Q_received.
 * 6. Authoritative Inventory Ledger (F15): Atomic execution of executeInventoryMovement within the transaction.
 * 7. Double-Selling Prevention (F32): RELIST channel stock moved to RESERVED_FOR_LISTING.
 * 8. Idempotency (F17): Repeated approval calls return existing result without duplicate stock adjustments.
 */
export async function approveDisposition(
  params: ApproveDispositionParams,
  externalTx?: DrizzleTransaction
): Promise<DispositionApprovalResult> {
  const runner = async (tx: DrizzleTransaction): Promise<DispositionApprovalResult> => {
    const { dispositionApprovalId, approver, rejectionReason, executeMovements = true } = params;

    // 1. Fetch & Row-Lock Disposition Approval Record
    const [approval] = await tx
      .select()
      .from(dispositionApprovals)
      .where(eq(dispositionApprovals.id, dispositionApprovalId))
      .for("update");

    if (!approval) {
      throw new DispositionNotFoundError(dispositionApprovalId);
    }

    // Fetch parent RMA record
    const [rma] = await tx
      .select()
      .from(rmaRecords)
      .where(eq(rmaRecords.id, approval.rmaId))
      .for("update");

    if (!rma) {
      throw new DispositionError(`Couldn't find this return. Reload the page and try again.`, 404, "RMA_NOT_FOUND");
    }

    assertRmaAccountAccess(approver, rma.ebayAccountId, "approve next steps");

    // --------------------------------------------------------------------------
    // B. SEPARATION OF DUTIES (SoD) VERIFICATION (F30)
    // --------------------------------------------------------------------------
    // B.1 Inspector Self-Approval Prohibition (F30)
    const inspectionList = await tx
      .select({ inspectorId: inspectionSessions.inspectorId })
      .from(inspectionSessions)
      .innerJoin(rmaLineItems, eq(inspectionSessions.rmaLineItemId, rmaLineItems.id))
      .where(eq(rmaLineItems.rmaId, rma.id));

    // Admin may self-approve after inspection or proposal. This exception is
    // limited to SoD-01/02; permission, account scope, readiness, and scrap
    // authorization checks continue to apply.
    const isAdminApproval = approver.role === ROLES.ADMIN && !rejectionReason?.trim();
    const approverId = approver.userId.trim().toLowerCase();
    const overriddenSoDRules = new Set<string>();

    for (const insp of inspectionList) {
      const isSelfInspection = insp.inspectorId.trim().toLowerCase() === approverId;
      if (isSelfInspection && isAdminApproval) {
        overriddenSoDRules.add("SOD-01");
        continue;
      }
      assertInspectorCannotApprove({
        inspectorId: insp.inspectorId,
        approverId: approver.userId,
        rmaNumber: rma.rmaNumber,
      });
    }

    assertPermission(approver, PERMISSIONS.DISPOSITION_APPROVE);

    // B.2 Prohibit disposition proposal requester self-approval for non-admins.
    const isSelfProposed = Boolean(
      approval.requestedBy &&
      approval.requestedBy.trim().toLowerCase() === approverId
    );
    if (isSelfProposed && isAdminApproval) {
      overriddenSoDRules.add("SOD-02");
    } else if (isSelfProposed) {
      throw new SoDViolationError(
        `You can't approve choices you submitted. Ask another manager to review return ${rma.rmaNumber}.`
      );
    }
    await assertRmaReadyForDisposition(rma.id, rma.rmaNumber, "approved", tx);

    // Idempotency: If already approved, return existing state without duplicate stock adjustments
    if (approval.status === "APPROVED") {
      // Fetch executed movements and return summary
      const items = await tx
        .select()
        .from(dispositionItems)
        .where(eq(dispositionItems.dispositionApprovalId, approval.id));

      if (items.length === 0) {
        throw new DispositionError(
          "These choices don't include any items.",
          400,
          "NO_DISPOSITION_ITEMS"
        );
      }

      // `executeMovements: false` can approve a proposal before inventory is
      // moved. Treat that as resumable work; returning here would permanently
      // strand the approved allocations because retries could never execute them.
      if (items.every((item) => item.isExecuted)) {

        const lines = await tx
          .select()
          .from(rmaLineItems)
          .where(eq(rmaLineItems.rmaId, rma.id));

        const summaries = lines.map((l) => ({
          lineItemId: l.id,
          sku: l.sku,
          receivedQuantity: l.receivedQuantity,
          disposedQuantityTotal:
            l.restockedQuantity +
            l.relistedQuantity +
            l.returnedQuantity +
            l.repairedQuantity +
            l.scrappedQuantity +
            l.holdQuantity,
          remainingEligibleQuantity:
            l.receivedQuantity -
            (l.restockedQuantity +
              l.relistedQuantity +
              l.returnedQuantity +
              l.repairedQuantity +
              l.scrappedQuantity +
              l.holdQuantity),
          channelBreakdown: {
            restocked: l.restockedQuantity,
            relisted: l.relistedQuantity,
            returned: l.returnedQuantity,
            repaired: l.repairedQuantity,
            scrapped: l.scrappedQuantity,
            hold: l.holdQuantity,
          },
        }));

        return {
          dispositionApprovalId: approval.id,
          rmaId: rma.id,
          rmaNumber: rma.rmaNumber,
          status: "APPROVED",
          approvedBy: approval.approvedBy ?? approver.userId,
          approvedAt: approval.approvedAt ?? new Date(),
          executedMovements: [],
          lineItemSummaries: summaries,
        };
      }
    }

    if (approval.status === "REJECTED") {
      throw new DispositionAlreadyProcessedError(dispositionApprovalId, "REJECTED");
    }

    // --------------------------------------------------------------------------
    // C. FETCH ITEMS & SCRAP SO-D VERIFICATION (F31)
    // --------------------------------------------------------------------------
    const items = await tx
      .select()
      .from(dispositionItems)
      .where(eq(dispositionItems.dispositionApprovalId, approval.id));

    if (items.length === 0) {
      throw new DispositionError("These choices don't include any items.", 400, "NO_DISPOSITION_ITEMS");
    }

    const hasScrap = items.some((i) => i.dispositionChannel === "SCRAP");
    const totalScrapQty = items
      .filter((i) => i.dispositionChannel === "SCRAP")
      .reduce((sum, i) => sum + i.quantity, 0);

    // Dedicated Authorized Approver for Scrap (F31)
    assertScrapApprovalAuthorized({
      approver,
      hasScrapDisposition: hasScrap,
      scrapQuantity: totalScrapQty,
    });

    // Handle explicit REJECTION branch
    if (rejectionReason && rejectionReason.trim().length > 0) {
      assertDispositionApprovalTransition(
        approval.id,
        approval.status as DispositionApprovalStatus,
        "REJECTED"
      );
      await tx
        .update(dispositionApprovals)
        .set({
          status: "REJECTED",
          rejectionReason: rejectionReason.trim(),
          updatedAt: new Date(),
        })
        .where(eq(dispositionApprovals.id, approval.id));

      await recordAuditLog(
        {
          actorId: approver.userId,
          actorEmail: approver.email,
          actorRole: approver.role,
          action: "DISPOSITION_REJECTED",
          entityType: "DISPOSITION_APPROVAL",
          entityId: approval.id,
          metadata: {
            rmaId: rma.id,
            rmaNumber: rma.rmaNumber,
            rejectionReason: rejectionReason.trim(),
          },
        },
        tx
      );

      await publishWorkflowNotification({
        category: "APPROVALS",
        type: "DISPOSITION_REJECTED",
        title: "Next steps were rejected",
        message: `${rma.rmaNumber} was returned for changes: ${rejectionReason.trim()}`,
        linkUrl: `/disposition/${rma.id}`,
        userIds: [rma.createdBy],
        excludeUserId: approver.userId,
      }, tx);

      return {
        dispositionApprovalId: approval.id,
        rmaId: rma.id,
        rmaNumber: rma.rmaNumber,
        status: "REJECTED",
        rejectionReason: rejectionReason.trim(),
        executedMovements: [],
        lineItemSummaries: [],
      };
    }

    // --------------------------------------------------------------------------
    // D. RE-VERIFY CONSERVATION OF QUANTITY WITH ROW LOCKS (F29)
    // --------------------------------------------------------------------------
    const lineItemIds = Array.from(new Set(items.map((i) => i.rmaLineItemId)));
    const lines = await tx
      .select()
      .from(rmaLineItems)
      .where(and(eq(rmaLineItems.rmaId, rma.id), inArray(rmaLineItems.id, lineItemIds)))
      .orderBy(rmaLineItems.lineNumber)
      .for("update");

    const lineMap = new Map(lines.map((l) => [l.id, l]));

    // Re-verify conservation of quantity under row lock: prior approved + current proposed <= line.receivedQuantity
    const proposedPerLine = new Map<string, number>();
    for (const item of items) {
      if (!item.isExecuted) {
        proposedPerLine.set(
          item.rmaLineItemId,
          (proposedPerLine.get(item.rmaLineItemId) || 0) + item.quantity
        );
      }
    }

    for (const [lineId, proposedQty] of proposedPerLine.entries()) {
      const line = lineMap.get(lineId);
      if (!line) {
        throw new DispositionError(`Couldn't find this product on the return. Reload the page and try again.`, 404, "LINE_ITEM_NOT_FOUND");
      }

      if (line.receivedQuantity <= 0) {
        throw new NoReceivedStockError(line.id, line.sku);
      }

      const priorApprovedTotal =
        line.restockedQuantity +
        line.relistedQuantity +
        line.returnedQuantity +
        line.repairedQuantity +
        line.scrappedQuantity +
        line.holdQuantity;

      const newDisposedTotal = priorApprovedTotal + proposedQty;

      if (newDisposedTotal > line.receivedQuantity) {
        throw new ConservationOfQuantityViolationError({
          lineItemId: line.id,
          sku: line.sku,
          receivedQuantity: line.receivedQuantity,
          alreadyDisposedQuantity: priorApprovedTotal,
          requestedQuantity: proposedQty,
          excessQuantity: newDisposedTotal - line.receivedQuantity,
        });
      }
    }

    // Find receiving location for source quarantine stock movements
    const [receivingSession] = await tx
      .select()
      .from(physicalReceivingSessions)
      .where(eq(physicalReceivingSessions.rmaId, rma.id))
      .orderBy(sql`${physicalReceivingSessions.createdAt} DESC`)
      .limit(1);

    const defaultQuarantineLocationId = receivingSession?.receivingLocationId;

    // --------------------------------------------------------------------------
    // E. ATOMIC INVENTORY MOVEMENTS EXECUTION (F15, F28, F32)
    // --------------------------------------------------------------------------
    const executedMovements: InventoryMovementRecord[] = [];

    if (executeMovements) {
      for (const item of items) {
        if (item.isExecuted) continue;

        const line = lineMap.get(item.rmaLineItemId)!;
        const channel = item.dispositionChannel as DispositionChannel;
        const config = DISPOSITION_CHANNEL_CONFIG[channel];
        await validateTargetLocation(tx, channel, item.targetLocationId);
        await validateOperationalDestination(tx, channel, item, approver);

        // Determine source location (quarantine dock location)
        let sourceLocId = defaultQuarantineLocationId;
        if (item.serializedUnitId) {
          const [serUnit] = await tx
            .select()
            .from(serializedUnits)
            .where(eq(serializedUnits.id, item.serializedUnitId));
          if (serUnit && serUnit.currentLocationId) {
            sourceLocId = serUnit.currentLocationId;
          }
        }

        if (!sourceLocId) {
          throw new DispositionError(
            `Couldn't find the work area for ${line.sku}. Make sure the item has been checked in.`,
            422,
            "MISSING_SOURCE_LOCATION"
          );
        }

        // Execute Authoritative Ledger Movement
        const movement = await executeInventoryMovement(
          {
            sku: line.sku,
            quantity: item.quantity,
            sourceLocationId: sourceLocId,
            sourceState: "QUARANTINE",
            destinationLocationId: item.targetLocationId,
            destinationState: config.targetState, // e.g. RESERVED_FOR_LISTING, AVAILABLE, etc.
            movementType: config.movementType,
            sourceReferenceType: "DISPOSITION",
            sourceReferenceId: approval.id,
            actorId: approver.userId,
            approvalReference: approval.id,
            reason: `Disposition [${channel}] execution for RMA ${rma.rmaNumber} line #${line.lineNumber}`,
            idempotencyKey: `DISP-APPR-${approval.id}-ITEM-${item.id}`,
            serializedUnitIds: item.serializedUnitId ? [item.serializedUnitId] : undefined,
          },
          tx
        );

        executedMovements.push(movement);

        // Update item execution state
        await tx
          .update(dispositionItems)
          .set({
            isExecuted: true,
            executedBy: approver.userId,
            executedAt: new Date(),
            inventoryMovementId: movement.id,
            scrapAuthorizedBy: channel === "SCRAP" ? approver.userId : item.scrapAuthorizedBy,
            updatedAt: new Date(),
          })
          .where(eq(dispositionItems.id, item.id));

        // Increment line item channel cumulative quantities
        const updatePayload: Record<string, any> = { updatedAt: new Date() };
        switch (channel) {
          case "RESTOCK":
            updatePayload.restockedQuantity = sql`${rmaLineItems.restockedQuantity} + ${item.quantity}`;
            break;
          case "RELIST":
            updatePayload.relistedQuantity = sql`${rmaLineItems.relistedQuantity} + ${item.quantity}`;
            break;
          case "RETURN_TO_VENDOR":
            updatePayload.returnedQuantity = sql`${rmaLineItems.returnedQuantity} + ${item.quantity}`;
            break;
          case "REPAIR":
            updatePayload.repairedQuantity = sql`${rmaLineItems.repairedQuantity} + ${item.quantity}`;
            break;
          case "SCRAP":
            updatePayload.scrappedQuantity = sql`${rmaLineItems.scrappedQuantity} + ${item.quantity}`;
            break;
          case "HOLD":
            updatePayload.holdQuantity = sql`${rmaLineItems.holdQuantity} + ${item.quantity}`;
            break;
        }

        await tx
          .update(rmaLineItems)
          .set(updatePayload)
          .where(eq(rmaLineItems.id, line.id));
      }
    }

    // --------------------------------------------------------------------------
    // F. UPDATE APPROVAL STATUS & RMA LIFECYCLE (F20)
    // --------------------------------------------------------------------------
    let approvalTimestamp = approval.approvedAt ?? new Date();
    if (approval.status === "PENDING") {
      assertDispositionApprovalTransition(approval.id, "PENDING", "APPROVED");
      approvalTimestamp = new Date();
      await tx
        .update(dispositionApprovals)
        .set({
          status: "APPROVED",
          approvedBy: approver.userId,
          approvedAt: approvalTimestamp,
          updatedAt: approvalTimestamp,
        })
        .where(eq(dispositionApprovals.id, approval.id));
    }

    // Transition RMA to APPROVED_FOR_PROCESSING
    if (rma.status === "AWAITING_DISPOSITION_APPROVAL" || rma.status === "INSPECTION_IN_PROGRESS") {
      await transitionRmaStatus(
        tx,
        rma.id,
        "APPROVED_FOR_PROCESSING",
        approver.userId,
        `Split disposition approved by ${approver.role} (${approver.userId})`,
        undefined
      );
    }

    // Transition RMA to PROCESSING if movements were executed
    if (executeMovements && executedMovements.length > 0 && rma.status !== "PROCESSING") {
      await transitionRmaStatus(
        tx,
        rma.id,
        "PROCESSING",
        approver.userId,
        "Inventory ledger stock movements executed for split disposition",
        undefined
      );
    }

    // --------------------------------------------------------------------------
    // G. AUDIT TRAIL LOGGING (F11)
    // --------------------------------------------------------------------------
    await recordAuditLog(
      {
        actorId: approver.userId,
        actorEmail: approver.email,
        actorRole: approver.role,
        action: "DISPOSITION_APPROVED",
        entityType: "DISPOSITION_APPROVAL",
        entityId: approval.id,
        newValues: {
          rmaId: rma.id,
          rmaNumber: rma.rmaNumber,
          approvedBy: approval.approvedBy ?? approver.userId,
          status: "APPROVED",
          executedMovementsCount: executedMovements.length,
          hasScrap,
          totalScrapQty,
        },
        metadata: overriddenSoDRules.size > 0
          ? { rmaId: rma.id, rmaNumber: rma.rmaNumber, adminSoDOverrides: [...overriddenSoDRules] }
          : undefined,
      },
      tx
    );

    await publishWorkflowNotification({
      category: "APPROVALS",
      type: "DISPOSITION_APPROVED",
      title: "Next steps approved",
      message: `${rma.rmaNumber} was approved. The approved item actions are now recorded in inventory.`,
      linkUrl: `/rma/${rma.id}`,
      userIds: [rma.createdBy],
      excludeUserId: approver.userId,
    }, tx);

    // --------------------------------------------------------------------------
    // H. COMPOSE SUMMARY RESULT
    // --------------------------------------------------------------------------
    const reloadedLines = await tx
      .select()
      .from(rmaLineItems)
      .where(eq(rmaLineItems.rmaId, rma.id));

    const lineItemSummaries = reloadedLines.map((l) => {
      const disposedTotal =
        l.restockedQuantity +
        l.relistedQuantity +
        l.returnedQuantity +
        l.repairedQuantity +
        l.scrappedQuantity +
        l.holdQuantity;

      return {
        lineItemId: l.id,
        sku: l.sku,
        receivedQuantity: l.receivedQuantity,
        disposedQuantityTotal: disposedTotal,
        remainingEligibleQuantity: Math.max(0, l.receivedQuantity - disposedTotal),
        channelBreakdown: {
          restocked: l.restockedQuantity,
          relisted: l.relistedQuantity,
          returned: l.returnedQuantity,
          repaired: l.repairedQuantity,
          scrapped: l.scrappedQuantity,
          hold: l.holdQuantity,
        },
      };
    });

    return {
      dispositionApprovalId: approval.id,
      rmaId: rma.id,
      rmaNumber: rma.rmaNumber,
      status: "APPROVED",
      approvedBy: approval.approvedBy ?? approver.userId,
      approvedAt: approvalTimestamp,
      executedMovements,
      lineItemSummaries,
    };
  };

  return externalTx ? runner(externalTx) : db.transaction(runner);
}

/**
 * CONVENIENCE ATOMIC COMPOSITE: Create and Approve Split Disposition in a single transaction
 *
 * Used when an authorized manager directly performs triage and split approval.
 * Enforces identical Separation of Duties and Conservation of Quantity constraints.
 */
export async function createAndApproveDisposition(params: {
  rmaId: string;
  requester: UserSessionContext;
  approver: UserSessionContext;
  items: DispositionItemInput[];
  notes?: string;
}): Promise<DispositionApprovalResult> {
  return db.transaction(async (tx) => {
    const proposal = await createDispositionProposal(
      {
        rmaId: params.rmaId,
        requester: params.requester,
        items: params.items,
        notes: params.notes,
      },
      tx
    );

    return approveDisposition(
      {
        dispositionApprovalId: proposal.dispositionApprovalId,
        approver: params.approver,
        executeMovements: true,
      },
      tx
    );
  });
}
