import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { detectCarrier, normalizeTrackingNumber, trackShipment } from "@/lib/tracking/carrier-tracker";
import { normalize17TrackStatus, query17Track } from "@/lib/tracking/seventeen-track";

const { settingLookup } = vi.hoisted(() => ({ settingLookup: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: { query: { integrationSettings: { findFirst: settingLookup } } } }));
vi.mock("@/lib/settings/integration-secret", () => ({ decryptIntegrationSecret: (value: string) => value.replace("encrypted:", "") }));
const response = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
const accepted = (info: unknown) => ({ code: 0, data: { accepted: [{ number: "9400111899223190001234", carrier: 21051, track_info: info }], rejected: [] } });
const rejected = (code: number, message?: string) => ({
  code: 0,
  data: { accepted: [], rejected: [{ number: "9400111899223190001234", error: { code, ...(message ? { message } : {}) } }] },
});
const number = "9400111899223190001234";

describe("17TRACK carrier tracking", () => {
  beforeEach(() => { settingLookup.mockResolvedValue(undefined); vi.stubEnv("TRACKING_17TRACK_API_KEY", ""); });
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.clearAllMocks(); });

  it.each([
    ["1Z9999999999999999", "UPS"], [number, "USPS"], ["EA123456789US", "USPS"],
    ["123456789012", "FEDEX"], ["961101901234567", "FEDEX"], ["1234567890", "DHL"], ["UNKNOWN123", "OTHER"],
  ])("recognizes %s as %s", (input, carrier) => expect(detectCarrier(input)).toBe(carrier));
  it("honors explicit carrier hints", () => expect(detectCarrier("634783748475845", "USPS")).toBe("USPS"));
  it("normalizes input", () => { expect(normalizeTrackingNumber(" 9400-1118.9922 3190-0012-34 ")).toBe(number); expect(normalizeTrackingNumber(null)).toBe(""); });
  it.each(["NotFound", "Unknown", "NotDelivered", "Arrived at destination"])("does not fabricate delivery or transit for %s", (status) => expect(normalize17TrackStatus(status)).toBe("UNKNOWN"));
  it("maps structured statuses without treating pickup as delivery", () => {
    expect(normalize17TrackStatus("Delivered")).toBe("DELIVERED");
    expect(normalize17TrackStatus("InTransit", "InTransit_PickedUp")).toBe("ACCEPTED");
    expect(normalize17TrackStatus("AvailableForPickup")).toBe("EXCEPTION");
  });
  it("requires configuration without sending any request", async () => {
    const fetchMock = vi.fn(); vi.stubGlobal("fetch", fetchMock);
    await expect(trackShipment(number)).rejects.toMatchObject({ statusCode: 503 });
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("prefers the encrypted Settings key over the environment", async () => {
    settingLookup.mockResolvedValue({ encryptedValue: "encrypted:settings-key" });
    vi.stubEnv("TRACKING_17TRACK_API_KEY", "environment-key");
    const fetchMock = vi.fn().mockResolvedValue(response(accepted(null))); vi.stubGlobal("fetch", fetchMock);
    await trackShipment(number);
    expect(fetchMock.mock.calls[0]![1].headers["17token"]).toBe("settings-key");
    expect(fetchMock.mock.calls[0]![0]).toBe("https://api.17track.net/track/v2.4/gettrackinfo");
  });
  it("registers only unregistered numbers and shows pending without invented scans or dates", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(response(rejected(-18019902)))
      .mockResolvedValueOnce(response(accepted(null))).mockResolvedValueOnce(response(accepted(null)));
    vi.stubGlobal("fetch", fetchMock);
    const result = await query17Track(number, "USPS", "key");
    expect(fetchMock.mock.calls.map(([url]) => url.split("/").at(-1))).toEqual(["gettrackinfo", "register", "gettrackinfo"]);
    expect(result).toMatchObject({ status: "UNKNOWN", eventAt: null, deliveredAt: null, events: [] });
  });
  it("preserves distinct scans, removes exact duplicates and rejects invalid event dates", async () => {
    const scan = { stage: "InTransit", description: "Arrived at facility", location: "TX", time_utc: "2026-11-20T12:00:00Z" };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response(accepted({
      latest_status: { status: "InTransit" }, latest_event: scan,
      tracking: { providers: [{ events: [scan, { ...scan, location: "CA", time_utc: "2026-11-19T12:00:00Z" }, { ...scan, time_utc: "invalid" }] }] },
    }))));
    const result = await query17Track(number, "USPS", "key");
    expect(result.events).toHaveLength(3);
    expect(result.events[2]!.eventAt).toBeNull();
    expect(result.status).toBe("IN_TRANSIT");
    expect(result.deliveredAt).toBeNull();
  });
  it.each([401, 429, 500])("propagates HTTP %s without fallback providers", async (status) => {
    const fetchMock = vi.fn().mockResolvedValue(response({}, status)); vi.stubGlobal("fetch", fetchMock);
    await expect(query17Track(number, "USPS", "secret-key")).rejects.toMatchObject({ statusCode: 502 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it.each([-18019903, -18019908])("reports provider rejection %s", async (code) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response(rejected(code))));
    await expect(query17Track(number, "USPS", "key")).rejects.toThrow(
      /17TRACK|wrong or unrecognized tracking number/i
    );
  });
  it("reports carrier policy/package restriction -18019823 clearly", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response(rejected(-18019823, "USPS restricted"))));
    await expect(query17Track(number, "USPS", "key")).rejects.toThrow(/paid tracking package/i);
  });
  it("surfaces unhandled rejection reason messages from 17TRACK", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response(rejected(-18019999, "Custom carrier error"))));
    await expect(query17Track(number, "USPS", "key")).rejects.toThrow("Custom carrier error");
  });
  it("rejects malformed responses", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response({ code: 0, data: { accepted: "wrong" } })));
    await expect(query17Track(number, "USPS", "key")).rejects.toThrow("17TRACK");
  });
});
