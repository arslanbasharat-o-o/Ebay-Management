import { and, desc, eq, inArray } from "drizzle-orm";
import { db, type DrizzleTransaction } from "@/lib/db";
import {
  attachments,
  physicalReceivingSessions,
  rmaRecords,
  rmaStatusHistory,
  warehouseLocations,
} from "@/lib/db/schema";
import {
  assertPermission,
  ForbiddenError,
  hasAnyPermission,
  type UserSessionContext,
} from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { assertLocationAccess, assertRmaReadAccess } from "@/lib/rbac/scoping";
import { recordAuditLog } from "@/lib/audit/logger";
import { publishWorkflowNotification } from "@/lib/notifications/service";
import { assertValidTransition } from "@/lib/rma/lifecycle";
import type { RmaStatus } from "@/lib/rma/states";
import {
  deleteStorageObject,
  resolveBucketName,
  verifyUploadedObject,
} from "@/lib/storage/s3";
import {
  CHECKIN_IMAGE_ELIGIBLE_SOURCE_STATUSES,
  CHECKIN_IMAGE_REQUEST_REASON,
  CHECKIN_IMAGE_SUBMISSION_REASON,
  formatCheckinImageRequestNotes,
  getLatestCheckinImageRequest,
  normalizeCheckinImagePresets,
} from "./checkin-image-request";
import {
  PhysicalReceivingError,
  type PhotoAttachmentInput,
} from "./session";

export async function requestNewCheckinImages(
  params: {
    rmaId: string;
    actor: UserSessionContext;
    presets?: string[];
    note?: string | null;
  },
  externalTx?: DrizzleTransaction
): Promise<{
  rma: typeof rmaRecords.$inferSelect;
  presets: string[];
  note: string | null;
  returnToStatus: RmaStatus;
}> {
  if (
    !hasAnyPermission(params.actor, [
      PERMISSIONS.DISPOSITION_PROPOSE,
      PERMISSIONS.DISPOSITION_APPROVE,
      PERMISSIONS.RMA_TRANSITION,
    ])
  ) {
    throw new ForbiddenError(
      "You don't have permission to request new check-in images."
    );
  }

  const normalizedPresets = normalizeCheckinImagePresets(params.presets);
  const trimmedNote = params.note?.trim() || null;
  const formattedNotes = formatCheckinImageRequestNotes(
    normalizedPresets,
    trimmedNote
  );

  const runner = async (tx: DrizzleTransaction) => {
    const [rma] = await tx
      .select()
      .from(rmaRecords)
      .where(eq(rmaRecords.id, params.rmaId))
      .for("update");

    if (!rma) {
      throw new PhysicalReceivingError(
        "Couldn't find this return. Reload the page and try again.",
        404,
        "RMA_NOT_FOUND"
      );
    }

    assertRmaReadAccess(
      params.actor,
      rma.ebayAccountId,
      "request new check-in images"
    );

    if (rma.intakePath && rma.intakePath !== "WAREHOUSE") {
      throw new PhysicalReceivingError(
        "Only warehouse returns support check-in image requests.",
        422,
        "CHECKIN_IMAGES_WAREHOUSE_ONLY"
      );
    }

    if (
      !(CHECKIN_IMAGE_ELIGIBLE_SOURCE_STATUSES as readonly string[]).includes(
        rma.status
      )
    ) {
      throw new PhysicalReceivingError(
        "You can only request new check-in images before a return's processing decision is approved.",
        422,
        "INVALID_RMA_STATE_FOR_IMAGE_REQUEST"
      );
    }

    assertValidTransition(
      rma.status as RmaStatus,
      "REQUIRE_NEW_CHECKIN_IMAGES",
      rma.id,
      rma.rmaNumber
    );

    const sessions = await tx
      .select({
        id: physicalReceivingSessions.id,
        receivingLocationId: physicalReceivingSessions.receivingLocationId,
        locationType: warehouseLocations.locationType,
      })
      .from(physicalReceivingSessions)
      .innerJoin(
        warehouseLocations,
        eq(physicalReceivingSessions.receivingLocationId, warehouseLocations.id)
      )
      .where(eq(physicalReceivingSessions.rmaId, rma.id))
      .orderBy(desc(physicalReceivingSessions.createdAt));

    if (sessions.length === 0) {
      throw new PhysicalReceivingError(
        "Record the package check-in before requesting new check-in images.",
        409,
        "RECEIVING_SESSION_REQUIRED"
      );
    }

    const latestSession = sessions[0]!;
    const returnToStatus = rma.status as RmaStatus;

    const [updatedRma] = await tx
      .update(rmaRecords)
      .set({
        status: "REQUIRE_NEW_CHECKIN_IMAGES",
        updatedAt: new Date(),
      })
      .where(eq(rmaRecords.id, rma.id))
      .returning();

    await tx.insert(rmaStatusHistory).values({
      rmaId: rma.id,
      oldStatus: rma.status,
      newStatus: "REQUIRE_NEW_CHECKIN_IMAGES",
      actorId: params.actor.userId,
      reason: CHECKIN_IMAGE_REQUEST_REASON,
      notes: formattedNotes,
      metadata: {
        type: "CHECKIN_IMAGE_REQUEST",
        returnToStatus,
        presets: normalizedPresets,
        note: trimmedNote,
      },
      createdAt: new Date(),
    });

    await recordAuditLog(
      {
        actorId: params.actor.userId,
        actorEmail: params.actor.email,
        actorRole: params.actor.role,
        action: "CHECKIN_IMAGES_REQUESTED",
        entityType: "RMA_RECORD",
        entityId: rma.id,
        oldValues: { status: rma.status },
        newValues: { status: "REQUIRE_NEW_CHECKIN_IMAGES" },
        metadata: {
          returnToStatus,
          presets: normalizedPresets,
          note: trimmedNote,
        },
      },
      tx
    );

    await publishWorkflowNotification(
      {
        category: "DISCREPANCY",
        type: "NEW_CHECKIN_IMAGES_REQUIRED",
        title: "New check-in images requested",
        message: formattedNotes
          ? `${rma.rmaNumber}: ${formattedNotes}`
          : `${rma.rmaNumber} needs updated check-in photos.`,
        linkUrl: `/receiving/${rma.id}`,
        requiredPermissions: [PERMISSIONS.RECEIVING_CONFIRM],
        requiredLocationId: latestSession.receivingLocationId,
        requiredLocationType: latestSession.locationType,
        excludeUserId: params.actor.userId,
        excludeActor: true,
      },
      tx
    );

    return {
      rma: updatedRma!,
      presets: normalizedPresets,
      note: trimmedNote,
      returnToStatus,
    };
  };

  return externalTx ? runner(externalTx) : db.transaction(runner);
}

