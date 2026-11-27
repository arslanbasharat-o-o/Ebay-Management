import { describe, it, expect } from "vitest";
import { getReportsAnalytics } from "@/lib/reports/analytics";
import type { UserSessionContext } from "@/lib/rbac/permissions";
import { NextRequest } from "next/server";
import { GET as getAnalyticsRoute } from "@/app/api/reports/analytics/route";

describe("Reports Analytics API & Valuation Calculations", () => {
  const adminContext: UserSessionContext = {
    userId: "admin-user-id",
    role: "ADMIN",
    email: "admin@txparts.com",
    assignedAccountIds: [],
    assignedLocationIds: [],
    permissions: ["REPORT_VIEW_ALL", "REPORT_VIEW_SCOPED", "REPORT_EXPORT"],
  };

  it("calculates summary metrics and trend over time without throwing", async () => {
    const analytics = await getReportsAnalytics({}, adminContext);

    expect(analytics).toBeDefined();
    expect(analytics.summary).toBeDefined();
    expect(typeof analytics.summary.totalInventoryValuationCents).toBe("number");
    expect(typeof analytics.summary.totalReturnsValueCents).toBe("number");
    expect(typeof analytics.summary.restockedRecoveryCents).toBe("number");
    expect(typeof analytics.summary.supplierCreditsCents).toBe("number");
    expect(typeof analytics.summary.scrapLossCents).toBe("number");
    expect(typeof analytics.summary.totalStockUnits).toBe("number");
    expect(Array.isArray(analytics.trendOverTime)).toBe(true);
    expect(Array.isArray(analytics.accountBreakdown)).toBe(true);
    expect(Array.isArray(analytics.dispositionBreakdown)).toBe(true);
    expect(Array.isArray(analytics.topReturnedItems)).toBe(true);
  });

  it("GET /api/reports/analytics handles test user headers in test environment", async () => {
    const req = new NextRequest("http://localhost:3000/api/reports/analytics", {
      headers: {
        "x-user-id": "test-admin",
        "x-user-role": "ADMIN",
      },
    });

    const res = await getAnalyticsRoute(req);
    expect(res.status).toBe(200);

    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.analytics).toBeDefined();
    expect(json.analytics.summary).toBeDefined();
  });

  it("GET /api/reports/analytics returns 401 when unauthenticated", async () => {
    const originalEnv = process.env.NODE_ENV;
    try {
      // Temporarily simulate production mode to bypass test headers check
      (process.env as Record<string, string | undefined>).NODE_ENV = "production";
      const req = new NextRequest("http://localhost:3000/api/reports/analytics");
      const res = await getAnalyticsRoute(req);
      expect(res.status).toBe(401);
    } finally {
      (process.env as Record<string, string | undefined>).NODE_ENV = originalEnv;
    }
  });
  it.each([
    "startDate=invalid", "startDate=2026-02-30", "startDate=2026-12-01&endDate=2026-01-01",
    "accountId=invalid", "destination=INVALID",
  ])("rejects invalid report filters with HTTP 400: %s", async (query) => {
    const res = await getAnalyticsRoute(new NextRequest(`http://localhost/api/reports/analytics?${query}`, {
      headers: { "x-user-id": "test-admin", "x-user-role": "ADMIN" },
    }));
    expect(res.status).toBe(400);
  });

});
