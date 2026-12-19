import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { integrationSettings, outboundShipments, rmaRecords, rmaTrackingEvents, shipmentTrackingEvents } from "@/lib/db/schema";
import { decryptIntegrationSecret } from "@/lib/settings/integration-secret";
import { handleCarrierDeliveryUpdate } from "@/lib/receiving/session";
import type { Carrier } from "@/lib/shipping/engine";
import { publishWorkflowNotification } from "@/lib/notifications/service";
import { recordAuditLog } from "@/lib/audit/logger";
import {
  buildLabelChangeSummary,
  formatShipmentRef,
  getRelatedShipmentUserIds,
} from "@/lib/shipping/label-change";
import { ROLES } from "@/lib/rbac/roles";
import type { UserSessionContext } from "@/lib/rbac/permissions";
import { query17Track, TrackingError } from "./seventeen-track";
import { detectCarrier, normalizeTrackingNumber, validateCarrierTrackingNumber } from "./validation";
export { TrackingError } from "./seventeen-track";
export { detectCarrier, normalizeTrackingNumber, validateCarrierTrackingNumber } from "./validation";

export type TrackingStatus =
  | "DELIVERED"
  | "OUT_FOR_DELIVERY"
  | "IN_TRANSIT"
  | "ACCEPTED"
  | "LABEL_CREATED"
  | "EXCEPTION"
  | "UNKNOWN";

export interface NormalizedTrackingEvent {
  status: TrackingStatus;
  subStatus?: string | null;
  description: string;
  location?: string | null;
  eventAt?: Date | null;
  rawPayload?: Record<string, unknown>;
}

export interface CarrierTrackingResult {
  success: boolean;
  trackingNumber: string;
  carrier: Carrier;
  status: TrackingStatus;
  statusDetail?: string | null;
  location?: string | null;
  eventAt?: Date | null;
  deliveredAt?: Date | null;
  events: NormalizedTrackingEvent[];
  raw?: Record<string, unknown>;
}

export async function get17TrackApiKey(): Promise<string | null> {
  const row = await db.query.integrationSettings.findFirst({
    where: eq(integrationSettings.settingKey, "17track.api_key"),
  });
  if (row?.encryptedValue) {
    try { return decryptIntegrationSecret(row.encryptedValue).trim(); }
    catch { throw new TrackingError("The saved 17TRACK key cannot be read. Re-enter it in Settings.", 503); }
  }
  return process.env.TRACKING_17TRACK_API_KEY?.trim() || null;
}

export async function trackShipment(
  trackingNumber: string,
  carrierHint?: Carrier | string | null
): Promise<CarrierTrackingResult> {
  const number = normalizeTrackingNumber(trackingNumber);
  if (!/^[A-Z0-9]{4,100}$/.test(number)) {
    throw new TrackingError("Enter a valid tracking number.", 400);
  }
  const apiKey = await get17TrackApiKey();
  if (!apiKey) throw new TrackingError("Add your 17TRACK API key in Settings before refreshing tracking.", 503);
  return query17Track(number, carrierHint ? detectCarrier(number, carrierHint) : "OTHER", apiKey);
}

function generateEventKey(rmaId: string, trackingNumber: string, event: NormalizedTrackingEvent): string {
  const eventTime = event.eventAt ? event.eventAt.toISOString() : "";
  const stable = [
    rmaId,
    normalizeTrackingNumber(trackingNumber),
    event.status,
    eventTime,
    event.description?.trim().toLowerCase() ?? "",
    event.location?.trim().toLowerCase() ?? "",
  ].join("|");
  return createHash("sha256").update(stable).digest("hex");
}

/**
 * Refreshes an RMA's tracking status, records carrier scans, and advances delivery if delivered.
 */
