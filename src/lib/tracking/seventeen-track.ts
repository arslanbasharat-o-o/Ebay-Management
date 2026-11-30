import { z } from "zod";
import type { Carrier } from "@/lib/shipping/engine";
import type { CarrierTrackingResult, NormalizedTrackingEvent, TrackingStatus } from "./carrier-tracker";

export class TrackingError extends Error {
  constructor(message: string, public readonly statusCode = 502) {
    super(message);
    this.name = "TrackingError";
  }
}

// Official 17TRACK carrier codes: https://res.17track.net/asset/carrier/info/apicarrier.all.json
const CARRIER_CODES: Partial<Record<Carrier, number>> = {
  USPS: 21051, UPS: 100002, FEDEX: 100003, DHL: 100001,
};
const eventSchema = z.object({
  stage: z.string().nullish(),
  sub_status: z.string().nullish(),
  description: z.string().nullish(),
  location: z.string().nullish(),
  time_utc: z.string().nullish(),
  time_iso: z.string().nullish(),
}).passthrough();
const responseSchema = z.object({
  code: z.number(),
  data: z.object({
    accepted: z.array(z.object({
      number: z.string(),
      carrier: z.number().optional(),
      track_info: z.object({
        latest_status: z.object({ status: z.string(), sub_status: z.string().nullish() }),
        latest_event: eventSchema.nullish(),
        tracking: z.object({
          providers: z.array(z.object({ events: z.array(eventSchema).nullish() })).nullish(),
        }).nullish(),
      }).nullish(),
    })).default([]),
    rejected: z.array(z.object({
      number: z.string().optional(),
      error: z.object({ code: z.number(), message: z.string().optional() }),
    })).default([]),
  }).optional(),
});

