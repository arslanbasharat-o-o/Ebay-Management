/**
 * Split disposition approval and inventory movement.
 *
 * eBay staff finalize a processing decision (relist, supplier return, or dispose). The
 * decision and stock movement are saved in one transaction.
 */

import { eq, and, asc, gt, inArray, isNotNull, sql } from "drizzle-orm";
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
  inventoryProducts,
  inventoryListings,
  outboundShipments,
  outboundShipmentItems,
  supplierRefunds,
} from "@/lib/db/schema";
import { getNextShipmentNumber } from "@/lib/db/sequences";
import { getDefaultLocationId, type DefaultLocationType } from "@/lib/warehouse/default-location";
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
  hasFullAccessRole,
  hasPermission,
  hasRole,
  ForbiddenError,
  type UserSessionContext,
} from "@/lib/rbac/permissions";
import { PERMISSIONS, ROLES, type Role } from "@/lib/rbac/roles";
import { transitionRmaStatus } from "@/lib/rma/lifecycle";
import { summarizeRmaDecision } from "@/lib/rma/decision-summary";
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
    description: "Return the listed item to available warehouse stock",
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

const DEFAULT_LOCATION_BY_CHANNEL: Record<DispositionChannel, DefaultLocationType> = {
  RESTOCK: "AVAILABLE_STOCK",
  RELIST: "AVAILABLE_STOCK",
  RETURN_TO_VENDOR: "VENDOR_RETURNS",
  REPAIR: "REPAIR",
  SCRAP: "SCRAP",
  HOLD: "HOLD",
};

/**
 * Input definition for a single channel allocation in a split disposition
 */
export interface DispositionItemInput {
  rmaLineItemId: string;
  channel: DispositionChannel | "VENDOR_RETURN"; // Accept VENDOR_RETURN as alias for RETURN_TO_VENDOR
  quantity: number;
  targetLocationId?: string;
  sourceLocationId?: string; // Optional: overrides default quarantine intake location
  conditionGrade?: CosmeticGrade;
  serializedUnitIds?: string[]; // Mandatory for serialized items
  // Channel-specific metadata
  relistEbayAccountId?: string; // Required for RELIST
  relistNewItemId?: string;     // Optional new eBay Item ID
  relistPriceCents?: number | null; // Optional listing price in cents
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
  finalDecision?: boolean;
}

export interface ApproveDispositionParams {
  dispositionApprovalId: string;
  approver: UserSessionContext;
  rejectionReason?: string;
  executeMovements?: boolean; // Defaults to true
  finalDecision?: boolean;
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
      message || "Fill in the processing details.",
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
      status === "REQUIRE_NEW_CHECKIN_IMAGES"
        ? "New check-in images were requested. Wait for the updated photos before deciding."
        : "You can't choose processing decisions for this return right now.",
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
  actionDescription = "choose processing decisions"
): void {
  if (hasPermission(actor, PERMISSIONS.RMA_VIEW_ALL_ACCOUNTS)) return;

  if (!actor.assignedAccountIds?.includes(ebayAccountId)) {
    throw new ForbiddenError(
      `You don't have access to this eBay account, so you can't ${actionDescription}.`
    );
  }
}

/**
 * Quarantine stock for a line sits in the dock where that line was checked in.
 * Falls back to the RMA's latest dock for legacy rows with no receipt record.
 */
