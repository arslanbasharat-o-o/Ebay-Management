import { createHash, timingSafeEqual } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { rmaRecords, rmaTrackingEvents } from "@/lib/db/schema";
import { handleCarrierDeliveryUpdate } from "@/lib/receiving/session";
import type { Carrier } from "@/lib/shipping/engine";
import { publishWorkflowNotification } from "@/lib/notifications/service";
import { ROLES } from "@/lib/rbac/roles";
import { get17TrackApiKey } from "@/lib/tracking/17track-settings";

const API_ROOT = "https://api.17track.net/track/v2.4";

type ProviderObject = Record<string, any>;

function normalizeTrackingNumber(value: string | null | undefined): string {
  return (value ?? "").trim().toUpperCase();
}

async function request17Track<T>(path: string, key: string, body: unknown): Promise<T> {
  const response = await fetch(`${API_ROOT}/${path}`, {
    method: "POST",
    headers: {
      "17token": key,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  const payload = await response.json().catch(() => null) as ProviderObject | null;
  if (!response.ok) {
    throw new Error(`17TRACK returned HTTP ${response.status}.`);
  }
  if (!payload || (payload.code !== undefined && payload.code !== 0)) {
    const providerError = payload?.data?.errors?.[0];
    throw new Error(providerError?.message || `17TRACK rejected the ${path} request.`);
  }
  return payload as T;
}

function registrationError(payload: ProviderObject, trackingNumber: string): ProviderObject | undefined {
  const result = payload.data?.rejected?.find(
    (item: ProviderObject) => normalizeTrackingNumber(item.number) === normalizeTrackingNumber(trackingNumber)
  );
  return result?.error;
}

async function saveRegistrationResult(
  rmaId: string,
  trackingNumber: string,
  values: { trackingRegisteredAt: Date | null; trackingRegistrationError: string | null }
): Promise<void> {
  await db
    .update(rmaRecords)
    .set({ ...values, updatedAt: new Date() })
    .where(and(
      eq(rmaRecords.id, rmaId),
      sql`upper(trim(coalesce(${rmaRecords.trackingNumber}, ''))) = ${normalizeTrackingNumber(trackingNumber)}`
    ));
}

/** Registers an RMA tracking number and records any provider setup or response issue. */
export async function registerRmaTracking(
  rmaId: string,
  trackingNumber: string | null | undefined
): Promise<{ registered: boolean; error: string | null }> {
  const number = trackingNumber?.trim() ?? "";
  if (!number) {
    return { registered: false, error: null };
  }

  const key = await get17TrackApiKey().catch(() => null);
  if (!key) {
    const message = "Tracking provider isn't configured. Save the 17TRACK API key in Settings.";
    await saveRegistrationResult(rmaId, number, {
      trackingRegisteredAt: null,
      trackingRegistrationError: message,
    });
    return { registered: false, error: message };
  }

  try {
    const registration = await request17Track<ProviderObject>("register", key, [
      { number, lang: "en", tag: rmaId },
    ]);
    const accepted = registration.data?.accepted?.some(
      (item: ProviderObject) => normalizeTrackingNumber(item.number) === normalizeTrackingNumber(number)
    );

    if (!accepted) {
      const rejected = registrationError(registration, number);
      if (rejected?.code === -18019901) {
        const updated = await request17Track<ProviderObject>("changeinfo", key, [
          { number, items: { lang: "en", tag: rmaId } },
        ]);
        const changed = updated.data?.accepted?.some(
          (item: ProviderObject) => normalizeTrackingNumber(item.number) === normalizeTrackingNumber(number)
        );
        if (changed) {
          await saveRegistrationResult(rmaId, number, {
            trackingRegisteredAt: new Date(),
            trackingRegistrationError: null,
          });
          return { registered: true, error: null };
        }
        throw new Error(registrationError(updated, number)?.message || "17TRACK couldn't update the existing tracking registration.");
      }
      throw new Error(rejected?.message || "17TRACK didn't accept this tracking number.");
    }

    await saveRegistrationResult(rmaId, number, {
      trackingRegisteredAt: new Date(),
      trackingRegistrationError: null,
    });
    return { registered: true, error: null };
  } catch (error) {
    const message = error instanceof Error ? error.message : "17TRACK registration failed.";
    await saveRegistrationResult(rmaId, number, {
      trackingRegisteredAt: null,
      trackingRegistrationError: message,
    });
    return { registered: false, error: message };
  }
}

export async function verify17TrackSignature(rawBody: string, signature: string | null): Promise<boolean> {
  const key = await get17TrackApiKey().catch(() => null);
  if (!key || !signature) return false;
  const expected = createHash("sha256").update(`${rawBody}/${key}`, "utf8").digest();
  let received: Buffer;
  try {
    received = Buffer.from(signature.trim(), "hex");
  } catch {
    return false;
  }
  return received.length === expected.length && timingSafeEqual(received, expected);
}

function mapCarrier(name: string | undefined): Carrier | undefined {
  const normalized = name?.toUpperCase() ?? "";
  if (normalized.includes("USPS") || normalized.includes("POSTAL")) return "USPS";
  if (normalized.includes("UPS") || normalized.includes("UNITED PARCEL")) return "UPS";
  if (normalized.includes("FEDEX")) return "FEDEX";
  if (normalized.includes("DHL")) return "DHL";
  return undefined;
}

function parseEventDate(value: unknown): Date | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function providerEventKey(
  rmaId: string,
  trackingNumber: string,
  event: ProviderObject
): string {
  const stableValue = [
    rmaId,
    normalizeTrackingNumber(trackingNumber),
    event.stage ?? event.sub_status ?? "",
    event.time_utc ?? event.time_iso ?? "",
    event.description_translation?.description ?? event.description ?? "",
    event.location ?? "",
  ].join("|");
  return createHash("sha256").update(stableValue).digest("hex");
}

async function findRmaForTrackingUpdate(data: ProviderObject, trackingNumber: string) {
  const tag = typeof data.tag === "string" ? data.tag.trim() : "";
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(tag)) {
    const tagged = await db.query.rmaRecords.findFirst({ where: eq(rmaRecords.id, tag) });
    if (tagged && normalizeTrackingNumber(tagged.trackingNumber) === normalizeTrackingNumber(trackingNumber)) {
      return tagged;
    }
  }

  const matches = await db
    .select()
    .from(rmaRecords)
    .where(sql`upper(trim(coalesce(${rmaRecords.trackingNumber}, ''))) = ${normalizeTrackingNumber(trackingNumber)}`)
    .limit(2);
  return matches.length === 1 ? matches[0] : null;
}

/** Persists a signed 17TRACK update and advances only carrier delivery state. */
export async function process17TrackWebhookPayload(payload: ProviderObject): Promise<void> {
  if (payload.event !== "TRACKING_UPDATED") return;
  const dataItems: ProviderObject[] = Array.isArray(payload.data)
    ? payload.data
    : Array.isArray(payload.data?.accepted)
      ? payload.data.accepted
      : [payload.data];

  for (const data of dataItems) {
    const trackingNumber = typeof data?.number === "string" ? data.number.trim() : "";
    if (!trackingNumber) continue;

    const rma = await findRmaForTrackingUpdate(data, trackingNumber);
    if (!rma) continue;

    const trackInfo = data.track_info ?? {};
    const latestStatus = trackInfo.latest_status ?? {};
    const latestEvent = trackInfo.latest_event ?? {};
    const providers = trackInfo.tracking?.providers ?? [];
    const carrierName = providers.find((item: ProviderObject) => item.provider?.name)?.provider?.name;
    const carrier = mapCarrier(carrierName);
    const status = typeof latestStatus.status === "string" ? latestStatus.status : "Unknown";
    const subStatus = typeof latestStatus.sub_status === "string" ? latestStatus.sub_status : null;
    const statusDetail = [latestStatus.sub_status_descr, latestEvent.description_translation?.description, latestEvent.description]
      .find((value) => typeof value === "string" && value.trim()) ?? null;
    const eventAt = parseEventDate(latestEvent.time_utc || latestEvent.time_iso);
    const location = typeof latestEvent.location === "string" ? latestEvent.location : null;
    const providerEvents = providers.flatMap((provider: ProviderObject) =>
      Array.isArray(provider.events) ? provider.events : []
    );
    const events = providerEvents.length > 0
      ? providerEvents
      : latestEvent && Object.keys(latestEvent).length > 0
        ? [latestEvent]
        : [];

    await db.transaction(async (tx) => {
      const [currentRma] = await tx
        .select()
        .from(rmaRecords)
        .where(eq(rmaRecords.id, rma.id))
        .for("update");
      if (!currentRma || normalizeTrackingNumber(currentRma.trackingNumber) !== normalizeTrackingNumber(trackingNumber)) {
        return;
      }

      await tx
        .update(rmaRecords)
        .set({
          trackingStatus: status,
          trackingStatusDetail: statusDetail ? String(statusDetail) : subStatus,
          trackingEventAt: eventAt,
          trackingUpdatedAt: new Date(),
          ...(carrier ? { carrier } : {}),
          updatedAt: new Date(),
        })
        .where(eq(rmaRecords.id, rma.id));

      if (events.length > 0) {
        await tx
          .insert(rmaTrackingEvents)
          .values(events.map((event: ProviderObject) => ({
            rmaId: rma.id,
            provider: "17TRACK",
            providerEventKey: providerEventKey(rma.id, trackingNumber, event),
            carrier: carrier ?? rma.carrier,
            status: String(event.stage ?? status),
            subStatus: typeof event.sub_status === "string" ? event.sub_status : subStatus,
            description: String(event.description_translation?.description ?? event.description ?? statusDetail ?? status),
            location: typeof event.location === "string" ? event.location : null,
            eventAt: parseEventDate(event.time_utc || event.time_iso),
            rawPayload: event as Record<string, unknown>,
          })))
          .onConflictDoNothing({ target: rmaTrackingEvents.providerEventKey });
      }

      if (
        status.toLowerCase() === "delivered" &&
        ["DRAFT", "ACCEPTED", "AWAITING_SHIPMENT", "IN_TRANSIT"].includes(currentRma.status)
      ) {
        await handleCarrierDeliveryUpdate({
          rmaId: currentRma.id,
          actorId: currentRma.createdBy,
          trackingNumber,
          carrier: carrier ?? undefined,
          notes: statusDetail ? String(statusDetail) : "17TRACK marked the package delivered.",
        }, tx);
        await publishWorkflowNotification({
          category: "INTAKE",
          type: "RMA_CARRIER_DELIVERED",
          title: "Return delivered; check-in needed",
          message: `${currentRma.rmaNumber} was marked delivered by the carrier and is waiting for physical check-in.`,
          linkUrl: `/receiving/${currentRma.id}`,
          roles: [ROLES.WAREHOUSE_STAFF],
          userIds: [currentRma.createdBy],
          actorName: "17TRACK",
        }, tx);
      }
    });
  }
}
