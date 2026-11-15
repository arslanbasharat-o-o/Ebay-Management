/**
 * Product Inspection Session Engine & Workflow Manager
 *
 * Implements F26 & F27 Inspection Station Workflows:
 * - Pre-condition: Inspection starts only after receiving is closed.
 * - Automatic RMA state transition: RECEIVED -> INSPECTION_IN_PROGRESS -> AWAITING_DISPOSITION_APPROVAL.
 * - Product and eBay item ID verification, cosmetic grading, and functional status.
 * - Defect and damage photo attachment tracking in private S3 metadata (category: DEFECT_PHOTO).
 * - Serialized unit cosmetic grade and functional status updates.
 * - Append-only audit logging and status history progression.
 * - Row-level locking on RMA and line items to guarantee concurrency safety.
 * - Downstream SoD guarantee: inspectorId is immutably recorded to prevent self-approving disposition.
 */

import { eq, and, or, sql, inArray, exists, notExists, like, isNotNull } from "drizzle-orm";
import { db, type DrizzleTransaction } from "@/lib/db";
import {
  rmaRecords,
  rmaLineItems,
  inspectionSessions,
  attachments,
  serializedUnits,
  physicalReceivingSessions,
  physicalReceivingItems,
  ebayAccounts,
  users,
  warehouseLocations,
  rmaStatusHistory,
} from "@/lib/db/schema";
import {
  transitionRmaStatus,
} from "@/lib/rma/lifecycle";
import { type RmaStatus } from "@/lib/rma/intake";
import {
  assertPermission,
  hasPermission,
  ForbiddenError,
  type UserSessionContext,
} from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { assertLocationAccess } from "@/lib/rbac/scoping";
import { hasReceivingClosure } from "@/lib/receiving/session";
import { recordAuditLog } from "@/lib/audit/logger";
import { publishWorkflowNotification } from "@/lib/notifications/service";
import { ROLES } from "@/lib/rbac/roles";
import { isInspectionLineItemComplete } from "./states";
import {
  type CosmeticGrade,
  type FunctionalStatus,
  type DispositionChannel,
} from "./types";

// ==============================================================================
// 1. TYPES & INTERFACES
// ==============================================================================

export interface PhotoAttachmentInput {
  fileName: string;
  fileKey: string;
  mimeType: string;
  fileSizeBytes: number;
}

export interface SubmitInspectionParams {
  rmaId: string;
  rmaLineItemId: string;
  actor: UserSessionContext;
  // Product verification
  skuVerified: boolean;
  itemIdVerified: boolean;
  serialVerified: boolean;
  appearanceGrade: CosmeticGrade;
  functionalStatus: FunctionalStatus;
  functionalTestPassed: boolean;
  inspectionDetails: Record<string, unknown>;
  // Recommendation
  recommendedDisposition: DispositionChannel;
  inspectorNotes?: string | null;
  // Photos
  photoAttachments?: PhotoAttachmentInput[];
  // Serialized units to update
  serializedUnitIds?: string[];
  // Workflow control
  autoAdvanceRma?: boolean; // Default true: advance to AWAITING_DISPOSITION_APPROVAL when all items inspected
}

export interface InspectionSubmissionResult {
  session: typeof inspectionSessions.$inferSelect;
  rmaId: string;
  rmaNumber: string;
  rmaStatus: string;
  allLineItemsInspected: boolean;
  totalReceivedItems: number;
  totalInspectedItems: number;
  attachments: Array<typeof attachments.$inferSelect>;
}

export interface InspectionQueueItem {
  rmaId: string;
  rmaNumber: string;
  inspectionLocationId: string | null;
  ebayAccountId: string;
  ebayAccountName: string;
  buyerUsername: string;
  status: RmaStatus;
  priority: string;
  trackingNumber: string | null;
  receivedAt: Date | null;
  receivingNotes: string | null;
  packageCount: number;
  packageCondition: string | null;
  totalLineItems: number;
  totalExpectedQuantity: number;
  totalReceivedQuantity: number;
  inspectedItemsCount: number;
  isFullyInspected: boolean;
}

