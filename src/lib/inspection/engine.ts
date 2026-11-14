/**
 * Hardware Inspection Session Engine & Workflow Manager
 *
 * Implements F26 & F27 Inspection Station Workflows:
 * - Pre-condition: Inspection queue blocks inspection until physical receiving is completed (rma.status === 'RECEIVED').
 * - Automatic RMA state transition: RECEIVED -> INSPECTION_IN_PROGRESS -> AWAITING_DISPOSITION_APPROVAL.
 * - Multi-criteria verification (SKU, model, serial/IMEI Luhn check, cosmetic grade, functional status).
 * - Category-specific checklist validation using Zod schemas for all 9 hardware categories.
 * - Defect and damage photo attachment tracking in private S3 metadata (category: DEFECT_PHOTO).
 * - Serialized unit cosmetic grade and functional status updates.
 * - Append-only audit logging and status history progression.
 * - Row-level locking on RMA and line items to guarantee concurrency safety.
 * - Downstream SoD guarantee: inspectorId is immutably recorded to prevent self-approving disposition.
 */

import { eq, and, sql, inArray } from "drizzle-orm";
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
} from "@/lib/db/schema";
import {
  transitionRmaStatus,
} from "@/lib/rma/lifecycle";
import { type RmaStatus } from "@/lib/rma/intake";
import {
  assertPermission,
  ForbiddenError,
  type UserSessionContext,
} from "@/lib/rbac/permissions";
import { PERMISSIONS, ROLES } from "@/lib/rbac/roles";
import { assertAccountAccess } from "@/lib/rbac/scoping";
import { recordAuditLog } from "@/lib/audit/logger";
import {
  type HardwareCategory,
  type CosmeticGrade,
  type FunctionalStatus,
  type DispositionChannel,
  validateCategoryChecklist,
  validateSerialOrImei,
  InvalidImeiError,
  InspectionChecklistError,
} from "./checklists";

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
  // General Multi-Criteria
  skuVerified: boolean;
  modelVerified: boolean;
  serialImeiVerified: boolean;
  serialNumber?: string | null;
  imei?: string | null;
  appearanceGrade: CosmeticGrade;
  functionalStatus: FunctionalStatus;
  functionalTestPassed: boolean;
  missingAccessories?: string[];
  visibleDamage?: string[];
  // Category-Specific Checklist Answers
  checklistDetails: Record<string, unknown>;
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
    const ident = rmaNumber ? `RMA '${rmaNumber}'` : "RMA";
    super(
      `Pre-condition Violation: ${ident} is in status '${status}'. Inspection is strictly blocked until warehouse physical receiving is completed (status must be 'RECEIVED' or 'INSPECTION_IN_PROGRESS'). Carrier delivery status does NOT confirm physical receipt.`,
      422,
      "RMA_NOT_RECEIVED_FOR_INSPECTION"
    );
    this.name = "RmaNotReadyForInspectionError";
  }
}

export class UnreceivedLineItemInspectionError extends InspectionEngineError {
  constructor(lineItemId: string, sku: string) {
    super(
      `Cannot inspect line item '${lineItemId}' (SKU '${sku}'): Received quantity is 0. Only physically received items can be inspected.`,
      400,
      "UNRECEIVED_LINE_ITEM_INSPECTION"
    );
    this.name = "UnreceivedLineItemInspectionError";
  }
}

export class InspectionSessionNotFoundError extends InspectionEngineError {
  constructor(identifier: string) {
    super(`Inspection session '${identifier}' was not found.`, 404, "INSPECTION_NOT_FOUND");
    this.name = "InspectionSessionNotFoundError";
  }
}

function assertRmaAccountAccess(
  actor: UserSessionContext,
  ebayAccountId: string,
  actionDescription = "access RMA inspection"
): void {
  if (actor.role === ROLES.SUPER_ADMIN || actor.role === ROLES.OPERATIONS_MANAGER) {
    return;
  }
  if (actor.assignedAccountIds && actor.assignedAccountIds.length > 0) {
    if (!actor.assignedAccountIds.includes(ebayAccountId)) {
      throw new ForbiddenError(
        `Access Denied: You are not assigned to eBay Account (${ebayAccountId}). Cannot ${actionDescription}.`
      );
    }
  }
}

// ==============================================================================
// 3. WORKSTATION QUEUE & DETAILS QUERIES
// ==============================================================================