export async function refreshRmaTracking(
  rmaId: string,
  actorId?: string
): Promise<{ success: boolean; status?: string; error?: string }> {
  const rma = await db.query.rmaRecords.findFirst({ where: eq(rmaRecords.id, rmaId) });
  if (!rma?.trackingNumber?.trim()) {
    return { success: false, error: "No tracking number recorded on this return." };
  }
  const trackingNumber = normalizeTrackingNumber(rma.trackingNumber);
  let result: CarrierTrackingResult;
  try {
    result = await trackShipment(trackingNumber, rma.carrier);
  } catch (error) {
    await db.update(rmaRecords).set({
      trackingUpdatedAt: new Date(),
      trackingRegistrationError: error instanceof TrackingError ? error.message : "17TRACK lookup failed. Try again.",
    }).where(and(eq(rmaRecords.id, rma.id), eq(rmaRecords.trackingNumber, rma.trackingNumber)));
    throw error;
  }

  await db.transaction(async (tx) => {
    const [current] = await tx.select().from(rmaRecords).where(eq(rmaRecords.id, rma.id)).for("update");
    if (!current || normalizeTrackingNumber(current.trackingNumber) !== trackingNumber || current.carrier !== rma.carrier) {
      throw new TrackingError("The tracking number changed. Refresh the return and try again.", 409);
    }
    // 1. Update RMA record tracking details
    // Do not downgrade a DELIVERED return to UNKNOWN if carrier scans temporarily return no data
    const preserveSnapshot =
      (Boolean(current.trackingStatus) && current.trackingStatus !== "UNKNOWN" && result.status === "UNKNOWN") ||
      Boolean(current.trackingEventAt && result.eventAt && current.trackingEventAt > result.eventAt);

    await tx
      .update(rmaRecords)
      .set({
        carrier: result.carrier,
        trackingStatus: preserveSnapshot ? current.trackingStatus : result.status,
        trackingStatusDetail: preserveSnapshot
          ? current.trackingStatusDetail
          : (result.statusDetail ?? null),
        trackingEventAt: preserveSnapshot
          ? current.trackingEventAt
          : (result.eventAt ?? null),
        trackingUpdatedAt: new Date(),
        trackingRegisteredAt: current.trackingRegisteredAt ?? new Date(),
        trackingRegistrationError: result.status === "UNKNOWN" && !preserveSnapshot
          ? "Carrier scans not yet available"
          : null,
        updatedAt: new Date(),
      })
      .where(eq(rmaRecords.id, rma.id));

    // The unique event key retains repeated scans at different times or locations.
    if (result.events.length > 0) {
      await tx.insert(rmaTrackingEvents).values(result.events.map((event) => ({
        rmaId: rma.id,
        provider: "17TRACK",
        providerEventKey: generateEventKey(rma.id, trackingNumber, event),
        carrier: result.carrier,
        status: event.status,
        subStatus: event.subStatus ?? null,
        description: event.description,
        location: event.location ?? null,
        eventAt: event.eventAt ?? null,
        rawPayload: event.rawPayload ?? {},
      }))).onConflictDoNothing({ target: rmaTrackingEvents.providerEventKey });
    }

    // 3. If delivered, automatically move return forward to check-in dock
    if (
      current.intakePath === "WAREHOUSE" &&
      result.status === "DELIVERED" &&
      ["DRAFT", "ACCEPTED", "AWAITING_SHIPMENT", "IN_TRANSIT"].includes(current.status)
    ) {
      await handleCarrierDeliveryUpdate(
        {
          rmaId: rma.id,
          actorId: actorId ?? rma.createdBy,
          trackingNumber,
          carrier: result.carrier,
          notes: result.statusDetail ? String(result.statusDetail) : "Package marked delivered by carrier.",
        },
        tx
      );

      await publishWorkflowNotification(
        {
          category: "INTAKE",
          type: "RMA_CARRIER_DELIVERED",
          title: "Return delivered; check-in needed",
          message: `${rma.rmaNumber} was marked delivered by the carrier and is waiting for physical check-in.`,
          linkUrl: `/receiving/${rma.id}`,
          roles: [ROLES.WAREHOUSE_STAFF],
          userIds: [rma.createdBy],
          actorName: "CARRIER_TRACKER",
        },
        tx
      );
    }
  });

  return { success: true, status: result.status };
}

/**
 * Refreshes an outbound shipment's 17TRACK status, persists scan history, and
 * moves DISPATCHED shipments to DELIVERED when the carrier confirms delivery.
 */
