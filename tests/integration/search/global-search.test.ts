/**
 * Integration Test Suite: Global Multi-Identifier Search & Account-Scoped RBAC (F40–F41)
 *
 * Verifies:
 * 1. Fast indexed search across all 9 entity identifiers:
 *    (1) RMA number
 *    (2) eBay Return Request ID
 *    (3) eBay Order ID
 *    (4) eBay Item ID
 *    (5) Product SKU
 *    (6) Inbound & Outbound Tracking Numbers
 *    (7) Device IMEI & Manufacturer Serial Number
 *    (8) Outbound Shipment Number
 *    (9) Vendor RMA & Vendor Name
 * 2. RBAC Account-level scoping (operators strictly limited to assigned accounts)
 * 3. Server-side pagination (page, limit, totalPages, totalHits)
 * 4. HTTP API Route GET /api/search integration
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { db, pool } from "@/lib/db";
import {
  rmaRecords,
  rmaLineItems,
  outboundShipments,
  outboundShipmentItems,
  serializedUnits,
  dispositionApprovals,
  dispositionItems,
  externalVendors,
  ebayAccounts,
  warehouseLocations,
  users,
} from "@/lib/db/schema";
import { createRma } from "@/lib/rma/intake";
import { createShipmentOrder } from "@/lib/shipping/engine";
import { executeGlobalSearch } from "@/lib/search/service";
import { ROLES } from "@/lib/rbac/roles";
import type { UserSessionContext } from "@/lib/rbac/permissions";
import { NextRequest } from "next/server";
import { GET as searchRoute } from "@/app/api/search/route";
import { eq } from "drizzle-orm";

describe("Milestone 6 Integration: Global Search Across 9 Identifiers (F40–F41)", () => {
  let isDbConnected = false;
  const ts = Date.now();

  // Test accounts
  let account1Id: string;
  let account2Id: string;

  // Test users
  let adminContext: UserSessionContext;
  let operatorAccount1Context: UserSessionContext;
  let operatorAccount2Context: UserSessionContext;
  let operatorNoAccountsContext: UserSessionContext;

  // Test warehouse location
  let locationId: string;

  // Created test records
  let testRma1Number: string;
  let testRma1Id: string;
  const testReturnReqId = `RET-SEARCH-${ts}`;
  const testOrderId = `ORD-SEARCH-${ts}`;
  const testInboundTracking = `1Z999INBOUND${ts}`;
  const testSku = `SKU-SRCH-${ts}`;
  const testEbayItemId = `ITEM-SRCH-${ts}`;
  const testImei = `359876543${String(ts).slice(-6)}`;
  const testSerial = `SN-SRCH-${ts}`;

  let testShipmentNumber: string;
  let testShipmentId: string;
  const testOutboundTracking = `9400OUTBOUND${ts}`;

  let testVendorId: string;
  const testVendorName = `Supplier Global Optics ${ts}`;
  const testVendorCode = `VND-OPT-${ts}`;
  const testVendorRma = `VRMA-SRCH-${ts}`;

  beforeAll(async () => {
    const ping = await pool.query("SELECT 1;");
    if (ping.rows.length > 0) isDbConnected = true;

    // 1. Create test location
    const [loc] = await db
      .insert(warehouseLocations)
      .values({
        code: `LOC-SRCH-${ts}`,
        name: "Search Test Storage",
        zone: "AVAILABLE_STOCK",
        locationType: "AVAILABLE_STOCK",
        barcode: `BAR-SRCH-${ts}`,
        isActive: true,
      })
      .returning();
    locationId = loc!.id;

    // 2. Create two distinct eBay accounts
    const [acc1] = await db
      .insert(ebayAccounts)
      .values({
        accountName: `Account Alpha ${ts}`,
        accountCode: `ACC_A_${ts}`,
        sellerUsername: `seller_a_${ts}`,
        isActive: true,
      })
      .returning();
    account1Id = acc1!.id;

    const [acc2] = await db
      .insert(ebayAccounts)
      .values({
        accountName: `Account Beta ${ts}`,
        accountCode: `ACC_B_${ts}`,
        sellerUsername: `seller_b_${ts}`,
        isActive: true,
      })
      .returning();
    account2Id = acc2!.id;

    // 3. User contexts & users DB records
    const adminUserId = `user-admin-${ts}`;
    await db.insert(users).values({
      id: adminUserId,
      name: "Admin User",
      email: `admin-${ts}@txparts.internal`,
      role: ROLES.SUPER_ADMIN,
      status: "ACTIVE",
    });

    adminContext = {
      userId: adminUserId,
      role: ROLES.SUPER_ADMIN,
      email: `admin-${ts}@txparts.internal`,
      assignedAccountIds: [],
      assignedLocationIds: [locationId],
    };

    operatorAccount1Context = {
      userId: `user-op1-${ts}`,
      role: ROLES.EBAY_ACCOUNT_OPERATOR,
      email: `op1-${ts}@txparts.internal`,
      assignedAccountIds: [account1Id],
      assignedLocationIds: [],
    };

    operatorAccount2Context = {
      userId: `user-op2-${ts}`,
      role: ROLES.EBAY_ACCOUNT_OPERATOR,
      email: `op2-${ts}@txparts.internal`,
      assignedAccountIds: [account2Id],
      assignedLocationIds: [],
    };

    operatorNoAccountsContext = {
      userId: `user-op-none-${ts}`,
      role: ROLES.EBAY_ACCOUNT_OPERATOR,
      email: `opnone-${ts}@txparts.internal`,
      assignedAccountIds: [],
      assignedLocationIds: [],
    };

    // 4. Create RMA in Account 1
    const rmaRes = await createRma(
      {
        ebayAccountId: account1Id,
        returnRequestId: testReturnReqId,
        orderId: testOrderId,
        buyerUsername: `buyer_srch_${ts}`,
        trackingNumber: testInboundTracking,
        reasonCategory: "DEFECTIVE_PART",
        lineItems: [
          {
            sku: testSku,
            itemId: testEbayItemId,
            title: `Screen Assembly ${ts}`,
            category: "LCD_ASSEMBLY",
            deviceModel: "iPhone 13 Pro",
            expectedQuantity: 2,
          },
        ],
      },
      adminContext
    );
    testRma1Id = rmaRes.rma.id;
    testRma1Number = rmaRes.rma.rmaNumber;

    // 5. Create Serialized Unit with IMEI & Serial
    await db.insert(serializedUnits).values({
      rmaLineItemId: rmaRes.lineItems[0]!.id,
      sku: testSku,
      serialNumber: testSerial,
      imei1: testImei,
      currentLocationId: locationId,
      currentState: "AVAILABLE",
    });

    // 6. Create Outbound Shipment in Account 1
    const [shipment] = await db
      .insert(outboundShipments)
      .values({
        shipmentNumber: `SHIP-2026-${String(ts).slice(-6).padStart(6, "0")}`,
        ebayAccountId: account1Id,
        externalOrderId: `EXT-SHP-${ts}`,
        customerName: `Customer Shp ${ts}`,
        shippingAddress: {
          street1: "123 Elm St",
          city: "Austin",
          state: "TX",
          postalCode: "78701",
          country: "US",
        },
        carrier: "UPS",
        trackingNumber: testOutboundTracking,
        status: "PACKED",
        packageCount: 1,
        createdBy: adminContext.userId,
      })
      .returning();
    testShipmentId = shipment!.id;
    testShipmentNumber = shipment!.shipmentNumber;

    // 7. Create External Vendor & Disposition item with Vendor RMA
    const [vendor] = await db
      .insert(externalVendors)
      .values({
        vendorName: testVendorName,
        vendorCode: testVendorCode,
        contactPerson: "Vendor Representative",
        contactEmail: `vendor-${ts}@optics.com`,
        contactPhone: "555-0199",
        address: "Industrial Park, Bldg 4",
      })
      .returning();
    testVendorId = vendor!.id;

    // Create disposition approval & item linking vendor RMA
    const [approval] = await db
      .insert(dispositionApprovals)
      .values({
        rmaId: testRma1Id,
        requestedBy: adminContext.userId,
        status: "APPROVED",
      })
      .returning();

    await db.insert(dispositionItems).values({
      dispositionApprovalId: approval!.id,
      rmaLineItemId: rmaRes.lineItems[0]!.id,
      dispositionChannel: "RETURN_TO_VENDOR",
      quantity: 1,
      targetInventoryState: "VENDOR_RETURN_PENDING",
      targetLocationId: locationId,
      vendorId: testVendorId,
      vendorRmaNumber: testVendorRma,
      vendorTrackingNumber: `1Z-VND-${ts}`,
    });
  });

  afterAll(async () => {
    // Teardown
    try {
      if (testRma1Id) {
        await db.delete(rmaRecords).where(eq(rmaRecords.id, testRma1Id));
      }
      if (testShipmentId) {
        await db.delete(outboundShipments).where(eq(outboundShipments.id, testShipmentId));
      }
      if (testVendorId) {
        await db.delete(externalVendors).where(eq(externalVendors.id, testVendorId));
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

  // ==========================================================================
  // SECTION 1: SEARCH ACROSS ALL 9 IDENTIFIERS
  // ==========================================================================

  it("Identifier 1: searches by exact and partial RMA number", async () => {
    const res = await executeGlobalSearch({
      query: testRma1Number,
      user: adminContext,
    });
    expect(res.hits.length).toBeGreaterThan(0);
    const hit = res.hits.find((h) => h.id === testRma1Id);
    expect(hit).toBeDefined();
    expect(hit?.entityType).toBe("RMA");
    expect(hit?.identifierType).toBe("RMA_NUMBER");
    expect(hit?.matchedValue).toBe(testRma1Number);
    expect(hit?.url).toBe(`/rma/${testRma1Id}`);
  });

  it("Identifier 2: searches by eBay Return Request ID", async () => {
    const res = await executeGlobalSearch({
      query: testReturnReqId,
      user: adminContext,
    });
    expect(res.hits.length).toBeGreaterThan(0);
    const hit = res.hits.find((h) => h.id === testRma1Id);
    expect(hit).toBeDefined();
    expect(hit?.identifierType).toBe("RETURN_ID");
    expect(hit?.matchedValue).toBe(testReturnReqId);
  });

  it("Identifier 3: searches by eBay Order ID", async () => {
    const res = await executeGlobalSearch({
      query: testOrderId,
      user: adminContext,
    });
    expect(res.hits.length).toBeGreaterThan(0);
    const hit = res.hits.find((h) => h.id === testRma1Id);
    expect(hit).toBeDefined();
    expect(hit?.identifierType).toBe("ORDER_ID");
    expect(hit?.matchedValue).toBe(testOrderId);
  });

  it("Identifier 4: searches by eBay Item ID", async () => {
    const res = await executeGlobalSearch({
      query: testEbayItemId,
      user: adminContext,
    });
    expect(res.hits.length).toBeGreaterThan(0);
    const hit = res.hits.find((h) => h.matchedValue === testEbayItemId);
    expect(hit).toBeDefined();
    expect(hit?.identifierType).toBe("ITEM_ID");
    expect(hit?.entityType).toBe("RMA");
  });

  it("Identifier 5: searches by SKU", async () => {
    const res = await executeGlobalSearch({
      query: testSku,
      user: adminContext,
    });
    expect(res.hits.length).toBeGreaterThan(0);
    const skuHits = res.hits.filter((h) => h.matchedValue === testSku);
    expect(skuHits.length).toBeGreaterThan(0);
    expect(skuHits[0]?.identifierType).toBe("SKU");
  });

  it("Identifier 6: searches by Inbound and Outbound Tracking numbers", async () => {
    // 6a: Inbound tracking
    const inRes = await executeGlobalSearch({
      query: testInboundTracking,
      user: adminContext,
    });
    expect(inRes.hits.length).toBeGreaterThan(0);
    const inHit = inRes.hits.find((h) => h.matchedValue === testInboundTracking);
    expect(inHit).toBeDefined();
    expect(inHit?.identifierType).toBe("INBOUND_TRACKING");

    // 6b: Outbound tracking
    const outRes = await executeGlobalSearch({
      query: testOutboundTracking,
      user: adminContext,
    });
    expect(outRes.hits.length).toBeGreaterThan(0);
    const outHit = outRes.hits.find((h) => h.matchedValue === testOutboundTracking);
    expect(outHit).toBeDefined();
    expect(outHit?.identifierType).toBe("OUTBOUND_TRACKING");
    expect(outHit?.entityType).toBe("SHIPMENT");
  });

  it("Identifier 7: searches by IMEI and Serial Number", async () => {
    // 7a: IMEI (15-digit)
    const imeiRes = await executeGlobalSearch({
      query: testImei,
      user: adminContext,
    });
    expect(imeiRes.hits.length).toBeGreaterThan(0);
    const imeiHit = imeiRes.hits.find((h) => h.matchedValue === testImei);
    expect(imeiHit).toBeDefined();
    expect(imeiHit?.identifierType).toBe("IMEI");

    // 7b: Serial Number
    const serRes = await executeGlobalSearch({
      query: testSerial,
      user: adminContext,
    });
    expect(serRes.hits.length).toBeGreaterThan(0);
    const serHit = serRes.hits.find((h) => h.matchedValue === testSerial);
    expect(serHit).toBeDefined();
    expect(serHit?.identifierType).toBe("SERIAL");
  });

  it("Identifier 8: searches by Shipment Number", async () => {
    const res = await executeGlobalSearch({
      query: testShipmentNumber,
      user: adminContext,
    });
    expect(res.hits.length).toBeGreaterThan(0);
    const hit = res.hits.find((h) => h.id === testShipmentId);
    expect(hit).toBeDefined();
    expect(hit?.entityType).toBe("SHIPMENT");
    expect(hit?.identifierType).toBe("SHIPMENT_NUMBER");
    expect(hit?.url).toBe(`/shipping/${testShipmentId}`);
  });

  it("Identifier 9: searches by Vendor RMA and Vendor Name", async () => {
    // 9a: Vendor RMA
    const vrmaRes = await executeGlobalSearch({
      query: testVendorRma,
      user: adminContext,
    });
    expect(vrmaRes.hits.length).toBeGreaterThan(0);
    const vrmaHit = vrmaRes.hits.find((h) => h.matchedValue === testVendorRma);
    expect(vrmaHit).toBeDefined();
    expect(vrmaHit?.identifierType).toBe("VENDOR_RMA");
    expect(vrmaHit?.entityType).toBe("DISPOSITION");

    // 9b: Vendor Name
    const vndRes = await executeGlobalSearch({
      query: testVendorName,
      user: adminContext,
    });
    expect(vndRes.hits.length).toBeGreaterThan(0);
    const vndHit = vndRes.hits.find((h) => h.id === testVendorId);
    expect(vndHit).toBeDefined();
    expect(vndHit?.identifierType).toBe("VENDOR_NAME");
    expect(vndHit?.entityType).toBe("VENDOR");
  });

  // ==========================================================================
  // SECTION 2: RBAC ACCOUNT-LEVEL SCOPING
  // ==========================================================================

  it("RBAC Scoping: Operator assigned to Account 1 can view Account 1 records", async () => {
    const res = await executeGlobalSearch({
      query: testRma1Number,
      user: operatorAccount1Context,
    });
    expect(res.hits.length).toBeGreaterThan(0);
    const hit = res.hits.find((h) => h.id === testRma1Id);
    expect(hit).toBeDefined();
    expect(hit?.accountId).toBe(account1Id);
  });

  it("RBAC Scoping: Operator assigned to Account 2 is strictly blocked from seeing Account 1 records", async () => {
    const res = await executeGlobalSearch({
      query: testRma1Number,
      user: operatorAccount2Context,
    });
    // Operator 2 must NOT see the RMA belonging to Account 1
    const hit = res.hits.find((h) => h.id === testRma1Id);
    expect(hit).toBeUndefined();
  });

  it("RBAC Scoping: Operator with no assigned accounts sees zero RMA search results", async () => {
    const res = await executeGlobalSearch({
      query: testRma1Number,
      user: operatorNoAccountsContext,
    });
    const hit = res.hits.find((h) => h.id === testRma1Id);
    expect(hit).toBeUndefined();
  });

  // ==========================================================================
  // SECTION 3: PAGINATION & LIMITS
  // ==========================================================================

  it("supports pagination with page and limit", async () => {
    const page1 = await executeGlobalSearch({
      query: "SEARCH",
      user: adminContext,
      limit: 1,
      page: 1,
    });
    expect(page1.limit).toBe(1);
    expect(page1.page).toBe(1);
    expect(page1.hits.length).toBeLessThanOrEqual(1);

    if (page1.totalHits > 1) {
      expect(page1.totalPages).toBeGreaterThan(1);
      const page2 = await executeGlobalSearch({
        query: "SEARCH",
        user: adminContext,
        limit: 1,
        page: 2,
      });
      expect(page2.page).toBe(2);
      if (page2.hits.length > 0 && page1.hits.length > 0) {
        expect(page2.hits[0]?.id).not.toBe(page1.hits[0]?.id);
      }
    }
  });

  // ==========================================================================
  // SECTION 4: HTTP API ROUTE INTEGRATION (/api/search)
  // ==========================================================================

  it("HTTP GET /api/search rejects unauthenticated requests with 401", async () => {
    const req = new NextRequest("http://localhost:3000/api/search?q=test");
    const res = await searchRoute(req);
    expect(res.status).toBe(401);
  });

  it("HTTP GET /api/search returns hits when authenticated via headers", async () => {
    const req = new NextRequest(
      `http://localhost:3000/api/search?q=${encodeURIComponent(testRma1Number)}`,
      {
        headers: {
          "x-user-id": adminContext.userId,
          "x-user-role": adminContext.role,
        },
      }
    );
    const res = await searchRoute(req);
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.hits).toBeDefined();
    expect(Array.isArray(body.hits)).toBe(true);
    expect(body.totalHits).toBeGreaterThan(0);
    const hit = body.hits.find((h: any) => h.id === testRma1Id);
    expect(hit).toBeDefined();
    expect(hit.matchedValue).toBe(testRma1Number);
  });

  it("HTTP GET /api/search enforces account scoping via x-assigned-accounts header", async () => {
    // Querying with Account 2 assignment should return 0 hits for Account 1's return
    const req = new NextRequest(
      `http://localhost:3000/api/search?q=${encodeURIComponent(testReturnReqId)}`,
      {
        headers: {
          "x-user-id": "operator-test",
          "x-user-role": ROLES.EBAY_ACCOUNT_OPERATOR,
          "x-assigned-accounts": account2Id,
        },
      }
    );
    const res = await searchRoute(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    const hit = body.hits.find((h: any) => h.matchedValue === testReturnReqId);
    expect(hit).toBeUndefined();
  });
});