export async function submitNewCheckinImages(
  params: {
    rmaId: string;
    actor: UserSessionContext;
    addedPhotos: PhotoAttachmentInput[];
    removedAttachmentIds?: string[];
    notes?: string | null;
  },
  externalTx?: DrizzleTransaction
): Promise<{
  rma: typeof rmaRecords.$inferSelect;
  returnToStatus: RmaStatus;
  addedCount: number;
  removedCount: number;
}> {
  assertPermission(params.actor, PERMISSIONS.RECEIVING_CONFIRM);

  if (!Array.isArray(params.addedPhotos) || params.addedPhotos.length === 0) {
    throw new PhysicalReceivingError(
      "Upload at least one new check-in photo before submitting.",
      400,
      "NEW_CHECKIN_PHOTOS_REQUIRED"
    );
  }

  const trimmedNotes = params.notes?.trim() || null;
  const uniqueRemovedIds = [...new Set(params.removedAttachmentIds ?? [])];

  const txResult = await (externalTx
    ? runSubmissionTx(externalTx)
    : db.transaction(runSubmissionTx));

  if (txResult.removedFileKeys.length > 0) {
    const bucket = resolveBucketName("photos");
    const deletions = await Promise.allSettled(
      txResult.removedFileKeys.map((fileKey) => deleteStorageObject(bucket, fileKey))
    );
    for (const outcome of deletions) {
      if (outcome.status === "rejected") {
        console.warn("[submitNewCheckinImages] Failed to remove S3 object:", outcome.reason);
      }
    }
  }

  return {
    rma: txResult.rma,
    returnToStatus: txResult.returnToStatus,
    addedCount: params.addedPhotos.length,
    removedCount: txResult.removedFileKeys.length,
  };

  async function runSubmissionTx(tx: DrizzleTransaction) {
    const [rma] = await tx
      .select()
      .from(rmaRecords)
      .where(eq(rmaRecords.id, params.rmaId))
      .for("update");

    if (!rma) {
      throw new PhysicalReceivingError(
        "Couldn't find this return. Reload the page and try again.",
        404,
        "RMA_NOT_FOUND"
      );
    }

    assertRmaReadAccess(
      params.actor,
      rma.ebayAccountId,
      "submit new check-in images"
    );

    if (rma.status !== "REQUIRE_NEW_CHECKIN_IMAGES") {
      throw new PhysicalReceivingError(
        "New check-in images haven't been requested for this return.",
        409,
        "CHECKIN_IMAGES_NOT_REQUESTED"
      );
    }

    const sessions = await tx
      .select({
        id: physicalReceivingSessions.id,
        receivingLocationId: physicalReceivingSessions.receivingLocationId,
        locationType: warehouseLocations.locationType,
      })
      .from(physicalReceivingSessions)
      .innerJoin(
        warehouseLocations,
        eq(physicalReceivingSessions.receivingLocationId, warehouseLocations.id)
      )
      .where(eq(physicalReceivingSessions.rmaId, rma.id))
      .orderBy(desc(physicalReceivingSessions.createdAt));

    if (sessions.length === 0) {
      throw new PhysicalReceivingError(
        "Record the package check-in before uploading updated photos.",
        409,
        "RECEIVING_SESSION_REQUIRED"
      );
    }

    for (const sessionRow of sessions) {
      assertLocationAccess(
        params.actor,
        sessionRow.receivingLocationId,
        sessionRow.locationType
      );
    }

    const latestSession = sessions[0]!;
    const sessionIds = sessions.map((sessionRow) => sessionRow.id);

    const uploadChecks = await Promise.all(
      params.addedPhotos.map((photo) =>
        verifyUploadedObject({
          bucketType: "photos",
          category: "RECEIVING_PHOTO",
          fileKey: photo.fileKey,
          uploaderId: params.actor.userId,
          entityType: "RECEIVING_SESSION",
          entityId: latestSession.id,
          fileName: photo.fileName,
          mimeType: photo.mimeType,
          fileSizeBytes: photo.fileSizeBytes,
        })
      )
    );
    if (uploadChecks.some((valid) => !valid)) {
      throw new PhysicalReceivingError(
        "One or more uploaded photos could not be verified. Re-upload and try again.",
        400,
        "INVALID_CHECKIN_PHOTO_UPLOAD"
      );
    }

    let removedRows: Array<{ id: string; fileName: string; fileKey: string }> = [];
    if (uniqueRemovedIds.length > 0) {
      removedRows = await tx
        .select({
          id: attachments.id,
          fileName: attachments.fileName,
          fileKey: attachments.fileKey,
        })
        .from(attachments)
        .where(
          and(
            inArray(attachments.id, uniqueRemovedIds),
            eq(attachments.entityType, "RECEIVING_SESSION"),
            inArray(attachments.entityId, sessionIds),
            eq(attachments.category, "RECEIVING_PHOTO")
          )
        );

      if (removedRows.length !== uniqueRemovedIds.length) {
        throw new PhysicalReceivingError(
          "Only check-in photos attached to this return can be replaced.",
          400,
          "INVALID_CHECKIN_PHOTO_REMOVAL"
        );
      }

      await tx
        .delete(attachments)
        .where(inArray(attachments.id, uniqueRemovedIds));

      await recordAuditLog(
        {
          actorId: params.actor.userId,
          actorEmail: params.actor.email,
          actorRole: params.actor.role,
          action: "CHECKIN_PHOTO_REMOVED",
          entityType: "RMA_RECORD",
          entityId: rma.id,
          metadata: {
            removedPhotos: removedRows.map((row) => ({
              id: row.id,
              fileName: row.fileName,
              fileKey: row.fileKey,
            })),
          },
        },
        tx
      );
    }

    await tx.insert(attachments).values(
      params.addedPhotos.map((photo) => ({
        entityType: "RECEIVING_SESSION" as const,
        entityId: latestSession.id,
        fileName: photo.fileName,
        fileKey: photo.fileKey,
        mimeType: photo.mimeType,
        fileSizeBytes: photo.fileSizeBytes,
        category: "RECEIVING_PHOTO" as const,
        uploadedBy: params.actor.userId,
        createdAt: new Date(),
      }))
    );

    const requestHistoryRows = await tx
      .select({
        id: rmaStatusHistory.id,
        newStatus: rmaStatusHistory.newStatus,
        notes: rmaStatusHistory.notes,
        metadata: rmaStatusHistory.metadata,
        createdAt: rmaStatusHistory.createdAt,
        actorId: rmaStatusHistory.actorId,
      })
      .from(rmaStatusHistory)
      .where(
        and(
          eq(rmaStatusHistory.rmaId, rma.id),
          eq(rmaStatusHistory.newStatus, "REQUIRE_NEW_CHECKIN_IMAGES")
        )
      )
      .orderBy(desc(rmaStatusHistory.createdAt))
      .limit(1);

    const latestRequest = getLatestCheckinImageRequest(requestHistoryRows);
    const returnToStatus = (latestRequest?.returnToStatus ||
      "AWAITING_DISPOSITION_APPROVAL") as RmaStatus;

    assertValidTransition(
      "REQUIRE_NEW_CHECKIN_IMAGES",
      returnToStatus,
      rma.id,
      rma.rmaNumber
    );

    const [updatedRma] = await tx
      .update(rmaRecords)
      .set({
        status: returnToStatus,
        updatedAt: new Date(),
      })
      .where(eq(rmaRecords.id, rma.id))
      .returning();

    await tx.insert(rmaStatusHistory).values({
      rmaId: rma.id,
      oldStatus: "REQUIRE_NEW_CHECKIN_IMAGES",
      newStatus: returnToStatus,
      actorId: params.actor.userId,
      reason: CHECKIN_IMAGE_SUBMISSION_REASON,
      notes: trimmedNotes,
      metadata: {
        type: "CHECKIN_IMAGES_SUBMITTED",
        returnToStatus,
        addedCount: params.addedPhotos.length,
        removedCount: removedRows.length,
      },
      createdAt: new Date(),
    });

    await recordAuditLog(
      {
        actorId: params.actor.userId,
        actorEmail: params.actor.email,
        actorRole: params.actor.role,
        action: "CHECKIN_IMAGES_SUBMITTED",
        entityType: "RMA_RECORD",
        entityId: rma.id,
        oldValues: { status: "REQUIRE_NEW_CHECKIN_IMAGES" },
        newValues: { status: returnToStatus },
        metadata: {
          addedCount: params.addedPhotos.length,
          removedCount: removedRows.length,
          notes: trimmedNotes,
        },
      },
      tx
    );

    const notifyUserIds = [
      rma.createdBy,
      ...(requestHistoryRows[0]?.actorId ? [requestHistoryRows[0].actorId] : []),
    ];

    await publishWorkflowNotification(
      {
        category: "APPROVALS",
        type: "NEW_CHECKIN_IMAGES_SUBMITTED",
        title: "New check-in images submitted",
        message: `${rma.rmaNumber} has ${params.addedPhotos.length} new check-in photo${params.addedPhotos.length === 1 ? "" : "s"} ready for review.`,
        linkUrl:
          returnToStatus === "AWAITING_DISPOSITION_APPROVAL"
            ? `/disposition/${rma.id}`
            : `/rma/${rma.id}`,
        userIds: notifyUserIds,
        requiredPermissions: [
          PERMISSIONS.DISPOSITION_PROPOSE,
          PERMISSIONS.DISPOSITION_APPROVE,
        ],
        excludeUserId: params.actor.userId,
        excludeActor: true,
      },
      tx
    );

    return {
      rma: updatedRma!,
      returnToStatus,
      removedFileKeys: removedRows.map((row) => row.fileKey),
    };
  }
}