export async function refreshOutboundShipmentTracking(
  shipmentId: string,
  actorId?: string
): Promise<{
  success: boolean;
  carrier: Carrier;
  trackingNumber: string;
  status: TrackingStatus;
  statusDetail: string | null;
  eventAt: Date | null;
  deliveredAt: Date | null;
  events: NormalizedTrackingEvent[];
  shipmentStatus: string;
}> {
  const shipment = await db.query.outboundShipments.findFirst({ where: eq(outboundShipments.id, shipmentId) });
  if (!shipment) {
    throw new TrackingError("Shipment not found.", 404);
  }
  if (!shipment.trackingNumber?.trim()) {
    throw new TrackingError("No tracking number recorded on this shipment.", 400);
  }
  const trackingNumber = normalizeTrackingNumber(shipment.trackingNumber);
  let result: CarrierTrackingResult;
  try {
    result = await trackShipment(trackingNumber, shipment.carrier);
  } catch (error) {
    const errMsg = error instanceof TrackingError ? error.message : "17TRACK lookup failed. Try again.";
    await db.update(outboundShipments).set({
      trackingUpdatedAt: new Date(),
      trackingRegistrationError: errMsg,
      updatedAt: new Date(),
    }).where(and(eq(outboundShipments.id, shipment.id), eq(outboundShipments.trackingNumber, shipment.trackingNumber)));
    throw error;
  }

  let updatedShipmentStatus = shipment.status;
  let updatedDeliveredAt = shipment.deliveredAt ?? null;

  await db.transaction(async (tx) => {
    const [current] = await tx.select().from(outboundShipments).where(eq(outboundShipments.id, shipment.id)).for("update");
    if (!current || normalizeTrackingNumber(current.trackingNumber) !== trackingNumber) {
      throw new TrackingError("The tracking number changed. Refresh the shipment and try again.", 409);
    }

    const preserveSnapshot =
      (Boolean(current.trackingStatus) && current.trackingStatus !== "UNKNOWN" && result.status === "UNKNOWN") ||
      Boolean(current.trackingEventAt && result.eventAt && current.trackingEventAt > result.eventAt);

    const nextTrackingStatus = preserveSnapshot ? current.trackingStatus : result.status;
    const nextStatusDetail = preserveSnapshot
      ? current.trackingStatusDetail
      : (result.statusDetail ?? null);
    const nextEventAt = preserveSnapshot
      ? current.trackingEventAt
      : (result.eventAt ?? null);
    const now = new Date();
    const shouldMarkDelivered =
      result.status === "DELIVERED" &&
      current.status === "DISPATCHED";
    const deliveredAt = shouldMarkDelivered
      ? (result.deliveredAt ?? result.eventAt ?? now)
      : current.deliveredAt;

    updatedShipmentStatus = shouldMarkDelivered ? "DELIVERED" : current.status;
    updatedDeliveredAt = deliveredAt ?? null;

    await tx
      .update(outboundShipments)
      .set({
        carrier: current.carrier ?? result.carrier,
        trackingStatus: nextTrackingStatus,
        trackingStatusDetail: nextStatusDetail,
        trackingEventAt: nextEventAt,
        trackingUpdatedAt: now,
        trackingRegisteredAt: current.trackingRegisteredAt ?? now,
        trackingRegistrationError:
          result.status === "UNKNOWN" && !preserveSnapshot
            ? "Carrier scans not yet available"
            : null,
        ...(shouldMarkDelivered ? { status: "DELIVERED", deliveredAt } : {}),
        updatedAt: now,
      })
      .where(eq(outboundShipments.id, shipment.id));

    if (result.events.length > 0) {
      await tx.insert(shipmentTrackingEvents).values(result.events.map((event) => ({
        shipmentId: shipment.id,
        provider: "17TRACK",
        providerEventKey: generateEventKey(shipment.id, trackingNumber, event),
        carrier: result.carrier,
        status: event.status,
        subStatus: event.subStatus ?? null,
        description: event.description,
        location: event.location ?? null,
        eventAt: event.eventAt ?? null,
        rawPayload: event.rawPayload ?? {},
      }))).onConflictDoNothing({ target: shipmentTrackingEvents.providerEventKey });
    }

    if (shouldMarkDelivered) {
      await recordAuditLog(
        {
          actorId: actorId ?? current.dispatchedBy ?? current.createdBy,
          action: "SHIPMENT_DELIVERED",
          entityType: "SHIPMENT_ORDER",
          entityId: current.id,
          oldValues: { status: current.status, trackingStatus: current.trackingStatus },
          newValues: {
            status: "DELIVERED",
            carrier: result.carrier,
            trackingNumber,
            deliveredAt,
          },
        },
        tx
      );

      await publishWorkflowNotification(
        {
          category: "SHIPPING",
          type: "SHIPMENT_DELIVERED",
          title: "Shipment delivered",
          message: `${current.shipmentNumber} (${current.customerName}) was marked delivered by ${result.carrier}.`,
          linkUrl: `/shipping/${current.id}`,
          userIds: [current.createdBy],
          actorName: "CARRIER_TRACKER",
        },
        tx
      );
    } else if (result.status === "EXCEPTION" && current.trackingStatus !== "EXCEPTION") {
      await publishWorkflowNotification(
        {
          category: "SHIPPING",
          type: "SHIPMENT_TRACKING_EXCEPTION",
          title: "Shipment delivery issue",
          message: `${current.shipmentNumber} (${current.customerName}) reported a carrier exception: ${result.statusDetail ?? "Check carrier tracking"}`,
          linkUrl: `/shipping/${current.id}`,
          userIds: [current.createdBy],
          roles: [ROLES.MANAGER],
          actorName: "CARRIER_TRACKER",
        },
        tx
      );
    }
  });

  return {
    success: true,
    carrier: result.carrier,
    trackingNumber,
    status: result.status,
    statusDetail: result.statusDetail ?? null,
    eventAt: result.eventAt ?? null,
    deliveredAt: updatedDeliveredAt,
    events: result.events,
    shipmentStatus: updatedShipmentStatus,
  };
}

