import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  ebayAccounts,
  inventoryBalances,
  inventoryMovements,
  inventoryProducts,
  notifications,
  outboundShipments,
  shipmentTrackingEvents,
  users,
} from "@/lib/db/schema";
import { executeInventoryMovement } from "@/lib/inventory/ledger";
import { getDefaultLocationId } from "@/lib/warehouse/default-location";
import {
  confirmDispatch,
  confirmPacking,
  confirmPickLines,
  createShipmentOrder,
  getShipmentById,
  listShipments,
} from "@/lib/shipping/engine";
import {
  refreshOutboundShipmentTracking,
  TrackingError,
  updateOutboundShipmentTracking,
} from "@/lib/tracking/carrier-tracker";
import type { UserSessionContext } from "@/lib/rbac/permissions";

const run = randomUUID();
const actorId = randomUUID();
const accountId = randomUUID();
const sku = `TRK-SHP-${run.slice(0, 8)}`.toUpperCase();
const createdShipmentIds: string[] = [];
let stockAreaId: string;

const adminContext: UserSessionContext = {
  userId: actorId,
  email: `${actorId}@test.internal`,
  role: "DEVELOPER",
  roles: ["DEVELOPER", "ADMIN"],
  assignedAccountIds: [],
  assignedLocationIds: [],
};

const originalApiKey = process.env.TRACKING_17TRACK_API_KEY;
const originalFetch = global.fetch;

describe("outbound shipment 17TRACK persistence & delivered lifecycle", () => {
  beforeAll(async () => {
    process.env.TRACKING_17TRACK_API_KEY = "test-17track-key";
    await db.insert(users).values({
      id: actorId,
      name: "Tracking Tester",
      email: `${actorId}@test.internal`,
      role: "DEVELOPER",
      roles: ["DEVELOPER", "ADMIN"],
    });
    await db.insert(ebayAccounts).values({
      id: accountId,
      accountName: `Acct ${run}`,
      accountCode: `TRK-${run.slice(0, 6)}`,
      sellerUsername: `seller-${run}`,
    });
    stockAreaId = await getDefaultLocationId("AVAILABLE_STOCK");
    await db.insert(inventoryProducts).values({ sku, name: sku, createdBy: actorId });
    await executeInventoryMovement({
      sku,
      quantity: 5,
      destinationLocationId: stockAreaId,
      destinationState: "AVAILABLE",
      movementType: "MANUAL_RECEIPT",
      sourceReferenceType: "MANUAL_STOCK_RECEIPT",
      sourceReferenceId: run,
      actorId,
      reason: "Shipment tracking test seed",
      idempotencyKey: `trk-seed:${sku}`,
    });
  }, 20_000);

  afterEach(() => {
    global.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    process.env.TRACKING_17TRACK_API_KEY = originalApiKey;
    if (createdShipmentIds.length) {
      await db.delete(notifications).where(inArray(notifications.linkUrl, createdShipmentIds.map((id) => `/shipping/${id}`)));
      await db.delete(outboundShipments).where(inArray(outboundShipments.id, createdShipmentIds));
    }
    await db.delete(inventoryMovements).where(eq(inventoryMovements.sku, sku));
    await db.delete(inventoryBalances).where(eq(inventoryBalances.sku, sku));
    await db.delete(inventoryProducts).where(eq(inventoryProducts.sku, sku));
    await db.delete(users).where(eq(users.id, actorId));
    await db.delete(ebayAccounts).where(eq(ebayAccounts.id, accountId));
  });

  it("persists 17TRACK scan history across reloads, transitions DISPATCHED -> DELIVERED, and allows correcting wrong tracking numbers", async () => {
    const created = await createShipmentOrder({
      ebayAccountId: accountId,
      customerName: "Tracking Buyer",
      shippingAddress: { name: "Tracking Buyer", street1: "100 Congress Ave", city: "Austin", state: "TX", postalCode: "78701", country: "US" },
      actorId,
      userContext: adminContext,
      items: [{ sku, quantity: 1, locationId: stockAreaId }],
      idempotencyKey: `trk-create:${run}`,
    });
    createdShipmentIds.push(created.id);

    await confirmPickLines({
      shipmentId: created.id,
      actorId,
      userContext: adminContext,
      picks: created.items.map((item) => ({ itemId: item.id, quantity: 1, locationId: stockAreaId })),
    });
    await confirmPacking({
      shipmentId: created.id,
      actorId,
      userContext: adminContext,
      packageWeight: 2,
      dimensions: { length: 10, width: 8, height: 6 },
    });
    await confirmDispatch({
      shipmentId: created.id,
      carrier: "UPS",
      trackingNumber: "1Z9999999999999999",
      actorId,
      userContext: adminContext,
    });

    // 1. 17TRACK rejects wrong tracking number -> saved in DB and thrown cleanly
    global.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          code: 0,
          data: { accepted: [], rejected: [{ number: "1Z9999999999999999", error: { code: -18019904, message: "Invalid format" } }] },
        }),
        { status: 200 }
      )
    ) as unknown as typeof fetch;

    await expect(refreshOutboundShipmentTracking(created.id, actorId)).rejects.toThrow(TrackingError);
    const withError = await getShipmentById(created.id);
    expect(withError.trackingRegistrationError).toContain("invalid tracking number");

    // 2. Correct tracking number -> clears error, updates to Delivered on 17TRACK scan
    global.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          code: 0,
          data: {
            accepted: [
              {
                number: "1Z0B8V360318898320",
                carrier: 100002,
                track_info: {
                  latest_status: { status: "Delivered", sub_status: "Delivered_Other" },
                  latest_event: {
                    stage: "Delivered",
                    description: "Delivered at front door",
                    location: "AUSTIN, TX",
                    time_utc: "2026-11-30T14:00:00Z",
                  },
                  tracking: {
                    providers: [
                      {
                        events: [
                          {
                            stage: "InTransit",
                            description: "Arrived at Austin facility",
                            location: "AUSTIN, TX",
                            time_utc: "2026-11-30T08:00:00Z",
                          },
                        ],
                      },
                    ],
                  },
                },
              },
            ],
            rejected: [],
          },
        }),
        { status: 200 }
      )
    ) as unknown as typeof fetch;

    const updated = await updateOutboundShipmentTracking(
      created.id,
      { carrier: "UPS", trackingNumber: "1Z0B8V360318898320" },
      adminContext
    );
    expect(updated.trackingWarning).toBeUndefined();

    // Reload via getShipmentById — tracking & DELIVERED state persist cleanly!
    const reloaded = await getShipmentById(created.id) as any;
    expect(reloaded.status).toBe("DELIVERED");
    expect(reloaded.trackingStatus).toBe("DELIVERED");
    expect(reloaded.trackingStatusDetail).toBe("Delivered at front door");
    expect(reloaded.trackingRegistrationError).toBeNull();
    expect(reloaded.deliveredAt).toBeTruthy();
    expect(reloaded.trackingEvents.length).toBe(2);

    // Appears in Delivered filter!
    const deliveredList = await listShipments({ status: "DELIVERED", search: "1Z0B8V360318898320", userContext: adminContext });
    expect(deliveredList.shipments.some((s) => s.id === created.id)).toBe(true);

    const storedEvents = await db.select().from(shipmentTrackingEvents).where(eq(shipmentTrackingEvents.shipmentId, created.id));
    expect(storedEvents.length).toBe(2);
  });
});