/**
 * Queries the warehouse inspection work queue.
 * Returns RMAs in 'RECEIVED' or 'INSPECTION_IN_PROGRESS' status.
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

  const limit = options?.limit ?? 50;
  const offset = options?.offset ?? 0;

  // Build where conditions
  const eligibleStatuses: RmaStatus[] = ["RECEIVED", "INSPECTION_IN_PROGRESS"];

  const assignedAccountIds = actor.assignedAccountIds ?? [];
  const queueConditions = [
    inArray(rmaRecords.status, eligibleStatuses),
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
        .select({ rmaLineItemId: inspectionSessions.rmaLineItemId })
        .from(inspectionSessions)
        .where(inArray(inspectionSessions.rmaLineItemId, lineItemIds));
      inspectedLineItemIds = Array.from(new Set(sessions.map((s) => s.rmaLineItemId)));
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

  const [rma] = await db
    .select()
    .from(rmaRecords)
    .where(eq(rmaRecords.id, rmaId));

  if (!rma) {
    throw new InspectionEngineError(`RMA '${rmaId}' not found.`, 404, "RMA_NOT_FOUND");
  }

  assertRmaAccountAccess(actor, rma.ebayAccountId, "view inspection details");

  const [account] = await db
    .select()
    .from(ebayAccounts)
    .where(eq(ebayAccounts.id, rma.ebayAccountId));

  if (!account) {
    throw new InspectionEngineError(`eBay account '${rma.ebayAccountId}' not found.`, 404, "ACCOUNT_NOT_FOUND");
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
      .where(eq(inspectionSessions.rmaLineItemId, item.id))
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
            eq(attachments.entityId, session.id)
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
 * Initiates hardware inspection on an RMA.
 * Pre-condition: RMA must be in 'RECEIVED' state.
 * Transitions RMA from 'RECEIVED' to 'INSPECTION_IN_PROGRESS'.
 */
export async function startInspectionSession(
  rmaId: string,
  actor: UserSessionContext,
  notes?: string
): Promise<typeof rmaRecords.$inferSelect> {
  assertPermission(actor, PERMISSIONS.INSPECTION_EXECUTE);

  return await db.transaction(async (tx) => {
    // 1. Acquire exclusive lock on RMA
    const [rma] = await tx
      .select()
      .from(rmaRecords)
      .where(eq(rmaRecords.id, rmaId))
      .for("update");

    if (!rma) {
      throw new InspectionEngineError(`RMA '${rmaId}' not found.`, 404, "RMA_NOT_FOUND");
    }

    assertRmaAccountAccess(actor, rma.ebayAccountId, "initiate inspection");

    // 2. Pre-condition check: Block if physical receiving is not completed
    if (rma.status !== "RECEIVED" && rma.status !== "INSPECTION_IN_PROGRESS") {
      throw new RmaNotReadyForInspectionError(rma.status, rma.rmaNumber);
    }

    // If already in progress, return without re-transitioning
    if (rma.status === "INSPECTION_IN_PROGRESS") {
      return rma;
    }

    // 3. Transition status: RECEIVED -> INSPECTION_IN_PROGRESS
    const updatedRma = await transitionRmaStatus(
      tx,
      rma.id,
      "INSPECTION_IN_PROGRESS",
      actor.userId,
      `Multi-criteria hardware inspection initiated by ${actor.email}`,
      notes ?? undefined
    );

    return updatedRma;
  });
}