/**
 * Updates carrier & tracking number on a packed/dispatched shipment (for example to fix a typo),
 * clears stale tracking events, and immediately re-tracks via 17TRACK when configured.
 */
export async function updateOutboundShipmentTracking(
  shipmentId: string,
  input: { carrier: Carrier; trackingNumber: string },
  actor: Pick<UserSessionContext, "userId" | "email" | "role"> & { name?: string }
): Promise<{
  carrier: Carrier;
  trackingNumber: string;
  trackingWarning?: string;
}> {
  const cleanNumber = validateCarrierTrackingNumber(input.trackingNumber, input.carrier);

  await db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(outboundShipments)
      .where(eq(outboundShipments.id, shipmentId))
      .for("update");

    if (!current) throw new TrackingError("Shipment not found.", 404);
    if (current.status === "CANCELLED") {
      throw new TrackingError("Cannot update tracking on a canceled shipment.", 409);
    }

    const changed =
      normalizeTrackingNumber(current.trackingNumber) !== cleanNumber ||
      current.carrier !== input.carrier;

    await tx
      .update(outboundShipments)
      .set({
        carrier: input.carrier,
        trackingNumber: cleanNumber,
        ...(changed
          ? {
              trackingStatus: null,
              trackingStatusDetail: null,
              trackingEventAt: null,
              trackingUpdatedAt: null,
              trackingRegisteredAt: null,
              trackingRegistrationError: null,
            }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(outboundShipments.id, shipmentId));

    if (changed) {
      await tx.delete(shipmentTrackingEvents).where(eq(shipmentTrackingEvents.shipmentId, shipmentId));
      await recordAuditLog(
        {
          actorId: actor.userId,
          actorEmail: actor.email,
          actorRole: actor.role,
          action: "SHIPMENT_TRACKING_UPDATED",
          entityType: "SHIPMENT_ORDER",
          entityId: shipmentId,
          oldValues: { carrier: current.carrier, trackingNumber: current.trackingNumber },
          newValues: { carrier: input.carrier, trackingNumber: cleanNumber },
          metadata: {
            shipmentNumber: current.shipmentNumber,
            externalOrderId: current.externalOrderId,
          },
        },
        tx
      );

      if ((current.trackingNumber || current.carrier) && current.status !== "DRAFT") {
        const orderRef = formatShipmentRef(current.externalOrderId, current.shipmentNumber);
        await publishWorkflowNotification(
          {
            category: "SHIPPING",
            type: "SHIPPING_TRACKING_CHANGED",
            title: `Tracking changed: ${orderRef}`,
            message: buildLabelChangeSummary(
              { carrier: current.carrier, trackingNumber: current.trackingNumber },
              { carrier: input.carrier, trackingNumber: cleanNumber }
            ),
            linkUrl: `/shipping/${shipmentId}`,
            userIds: getRelatedShipmentUserIds(current),
            excludeUserId: actor.userId,
            excludeActor: true,
            actorName: actor.name,
          },
          tx
        );
      }
    }
  });

  if (await get17TrackApiKey()) {
    try {
      await refreshOutboundShipmentTracking(shipmentId, actor.userId);
    } catch (error) {
      return {
        carrier: input.carrier,
        trackingNumber: cleanNumber,
        trackingWarning:
          error instanceof TrackingError
            ? error.message
            : "Saved the tracking number, but 17TRACK could not verify it yet.",
      };
    }
  }

  return { carrier: input.carrier, trackingNumber: cleanNumber };
}
