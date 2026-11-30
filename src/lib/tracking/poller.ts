import { randomUUID } from "node:crypto";
import { and, asc, inArray, isNotNull, lt, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { rmaRecords } from "@/lib/db/schema";
import { redis } from "@/lib/redis";
import { get17TrackApiKey, refreshRmaTracking } from "./carrier-tracker";

declare global {
  var __trackingPoller: ReturnType<typeof setInterval> | undefined;
}

export async function pollReturnTracking(): Promise<void> {
  if (!await get17TrackApiKey()) return;
  const owner = randomUUID();
  const lockKey = "tracking:17track:poll-lock";
  if (!await redis.set(lockKey, owner, "EX", 600, "NX")) return;
  try {
    const now = Date.now();
    const due = await db.select({ id: rmaRecords.id }).from(rmaRecords).where(and(
      isNotNull(rmaRecords.trackingNumber),
      sql`${rmaRecords.isArchived} = false`,
      inArray(rmaRecords.status, ["DRAFT", "AWAITING_SUPPLIER_APPROVAL", "ACCEPTED", "AWAITING_SHIPMENT", "IN_TRANSIT", "DELIVERED_AWAITING_PHYSICAL_RECEIPT"]),
      sql`coalesce(${rmaRecords.trackingStatus}, '') <> 'DELIVERED'`,
      or(
        sql`${rmaRecords.trackingUpdatedAt} is null`,
        lt(rmaRecords.trackingUpdatedAt, new Date(now - 5 * 60_000)),
        and(
          sql`coalesce(${rmaRecords.trackingStatus}, 'UNKNOWN') in ('', 'UNKNOWN')`,
          sql`coalesce(${rmaRecords.trackingRegistrationError}, '') in ('', 'Carrier scans not yet available')`,
          lt(rmaRecords.trackingUpdatedAt, new Date(now - 2 * 60_000)),
        ),
      ),
    )).orderBy(sql`${rmaRecords.trackingUpdatedAt} asc nulls first`, asc(rmaRecords.createdAt)).limit(10);
    for (const record of due) {
      try { await refreshRmaTracking(record.id); }
      catch (error) {
        console.warn(`[17TRACK poll] RMA ${record.id}:`, error instanceof Error ? error.message : "Tracking failed");
      }
      // Stay below 17TRACK's request limits, including a first registration.
      await new Promise((resolve) => setTimeout(resolve, 1100));
    }
  } finally {
    await redis.eval("if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) end return 0", 1, lockKey, owner);
  }
}

export function startTrackingPoller(): void {
  if (globalThis.__trackingPoller) return;
  const tick = () => {
    void pollReturnTracking().catch((error) => {
      console.warn("[17TRACK poll] Batch failed:", error instanceof Error ? error.message : "Tracking services unavailable.");
    });
  };
  setTimeout(tick, 5_000).unref();
  globalThis.__trackingPoller = setInterval(tick, 60_000);
  globalThis.__trackingPoller.unref();
}
