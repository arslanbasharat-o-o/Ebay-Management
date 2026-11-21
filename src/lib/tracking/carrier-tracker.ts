import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { integrationSettings, rmaRecords, rmaTrackingEvents } from "@/lib/db/schema";
import { decryptIntegrationSecret } from "@/lib/settings/integration-secret";
import { handleCarrierDeliveryUpdate } from "@/lib/receiving/session";
import type { Carrier } from "@/lib/shipping/engine";
import { publishWorkflowNotification } from "@/lib/notifications/service";
import { ROLES } from "@/lib/rbac/roles";
import { query17Track, TrackingError } from "./seventeen-track";
export { TrackingError } from "./seventeen-track";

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

export function normalizeTrackingNumber(value: string | null | undefined): string {
  return (value ?? "").replace(/[\s.-]/g, "").trim().toUpperCase();
}

/**
 * Recognizes carrier based on barcode / tracking number standards.
 */
export function detectCarrier(trackingNumber: string, explicitCarrier?: Carrier | string | null): Carrier {
  if (explicitCarrier) {
    const norm = explicitCarrier.trim().toUpperCase();
    if (norm === "OTHER") return "OTHER";
    if (norm.includes("USPS") || norm.includes("POSTAL")) return "USPS";
    if (norm.includes("UPS") || norm.includes("UNITED PARCEL")) return "UPS";
    if (norm.includes("FEDEX")) return "FEDEX";
    if (norm.includes("DHL")) return "DHL";
  }

  const num = normalizeTrackingNumber(trackingNumber);
  if (/^1Z[0-9A-Z]{16}$/i.test(num) || /^T\d{10}$/i.test(num)) {
    return "UPS";
  }
  if (/^(9[2-5]\d{20}|\d{20}|\d{22}|[A-Z]{2}\d{9}[A-Z]{2})$/i.test(num)) {
    return "USPS";
  }
  if (/^(\d{12}|\d{15}|96\d{20})$/i.test(num)) {
    return "FEDEX";
  }
  if (/^(\d{10}|GM\d{16})$/i.test(num)) {
    return "DHL";
  }
  return "OTHER";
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
