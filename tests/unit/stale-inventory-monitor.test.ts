import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  getStaleInventoryData,
  dispatchStaleInventoryNotifications,
} from "@/lib/inventory/stale-inventory-monitor";
import { getUserActivityReport } from "@/lib/reports/user-activity";
import { NextRequest } from "next/server";
import { GET as getStaleRoute, POST as postStaleRoute } from "@/app/api/reports/stale-inventory/route";
import { GET as getUserActivityRoute } from "@/app/api/reports/user-activity/route";

describe("Stale Inventory Monitor & Notification Engine", () => {
  it("computes stale items and summary structures without throwing", async () => {
    const data = await getStaleInventoryData({ thresholdDays: 10 });

    expect(data).toBeDefined();
    expect(Array.isArray(data.staleItems)).toBe(true);
    expect(data.summary).toBeDefined();
    expect(typeof data.summary.totalStaleItems).toBe("number");
    expect(typeof data.summary.stale10DaysCount).toBe("number");
    expect(typeof data.summary.stale15DaysCount).toBe("number");
    expect(typeof data.summary.totalValuationTiedUpCents).toBe("number");
    expect(typeof data.summary.affectedAccountsCount).toBe("number");
  });

  it("handles tier filters (WARNING_10 vs CRITICAL_15)", async () => {
    const warningData = await getStaleInventoryData({ tier: "WARNING_10" });
    for (const item of warningData.staleItems) {
      expect(item.tier).toBe("WARNING_10_DAYS");
      expect(item.daysWithoutOrder).toBeGreaterThanOrEqual(10);
      expect(item.daysWithoutOrder).toBeLessThan(15);
    }

    const criticalData = await getStaleInventoryData({ tier: "CRITICAL_15" });
    for (const item of criticalData.staleItems) {
      expect(item.tier).toBe("CRITICAL_15_DAYS");
      expect(item.daysWithoutOrder).toBeGreaterThanOrEqual(15);
    }
  });

  it("dispatches unsold notifications and respects 24h deduplication", async () => {
    const res1 = await dispatchStaleInventoryNotifications({ thresholdDays: 10 });
    expect(res1.success).toBe(true);
    expect(typeof res1.dispatchedCount).toBe("number");
    expect(typeof res1.skippedCount).toBe("number");

    // Second call immediately after should deduplicate already dispatched alerts
    const res2 = await dispatchStaleInventoryNotifications({ thresholdDays: 10 });
    expect(res2.success).toBe(true);
    // If there were dispatched items in call 1, they should now be skipped
    if (res1.dispatchedCount > 0) {
      expect(res2.dispatchedCount).toBe(0);
      expect(res2.skippedCount).toBeGreaterThanOrEqual(res1.dispatchedCount);
    }
  });

  it("GET /api/reports/stale-inventory handles authenticated test headers", async () => {
    const req = new NextRequest("http://localhost:3000/api/reports/stale-inventory?thresholdDays=10", {
      headers: {
        "x-user-id": "test-admin",
        "x-user-role": "ADMIN",
      },
    });

    const res = await getStaleRoute(req);
    expect(res.status).toBe(200);

    const json = await res.json();
    expect(json.success).toBe(true);
    expect(Array.isArray(json.staleItems)).toBe(true);
    expect(json.summary).toBeDefined();
  });

  it("POST /api/reports/stale-inventory dispatches alerts for authorized manager/admin", async () => {
    const req = new NextRequest("http://localhost:3000/api/reports/stale-inventory", {
      method: "POST",
      headers: {
        "x-user-id": "test-admin",
        "x-user-role": "ADMIN",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ thresholdDays: 10 }),
    });

    const res = await postStaleRoute(req);
    expect(res.status).toBe(200);

    const json = await res.json();
    expect(json.success).toBe(true);
    expect(typeof json.dispatchedCount).toBe("number");
  });

  it("POST /api/reports/stale-inventory rejects unauthorized role", async () => {
    const req = new NextRequest("http://localhost:3000/api/reports/stale-inventory", {
      method: "POST",
      headers: {
        "x-user-id": "test-viewer",
        "x-user-role": "VIEW_ONLY",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ thresholdDays: 10 }),
    });

    const res = await postStaleRoute(req);
    expect(res.status).toBe(403);
  });
});

describe("User Performance & Activity Report Engine", () => {
  it("compiles user activity data and aggregates without throwing", async () => {
    const data = await getUserActivityReport();

    expect(data).toBeDefined();
    expect(Array.isArray(data.users)).toBe(true);
    expect(data.summary).toBeDefined();
    expect(typeof data.summary.totalTeamMembers).toBe("number");
    expect(typeof data.summary.activeMembers).toBe("number");
    expect(typeof data.summary.totalRMAsHandled).toBe("number");
    expect(typeof data.summary.totalInspections).toBe("number");
    expect(typeof data.summary.totalShipments).toBe("number");
  });

  it("GET /api/reports/user-activity handles authenticated request", async () => {
    const req = new NextRequest("http://localhost:3000/api/reports/user-activity", {
      headers: {
        "x-user-id": "test-admin",
        "x-user-role": "ADMIN",
      },
    });

    const res = await getUserActivityRoute(req);
    expect(res.status).toBe(200);

    const json = await res.json();
    expect(json.success).toBe(true);
    expect(Array.isArray(json.users)).toBe(true);
    expect(json.summary).toBeDefined();
  });
});