/**
 * Submits an inspection checklist for an individual RMA line item.
 *
 * Implements:
 * - Pre-condition validation: blocks inspection if RMA is not in RECEIVED or INSPECTION_IN_PROGRESS
 * - Automatic transition of RMA to INSPECTION_IN_PROGRESS if currently RECEIVED
 * - Line item received quantity verification (receivedQuantity > 0)
 * - 15-digit IMEI Luhn checksum verification
 * - Zod schema validation for the 9 category checklists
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
    modelVerified,
    serialImeiVerified,
    serialNumber,
    imei,
    appearanceGrade,
    functionalStatus,
    functionalTestPassed,
    missingAccessories,
    visibleDamage,
    checklistDetails,
    recommendedDisposition,
    inspectorNotes,
    photoAttachments,
    serializedUnitIds,
    autoAdvanceRma = true,
  } = params;

  assertPermission(actor, PERMISSIONS.INSPECTION_EXECUTE);

  // Serial / IMEI validation
  if (imei) {
    const imeiCheck = validateSerialOrImei(imei);
    if (!imeiCheck.isValid && imeiCheck.isImei) {
      throw new InvalidImeiError(imei);
    }
  }

  return await db.transaction(async (tx) => {
    // 1. Acquire exclusive lock on RMA record
    const [rma] = await tx
      .select()
      .from(rmaRecords)
      .where(eq(rmaRecords.id, rmaId))
      .for("update");

    if (!rma) {
      throw new InspectionEngineError(`RMA '${rmaId}' not found.`, 404, "RMA_NOT_FOUND");
    }

    assertRmaAccountAccess(actor, rma.ebayAccountId, "submit inspection checklist");

    // 2. Pre-condition check: Block if not physically received
    if (rma.status !== "RECEIVED" && rma.status !== "INSPECTION_IN_PROGRESS") {
      throw new RmaNotReadyForInspectionError(rma.status, rma.rmaNumber);
    }

    // 3. If RMA is still RECEIVED, advance to INSPECTION_IN_PROGRESS
    let currentRmaStatus = rma.status as RmaStatus;
    if (currentRmaStatus === "RECEIVED") {
      await transitionRmaStatus(
        tx,
        rma.id,
        "INSPECTION_IN_PROGRESS",
        actor.userId,
        `Inspection session started by ${actor.email}`
      );
      currentRmaStatus = "INSPECTION_IN_PROGRESS";
    }

    // 4. Acquire exclusive lock on Line Item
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
        `RMA line item '${rmaLineItemId}' not found on RMA '${rmaId}'.`,
        404,
        "LINE_ITEM_NOT_FOUND"
      );
    }

    // Verify item was physically received
    if (lineItem.receivedQuantity <= 0) {
      throw new UnreceivedLineItemInspectionError(lineItem.id, lineItem.sku);
    }

    // 5. Validate category checklist schema
    const validatedChecklist = validateCategoryChecklist(
      lineItem.category as HardwareCategory,
      checklistDetails
    );

    // 6. Insert inspection session record
    const [session] = await tx
      .insert(inspectionSessions)
      .values({
        rmaLineItemId: lineItem.id,
        inspectorId: actor.userId,
        category: lineItem.category,
        skuVerified,
        modelVerified,
        serialImeiVerified,
        appearanceGrade,
        functionalStatus,
        functionalTestPassed,
        missingAccessories: missingAccessories ?? [],
        visibleDamage: visibleDamage ?? [],
        checklistDetails: validatedChecklist,
        recommendedDisposition,
        inspectorNotes: inspectorNotes?.trim() ?? null,
        completedAt: new Date(),
      })
      .returning();

    if (!session) {
      throw new InspectionEngineError("Failed to create inspection session.", 500, "SESSION_CREATION_FAILED");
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
      await tx
        .update(serializedUnits)
        .set({
          conditionGrade: appearanceGrade,
          functionalStatus: functionalStatus,
          serialNumber: serialNumber ?? undefined,
          imei1: imei ?? undefined,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(serializedUnits.rmaLineItemId, lineItem.id),
            inArray(serializedUnits.id, serializedUnitIds)
          )
        );
    } else if (lineItem.isSerialized) {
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
        action: "INSPECTION_CHECKLIST_SUBMITTED",
        entityType: "INSPECTION_SESSION",
        entityId: session.id,
        newValues: {
          rmaId: rma.id,
          rmaNumber: rma.rmaNumber,
          rmaLineItemId: lineItem.id,
          sku: lineItem.sku,
          category: lineItem.category,
          appearanceGrade,
          functionalStatus,
          recommendedDisposition,
          photoCount: savedAttachments.length,
        },
        metadata: {
          skuVerified,
          modelVerified,
          serialImeiVerified,
          visibleDamage,
          missingAccessories,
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
      .select({ rmaLineItemId: inspectionSessions.rmaLineItemId })
      .from(inspectionSessions)
      .where(inArray(inspectionSessions.rmaLineItemId, lineItemIds));

    const inspectedLineItemIds = new Set(existingSessions.map((s) => s.rmaLineItemId));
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
    throw new InspectionEngineError(`Line item '${session.rmaLineItemId}' not found.`, 404, "LINE_ITEM_NOT_FOUND");
  }

  const [rma] = await db
    .select()
    .from(rmaRecords)
    .where(eq(rmaRecords.id, lineItem.rmaId));

  if (!rma) {
    throw new InspectionEngineError(`RMA '${lineItem.rmaId}' not found.`, 404, "RMA_NOT_FOUND");
  }

  assertRmaAccountAccess(actor, rma.ebayAccountId, "view inspection session");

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
        eq(attachments.entityId, session.id)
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