type ProviderEvent = z.infer<typeof eventSchema>;
function eventDate(event?: ProviderEvent | null): Date | null {
  const value = event?.time_utc || event?.time_iso;
  if (!value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

export function normalize17TrackStatus(status?: string | null, subStatus?: string | null): TrackingStatus {
  if (status === "Delivered") return "DELIVERED";
  if (status === "OutForDelivery") return "OUT_FOR_DELIVERY";
  if (status === "InfoReceived") return "LABEL_CREATED";
  if (subStatus === "InTransit_PickedUp" || status === "PickedUp") return "ACCEPTED";
  if (status === "InTransit") return "IN_TRANSIT";
  if (["Exception", "Expired", "DeliveryFailure", "AvailableForPickup", "Returned"].includes(status ?? "")) return "EXCEPTION";
  return "UNKNOWN";
}

async function request17Track(endpoint: "gettrackinfo" | "register", number: string, carrier: Carrier, apiKey: string) {
  let response: Response;
  try {
    response = await fetch(`https://api.17track.net/track/v2.4/${endpoint}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "17token": apiKey },
      body: JSON.stringify([{ number, ...(CARRIER_CODES[carrier] ? { carrier: CARRIER_CODES[carrier] } : {}) }]),
      signal: AbortSignal.timeout(15_000),
      cache: "no-store",
    });
  } catch {
    throw new TrackingError("17TRACK could not be reached. Try again.");
  }
  if (!response.ok) {
    throw new TrackingError(response.status === 401 || response.status === 403
      ? "17TRACK rejected the API key. Check it in Settings."
      : response.status === 429
        ? "17TRACK request limit reached. Try again later."
        : "17TRACK is unavailable. Try again later.");
  }
  const parsed = responseSchema.safeParse(await response.json().catch(() => null));
  if (!parsed.success || parsed.data.code !== 0 || !parsed.data.data) {
    throw new TrackingError("17TRACK rejected the request. Check your API key and account quota.");
  }
  return parsed.data.data;
}

function rejectRequest(error: { code: number; message?: string }): never {
  if (error.code === -18019903) {
    throw new TrackingError(
      "You entered a wrong or unrecognized tracking number for the selected delivery company. Verify the tracking number and carrier, then retry.",
      400
    );
  }
  if (error.code === -18019904 || error.code === -18019905 || error.code === -18019906 || error.code === -18010002) {
    throw new TrackingError(
      "You entered an invalid tracking number. Check the digits and delivery company, then try again.",
      400
    );
  }
  if (error.code === -18019907 || error.code === -18019908) {
    throw new TrackingError("17TRACK quota exceeded. Check your 17TRACK account.");
  }
  if (error.code === -18019823) {
    throw new TrackingError(
      "17TRACK requires an active paid tracking package for this carrier. Purchase a 17TRACK package or open the carrier tracking link."
    );
  }
  const detail = error.message?.trim();
  throw new TrackingError(
    detail
      ? `17TRACK rejected this tracking number: ${detail.slice(0, 200)}`
      : "You entered a wrong tracking number or 17TRACK could not verify it. Check the number and delivery company.",
    400
  );
}

export async function query17Track(number: string, carrier: Carrier, apiKey: string): Promise<CarrierTrackingResult> {
  let data = await request17Track("gettrackinfo", number, carrier, apiKey);
  const rejection = data.rejected.find((item) => !item.number || item.number === number);
  if (rejection?.error.code === -18019902) {
    const registration = await request17Track("register", number, carrier, apiKey);
    const error = registration.rejected.find((item) => !item.number || item.number === number)?.error;
    if (error && error.code !== -18019901) rejectRequest(error);
    if (!error && !registration.accepted.some((item) => item.number === number)) {
      throw new TrackingError("17TRACK did not confirm registration. Try again.");
    }
    if (process.env.NODE_ENV !== "test") {
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
    data = await request17Track("gettrackinfo", number, carrier, apiKey);
  } else if (rejection && rejection.error.code !== -18019909) {
    rejectRequest(rejection.error);
  }
  const pendingError = data.rejected.find((item) => !item.number || item.number === number)?.error;
  if (pendingError && ![-18019902, -18019909].includes(pendingError.code)) rejectRequest(pendingError);
  const record = data.accepted.find((item) => item.number === number);
  if (!record && !pendingError) throw new TrackingError("17TRACK returned no matching tracking record. Try again.");
  const info = record?.track_info;
  const sourceEvents = (info?.tracking?.providers ?? []).flatMap((provider) => provider.events ?? []);
  if (info?.latest_event) sourceEvents.push(info.latest_event);
  const seen = new Set<string>();
  const events: NormalizedTrackingEvent[] = sourceEvents.map((event) => ({
    status: normalize17TrackStatus(event.stage, event.sub_status),
    subStatus: event.sub_status,
    description: event.description || event.sub_status || event.stage || "Carrier scan",
    location: event.location,
    eventAt: eventDate(event),
    rawPayload: event,
  })).filter((event) => {
    const key = JSON.stringify([event.status, event.description, event.location ?? null, event.eventAt]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).sort((a, b) => (b.eventAt?.getTime() ?? 0) - (a.eventAt?.getTime() ?? 0));
  const status = normalize17TrackStatus(info?.latest_status.status, info?.latest_status.sub_status);
  const latest = info?.latest_event;
  const resolvedCarrier = (Object.entries(CARRIER_CODES).find(([, code]) => code === record?.carrier)?.[0] as Carrier | undefined) ?? carrier;
  return {
    success: true,
    trackingNumber: number,
    carrier: resolvedCarrier,
    status,
    statusDetail: latest?.description || info?.latest_status.sub_status || "Awaiting carrier scans from 17TRACK",
    location: latest?.location ?? null,
    eventAt: eventDate(latest),
    deliveredAt: status === "DELIVERED" ? eventDate(latest) : null,
    events,
  };
}

export interface SeventeenTrackQuota {
  quotaTotal: number;
  quotaUsed: number;
  quotaRemain: number;
  maxTrackDaily: number;
}

export async function validate17TrackApiKey(apiKey: string): Promise<SeventeenTrackQuota> {
  let response: Response;
  try {
    response = await fetch("https://api.17track.net/track/v2.4/getquota", {
      method: "POST", headers: { "Content-Type": "application/json", "17token": apiKey },
      body: "[]", signal: AbortSignal.timeout(15_000), cache: "no-store",
    });
  } catch { throw new TrackingError("17TRACK could not be reached. The key was not changed."); }
  const body = await response.json().catch(() => null);
  if (!response.ok || body?.code !== 0 || typeof body?.data?.quota_remain !== "number") {
    throw new TrackingError("17TRACK rejected the API key. The saved key was not changed.", 400);
  }
  return {
    quotaTotal: Number(body.data.quota_total ?? 0),
    quotaUsed: Number(body.data.quota_used ?? 0),
    quotaRemain: Number(body.data.quota_remain ?? 0),
    maxTrackDaily: Number(body.data.max_track_daily ?? 0),
  };
}
