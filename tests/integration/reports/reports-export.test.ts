/**
 * Integration tests for the operational reports and their CSV/XLSX exports.
 *
 * Covers every report builder, date-range and account filtering, export RBAC,
 * audit logging, and the report API routes.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { db, pool } from "@/lib/db";
import {
  rmaRecords,
  ebayAccounts,
  warehouseLocations,
  users,
  auditLogs,
  outboundShipments,
} from "@/lib/db/schema";
import {
  listReports,
  runReport,
  exportReportToCsv,
  exportReportToXlsx,
  REPORT_DEFINITIONS,
} from "@/lib/reports/builder";
import { createRma } from "@/lib/rma/intake";
import { ROLES } from "@/lib/rbac/roles";
import { ForbiddenError, type UserSessionContext } from "@/lib/rbac/permissions";
import { NextRequest } from "next/server";
import { GET as listReportsRoute } from "@/app/api/reports/route";
import { GET as getReportDataRoute } from "@/app/api/reports/[reportId]/route";
import { GET as exportReportRoute } from "@/app/api/reports/[reportId]/export/route";
import ExcelJS from "exceljs";
import { eq, desc } from "drizzle-orm";

describe("Milestone 6 Integration: 19 Operational Reports & Streaming Exports (F44)", () => {
  let isDbConnected = false;
  const ts = Date.now();

  let account1Id: string;
  let account2Id: string;
  let locationId: string;

  let adminContext: UserSessionContext;
  let operatorAccount1Context: UserSessionContext;
  let auditorContext: UserSessionContext;

  let testRmaId: string;
  let testRmaNumber: string;

  beforeAll(async () => {
    const ping = await pool.query("SELECT 1;");
    if (ping.rows.length > 0) isDbConnected = true;

    // 1. Create warehouse location
    const [loc] = await db
      .insert(warehouseLocations)
      .values({
        code: `LOC-REP-${ts}`,
        name: "Reports Test Bin",
        zone: "AVAILABLE_STOCK",
        locationType: "AVAILABLE_STOCK",
        barcode: `BAR-REP-${ts}`,
        isActive: true,
      })
      .returning();
    locationId = loc!.id;

    // 2. Create eBay accounts
    const [acc1] = await db
      .insert(ebayAccounts)
      .values({
        accountName: `Reports Account Alpha ${ts}`,
        accountCode: `REP_A_${ts}`,
        sellerUsername: `rep_seller_a_${ts}`,
        isActive: true,
      })
      .returning();
    account1Id = acc1!.id;

    const [acc2] = await db
      .insert(ebayAccounts)
      .values({
        accountName: `Reports Account Beta ${ts}`,
        accountCode: `REP_B_${ts}`,
        sellerUsername: `rep_seller_b_${ts}`,
        isActive: true,
      })
      .returning();
    account2Id = acc2!.id;

    // 3. User contexts & users DB records
    const adminUserId = `admin-rep-${ts}`;
    await db.insert(users).values({
      id: adminUserId,
      name: "Reports Admin",
      email: `admin-rep-${ts}@txparts.internal`,
      role: ROLES.ADMIN,
      status: "ACTIVE",
    });

    adminContext = {
      userId: adminUserId,
      role: ROLES.ADMIN,
      email: `admin-rep-${ts}@txparts.internal`,
      assignedAccountIds: [],
      assignedLocationIds: [locationId],
    };

    operatorAccount1Context = {
      userId: `op-rep-${ts}`,
      role: ROLES.EBAY_STAFF,
      email: `op-rep-${ts}@txparts.internal`,
      assignedAccountIds: [account1Id],
      assignedLocationIds: [],
    };

    auditorContext = {
      userId: `auditor-rep-${ts}`,
      role: ROLES.VIEW_ONLY,
      email: `auditor-rep-${ts}@txparts.internal`,
      assignedAccountIds: [],
      assignedLocationIds: [],
    };

    // 4. Create sample return in Account 1
    const rmaRes = await createRma(
      {
        ebayAccountId: account1Id,
        returnRequestId: `RET-REP-${ts}`,
        orderId: `ORD-REP-${ts}`,
        buyerUsername: `buyer_rep_${ts}`,
        trackingNumber: `1Z999REP${ts}`,
        reasonCategory: "DAMAGED_IN_SHIPPING",
        lineItems: [
          {
            sku: `SKU-REP-${ts}`,
            itemId: `ITEM-REP-${ts}`,
            title: `Battery Pack ${ts}`,
            expectedQuantity: 3,
          },
        ],
      },
      adminContext
    );
    testRmaId = rmaRes.rma.id;
    testRmaNumber = rmaRes.rma.rmaNumber;
  });

  afterAll(async () => {
    try {
      if (testRmaId) {
        await db.delete(rmaRecords).where(eq(rmaRecords.id, testRmaId));
      }
      if (account1Id) {
        await db.delete(ebayAccounts).where(eq(ebayAccounts.id, account1Id));
      }
      if (account2Id) {
        await db.delete(ebayAccounts).where(eq(ebayAccounts.id, account2Id));
      }
      if (locationId) {
        await db.delete(warehouseLocations).where(eq(warehouseLocations.id, locationId));
      }
    } catch {
      // Best-effort cleanup
    }
  });

  it("registers all 19 distinct operational reports in catalog", () => {
    const catalog = listReports();
    expect(catalog.length).toBe(19);

    const expectedReportIds = [
      "rma-master",
      "account-summary",
      "monthly-trend",
      "sku-returns",
      "return-reasons",
      "item-performance",
      "disposition-summary",
      "restock-log",
      "scrap-log",
      "vendor-returns",
      "vendor-credits",
      "relisting-log",
      "movement-ledger",
      "current-balances",
      "aging-report",
      "workload-report",
      "dispatch-log",
      "discrepancies",
      "shipment-history",
    ];

    for (const expectedId of expectedReportIds) {
      const found = catalog.find((r) => r.id === expectedId);
      expect(found, `Report '${expectedId}' should be defined in catalog`).toBeDefined();
      expect(found?.columns.length).toBeGreaterThan(0);
      expect(found?.title).toBeTruthy();
    }
  });

  it("executes each of the 19 reports without errors against PostgreSQL", async () => {
    const allReportIds = Object.keys(REPORT_DEFINITIONS);
    expect(allReportIds.length).toBe(19);

    for (const reportId of allReportIds) {
      const result = await runReport(reportId, {}, adminContext);
      expect(result.definition.id).toBe(reportId);
      expect(Array.isArray(result.data)).toBe(true);
      expect(result.definition.columns.length).toBeGreaterThan(0);
    }
  });

  it("filters RMA Master report by date range", async () => {
    // Current date range should include newly created test RMA
    const now = new Date();
    const yesterday = new Date(now.getTime() - 24 * 3600 * 1000);
    const tomorrow = new Date(now.getTime() + 24 * 3600 * 1000);

    const activeRes = await runReport(
      "rma-master",
      { startDate: yesterday, endDate: tomorrow },
      adminContext
    );
    const found = activeRes.data.find((r) => r.rmaNumber === testRmaNumber);
    expect(found).toBeDefined();

    // Past date range should NOT include test RMA
    const wayPastStart = new Date("2020-01-01");
    const wayPastEnd = new Date("2020-01-02");

    const pastRes = await runReport(
      "rma-master",
      { startDate: wayPastStart, endDate: wayPastEnd },
      adminContext
    );
    const notFound = pastRes.data.find((r) => r.rmaNumber === testRmaNumber);
    expect(notFound).toBeUndefined();
  });

  it("enforces account scoping on reports: operator only sees assigned accounts", async () => {
    const res = await runReport("rma-master", {}, operatorAccount1Context);
    // All rows returned must be from Account 1
    for (const row of res.data) {
      if (row.accountName) {
        expect(row.accountName).toContain(`Reports Account Alpha ${ts}`);
      }
    }
  });

  it("blocks operator from requesting report data for an unassigned account", async () => {
    await expect(
      runReport("rma-master", { accountId: account2Id }, operatorAccount1Context)
    ).rejects.toThrow(ForbiddenError);
  });

  it("formats report data to valid CSV with headers using fast-csv", async () => {
    const { definition, data } = await runReport("rma-master", {}, adminContext);
    const csvContent = await exportReportToCsv(definition.columns, data);

    expect(typeof csvContent).toBe("string");
    expect(csvContent.length).toBeGreaterThan(0);

    // Verify first line contains all column labels
    const lines = csvContent.split("\n");
    const headerLine = lines[0];
    expect(headerLine).toContain("Return number");
    expect(headerLine).toContain("eBay account");
    expect(headerLine).toContain("eBay return request number");
  });

  it("formats report data to a valid binary XLSX buffer using ExcelJS", async () => {
    const { definition, data } = await runReport("rma-master", {}, adminContext);
    const xlsxBuffer = await exportReportToXlsx(definition.title, definition.columns, data);

    expect(Buffer.isBuffer(xlsxBuffer)).toBe(true);
    expect(xlsxBuffer.length).toBeGreaterThan(100);

    const workbook = new ExcelJS.Workbook();
    const arrayBuffer = xlsxBuffer.buffer.slice(
      xlsxBuffer.byteOffset,
      xlsxBuffer.byteOffset + xlsxBuffer.byteLength
    ) as ArrayBuffer;
    await workbook.xlsx.load(arrayBuffer);
    expect(workbook.worksheets.length).toBeGreaterThan(0);
    expect(workbook.worksheets[0]?.name).toBe(definition.title.replace(/[\\/?*[\]]/g, "_").slice(0, 31));
  });

  it("blocks VIEW_ONLY from exporting report data (403 Forbidden)", async () => {
    const req = new NextRequest(
      "http://localhost:3000/api/reports/rma-master/export?format=csv",
      {
        headers: {
          "x-user-id": auditorContext.userId,
          "x-user-role": auditorContext.role,
        },
      }
    );

    const res = await exportReportRoute(req, {
      params: Promise.resolve({ reportId: "rma-master" }),
    });

    expect(res.status).toBe(403);
  });

  it("allows authorized roles to export and records audit log in database", async () => {
    const req = new NextRequest(
      "http://localhost:3000/api/reports/rma-master/export?format=csv",
      {
        headers: {
          "x-user-id": adminContext.userId,
          "x-user-role": adminContext.role,
        },
      }
    );

    const res = await exportReportRoute(req, {
      params: Promise.resolve({ reportId: "rma-master" }),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/csv");
    expect(res.headers.get("Content-Disposition")).toContain("attachment; filename=");

    // Verify audit log entry was created
    const [latestAudit] = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, "REPORT_EXPORT"))
      .orderBy(desc(auditLogs.createdAt))
      .limit(1);

    expect(latestAudit).toBeDefined();
    expect(latestAudit?.actorId).toBe(adminContext.userId);
    expect(latestAudit?.entityType).toBe("REPORT");
    expect(latestAudit?.entityId).toBe("rma-master");
  });

  it("exports XLSX format via HTTP API with correct binary headers", async () => {
    const req = new NextRequest(
      "http://localhost:3000/api/reports/item-performance/export?format=xlsx",
      {
        headers: {
          "x-user-id": adminContext.userId,
          "x-user-role": adminContext.role,
        },
      }
    );

    const res = await exportReportRoute(req, {
      params: Promise.resolve({ reportId: "item-performance" }),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain(
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );
    expect(res.headers.get("Content-Disposition")).toContain(
      "attachment; filename=\"item-performance-"
    );
  });

  it("HTTP GET /api/reports returns list of reports", async () => {
    const req = new NextRequest("http://localhost:3000/api/reports", {
      headers: {
        "x-user-id": adminContext.userId,
        "x-user-role": adminContext.role,
      },
    });

    const res = await listReportsRoute(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.reports.length).toBe(19);
  });

  it("HTTP GET /api/reports/[reportId] returns preview data and column definitions", async () => {
    const req = new NextRequest("http://localhost:3000/api/reports/sku-returns", {
      headers: {
        "x-user-id": adminContext.userId,
        "x-user-role": adminContext.role,
      },
    });

    const res = await getReportDataRoute(req, {
      params: Promise.resolve({ reportId: "sku-returns" }),
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.definition.id).toBe("sku-returns");
    expect(Array.isArray(body.data)).toBe(true);
    expect(body.definition.columns.length).toBeGreaterThan(0);
  });
});