export interface RmaInspectionDetails {
  rma: typeof rmaRecords.$inferSelect;
  ebayAccount: { id: string; accountName: string; sellerUsername: string };
  lineItems: Array<
    typeof rmaLineItems.$inferSelect & {
      receivedQuantity: number;
      inspectionSession?: typeof inspectionSessions.$inferSelect | null;
      defectPhotos?: Array<typeof attachments.$inferSelect>;
      serializedUnits?: Array<typeof serializedUnits.$inferSelect>;
    }
  >;
  receivingSession?: typeof physicalReceivingSessions.$inferSelect | null;
}

// ==============================================================================
// 2. ERROR CLASSES
// ==============================================================================

export class InspectionEngineError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(message: string, statusCode = 400, code = "INSPECTION_ENGINE_ERROR") {
    super(message);
    this.name = "InspectionEngineError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

export class RmaNotReadyForInspectionError extends InspectionEngineError {
  constructor(status: string, rmaNumber?: string) {
    const ident = rmaNumber ? `return ${rmaNumber}` : "this return";
    super(
      `Item checks can't start for ${ident} until check-in is finished. Ask a team member to finish check-in first.`,
      422,
      "RMA_NOT_RECEIVED_FOR_INSPECTION"
    );
    this.name = "RmaNotReadyForInspectionError";
  }
}

async function prepareRmaForInspection(
  tx: DrizzleTransaction,
  rma: typeof rmaRecords.$inferSelect,
  actor: UserSessionContext,
  notes?: string
): Promise<typeof rmaRecords.$inferSelect> {
  const receivingClosed = await hasReceivingClosure(rma.id, tx);

  if (rma.status === "INSPECTION_IN_PROGRESS") {
    if (!receivingClosed) {
      throw new RmaNotReadyForInspectionError(rma.status, rma.rmaNumber);
    }
    return rma;
  }

  if (rma.status !== "RECEIVED") {
    throw new RmaNotReadyForInspectionError(rma.status, rma.rmaNumber);
  }

  if (!receivingClosed) {
    const lineItems = await tx
      .select({ expectedQuantity: rmaLineItems.expectedQuantity, receivedQuantity: rmaLineItems.receivedQuantity })
      .from(rmaLineItems)
      .where(eq(rmaLineItems.rmaId, rma.id))
      .for("update");
    const totalReceived = lineItems.reduce((total, line) => total + line.receivedQuantity, 0);
    const remainingQuantity = lineItems.reduce(
      (total, line) => total + Math.max(0, line.expectedQuantity - line.receivedQuantity),
      0
    );

    if (totalReceived <= 0 || remainingQuantity > 0) {
      throw new RmaNotReadyForInspectionError(rma.status, rma.rmaNumber);
    }
  }

  return transitionRmaStatus(
    {
      rmaId: rma.id,
      toStatus: "INSPECTION_IN_PROGRESS",
      actorId: actor.userId,
      reason: `Receiving closed: Inspection started by ${actor.email}.`,
      notes: notes ?? undefined,
      metadata: {
        receivingClosed: true,
        remainingQuantity: 0,
        closureReason: "All expected quantities were received.",
        closureMethod: "INSPECTION_STARTED",
      },
      actorUser: actor,
    },
    tx
  );
}

export class UnreceivedLineItemInspectionError extends InspectionEngineError {
  constructor(lineItemId: string, sku: string) {
    super(
      `${sku} hasn't been checked in yet, so it can't be checked.`,
      400,
      "UNRECEIVED_LINE_ITEM_INSPECTION"
    );
    this.name = "UnreceivedLineItemInspectionError";
  }
}

export class InspectionSessionNotFoundError extends InspectionEngineError {
  constructor(identifier: string) {
    super("Couldn't find this item check. Reload the page and try again.", 404, "INSPECTION_NOT_FOUND");
    this.name = "InspectionSessionNotFoundError";
  }
}

function assertRmaAccountAccess(
  actor: UserSessionContext,
  ebayAccountId: string,
  actionDescription = "open item checks"
): void {
  if (hasPermission(actor, PERMISSIONS.RMA_VIEW_ALL_ACCOUNTS)) return;

  if (!actor.assignedAccountIds?.includes(ebayAccountId)) {
    throw new ForbiddenError(`You don't have access to this eBay account, so you can't ${actionDescription}.`);
  }
}

function assertInspectorHasAssignedLocation(actor: UserSessionContext): void {
  // inspection_sessions has no warehouse-location/bay FK. This prevents an
  // unassigned inspector from receiving organization-wide access; assigned
  // inspectors still cannot be narrowed to a specific bay until that relation
  // is modeled, so do not infer it from the receiving dock location.
  if (
    hasPermission(actor, PERMISSIONS.INSPECTION_EXECUTE) &&
    !hasPermission(actor, PERMISSIONS.LOCATION_MANAGE) &&
    (actor.assignedLocationIds?.length ?? 0) === 0
  ) {
    throw new ForbiddenError(
      "Ask an admin to assign you to a work area before you start checking items."
    );
  }
}

// ==============================================================================
// 3. WORKSTATION QUEUE & DETAILS QUERIES
// ==============================================================================

/**
 * Queries fully received RMAs ready to start inspection and RMAs already in the
 * inspection workflow after receiving was closed.
 * Strictly respects user account scoping and role permissions.
 */
export async function getInspectionQueue(
  actor: UserSessionContext,
  options?: {
    ebayAccountId?: string;
    limit?: number;
    offset?: number;
  }
): Promise<{ queue: InspectionQueueItem[]; totalCount: number }> {
  assertPermission(actor, PERMISSIONS.INSPECTION_VIEW);
  assertInspectorHasAssignedLocation(actor);

  const limit = options?.limit ?? 50;
  const offset = options?.offset ?? 0;

  // Open receipts are shown only when all expected quantities are accounted for.
  // Explicitly closed receipts already carry the IN_PROGRESS state.
  const receivingClosed = exists(
    db
      .select({ id: rmaStatusHistory.id })
      .from(rmaStatusHistory)
      .where(
        and(
          eq(rmaStatusHistory.rmaId, rmaRecords.id),
          eq(rmaStatusHistory.oldStatus, "RECEIVED"),
          eq(rmaStatusHistory.newStatus, "INSPECTION_IN_PROGRESS"),
          or(
            sql`${rmaStatusHistory.metadata}->>'receivingClosed' = 'true'`,
            like(rmaStatusHistory.reason, "Receiving closed:%")
          )
        )
      )
  );
  const receivedReadyToStart = and(
    eq(rmaRecords.status, "RECEIVED"),
    exists(
      db
        .select({ id: rmaLineItems.id })
        .from(rmaLineItems)
        .where(
          and(
            eq(rmaLineItems.rmaId, rmaRecords.id),
            sql`${rmaLineItems.receivedQuantity} > 0`
          )
        )
    ),
    notExists(
      db
        .select({ id: rmaLineItems.id })
        .from(rmaLineItems)
        .where(
          and(
            eq(rmaLineItems.rmaId, rmaRecords.id),
            sql`${rmaLineItems.receivedQuantity} < ${rmaLineItems.expectedQuantity}`
          )
        )
    )
  );
  const inspectionInProgress = and(
    eq(rmaRecords.status, "INSPECTION_IN_PROGRESS"),
    receivingClosed
  );

  const assignedAccountIds = actor.assignedAccountIds ?? [];
  const queueConditions = [
    or(receivedReadyToStart, inspectionInProgress),
    options?.ebayAccountId ? eq(rmaRecords.ebayAccountId, options.ebayAccountId) : undefined,
    assignedAccountIds.length > 0
      ? inArray(rmaRecords.ebayAccountId, assignedAccountIds)
      : undefined,
  ];
  const queueWhere = and(...queueConditions);

  // Count and paginate after applying account scope so each page reflects the
  // user's complete authorized queue.
  const [[countResult], rmas] = await Promise.all([
    db
      .select({ count: sql<number>`count(*)` })
      .from(rmaRecords)
      .innerJoin(ebayAccounts, eq(rmaRecords.ebayAccountId, ebayAccounts.id))
      .where(queueWhere),
    db
      .select({
        rma: rmaRecords,
        account: ebayAccounts,
      })
      .from(rmaRecords)
      .innerJoin(ebayAccounts, eq(rmaRecords.ebayAccountId, ebayAccounts.id))
      .where(queueWhere)
      .orderBy(rmaRecords.createdAt)
      .limit(limit)
      .offset(offset),
  ]);

  const queueItems: InspectionQueueItem[] = [];

  for (const { rma, account } of rmas) {
    // Fetch line items
    const lineItems = await db
      .select()
      .from(rmaLineItems)
      .where(eq(rmaLineItems.rmaId, rma.id));

    // Fetch physical receiving session
    const [receivingSession] = await db
      .select()
      .from(physicalReceivingSessions)
      .where(eq(physicalReceivingSessions.rmaId, rma.id))
      .orderBy(sql`${physicalReceivingSessions.createdAt} DESC`)
      .limit(1);

    // Fetch existing inspection sessions for this RMA's line items
    const lineItemIds = lineItems.map((li) => li.id);
    let inspectedLineItemIds: string[] = [];

    if (lineItemIds.length > 0) {
      const sessions = await db
        .select({
          rmaLineItemId: inspectionSessions.rmaLineItemId,
          completedAt: inspectionSessions.completedAt,
        })
        .from(inspectionSessions)
        .where(inArray(inspectionSessions.rmaLineItemId, lineItemIds));
      const sessionsByLineItem = new Map<string, typeof sessions>();
      for (const session of sessions) {
        const lineSessions = sessionsByLineItem.get(session.rmaLineItemId) ?? [];
        lineSessions.push(session);
        sessionsByLineItem.set(session.rmaLineItemId, lineSessions);
      }
      inspectedLineItemIds = Array.from(sessionsByLineItem.entries())
        .filter(([, lineSessions]) => isInspectionLineItemComplete(lineSessions))
        .map(([lineItemId]) => lineItemId);
    }

    const totalExpected = lineItems.reduce((sum, li) => sum + li.expectedQuantity, 0);
    const totalReceived = lineItems.reduce((sum, li) => sum + li.receivedQuantity, 0);
    const receivedLineItems = lineItems.filter((li) => li.receivedQuantity > 0);
    const isFullyInspected =
      receivedLineItems.length > 0 &&
      receivedLineItems.every((li) => inspectedLineItemIds.includes(li.id));

    queueItems.push({
      rmaId: rma.id,
      rmaNumber: rma.rmaNumber,
      inspectionLocationId: rma.inspectionLocationId ?? null,
      ebayAccountId: account.id,
      ebayAccountName: account.accountName,
      buyerUsername: rma.buyerUsername,
      status: rma.status as RmaStatus,
      priority: rma.priority,
      trackingNumber: rma.trackingNumber,
      receivedAt: receivingSession?.createdAt ?? null,
      receivingNotes: receivingSession?.receivingNotes ?? null,
      packageCount: receivingSession?.packageCount ?? 1,
      packageCondition: receivingSession?.packageCondition ?? null,
      totalLineItems: lineItems.length,
      totalExpectedQuantity: totalExpected,
      totalReceivedQuantity: totalReceived,
      inspectedItemsCount: inspectedLineItemIds.length,
      isFullyInspected,
    });
  }

  return {
    queue: queueItems,
    totalCount: Number(countResult?.count ?? 0),
  };
}

/**
 * Fetches complete inspection details for an RMA, including line items,
 * receiving data, existing inspection sessions, and photo attachments.
 */
export async function getRmaInspectionDetails(
  rmaId: string,
  actor: UserSessionContext
): Promise<RmaInspectionDetails> {
  assertPermission(actor, PERMISSIONS.INSPECTION_VIEW);
  assertInspectorHasAssignedLocation(actor);

  const [rma] = await db
    .select()
    .from(rmaRecords)
    .where(eq(rmaRecords.id, rmaId));

  if (!rma) {
    throw new InspectionEngineError("Couldn't find this return. Reload the page and try again.", 404, "RMA_NOT_FOUND");
  }

  assertRmaAccountAccess(actor, rma.ebayAccountId, "view item check details");


  const [account] = await db
    .select()
    .from(ebayAccounts)
    .where(eq(ebayAccounts.id, rma.ebayAccountId));

  if (!account) {
    throw new InspectionEngineError("Couldn't find the eBay account for this return.", 404, "ACCOUNT_NOT_FOUND");
  }

  const lineItems = await db
    .select()
    .from(rmaLineItems)
    .where(eq(rmaLineItems.rmaId, rma.id))
    .orderBy(rmaLineItems.lineNumber);

  const [receivingSession] = await db
    .select()
    .from(physicalReceivingSessions)
    .where(eq(physicalReceivingSessions.rmaId, rma.id))
    .orderBy(sql`${physicalReceivingSessions.createdAt} DESC`)
    .limit(1);

  const enrichedLineItems: RmaInspectionDetails["lineItems"] = [];

  for (const item of lineItems) {
    // Fetch inspection session for line item
    const [session] = await db
      .select()
      .from(inspectionSessions)
      .where(
        and(
          eq(inspectionSessions.rmaLineItemId, item.id),
          isNotNull(inspectionSessions.completedAt)
        )
      )
      .orderBy(sql`${inspectionSessions.createdAt} DESC`)
      .limit(1);

    // Fetch photos if session exists
    let defectPhotos: Array<typeof attachments.$inferSelect> = [];
    if (session) {
      defectPhotos = await db
        .select()
        .from(attachments)
        .where(
          and(
            eq(attachments.entityType, "INSPECTION_SESSION"),
            eq(attachments.entityId, session.id),
            eq(attachments.category, "DEFECT_PHOTO")
          )
        );
    }

    // Fetch serialized units
    const units = await db
      .select()
      .from(serializedUnits)
      .where(eq(serializedUnits.rmaLineItemId, item.id));

    enrichedLineItems.push({
      ...item,
      inspectionSession: session ?? null,
      defectPhotos,
      serializedUnits: units,
    });
  }

  return {
    rma,
    ebayAccount: {
      id: account.id,
      accountName: account.accountName,
      sellerUsername: account.sellerUsername,
    },
    lineItems: enrichedLineItems,
    receivingSession: receivingSession ?? null,
  };
}

// ==============================================================================
// 4. WORKFLOW EXECUTION: START INSPECTION & SUBMIT CHECKLIST
// ==============================================================================

/**
 * Initiates product inspection on an RMA.
 * Pre-condition: RMA must be in 'RECEIVED' state.
 * Transitions RMA from 'RECEIVED' to 'INSPECTION_IN_PROGRESS'.
 */
export async function startInspectionSession(
  rmaId: string,
  actor: UserSessionContext,
  notes?: string
): Promise<typeof rmaRecords.$inferSelect> {
  assertPermission(actor, PERMISSIONS.INSPECTION_EXECUTE);
  assertInspectorHasAssignedLocation(actor);

  return await db.transaction(async (tx) => {
    // 1. Acquire exclusive lock on RMA
    const [rma] = await tx
      .select()
      .from(rmaRecords)
      .where(eq(rmaRecords.id, rmaId))
      .for("update");

    if (!rma) {
      throw new InspectionEngineError("Couldn't find this return. Reload the page and try again.", 404, "RMA_NOT_FOUND");
    }

    assertRmaAccountAccess(actor, rma.ebayAccountId, "start item checks");

    // 2. Pre-condition check: Block if physical receiving is not completed
    if (rma.status !== "RECEIVED" && rma.status !== "INSPECTION_IN_PROGRESS") {
      throw new RmaNotReadyForInspectionError(rma.status, rma.rmaNumber);
    }
    return prepareRmaForInspection(tx, rma, actor, notes);
  });
}

/**
 * Submits a general product inspection for an individual RMA line item.
 *
 * Implements:
 * - Pre-condition validation: blocks inspection if RMA is not in RECEIVED or INSPECTION_IN_PROGRESS
 * - Automatic transition of RMA to INSPECTION_IN_PROGRESS if currently RECEIVED
 * - Line item received quantity verification (receivedQuantity > 0)
 * - Insert into inspection_sessions table with immutable inspectorId
 * - Defect photo attachment logging
 * - Serialized unit appearance & functional grade updates
 * - Automatic transition to AWAITING_DISPOSITION_APPROVAL when all received line items are inspected
 */
export async function submitInspectionChecklist(
  params: SubmitInspectionParams
): Promise<InspectionSubmissionResult> {
  const {
    rmaId,
    rmaLineItemId,
    actor,
    skuVerified,
    itemIdVerified,
    serialVerified,
    appearanceGrade,
    functionalStatus,
    functionalTestPassed,
    inspectionDetails,
    recommendedDisposition,
    inspectorNotes,
    photoAttachments,
    serializedUnitIds,
    autoAdvanceRma = true,
  } = params;

  assertPermission(actor, PERMISSIONS.INSPECTION_EXECUTE);
  assertInspectorHasAssignedLocation(actor);

  return await db.transaction(async (tx) => {
    // 1. Acquire exclusive lock on RMA record
    const [rma] = await tx
      .select()
      .from(rmaRecords)
      .where(eq(rmaRecords.id, rmaId))
      .for("update");

    if (!rma) {
      throw new InspectionEngineError("Couldn't find this return. Reload the page and try again.", 404, "RMA_NOT_FOUND");
    }

    assertRmaAccountAccess(actor, rma.ebayAccountId, "save item check results");

    // 2. Pre-condition check: Block if not physically received
    if (rma.status !== "RECEIVED" && rma.status !== "INSPECTION_IN_PROGRESS") {
      throw new RmaNotReadyForInspectionError(rma.status, rma.rmaNumber);
    }
    // 3. Acquire exclusive lock on Line Item
    const [lineItem] = await tx
      .select()
      .from(rmaLineItems)
      .where(
        and(
          eq(rmaLineItems.id, rmaLineItemId),
          eq(rmaLineItems.rmaId, rma.id)
        )
      )
      .for("update");

    if (!lineItem) {
      throw new InspectionEngineError(
        "Couldn't find this item on the return. Reload the page and try again.",
        404,
        "LINE_ITEM_NOT_FOUND"
      );
    }

    // Verify item was physically received
    if (lineItem.receivedQuantity <= 0) {
      throw new UnreceivedLineItemInspectionError(lineItem.id, lineItem.sku);
    }

    const preparedRma = await prepareRmaForInspection(tx, rma, actor);
    const currentRmaStatus = preparedRma.status as RmaStatus;

    // 4. Insert inspection session record
    const [session] = await tx
      .insert(inspectionSessions)
      .values({
        rmaLineItemId: lineItem.id,
        inspectorId: actor.userId,
        skuVerified,
        itemIdVerified,
        serialVerified,
        appearanceGrade,
        functionalStatus,
        functionalTestPassed,
        inspectionDetails,
        recommendedDisposition,
        inspectorNotes: inspectorNotes?.trim() ?? null,
        completedAt: new Date(),
      })
      .returning();

    if (!session) {
      throw new InspectionEngineError("Couldn't save this item check. Try again.", 500, "SESSION_CREATION_FAILED");
    }

    // 7. Attach Defect Photos
    const savedAttachments: Array<typeof attachments.$inferSelect> = [];
    if (photoAttachments && photoAttachments.length > 0) {
      for (const photo of photoAttachments) {
        const [savedPhoto] = await tx
          .insert(attachments)
          .values({
            entityType: "INSPECTION_SESSION",
            entityId: session.id,
            fileName: photo.fileName,
            fileKey: photo.fileKey,
            mimeType: photo.mimeType,
            fileSizeBytes: photo.fileSizeBytes,
            category: "DEFECT_PHOTO",
            uploadedBy: actor.userId,
          })
          .returning();
        if (savedPhoto) {
          savedAttachments.push(savedPhoto);
        }
      }
    }

    // 8. Update Serialized Units (if applicable)
    if (serializedUnitIds && serializedUnitIds.length > 0) {
      const targetUnitIds = [...new Set(serializedUnitIds)];
      const targetUnits = await tx
        .select()
        .from(serializedUnits)
        .where(
          and(
            eq(serializedUnits.rmaLineItemId, lineItem.id),
            inArray(serializedUnits.id, targetUnitIds)
          )
        )
        .for("update");
      if (targetUnits.length !== targetUnitIds.length) {
        throw new InspectionEngineError(
          "One or more serial numbers don't match the items on this return.",
          400,
          "SERIALIZED_UNIT_MISMATCH"
        );
      }

      await tx
        .update(serializedUnits)
        .set({
          conditionGrade: appearanceGrade,
          functionalStatus: functionalStatus,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(serializedUnits.rmaLineItemId, lineItem.id),
            inArray(serializedUnits.id, targetUnitIds)
          )
        );
    } else {
      // Update all serialized units linked to this line item
      await tx
        .update(serializedUnits)
        .set({
          conditionGrade: appearanceGrade,
          functionalStatus: functionalStatus,
          updatedAt: new Date(),
        })
        .where(eq(serializedUnits.rmaLineItemId, lineItem.id));
    }

    // 9. Append-Only Audit Logging
    await recordAuditLog(
      {
        actorId: actor.userId,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: "INSPECTION_SUBMITTED",
        entityType: "INSPECTION_SESSION",
        entityId: session.id,
        newValues: {
          rmaId: rma.id,
          rmaNumber: rma.rmaNumber,
          rmaLineItemId: lineItem.id,
          sku: lineItem.sku,
          itemId: lineItem.itemId,
          appearanceGrade,
          functionalStatus,
          recommendedDisposition,
          photoCount: savedAttachments.length,
        },
        metadata: {
          skuVerified,
          itemIdVerified,
          serialVerified,
        },
      },
      tx
    );

    // 10. Check if all received line items for this RMA are now inspected
    const allRmaLineItems = await tx
      .select()
      .from(rmaLineItems)
      .where(eq(rmaLineItems.rmaId, rma.id));

    const receivedItems = allRmaLineItems.filter((li) => li.receivedQuantity > 0);
    const lineItemIds = receivedItems.map((li) => li.id);

    const existingSessions = await tx
      .select({
        rmaLineItemId: inspectionSessions.rmaLineItemId,
        completedAt: inspectionSessions.completedAt,
      })
      .from(inspectionSessions)
      .where(inArray(inspectionSessions.rmaLineItemId, lineItemIds));

    const sessionsByLineItem = new Map<string, typeof existingSessions>();
    for (const session of existingSessions) {
      const lineSessions = sessionsByLineItem.get(session.rmaLineItemId) ?? [];
      lineSessions.push(session);
      sessionsByLineItem.set(session.rmaLineItemId, lineSessions);
    }
    const inspectedLineItemIds = new Set(
      Array.from(sessionsByLineItem.entries())
        .filter(([, lineSessions]) => isInspectionLineItemComplete(lineSessions))
        .map(([lineItemId]) => lineItemId)
    );
    // Include current session
    inspectedLineItemIds.add(lineItem.id);

    const allLineItemsInspected =
      receivedItems.length > 0 &&
      receivedItems.every((item) => inspectedLineItemIds.has(item.id));

    let finalRmaStatus = currentRmaStatus;

    // 11. Advance to AWAITING_DISPOSITION_APPROVAL if all items inspected
    if (allLineItemsInspected && autoAdvanceRma) {
      await transitionRmaStatus(
        tx,
        rma.id,
        "AWAITING_DISPOSITION_APPROVAL",
        actor.userId,
        `All ${receivedItems.length} received line item(s) inspected by ${actor.email}. Inspection recommendations submitted for supervisor disposition approval.`
      );
      finalRmaStatus = "AWAITING_DISPOSITION_APPROVAL";
      await publishWorkflowNotification({
        category: "APPROVALS",
        type: "INSPECTION_COMPLETED",
        title: "Next steps need approval",
        message: `${rma.rmaNumber} has completed item checks and is ready for manager review.`,
        linkUrl: `/disposition/${rma.id}`,
        roles: [ROLES.MANAGER, ROLES.ADMIN],
        excludeUserId: actor.userId,
      }, tx);
    }

    return {
      session,
      rmaId: rma.id,
      rmaNumber: rma.rmaNumber,
      rmaStatus: finalRmaStatus,
      allLineItemsInspected,
      totalReceivedItems: receivedItems.length,
      totalInspectedItems: inspectedLineItemIds.size,
      attachments: savedAttachments,
    };
  });
}

/**
 * Fetches an inspection session by ID, including inspector details, line item, and defect photos.
 */
export async function getInspectionSessionById(
  sessionId: string,
  actor: UserSessionContext
): Promise<{
  session: typeof inspectionSessions.$inferSelect;
  lineItem: typeof rmaLineItems.$inferSelect;
  rma: typeof rmaRecords.$inferSelect;
  inspector: { id: string; name: string; email: string };
  photos: Array<typeof attachments.$inferSelect>;
}> {
  assertPermission(actor, PERMISSIONS.INSPECTION_VIEW);
  assertInspectorHasAssignedLocation(actor);

  const [session] = await db
    .select()
    .from(inspectionSessions)
    .where(eq(inspectionSessions.id, sessionId));

  if (!session) {
    throw new InspectionSessionNotFoundError(sessionId);
  }

  const [lineItem] = await db
    .select()
    .from(rmaLineItems)
    .where(eq(rmaLineItems.id, session.rmaLineItemId));

  if (!lineItem) {
    throw new InspectionEngineError("Couldn't find this item on the return. Reload the page and try again.", 404, "LINE_ITEM_NOT_FOUND");
  }

  const [rma] = await db
    .select()
    .from(rmaRecords)
    .where(eq(rmaRecords.id, lineItem.rmaId));

  if (!rma) {
    throw new InspectionEngineError("Couldn't find this return. Reload the page and try again.", 404, "RMA_NOT_FOUND");
  }

  assertRmaAccountAccess(actor, rma.ebayAccountId, "view item check details");

  const [inspector] = await db
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(eq(users.id, session.inspectorId));

  const photos = await db
    .select()
    .from(attachments)
    .where(
      and(
        eq(attachments.entityType, "INSPECTION_SESSION"),
        eq(attachments.entityId, session.id),
        eq(attachments.category, "DEFECT_PHOTO")
      )
    );

  return {
    session,
    lineItem,
    rma,
    inspector: inspector ?? { id: session.inspectorId, name: "Unknown", email: "" },
    photos,
  };
}

export async function assignInspectionLocation(params: {
  rmaId: string;
  locationId: string;
  actor: UserSessionContext;
}) {
  assertPermission(params.actor, PERMISSIONS.INSPECTION_EXECUTE);
  assertInspectorHasAssignedLocation(params.actor);

  return db.transaction(async (tx) => {
    const [rma] = await tx
      .select()
      .from(rmaRecords)
      .where(eq(rmaRecords.id, params.rmaId))
      .for("update")
      .limit(1);

    if (!rma) {
      throw new InspectionEngineError("Couldn't find this return. Reload and try again.", 404, "RMA_NOT_FOUND");
    }
    assertRmaAccountAccess(params.actor, rma.ebayAccountId, "assign a work area");

    const [location] = await tx
      .select({
        id: warehouseLocations.id,
        code: warehouseLocations.code,
        name: warehouseLocations.name,
        locationType: warehouseLocations.locationType,
        isActive: warehouseLocations.isActive,
      })
      .from(warehouseLocations)
      .where(eq(warehouseLocations.id, params.locationId))
      .limit(1);

    if (!location || !location.isActive || location.locationType !== "INSPECTION") {
      throw new InspectionEngineError(
        "Choose an active inspection work area.",
        422,
        "INSPECTION_LOCATION_INVALID"
      );
    }
    assertLocationAccess(params.actor, location.id, location.locationType);

    if (rma.inspectionLocationId) {
      if (rma.inspectionLocationId === location.id) {
        return {
          rmaId: rma.id,
          locationId: location.id,
          locationCode: location.code,
          locationName: location.name,
        };
      }
      throw new InspectionEngineError(
        "This return already has an assigned work area.",
        409,
        "INSPECTION_LOCATION_ALREADY_ASSIGNED"
      );
    }

    if (rma.status === "RECEIVED") {
      const lineItems = await tx
        .select({
          expectedQuantity: rmaLineItems.expectedQuantity,
          receivedQuantity: rmaLineItems.receivedQuantity,
        })
        .from(rmaLineItems)
        .where(eq(rmaLineItems.rmaId, rma.id));
      const hasReceivedItems = lineItems.some((line) => line.receivedQuantity > 0);
      const hasUnreceivedItems = lineItems.some((line) => line.receivedQuantity < line.expectedQuantity);

      if (!hasReceivedItems || hasUnreceivedItems) {
        throw new RmaNotReadyForInspectionError(rma.status, rma.rmaNumber);
      }
    } else if (rma.status === "INSPECTION_IN_PROGRESS") {
      if (!(await hasReceivingClosure(rma.id, tx))) {
        throw new RmaNotReadyForInspectionError(rma.status, rma.rmaNumber);
      }
    } else {
      throw new InspectionEngineError(
        "This return is no longer waiting for an item check.",
        409,
        "RMA_NOT_READY_FOR_INSPECTION"
      );
    }

    const [updatedRma] = await tx
      .update(rmaRecords)
      .set({ inspectionLocationId: location.id, updatedAt: new Date() })
      .where(eq(rmaRecords.id, rma.id))
      .returning({ id: rmaRecords.id, inspectionLocationId: rmaRecords.inspectionLocationId });

    await recordAuditLog(
      {
        actorId: params.actor.userId,
        actorEmail: params.actor.email,
        actorRole: params.actor.role,
        action: "INSPECTION_LOCATION_ASSIGNED",
        entityType: "RMA",
        entityId: rma.id,
        oldValues: { inspectionLocationId: rma.inspectionLocationId },
        newValues: { inspectionLocationId: updatedRma?.inspectionLocationId },
        metadata: {
          rmaNumber: rma.rmaNumber,
          locationCode: location.code,
          locationName: location.name,
        },
      },
      tx
    );

    return {
      rmaId: rma.id,
      locationId: location.id,
      locationCode: location.code,
      locationName: location.name,
    };
  });
}