async function resolveQuarantineSourceLocation(
  tx: DrizzleTransaction,
  rmaId: string,
  rmaLineItemId: string
): Promise<string | undefined> {
  const [received] = await tx
    .select({ locationId: physicalReceivingSessions.receivingLocationId })
    .from(physicalReceivingItems)
    .innerJoin(
      physicalReceivingSessions,
      eq(physicalReceivingItems.receivingSessionId, physicalReceivingSessions.id)
    )
    .where(
      and(
        eq(physicalReceivingSessions.rmaId, rmaId),
        eq(physicalReceivingItems.rmaLineItemId, rmaLineItemId),
        gt(physicalReceivingItems.quantityReceived, 0)
      )
    )
    .orderBy(sql`${physicalReceivingSessions.createdAt} DESC`)
    .limit(1);
  if (received?.locationId) return received.locationId;

  const [session] = await tx
    .select({ locationId: physicalReceivingSessions.receivingLocationId })
    .from(physicalReceivingSessions)
    .where(eq(physicalReceivingSessions.rmaId, rmaId))
    .orderBy(sql`${physicalReceivingSessions.createdAt} DESC`)
    .limit(1);
  return session?.locationId;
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

    if (actor && hasPermission(actor, PERMISSIONS.EBAY_ACCOUNT_VIEW)) {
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
      if (!item.relistNewItemId || !item.relistNewItemId.trim()) {
        throw new MissingChannelMetadataError("RELIST", "relistNewItemId", "Enter the new eBay item number.");
      }
      break;

    case "RETURN_TO_VENDOR":
      if (!item.vendorId || !item.vendorId.trim()) {
        throw new MissingChannelMetadataError("RETURN_TO_VENDOR", "vendorId", "Choose a supplier for these items.");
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
  targetLocationId?: string
): Promise<string> {
  const locations = await tx
    .select({
      id: warehouseLocations.id,
      code: warehouseLocations.code,
      zone: warehouseLocations.zone,
      locationType: warehouseLocations.locationType,
      isActive: warehouseLocations.isActive,
    })
    .from(warehouseLocations)
    .where(eq(warehouseLocations.isActive, true))
    .orderBy(asc(warehouseLocations.code));

  const config = DISPOSITION_CHANNEL_CONFIG[channel];
  const isInAllowedZone = (location: (typeof locations)[number]) =>
    config.allowedZones.includes(location.zone) || config.allowedZones.includes(location.locationType);
  const location = targetLocationId
    ? locations.find((candidate) => candidate.id === targetLocationId)
    : locations.find(isInAllowedZone);
  const isAllowed = Boolean(
    location?.isActive && isInAllowedZone(location)
  );

  if (!isAllowed) {
    if (targetLocationId) {
      throw new DispositionError(
        location
          ? "This work area can't be used for these items. Choose another area."
          : "Couldn't find that work area. Choose another area.",
        422,
        "INVALID_DISPOSITION_LOCATION"
      );
    }
    // No area of the required kind exists yet; create the standard one.
    return getDefaultLocationId(DEFAULT_LOCATION_BY_CHANNEL[channel]);
  }

  return location!.id;
}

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
 * Creates a disposition proposal, or a final decision when finalDecision is true.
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
    const { rmaId, requester, items, notes, finalDecision = false } = params;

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

    assertRmaAccountAccess(requester, rma.ebayAccountId, "choose processing decisions");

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
    const resolvedTargetLocations = new Map<DispositionItemInput, string>();
    for (const item of items) {
      // Validate quantity
      if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
        throw new InvalidDispositionQuantityError(
          `Enter a whole-number quantity greater than 0.`
        );
      }

      const channel = normalizeChannel(item.channel);
      if (channel !== "RELIST" && channel !== "RETURN_TO_VENDOR" && channel !== "SCRAP") {
        throw new InvalidDispositionChannelError(item.channel);
      }
      resolvedTargetLocations.set(item, await validateTargetLocation(tx, channel, item.targetLocationId));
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

    // 4. Validate Serialized Units
    // Any unit claim is checked against this line, serialized or not: a
    // non-serialized line must not be able to move another return's units.
    const claimedUnitIds = new Set<string>();
    for (const item of items) {
      const line = lineMap.get(item.rmaLineItemId)!;
      const unitIds = item.serializedUnitIds ?? [];

      if (line.isSerialized || unitIds.length > 0) {
        if (unitIds.length !== item.quantity) {
          throw new SerializedDispositionMismatchError(
            `Choose one serial number for each of the ${item.quantity} ${line.sku} items.`
          );
        }
        if (new Set(unitIds).size !== unitIds.length) {
          throw new SerializedDispositionMismatchError(
            `Each ${line.sku} item can only be chosen once.`
          );
        }

        // Verify serialized units exist, belong to this line item, and are in QUARANTINE
        const units = await tx
          .select()
          .from(serializedUnits)
          .where(
            and(
              eq(serializedUnits.rmaLineItemId, line.id),
              inArray(serializedUnits.id, unitIds)
            )
          );

        if (units.length !== unitIds.length) {
          throw new SerializedDispositionMismatchError(
            `Couldn't find one or more ${line.sku} items. Reload the page and try again.`
          );
        }

        for (const u of units) {
          if (u.currentState !== "QUARANTINE") {
            throw new SerializedDispositionMismatchError(
              "This item isn't ready for processing yet."
            );
          }
          if (claimedUnitIds.has(u.id)) {
            throw new SerializedDispositionMismatchError(
              `Each ${line.sku} item can only be chosen once.`
            );
          }
          claimedUnitIds.add(u.id);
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
            targetLocationId: resolvedTargetLocations.get(item)!,
            conditionGrade: item.conditionGrade ?? null,
            relistEbayAccountId: item.relistEbayAccountId ?? null,
            relistNewItemId: item.relistNewItemId ?? null,
            relistPriceCents: item.relistPriceCents ?? null,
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
          targetLocationId: resolvedTargetLocations.get(item)!,
          conditionGrade: item.conditionGrade ?? null,
          relistEbayAccountId: item.relistEbayAccountId ?? null,
          relistNewItemId: item.relistNewItemId ?? null,
          relistPriceCents: item.relistPriceCents ?? null,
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

    // Leave a review-stage status only for legacy proposals awaiting a separate reviewer.
    if (!finalDecision && canTransitionRmaStatus(rma.status, "AWAITING_DISPOSITION_APPROVAL")) {
      await transitionRmaStatus({
        rmaId: rma.id,
        toStatus: "AWAITING_DISPOSITION_APPROVAL",
        actorId: requester.userId,
        reason: "Item decisions submitted for review",
        actorUser: requester,
      }, tx);
    }

    if (!finalDecision) {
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
        title: "Processing decision submitted for review",
        message: `${rma.rmaNumber} has ${items.length} item decision(s) waiting for review.`,
        linkUrl: `/disposition/${rma.id}`,
        roles: [ROLES.ADMIN, ROLES.EBAY_STAFF],
        excludeUserId: requester.userId,
        actorName: requester.name,
      }, tx);
    }

    return {
      dispositionApprovalId: approval.id,
      rmaId: rma.id,
      itemCount: items.length,
    };
  };

  return externalTx ? runner(externalTx) : db.transaction(runner);
}

async function ensureSupplierReturnDrafts(params: {
  tx: DrizzleTransaction;
  rma: typeof rmaRecords.$inferSelect;
  approvalId: string;
  items: Array<typeof dispositionItems.$inferSelect>;
  lineMap: Map<string, typeof rmaLineItems.$inferSelect>;
  actor: UserSessionContext;
}): Promise<string[]> {
  const byVendor = new Map<string, Array<typeof dispositionItems.$inferSelect>>();
  for (const item of params.items) {
    if (item.dispositionChannel !== "RETURN_TO_VENDOR" || !item.vendorId) continue;
    byVendor.set(item.vendorId, [...(byVendor.get(item.vendorId) ?? []), item]);
  }

  const createdShipmentIds: string[] = [];
  for (const [vendorId, vendorItems] of byVendor) {
    const idempotencyKey = `RTV_DISP:${params.approvalId}:${vendorId}`;
    const existing = await params.tx.query.outboundShipments.findFirst({
      where: eq(outboundShipments.idempotencyKey, idempotencyKey),
      columns: { id: true },
    });
    if (existing) continue;

    const [vendor] = await params.tx
      .select()
      .from(externalVendors)
      .where(eq(externalVendors.id, vendorId))
      .limit(1);
    if (!vendor) {
      throw new DispositionError("Couldn't find the selected supplier. Reload and try again.", 422, "VENDOR_NOT_FOUND");
    }

    const [shipment] = await params.tx
      .insert(outboundShipments)
      .values({
        shipmentNumber: await getNextShipmentNumber(params.tx),
        ebayAccountId: params.rma.ebayAccountId,
        purpose: "SUPPLIER_RETURN",
        vendorId: vendor.id,
        rmaId: params.rma.id,
        dispositionApprovalId: params.approvalId,
        customerName: vendor.vendorName,
        shippingAddress: {
          name: vendor.contactPerson,
          street1: vendor.address,
          phone: vendor.contactPhone,
          email: vendor.contactEmail,
        },
        status: "DRAFT",
        packageCount: 1,
        notes: "Waiting for the supplier-provided return label.",
        idempotencyKey,
        createdBy: params.actor.userId,
      })
      .returning();
    if (!shipment) {
      throw new DispositionError("Couldn't draft the supplier return shipment. Try again.", 500, "SUPPLIER_SHIPMENT_CREATION_FAILED");
    }

    for (const dispositionItem of vendorItems) {
      const line = params.lineMap.get(dispositionItem.rmaLineItemId);
      if (!line) {
        throw new DispositionError("Couldn't find an item for the supplier return. Reload and try again.", 404, "LINE_ITEM_NOT_FOUND");
      }
      await params.tx.insert(outboundShipmentItems).values({
        shipmentId: shipment.id,
        sourceDispositionItemId: dispositionItem.id,
        sku: line.sku,
        requestedQuantity: dispositionItem.quantity,
        isSerialized: Boolean(dispositionItem.serializedUnitId || line.isSerialized),
      });
    }

    createdShipmentIds.push(shipment.id);

    // Track RTV return in Supplier Refunds
    const firstDispItem = vendorItems[0];
    const firstLine = firstDispItem ? params.lineMap.get(firstDispItem.rmaLineItemId) : undefined;
    const totalExpectedCents = vendorItems.reduce((sum, di) => {
      const l = params.lineMap.get(di.rmaLineItemId);
      return sum + ((l?.itemPriceCents ?? 0) * di.quantity);
    }, 0);
    const totalQuantity = vendorItems.reduce((sum, di) => sum + di.quantity, 0);

    await params.tx.insert(supplierRefunds).values({
      rmaId: params.rma.id,
      dispositionItemId: firstDispItem?.id ?? null,
      ebayAccountId: params.rma.ebayAccountId,
      orderId: params.rma.orderId,
      vendorId: vendor.id,
      vendorName: vendor.vendorName,
      vendorRmaNumber: firstDispItem?.vendorRmaNumber ?? null,
      trackingNumber: firstDispItem?.vendorTrackingNumber ?? null,
      status: "PENDING",
      expectedRefundCents: totalExpectedCents,
      itemTitle: firstLine ? firstLine.title : "RTV auto part",
      sku: firstLine?.sku ?? null,
      quantity: totalQuantity,
      notes: "Created from warehouse inspection RTV disposition.",
      createdBy: params.actor.userId,
    });

    await publishWorkflowNotification({
      category: "SHIPPING",
      type: "SUPPLIER_RETURN_DRAFTED",
      title: "Supplier return shipment drafted",
      message: `${shipment.shipmentNumber} is ready for the supplier's label.`,
      linkUrl: `/shipping/${shipment.id}`,
      userIds: [...new Set([params.rma.createdBy, params.actor.userId])],
      excludeUserId: params.actor.userId,
      actorName: params.actor.name,
    }, params.tx);
  }

  return createdShipmentIds;
}

/**
 * Finalizes and executes a split disposition. Legacy proposals still require
 * a separate reviewer; new eBay decisions are finalized in one transaction.
 */
export async function approveDisposition(
  params: ApproveDispositionParams,
  externalTx?: DrizzleTransaction
): Promise<DispositionApprovalResult> {
  const runner = async (tx: DrizzleTransaction): Promise<DispositionApprovalResult> => {
    const { dispositionApprovalId, approver, rejectionReason, executeMovements = true, finalDecision = false } = params;
    assertPermission(approver, PERMISSIONS.DISPOSITION_APPROVE);
    const isDirectEbayDecision = finalDecision && hasRole(approver, ROLES.EBAY_STAFF);
    if (finalDecision && !isDirectEbayDecision && !hasFullAccessRole(approver)) {
      throw new ForbiddenError("Only eBay staff can finalize processing decisions.");
    }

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

    assertRmaAccountAccess(approver, rma.ebayAccountId, "approve processing decisions");

    if (
      rma.status === "REQUIRE_NEW_CHECKIN_IMAGES" ||
      (approval.status === "PENDING" && !DISPOSITION_ELIGIBLE_RMA_STATUSES.includes(rma.status))
    ) {
      throw new InvalidRmaStateForDispositionError(rma.status, rma.rmaNumber);
    }

    // Separation of duties: an inspector cannot approve their own work.
    const inspectionList = await tx
      .select({ inspectorId: inspectionSessions.inspectorId })
      .from(inspectionSessions)
      .innerJoin(rmaLineItems, eq(inspectionSessions.rmaLineItemId, rmaLineItems.id))
      .where(eq(rmaLineItems.rmaId, rma.id));

    // Admin may self-approve after inspection or proposal. This exception is
    // limited to SoD-01/02; permission, account scope, readiness, and scrap
    // authorization checks continue to apply.
    const isAdminApproval = hasFullAccessRole(approver) && !rejectionReason?.trim();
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

    // Non-admins cannot approve a proposal they submitted.
    const isSelfProposed = Boolean(
      approval.requestedBy &&
      approval.requestedBy.trim().toLowerCase() === approverId
    );
    if (isSelfProposed && isAdminApproval) {
      overriddenSoDRules.add("SOD-02");
    } else if (isSelfProposed && !isDirectEbayDecision) {
      throw new SoDViolationError(
        `You can't approve choices you submitted. Ask another eBay staff member to review return ${rma.rmaNumber}.`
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
        if (executeMovements) {
          await ensureSupplierReturnDrafts({
            tx,
            rma,
            approvalId: approval.id,
            items,
            lineMap: new Map(lines.map((line) => [line.id, line])),
            actor: approver,
          });
        }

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
        title: "Processing decision rejected",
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

    // Scrap still requires the explicit scrap approval capability.
    assertScrapApprovalAuthorized({
      approver,
      hasScrapDisposition: hasScrap,
      scrapQuantity: totalScrapQty,
    });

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
    const executedMovements: InventoryMovementRecord[] = [];
    const itemIdMarkingReminders = new Map<string, {
      sku: string;
      ebayItemId: string;
      quantity: number;
      locationId: string;
      locationType: string;
      locationName: string;
    }>();

    if (executeMovements) {
      for (const item of items) {
        if (item.isExecuted) continue;

        const line = lineMap.get(item.rmaLineItemId)!;
        const channel = item.dispositionChannel as DispositionChannel;
        const config = DISPOSITION_CHANNEL_CONFIG[channel];
        await validateTargetLocation(tx, channel, item.targetLocationId);
        await validateOperationalDestination(tx, channel, item, approver);

        // Determine source location (the dock that received this line)
        let sourceLocId: string | undefined;
        if (item.serializedUnitId) {
          const [serUnit] = await tx
            .select()
            .from(serializedUnits)
            .where(eq(serializedUnits.id, item.serializedUnitId));
          sourceLocId = serUnit?.currentLocationId ?? undefined;
        }
        sourceLocId ??= await resolveQuarantineSourceLocation(tx, rma.id, line.id);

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
            actorEmail: approver.email,
            actorRole: approver.role,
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

        // Connect eligible custom items to the product catalog so restocked or
        // relisted stock is visible in inventory. Only RESTOCK and RELIST add
        // sellable/relistable stock; other channels stay ledger-only.
        if (channel === "RESTOCK" || channel === "RELIST") {
          let productId = line.inventoryProductId ?? null;
          if (!productId) {
            const [existingProduct] = await tx
              .select({ id: inventoryProducts.id })
              .from(inventoryProducts)
              .where(eq(inventoryProducts.sku, line.sku))
              .limit(1);
            productId = existingProduct?.id ?? null;
          }
          if (!productId) {
            const [created] = await tx
              .insert(inventoryProducts)
              .values({
                sku: line.sku,
                name: line.title,
                createdBy: approver.userId,
                createdAt: new Date(),
                updatedAt: new Date(),
              })
              .onConflictDoNothing({ target: inventoryProducts.sku })
              .returning({ id: inventoryProducts.id });
            productId = created?.id ?? null;
            if (!productId) {
              const [raced] = await tx
                .select({ id: inventoryProducts.id })
                .from(inventoryProducts)
                .where(eq(inventoryProducts.sku, line.sku))
                .limit(1);
              productId = raced?.id ?? null;
            }
          }

          if (productId) {
            if (line.inventoryProductId !== productId) {
              await tx
                .update(rmaLineItems)
                .set({ inventoryProductId: productId, updatedAt: new Date() })
                .where(eq(rmaLineItems.id, line.id));
            }

            if (channel === "RELIST" && item.relistEbayAccountId) {
              const priceCents = item.relistPriceCents ?? null;
              const [markingLocation] = movement.destinationLocationId
                ? await tx.select({
                    id: warehouseLocations.id,
                    locationType: warehouseLocations.locationType,
                    name: warehouseLocations.name,
                  }).from(warehouseLocations).where(eq(warehouseLocations.id, movement.destinationLocationId)).limit(1)
                : [];
              await tx
                .insert(inventoryListings)
                .values({
                  inventoryProductId: productId,
                  ebayAccountId: item.relistEbayAccountId,
                  ebayItemId: item.relistNewItemId ?? null,
                  listedPriceCents: priceCents,
                  isActive: true,
                  itemIdMarkingPending: true,
                  createdBy: approver.userId,
                  createdAt: new Date(),
                  updatedAt: new Date(),
                })
                .onConflictDoUpdate({
                  target: [inventoryListings.inventoryProductId, inventoryListings.ebayAccountId],
                  set: {
                    ...(item.relistNewItemId ? { ebayItemId: item.relistNewItemId } : {}),
                    ...(priceCents != null ? { listedPriceCents: priceCents } : {}),
                    itemIdMarkingPending: true,
                    itemIdMarkedAt: null,
                    itemIdMarkedBy: null,
                    isActive: true,
                    updatedAt: new Date(),
                  },
                });

              if (item.relistNewItemId?.trim() && markingLocation) {
                const reminderKey = `${line.sku}:${item.relistNewItemId.trim()}:${markingLocation.id}`;
                const reminder = itemIdMarkingReminders.get(reminderKey);
                if (reminder) {
                  reminder.quantity += item.quantity;
                } else {
                  itemIdMarkingReminders.set(reminderKey, {
                    sku: line.sku,
                    ebayItemId: item.relistNewItemId.trim(),
                    quantity: item.quantity,
                    locationId: markingLocation.id,
                    locationType: markingLocation.locationType,
                    locationName: markingLocation.name,
                  });
                }
              }

              if (priceCents != null) {
                await tx
                  .update(inventoryProducts)
                  .set({ ebayPriceCents: priceCents, updatedAt: new Date() })
                  .where(eq(inventoryProducts.id, productId));
              }
            }
          }
        }
      }
    }

    if (executeMovements) {
      await ensureSupplierReturnDrafts({
        tx,
        rma,
        approvalId: approval.id,
        items,
        lineMap,
        actor: approver,
      });
    }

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

    const reloadedLines = await tx
      .select()
      .from(rmaLineItems)
      .where(eq(rmaLineItems.rmaId, rma.id));
    const allReceivedItemsDisposed = reloadedLines.length > 0 && reloadedLines.every((line) =>
      line.restockedQuantity + line.relistedQuantity + line.returnedQuantity +
      line.repairedQuantity + line.scrappedQuantity + line.holdQuantity >= line.receivedQuantity
    );
    const returnCompleted = executeMovements && allReceivedItemsDisposed;

    if (finalDecision && !returnCompleted) {
      throw new DispositionError("Choose a processing option for every checked-in item before finalizing this return.", 422, "INCOMPLETE_FINAL_DECISION");
    }

    if (returnCompleted && canTransitionRmaStatus(rma.status, "COMPLETED")) {
      await transitionRmaStatus({
        rmaId: rma.id,
        toStatus: "COMPLETED",
        actorId: approver.userId,
        reason: finalDecision
          ? "Final eBay decision approved; all received items were processed and the return was completed."
          : "Approved item decisions were executed; all received items were processed and the return was completed.",
        actorUser: approver,
      }, tx);
    } else {
      if (rma.status === "AWAITING_DISPOSITION_APPROVAL" || rma.status === "INSPECTION_IN_PROGRESS") {
        await transitionRmaStatus({
          rmaId: rma.id,
          toStatus: "APPROVED_FOR_PROCESSING",
          actorId: approver.userId,
          reason: `Split disposition approved by ${approver.role} (${approver.userId})`,
          actorUser: approver,
        }, tx);
      }

      if (executeMovements && executedMovements.length > 0 && rma.status !== "PROCESSING") {
        await transitionRmaStatus({
          rmaId: rma.id,
          toStatus: "PROCESSING",
          actorId: approver.userId,
          reason: "Inventory ledger stock movements executed for split disposition",
          actorUser: approver,
        }, tx);
      }
    }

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
          finalDecision,
          executedMovementsCount: executedMovements.length,
          returnStatus: returnCompleted ? "COMPLETED" : "PROCESSING",
          itemDecisions: items.map((item) => ({
            sku: lineMap.get(item.rmaLineItemId)?.sku,
            channel: item.dispositionChannel,
            quantity: item.quantity,
            conditionGrade: item.conditionGrade,
            targetLocationId: item.targetLocationId,
            relistEbayAccountId: item.relistEbayAccountId,
            relistNewItemId: item.relistNewItemId,
            serializedUnitId: item.serializedUnitId,
            vendorId: item.vendorId,
            vendorRmaNumber: item.vendorRmaNumber,
            repairWorkOrderId: item.repairWorkOrderId,
            repairTechnicianId: item.repairTechnicianId,
            scrapReason: item.scrapReason,
            holdReason: item.holdReason,
          })),
          inventoryMovementIds: executedMovements.map((movement) => movement.id),
          hasScrap,
          totalScrapQty,
        },
        metadata: overriddenSoDRules.size > 0
          ? { rmaId: rma.id, rmaNumber: rma.rmaNumber, adminSoDOverrides: [...overriddenSoDRules] }
          : undefined,
      },
      tx
    );

    const decisionSummary = summarizeRmaDecision({
      status: returnCompleted ? "COMPLETED" : "PROCESSING",
      intakePath: rma.intakePath,
      dispositionApprovals: [{
        status: "APPROVED",
        approvedAt: approvalTimestamp,
        items: items.map((item) => ({
          dispositionChannel: item.dispositionChannel,
          quantity: item.quantity,
          relistNewItemId: item.relistNewItemId,
          vendorRmaNumber: item.vendorRmaNumber,
        })),
      }],
    });
    const decisionText = decisionSummary.primaryLabel
      ? `${decisionSummary.primaryLabel}${decisionSummary.secondaryText ? ` (${decisionSummary.secondaryText})` : ""}`
      : null;

    await publishWorkflowNotification({
      category: "APPROVALS",
      type: "DISPOSITION_APPROVED",
      title: returnCompleted ? "Return completed" : "Processing decision approved",
      message: returnCompleted
        ? `${rma.rmaNumber} is complete.${decisionText ? ` Decision: ${decisionText}.` : " Inventory was updated."}`
        : `${rma.rmaNumber} was approved${decisionText ? ` (${decisionText})` : ""}. Inventory was updated.`,
      linkUrl: `/rma/${rma.id}`,
      userIds: [rma.createdBy],
      roles: [ROLES.DEVELOPER, ROLES.ADMIN, ROLES.MANAGER, ROLES.EBAY_STAFF],
      excludeUserId: approver.userId,
      actorName: approver.name,
    }, tx);

    for (const reminder of itemIdMarkingReminders.values()) {
      await publishWorkflowNotification({
        category: "APPROVALS",
        type: "INVENTORY_ITEM_ID_MARKING_REQUIRED",
        title: "Mark the new eBay item ID",
        message: `${rma.rmaNumber}: write eBay item ID ${reminder.ebayItemId} on ${reminder.quantity} ${reminder.sku} item${reminder.quantity === 1 ? "" : "s"} in ${reminder.locationName}, then confirm it in Mark item IDs.`,
        linkUrl: "/inventory/mark-ids",
        excludeUserId: approver.userId,
        excludeActor: true,
        requiredPermissions: [PERMISSIONS.INVENTORY_MARK_ITEM_ID],
        requiredAllPermissions: [PERMISSIONS.INVENTORY_VIEW],
        requiredLocationId: reminder.locationId,
        requiredLocationType: reminder.locationType,
      }, tx);
    }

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
 * Creates and approves a split disposition in one transaction, with the same
 * separation-of-duties and quantity checks.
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
        finalDecision: true,
      },
      tx
    );

    return approveDisposition(
      {
        dispositionApprovalId: proposal.dispositionApprovalId,
        approver: params.approver,
        executeMovements: true,
        finalDecision: true,
      },
      tx
    );
  });
}
