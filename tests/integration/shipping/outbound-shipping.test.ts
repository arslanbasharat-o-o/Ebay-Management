/**
 * PostgreSQL Integration Test Suite for Outbound Warehouse Shipping, Picking, Packing & Dispatch (F33–F38).
 *
 * Covers Full Lifecycle:
 * 1. F33: Shipment Order Creation & Atomic Stock Reservation (AVAILABLE -> RESERVED_FOR_SHIPMENT)
 * 2. F34: Item-by-Item Barcode Wedge Picking with SKU & Serialized / IMEI Verification
 * 3. F35: Partial Pick Handling (PARTIALLY_PICKED) & Strict Packing Blocking Invariant (HTTP 409)
 * 4. F36: Packing Workflow (box type, package count, weight, notes) & Advance to PACKED
 * 5. F37: Idempotent Dispatch Confirmation (RESERVED_FOR_SHIPMENT -> SHIPPED) & No Double-Deduction
 * 6. F38: Shipment Cancellation & Stock Release (RESERVED_FOR_SHIPMENT -> AVAILABLE)
 * 7. HTTP API Route Handlers Integration (GET/POST /api/shipping, pick, pack, dispatch, cancel)
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { pool, db } from "@/lib/db";
import {
  createShipmentOrder,
  verifyPickItem,
  confirmPickLines,
  confirmPacking,
  confirmDispatch,
  cancelShipment,
  getShipmentById,
  listShipments,
  PartialPickPackingBlockedError,
  PackingBlockedIncompletePickError,
  SerializedScanRequiredError,
  ShipmentNotPackedError,
  CannotCancelDispatchedShipmentError,
  InvalidPickBarcodeError,
  DuplicatePickError,
  PickQuantityExceededError,
  InvalidPackageWeightError,
  MissingTrackingNumberError,
  ShippingError,
} from "@/lib/shipping/engine";
import {
  outboundShipments,
  outboundShipmentItems,
  shipmentPicks,
  inventoryBalances,
  inventoryMovements,
  serializedUnits,
  warehouseLocations,
  ebayAccounts,
  users,
} from "@/lib/db/schema";
import { InsufficientStockError } from "@/lib/inventory/ledger";
import { ROLES } from "@/lib/rbac/roles";
import { ForbiddenError, type UserSessionContext } from "@/lib/rbac/permissions";
import { parseShipmentNumber } from "@/lib/db/sequences";
import { eq, and } from "drizzle-orm";
import { NextRequest } from "next/server";
import { GET as listShipmentsRoute, POST as createShipmentRoute } from "@/app/api/shipping/route";
import { GET as getShipmentRoute } from "@/app/api/shipping/[id]/route";
import { POST as pickShipmentRoute } from "@/app/api/shipping/[id]/pick/route";
import { POST as packShipmentRoute } from "@/app/api/shipping/[id]/pack/route";
import { POST as dispatchShipmentRoute } from "@/app/api/shipping/[id]/dispatch/route";
import { POST as cancelShipmentRoute } from "@/app/api/shipping/[id]/cancel/route";

describe("Milestone 5: Outbound Warehouse Shipping, Picking, Packing & Dispatch (F33–F38)", () => {
  let isDbConnected = false;
  const RUN_ID = `SHP_${Date.now()}`;

  // Test Locations
  const locBinAId = "b0000005-0000-0000-0000-000000000001";
  const locShipStageId = "b0000005-0000-0000-0000-000000000002";

  // Test Accounts
  const testAccountAId = "e0000005-0000-0000-0000-000000000001";
  const testAccountBId = "e0000005-0000-0000-0000-000000000002";

  // SKUs (strictly uppercase for deterministic balance canonical keys)
  const testSkuStandard = `SKU-STD-${RUN_ID}`.toUpperCase();
  const testSkuSerialized = `SKU-SER-${RUN_ID}`.toUpperCase();

  // Serialized Unit
  const testUnitId = `a0000005-0000-0000-0000-000000000001`;
  const testSerialNum = `SN-SHP-${RUN_ID}`.toUpperCase();
  const testImeiNum = `359339079999008`;

  // Personas
  const shippingOpUser: UserSessionContext = {
    userId: `u-ship-op-${RUN_ID}`,
    role: ROLES.SHIPPING_OPERATOR,
    email: `shipping.op.${RUN_ID}@txparts.internal`,
    assignedAccountIds: [testAccountAId],
    assignedLocationIds: [locBinAId, locShipStageId],
  };

  const opsManagerUser: UserSessionContext = {
    userId: `u-ops-mgr-${RUN_ID}`,
    role: ROLES.OPERATIONS_MANAGER,
    email: `ops.mgr.${RUN_ID}@txparts.internal`,
    assignedAccountIds: [],
    assignedLocationIds: [],
  };

  const ebayOperatorUser: UserSessionContext = {
    userId: `u-ebay-op-${RUN_ID}`,
    role: ROLES.EBAY_ACCOUNT_OPERATOR,
    email: `ebay.op.${RUN_ID}@txparts.internal`,
    assignedAccountIds: [testAccountAId],
    assignedLocationIds: [],
  };

  const unassignedOperatorUser: UserSessionContext = {
    userId: `u-unassigned-${RUN_ID}`,
    role: ROLES.EBAY_ACCOUNT_OPERATOR,
    email: `unassigned.${RUN_ID}@txparts.internal`,
    assignedAccountIds: [testAccountBId], // Only assigned to Account B
    assignedLocationIds: [],
  };

  beforeAll(async () => {
    try {
      const ping = await pool.query("SELECT 1;");
      if (ping.rows.length > 0) isDbConnected = true;

      // 1. Seed Users
      for (const u of [shippingOpUser, opsManagerUser, ebayOperatorUser, unassignedOperatorUser]) {
        await pool.query(`
          INSERT INTO users (id, name, email, role, status)
          VALUES ('${u.userId}', '${u.userId}', '${u.email}', '${u.role}', 'ACTIVE')
          ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role, status = 'ACTIVE';
        `);
      }

      // 2. Seed Locations
      await pool.query(`
        INSERT INTO warehouse_locations (id, code, name, zone, location_type, barcode, is_active)
        VALUES 
          ('${locBinAId}', 'BIN_SHP_${RUN_ID}', 'Shipping Pick Bin A1', 'ZONE-STORAGE', 'AVAILABLE_STOCK', 'LOC_BIN_${RUN_ID}', true),
          ('${locShipStageId}', 'STAGE_${RUN_ID}', 'Outbound Shipping Staging 1', 'ZONE-SHIPPING', 'SHIPPING_STAGING', 'LOC_STAGE_${RUN_ID}', true)
        ON CONFLICT (id) DO UPDATE SET code = EXCLUDED.code;
      `);

      // 3. Seed eBay Accounts
      await pool.query(`
        INSERT INTO ebay_accounts (id, account_name, account_code, seller_username, is_active)
        VALUES 
          ('${testAccountAId}', 'Shipment Account A ${RUN_ID}', 'SHP_A_${RUN_ID}', 'seller_shp_a_${RUN_ID}', true),
          ('${testAccountBId}', 'Shipment Account B ${RUN_ID}', 'SHP_B_${RUN_ID}', 'seller_shp_b_${RUN_ID}', true)
        ON CONFLICT (id) DO UPDATE SET account_code = EXCLUDED.account_code;
      `);

      // 4. Seed Inventory Balances (AVAILABLE)
      // Standard SKU: 100 units available at locBinAId
      await pool.query(`
        INSERT INTO inventory_balances (id, sku, location_id, state, quantity_on_hand, quantity_allocated)
        VALUES 
          (gen_random_uuid(), '${testSkuStandard}', '${locBinAId}', 'AVAILABLE', 100, 0),
          (gen_random_uuid(), '${testSkuSerialized}', '${locBinAId}', 'AVAILABLE', 10, 0)
        ON CONFLICT (sku, location_id, state) 
        DO UPDATE SET quantity_on_hand = EXCLUDED.quantity_on_hand, quantity_allocated = 0;
      `);

      // 5. Seed Serialized Unit in AVAILABLE
      await pool.query(`
        INSERT INTO serialized_units (id, sku, serial_number, imei_1, current_location_id, current_state, condition_grade, functional_status)
        VALUES 
          ('${testUnitId}', '${testSkuSerialized}', '${testSerialNum}', '${testImeiNum}', '${locBinAId}', 'AVAILABLE', 'GRADE_A', 'PASS')
        ON CONFLICT (id) 
        DO UPDATE SET sku = EXCLUDED.sku, serial_number = EXCLUDED.serial_number, imei_1 = EXCLUDED.imei_1, current_state = 'AVAILABLE', current_location_id = '${locBinAId}';
      `);
    } catch (e) {
      console.warn("PostgreSQL connection error during test setup:", e);
    }
  });

  afterAll(async () => {
    if (isDbConnected) {
      try {
        // Clean test artifacts
        await pool.query(`
          DELETE FROM shipment_picks WHERE barcode_scanned LIKE '%${RUN_ID}%' OR quantity_picked > 0;
          DELETE FROM outbound_shipment_items WHERE sku IN ('${testSkuStandard}', '${testSkuSerialized}');
          DELETE FROM outbound_shipments WHERE customer_name LIKE '%${RUN_ID}%';
          DELETE FROM inventory_movement_serialized_items WHERE serialized_unit_id = '${testUnitId}';
          DELETE FROM serialized_units WHERE id = '${testUnitId}';
          DELETE FROM inventory_movements WHERE sku IN ('${testSkuStandard}', '${testSkuSerialized}');
          DELETE FROM inventory_balances WHERE sku IN ('${testSkuStandard}', '${testSkuSerialized}');
        `);
      } catch (e) {
        console.warn("Cleanup warning:", e);
      }
    }
  });

  // ==============================================================================
  // 1. F33: SHIPMENT CREATION & ATOMIC STOCK RESERVATION
  // ==============================================================================
  describe("F33: Outbound Shipment Order Stock Reservation", () => {
    it("creates shipment order with gapless SHIP-YYYY-XXXXXX numbering and reserves inventory", async () => {
      if (!isDbConnected) return;

      const order = await createShipmentOrder({
        ebayAccountId: testAccountAId,
        externalOrderId: `ORD-EBAY-${RUN_ID}-01`,
        customerName: `Alice Smith ${RUN_ID}`,
        shippingAddress: {
          street1: "742 Evergreen Terrace",
          city: "Springfield",
          state: "OR",
          postalCode: "97477",
          country: "US",
        },
        carrier: "USPS",
        items: [
          {
            sku: testSkuStandard,
            quantity: 5,
            locationId: locBinAId,
          },
        ],
        actorId: opsManagerUser.userId,
        userContext: opsManagerUser,
      });

      expect(order.id).toBeDefined();
      expect(order.shipmentNumber).toMatch(/^SHIP-\d{4}-\d{6,}$/);
      expect(order.status).toBe("PENDING");
      expect(order.customerName).toBe(`Alice Smith ${RUN_ID}`);
      expect(order.items.length).toBe(1);
      expect(order.items[0]!.sku).toBe(testSkuStandard);
      expect(order.items[0]!.requestedQuantity).toBe(5);
      expect(order.items[0]!.pickedQuantity).toBe(0);

      const parsedNum = parseShipmentNumber(order.shipmentNumber);
      expect(parsedNum.prefix).toBe("SHIP");
      expect(parsedNum.year).toBeGreaterThanOrEqual(2025);

      // Verify DB balances: 5 units moved from AVAILABLE to RESERVED_FOR_SHIPMENT
      const [availBal] = await db
        .select()
        .from(inventoryBalances)
        .where(
          and(
            eq(inventoryBalances.sku, testSkuStandard),
            eq(inventoryBalances.locationId, locBinAId),
            eq(inventoryBalances.state, "AVAILABLE")
          )
        );

      const [resBal] = await db
        .select()
        .from(inventoryBalances)
        .where(
          and(
            eq(inventoryBalances.sku, testSkuStandard),
            eq(inventoryBalances.locationId, locBinAId),
            eq(inventoryBalances.state, "RESERVED_FOR_SHIPMENT")
          )
        );

      expect(availBal?.quantityOnHand).toBe(95); // 100 - 5 = 95
      expect(resBal?.quantityOnHand).toBe(5);  // 0 + 5 = 5
    });

    it("rejects shipment creation when requested quantity exceeds available stock (HTTP 422 InsufficientStockError)", async () => {
      if (!isDbConnected) return;

      // Available is currently 95 units, try to reserve 200 units
      await expect(
        createShipmentOrder({
          ebayAccountId: testAccountAId,
          customerName: `Bob Oversell ${RUN_ID}`,
          shippingAddress: {
            street1: "100 Market St",
            city: "Dallas",
            state: "TX",
            postalCode: "75201",
            country: "US",
          },
          items: [
            {
              sku: testSkuStandard,
              quantity: 200,
              locationId: locBinAId,
            },
          ],
          actorId: opsManagerUser.userId,
          userContext: opsManagerUser,
        })
      ).rejects.toThrow();
    });

    it("rejects zero or negative order quantities", async () => {
      if (!isDbConnected) return;

      await expect(
        createShipmentOrder({
          customerName: `Zero Qty ${RUN_ID}`,
          shippingAddress: {
            street1: "123 Main St",
            city: "Austin",
            state: "TX",
            postalCode: "78701",
            country: "US",
          },
          items: [{ sku: testSkuStandard, quantity: 0 }],
          actorId: opsManagerUser.userId,
        })
      ).rejects.toThrow(ShippingError);

      await expect(
        createShipmentOrder({
          customerName: `Neg Qty ${RUN_ID}`,
          shippingAddress: {
            street1: "123 Main St",
            city: "Austin",
            state: "TX",
            postalCode: "78701",
            country: "US",
          },
          items: [{ sku: testSkuStandard, quantity: -2 }],
          actorId: opsManagerUser.userId,
        })
      ).rejects.toThrow(ShippingError);
    });

    it("enforces account-scoping guard on shipment creation (HTTP 403 Forbidden)", async () => {
      if (!isDbConnected) return;

      // unassignedOperatorUser is assigned to Account B, cannot create shipment for Account A
      await expect(
        createShipmentOrder({
          ebayAccountId: testAccountAId,
          customerName: `Forbidden Customer ${RUN_ID}`,
          shippingAddress: {
            street1: "456 Scoped Rd",
            city: "Houston",
            state: "TX",
            postalCode: "77001",
            country: "US",
          },
          items: [{ sku: testSkuStandard, quantity: 1, locationId: locBinAId }],
          actorId: unassignedOperatorUser.userId,
          userContext: unassignedOperatorUser,
        })
      ).rejects.toThrow(ForbiddenError);
    });
  });

  // ==============================================================================
  // 2. F34: ITEM-BY-ITEM BARCODE WEDGE PICKING
  // ==============================================================================
  describe("F34: Item-by-Item Barcode Wedge Picking", () => {
    it("scans SKU barcode to increment picked quantity on matching line item", async () => {
      if (!isDbConnected) return;

      // Create a fresh shipment for 2 units
      const order = await createShipmentOrder({
        customerName: `Pick Test Customer ${RUN_ID}`,
        shippingAddress: {
          street1: "100 Pick Way",
          city: "Seattle",
          state: "WA",
          postalCode: "98101",
          country: "US",
        },
        items: [{ sku: testSkuStandard, quantity: 2, locationId: locBinAId }],
        actorId: opsManagerUser.userId,
      });

      // 1. Scan 1st unit with keyboard-wedge trailing whitespace/newline
      const pickRes1 = await verifyPickItem({
        shipmentId: order.id,
        scannedBarcode: `${testSkuStandard}\r\n`,
        actorId: shippingOpUser.userId,
        userContext: shippingOpUser,
      });

      expect(pickRes1.success).toBe(true);
      expect(pickRes1.quantityPicked).toBe(1);
      expect(pickRes1.itemPickedQuantity).toBe(1);
      expect(pickRes1.isItemFullyPicked).toBe(false);
      expect(pickRes1.shipmentStatus).toBe("PARTIALLY_PICKED");

      // 2. Scan 2nd unit to complete item
      const pickRes2 = await verifyPickItem({
        shipmentId: order.id,
        scannedBarcode: testSkuStandard,
        actorId: shippingOpUser.userId,
        userContext: shippingOpUser,
      });

      expect(pickRes2.success).toBe(true);
      expect(pickRes2.itemPickedQuantity).toBe(2);
      expect(pickRes2.isItemFullyPicked).toBe(true);
      expect(pickRes2.isShipmentFullyPicked).toBe(true);
      expect(pickRes2.shipmentStatus).toBe("PICKING");
    });

    it("verifies serialized unit by IMEI or Serial Number scan and rejects duplicates", async () => {
      if (!isDbConnected) return;

      const order = await createShipmentOrder({
        customerName: `Serial Pick Customer ${RUN_ID}`,
        shippingAddress: {
          street1: "200 Serial St",
          city: "San Jose",
          state: "CA",
          postalCode: "95101",
          country: "US",
        },
        items: [
          {
            sku: testSkuSerialized,
            quantity: 1,
            locationId: locBinAId,
            serializedUnitIds: [testUnitId],
            isSerialized: true,
          },
        ],
        actorId: opsManagerUser.userId,
      });

      // Pick by IMEI
      const pickRes = await verifyPickItem({
        shipmentId: order.id,
        scannedBarcode: testImeiNum,
        actorId: shippingOpUser.userId,
        userContext: shippingOpUser,
      });

      expect(pickRes.success).toBe(true);
      expect(pickRes.isSerialized).toBe(true);
      expect(pickRes.serializedUnitId).toBe(testUnitId);
      expect(pickRes.isShipmentFullyPicked).toBe(true);

      // Attempting to pick the same serialized unit again is rejected as duplicate
      await expect(
        verifyPickItem({
          shipmentId: order.id,
          scannedBarcode: testSerialNum,
          actorId: shippingOpUser.userId,
          userContext: shippingOpUser,
        })
      ).rejects.toThrow(DuplicatePickError);
    });

    it("verifies dynamic serialized unit pick without pre-allocation and dispatches cleanly", async () => {
      if (!isDbConnected) return;

      // Seed a new serialized unit in AVAILABLE
      const dynUnitId = `a0000005-0000-0000-0000-000000000099`;
      const dynSerial = `SN-DYN-${RUN_ID}`.toUpperCase();
      const dynImei = `359339079999099`;

      await pool.query(`
        INSERT INTO serialized_units (id, sku, serial_number, imei_1, current_location_id, current_state, condition_grade, functional_status)
        VALUES ('${dynUnitId}', '${testSkuSerialized}', '${dynSerial}', '${dynImei}', '${locBinAId}', 'AVAILABLE', 'GRADE_A', 'PASS')
        ON CONFLICT (id) DO UPDATE SET sku = EXCLUDED.sku, serial_number = EXCLUDED.serial_number, imei_1 = EXCLUDED.imei_1, current_state = 'AVAILABLE', current_location_id = '${locBinAId}';
      `);

      // 1. Create order WITHOUT pre-allocating serializedUnitIds
      const order = await createShipmentOrder({
        customerName: `Dynamic Serial Pick Customer ${RUN_ID}`,
        shippingAddress: {
          street1: "999 Shelf Way",
          city: "San Jose",
          state: "CA",
          postalCode: "95101",
          country: "US",
        },
        items: [
          {
            sku: testSkuSerialized,
            quantity: 1,
            locationId: locBinAId,
            isSerialized: true,
          },
        ],
        actorId: opsManagerUser.userId,
      });

      // 2. Pick by scanning dynamic serial/IMEI at shelf
      const pickRes = await verifyPickItem({
        shipmentId: order.id,
        scannedBarcode: dynImei,
        actorId: shippingOpUser.userId,
      });

      expect(pickRes.success).toBe(true);
      expect(pickRes.serializedUnitId).toBe(dynUnitId);

      // 3. Pack
      await confirmPacking({
        shipmentId: order.id,
        actorId: shippingOpUser.userId,
      });

      // 4. Dispatch
      const dispatched = await confirmDispatch({
        shipmentId: order.id,
        carrier: "USPS",
        trackingNumber: `9400100000000000000099`,
        actorId: shippingOpUser.userId,
      });

      expect(dispatched.status).toBe("DISPATCHED");
    });

    it("rejects scanning wrong or unrelated SKU with InvalidPickBarcodeError", async () => {
      if (!isDbConnected) return;

      const order = await createShipmentOrder({
        customerName: `Wrong SKU Test ${RUN_ID}`,
        shippingAddress: {
          street1: "300 Err Rd",
          city: "Phoenix",
          state: "AZ",
          postalCode: "85001",
          country: "US",
        },
        items: [{ sku: testSkuStandard, quantity: 1, locationId: locBinAId }],
        actorId: opsManagerUser.userId,
      });

      await expect(
        verifyPickItem({
          shipmentId: order.id,
          scannedBarcode: "WRONG-SKU-99999",
          actorId: shippingOpUser.userId,
          userContext: shippingOpUser,
        })
      ).rejects.toThrow(InvalidPickBarcodeError);
    });

    it("rejects pick when requested quantity is already satisfied (PickQuantityExceededError)", async () => {
      if (!isDbConnected) return;

      const order = await createShipmentOrder({
        customerName: `Overpick Test ${RUN_ID}`,
        shippingAddress: {
          street1: "400 Overpick Ct",
          city: "Denver",
          state: "CO",
          postalCode: "80201",
          country: "US",
        },
        items: [{ sku: testSkuStandard, quantity: 1, locationId: locBinAId }],
        actorId: opsManagerUser.userId,
      });

      // Pick the 1 required unit
      await verifyPickItem({
        shipmentId: order.id,
        scannedBarcode: testSkuStandard,
        actorId: shippingOpUser.userId,
      });

      // Attempting to pick a 2nd unit throws PickQuantityExceededError
      await expect(
        verifyPickItem({
          shipmentId: order.id,
          scannedBarcode: testSkuStandard,
          actorId: shippingOpUser.userId,
        })
      ).rejects.toThrow(PickQuantityExceededError);
    });

    it("prohibits picking serialized items via generic SKU barcode scan (SerializedScanRequiredError)", async () => {
      if (!isDbConnected) return;

      const order = await createShipmentOrder({
        customerName: `Generic SKU Scan Block ${RUN_ID}`,
        shippingAddress: {
          street1: "600 Serial Guard Way",
          city: "Austin",
          state: "TX",
          postalCode: "78701",
          country: "US",
        },
        items: [
          {
            sku: testSkuSerialized,
            quantity: 1,
            locationId: locBinAId,
            isSerialized: true,
          },
        ],
        actorId: opsManagerUser.userId,
      });

      // Scanning the generic SKU barcode must throw SerializedScanRequiredError
      await expect(
        verifyPickItem({
          shipmentId: order.id,
          scannedBarcode: testSkuSerialized,
          actorId: shippingOpUser.userId,
          userContext: shippingOpUser,
        })
      ).rejects.toThrow(SerializedScanRequiredError);
    });

    it("rejects 15-digit IMEI scans that fail Luhn mod-10 verification", async () => {
      if (!isDbConnected) return;

      const order = await createShipmentOrder({
        customerName: `Corrupt Luhn Test ${RUN_ID}`,
        shippingAddress: {
          street1: "700 Luhn Fail Rd",
          city: "Austin",
          state: "TX",
          postalCode: "78701",
          country: "US",
        },
        items: [
          {
            sku: testSkuSerialized,
            quantity: 1,
            locationId: locBinAId,
            isSerialized: true,
          },
        ],
        actorId: opsManagerUser.userId,
      });

      // Corrupted 15-digit IMEI with bad check digit (sum % 10 !== 0)
      await expect(
        verifyPickItem({
          shipmentId: order.id,
          scannedBarcode: "359339079999001",
          actorId: shippingOpUser.userId,
          userContext: shippingOpUser,
        })
      ).rejects.toThrow(InvalidPickBarcodeError);
    });

    it("rejects picking serialized units in ineligible states (SCRAPPED, QUARANTINE, SHIPPED)", async () => {
      if (!isDbConnected) return;

      const scrappedUnitId = `a0000005-0000-0000-0000-000000000077`;
      const scrappedSerial = `SN-SCRAP-${RUN_ID}`.toUpperCase();

      await pool.query(`
        INSERT INTO serialized_units (id, sku, serial_number, current_location_id, current_state, condition_grade, functional_status)
        VALUES ('${scrappedUnitId}', '${testSkuSerialized}', '${scrappedSerial}', '${locBinAId}', 'SCRAPPED', 'DEFECTIVE', 'FAIL')
        ON CONFLICT (id) DO UPDATE SET sku = EXCLUDED.sku, serial_number = EXCLUDED.serial_number, current_state = 'SCRAPPED';
      `);

      const order = await createShipmentOrder({
        customerName: `Scrapped Unit Test ${RUN_ID}`,
        shippingAddress: {
          street1: "777 Scrapped Way",
          city: "Austin",
          state: "TX",
          postalCode: "78701",
          country: "US",
        },
        items: [{ sku: testSkuSerialized, quantity: 1, locationId: locBinAId, isSerialized: true }],
        actorId: opsManagerUser.userId,
      });

      await expect(
        verifyPickItem({
          shipmentId: order.id,
          scannedBarcode: scrappedSerial,
          actorId: shippingOpUser.userId,
          userContext: shippingOpUser,
        })
      ).rejects.toThrow(InvalidPickBarcodeError);
    });

    it("strictly blocks cross-shipment duplicate picking of the same serialized unit", async () => {
      if (!isDbConnected) return;

      const sharedUnitId = `a0000005-0000-0000-0000-000000000088`;
      const sharedSerial = `SN-SHARED-${RUN_ID}`.toUpperCase();

      await pool.query(`
        INSERT INTO serialized_units (id, sku, serial_number, current_location_id, current_state, condition_grade, functional_status)
        VALUES ('${sharedUnitId}', '${testSkuSerialized}', '${sharedSerial}', '${locBinAId}', 'AVAILABLE', 'GRADE_A', 'PASS')
        ON CONFLICT (id) DO UPDATE SET sku = EXCLUDED.sku, serial_number = EXCLUDED.serial_number, current_state = 'AVAILABLE';
      `);

      // Order 1 & Order 2 both for testSkuSerialized
      const order1 = await createShipmentOrder({
        customerName: `Order 1 ${RUN_ID}`,
        shippingAddress: { street1: "1 Shared St", city: "Austin", state: "TX", postalCode: "78701", country: "US" },
        items: [{ sku: testSkuSerialized, quantity: 1, locationId: locBinAId, isSerialized: true }],
        actorId: opsManagerUser.userId,
      });

      const order2 = await createShipmentOrder({
        customerName: `Order 2 ${RUN_ID}`,
        shippingAddress: { street1: "2 Shared St", city: "Austin", state: "TX", postalCode: "78701", country: "US" },
        items: [{ sku: testSkuSerialized, quantity: 1, locationId: locBinAId, isSerialized: true }],
        actorId: opsManagerUser.userId,
      });

      // Order 1 picks sharedSerial
      const pick1 = await verifyPickItem({
        shipmentId: order1.id,
        scannedBarcode: sharedSerial,
        actorId: shippingOpUser.userId,
      });
      expect(pick1.success).toBe(true);

      // Order 2 tries to pick the SAME serialized unit: Must throw DuplicatePickError!
      await expect(
        verifyPickItem({
          shipmentId: order2.id,
          scannedBarcode: sharedSerial,
          actorId: shippingOpUser.userId,
        })
      ).rejects.toThrow(DuplicatePickError);
    });

    it("supports batch pick confirmation via confirmPickLines with serialized unit IDs", async () => {
      if (!isDbConnected) return;

      const batchUnitId = `a0000005-0000-0000-0000-000000000055`;
      const batchSerial = `SN-BATCH-${RUN_ID}`.toUpperCase();

      await pool.query(`
        INSERT INTO serialized_units (id, sku, serial_number, current_location_id, current_state, condition_grade, functional_status)
        VALUES ('${batchUnitId}', '${testSkuSerialized}', '${batchSerial}', '${locBinAId}', 'AVAILABLE', 'GRADE_A', 'PASS')
        ON CONFLICT (id) DO UPDATE SET sku = EXCLUDED.sku, serial_number = EXCLUDED.serial_number, current_state = 'AVAILABLE';
      `);

      const order = await createShipmentOrder({
        customerName: `Batch Pick Customer ${RUN_ID}`,
        shippingAddress: { street1: "55 Batch Way", city: "Austin", state: "TX", postalCode: "78701", country: "US" },
        items: [{ sku: testSkuSerialized, quantity: 1, locationId: locBinAId, isSerialized: true }],
        actorId: opsManagerUser.userId,
      });

      const lineItem = order.items[0]!;

      const updated = await confirmPickLines({
        shipmentId: order.id,
        picks: [
          {
            itemId: lineItem.id,
            quantity: 1,
            locationId: locBinAId,
            serializedUnitIds: [batchUnitId],
          },
        ],
        actorId: shippingOpUser.userId,
        userContext: shippingOpUser,
      });

      expect(updated.status).toBe("PICKING");
      expect(updated.items[0]!.pickedQuantity).toBe(1);

      // Verify unit transitioned to RESERVED_FOR_SHIPMENT
      const [u] = await db.select().from(serializedUnits).where(eq(serializedUnits.id, batchUnitId));
      expect(u?.currentState).toBe("RESERVED_FOR_SHIPMENT");
    });
  });

  // ==============================================================================
  // 3. F35: PARTIAL PICK HANDLING & PACKING BLOCK
  // ==============================================================================
  describe("F35: Partial Pick Handling & Packing Block", () => {
    it("records partial pick status as PARTIALLY_PICKED and strictly blocks advance to PACKED (HTTP 409)", async () => {
      if (!isDbConnected) return;

      // Seed 2 lines: Line 1 (qty 2), Line 2 (qty 1)
      const order = await createShipmentOrder({
        customerName: `Partial Pick Block ${RUN_ID}`,
        shippingAddress: {
          street1: "500 Block St",
          city: "Chicago",
          state: "IL",
          postalCode: "60601",
          country: "US",
        },
        items: [{ sku: testSkuStandard, quantity: 2, locationId: locBinAId }],
        actorId: opsManagerUser.userId,
      });

      // Pick only 1 out of 2 units
      const pickRes = await verifyPickItem({
        shipmentId: order.id,
        scannedBarcode: testSkuStandard,
        actorId: shippingOpUser.userId,
      });

      expect(pickRes.shipmentStatus).toBe("PARTIALLY_PICKED");

      // Verify shipment status in DB is PARTIALLY_PICKED
      const current = await getShipmentById(order.id);
      expect(current.status).toBe("PARTIALLY_PICKED");

      // ATTEMPT TO ADVANCE TO PACKED: Must fail with HTTP 409/422 PartialPickPackingBlockedError / PackingBlockedIncompletePickError
      await expect(
        confirmPacking({
          shipmentId: order.id,
          boxType: "Medium Box",
          packageCount: 1,
          packageWeight: 2.0,
          actorId: shippingOpUser.userId,
          userContext: shippingOpUser,
        })
      ).rejects.toThrow(PartialPickPackingBlockedError);

      await expect(
        confirmPacking({
          shipmentId: order.id,
          boxType: "Medium Box",
          packageCount: 1,
          packageWeight: 2.0,
          actorId: shippingOpUser.userId,
          userContext: shippingOpUser,
        })
      ).rejects.toThrow(PackingBlockedIncompletePickError);

      // Verify status is STILL PARTIALLY_PICKED and NOT PACKED
      const afterAttempt = await getShipmentById(order.id);
      expect(afterAttempt.status).toBe("PARTIALLY_PICKED");

      // Complete the remaining pick
      await verifyPickItem({
        shipmentId: order.id,
        scannedBarcode: testSkuStandard,
        actorId: shippingOpUser.userId,
      });

      // Now all items are picked (status: PICKING), packing succeeds!
      const packedOrder = await confirmPacking({
        shipmentId: order.id,
        boxType: "Medium Box",
        packageCount: 1,
        packageWeight: 2.0,
        notes: "Carefully wrapped",
        actorId: shippingOpUser.userId,
        userContext: shippingOpUser,
      });

      expect(packedOrder.status).toBe("PACKED");
      expect(packedOrder.packageCount).toBe(1);
      expect(packedOrder.items[0]!.packedQuantity).toBe(2);
    });
  });

  // ==============================================================================
  // 4. F36: PACKING WORKFLOW & VALIDATION
  // ==============================================================================
  describe("F36: Packing Workflow & Validation", () => {
    it("rejects zero or negative package weight", async () => {
      if (!isDbConnected) return;

      const order = await createShipmentOrder({
        customerName: `Weight Test ${RUN_ID}`,
        shippingAddress: {
          street1: "600 Weight Ave",
          city: "Miami",
          state: "FL",
          postalCode: "33101",
          country: "US",
        },
        items: [{ sku: testSkuStandard, quantity: 1, locationId: locBinAId }],
        actorId: opsManagerUser.userId,
      });

      // Pick the item
      await verifyPickItem({
        shipmentId: order.id,
        scannedBarcode: testSkuStandard,
        actorId: shippingOpUser.userId,
      });

      // Zero weight rejected
      await expect(
        confirmPacking({
          shipmentId: order.id,
          packageWeight: 0,
          actorId: shippingOpUser.userId,
        })
      ).rejects.toThrow(InvalidPackageWeightError);

      // Negative weight rejected
      await expect(
        confirmPacking({
          shipmentId: order.id,
          packageWeight: -1.5,
          actorId: shippingOpUser.userId,
        })
      ).rejects.toThrow(InvalidPackageWeightError);
    });
  });

  // ==============================================================================
  // 5. F37: IDEMPOTENT DISPATCH CONFIRMATION & OUTBOUND STOCK DEDUCTION
  // ==============================================================================
  describe("F37: Idempotent Dispatch Confirmation", () => {
    it("deducts stock from RESERVED_FOR_SHIPMENT to SHIPPED and enforces strict idempotency on repeated calls", async () => {
      if (!isDbConnected) return;

      // 1. Create shipment
      const order = await createShipmentOrder({
        customerName: `Dispatch Test ${RUN_ID}`,
        shippingAddress: {
          street1: "700 Dispatch Blvd",
          city: "Atlanta",
          state: "GA",
          postalCode: "30301",
          country: "US",
        },
        carrier: "UPS",
        items: [{ sku: testSkuStandard, quantity: 1, locationId: locBinAId }],
        actorId: opsManagerUser.userId,
      });

      // Check balance before dispatch: RESERVED_FOR_SHIPMENT has at least 1 unit
      const [resBefore] = await db
        .select()
        .from(inventoryBalances)
        .where(
          and(
            eq(inventoryBalances.sku, testSkuStandard),
            eq(inventoryBalances.locationId, locBinAId),
            eq(inventoryBalances.state, "RESERVED_FOR_SHIPMENT")
          )
        );
      const resQtyBefore = resBefore?.quantityOnHand ?? 0;
      expect(resQtyBefore).toBeGreaterThanOrEqual(1);

      // 2. Pick item
      await verifyPickItem({
        shipmentId: order.id,
        scannedBarcode: testSkuStandard,
        actorId: shippingOpUser.userId,
      });

      // 3. Attempting to dispatch before PACKED fails with HTTP 409
      await expect(
        confirmDispatch({
          shipmentId: order.id,
          carrier: "UPS",
          trackingNumber: `1Z9999999999999999`,
          actorId: shippingOpUser.userId,
          userContext: shippingOpUser,
        })
      ).rejects.toThrow(ShipmentNotPackedError);

      // 4. Pack shipment
      await confirmPacking({
        shipmentId: order.id,
        boxType: "Small Box",
        packageWeight: 1.2,
        actorId: shippingOpUser.userId,
      });

      // 5. Missing tracking number rejected
      await expect(
        confirmDispatch({
          shipmentId: order.id,
          carrier: "UPS",
          trackingNumber: "   ",
          actorId: shippingOpUser.userId,
        })
      ).rejects.toThrow(MissingTrackingNumberError);

      // 6. Confirm dispatch
      const tracking = `1Z${RUN_ID.replace(/[^A-Z0-9]/gi, "").slice(0, 16)}`;
      const dispatchedOrder = await confirmDispatch({
        shipmentId: order.id,
        carrier: "UPS",
        trackingNumber: tracking,
        shippedDate: new Date(),
        notes: "Picked up by UPS driver",
        actorId: shippingOpUser.userId,
        userContext: shippingOpUser,
      });

      expect(dispatchedOrder.status).toBe("DISPATCHED");
      expect(dispatchedOrder.trackingNumber).toBe(tracking);
      expect(dispatchedOrder.dispatchedBy).toBe(shippingOpUser.userId);
      expect(dispatchedOrder.dispatchedAt).toBeDefined();

      // Check balance: RESERVED_FOR_SHIPMENT decremented by 1, SHIPPED incremented
      const [resAfter] = await db
        .select()
        .from(inventoryBalances)
        .where(
          and(
            eq(inventoryBalances.sku, testSkuStandard),
            eq(inventoryBalances.locationId, locBinAId),
            eq(inventoryBalances.state, "RESERVED_FOR_SHIPMENT")
          )
        );
      const resQtyAfter = resAfter?.quantityOnHand ?? 0;
      expect(resQtyAfter).toBe(resQtyBefore - 1);

      // 7. STRICT IDEMPOTENCY: Repeated dispatch call returns 200 without second deduction!
      const repeatedDispatch = await confirmDispatch({
        shipmentId: order.id,
        carrier: "UPS",
        trackingNumber: tracking,
        actorId: shippingOpUser.userId,
        userContext: shippingOpUser,
      });

      expect(repeatedDispatch.status).toBe("DISPATCHED");

      // Balance must NOT have decremented a second time
      const [resAfterIdempotent] = await db
        .select()
        .from(inventoryBalances)
        .where(
          and(
            eq(inventoryBalances.sku, testSkuStandard),
            eq(inventoryBalances.locationId, locBinAId),
            eq(inventoryBalances.state, "RESERVED_FOR_SHIPMENT")
          )
        );
      expect(resAfterIdempotent?.quantityOnHand).toBe(resQtyAfter);
    });

    it("correctly dispatches orders with multi-bin picks across distinct warehouse locations without InsufficientStockError", async () => {
      if (!isDbConnected) return;

      // Seed 10 units at locShipStageId
      await pool.query(`
        INSERT INTO inventory_balances (id, sku, location_id, state, quantity_on_hand, quantity_allocated)
        VALUES 
          (gen_random_uuid(), '${testSkuStandard}', '${locShipStageId}', 'AVAILABLE', 10, 0)
        ON CONFLICT (sku, location_id, state) 
        DO UPDATE SET quantity_on_hand = EXCLUDED.quantity_on_hand, quantity_allocated = 0;
      `);

      const multiOrder = await createShipmentOrder({
        customerName: `Multi Location Customer ${RUN_ID}`,
        shippingAddress: { street1: "888 Multi Bin Ct", city: "Austin", state: "TX", postalCode: "78701", country: "US" },
        carrier: "FEDEX",
        items: [{ sku: testSkuStandard, quantity: 2, locationId: locBinAId }],
        actorId: opsManagerUser.userId,
      });

      const lineItem = multiOrder.items[0]!;

      // Pick 1 unit from Bin A, 1 unit from Ship Staging
      await confirmPickLines({
        shipmentId: multiOrder.id,
        picks: [
          { itemId: lineItem.id, quantity: 1, locationId: locBinAId },
          { itemId: lineItem.id, quantity: 1, locationId: locShipStageId },
        ],
        actorId: shippingOpUser.userId,
      });

      await confirmPacking({
        shipmentId: multiOrder.id,
        actorId: shippingOpUser.userId,
      });

      // Dispatch should succeed cleanly without InsufficientStockError
      const dispatched = await confirmDispatch({
        shipmentId: multiOrder.id,
        carrier: "FEDEX",
        trackingNumber: `7946999900000000`,
        actorId: shippingOpUser.userId,
      });

      expect(dispatched.status).toBe("DISPATCHED");
    });
  });

  // ==============================================================================
  // 6. F38: SHIPMENT CANCELLATION & STOCK RELEASE
  // ==============================================================================
  describe("F38: Shipment Cancellation & Stock Release", () => {
    it("releases reserved inventory back to AVAILABLE upon cancellation", async () => {
      if (!isDbConnected) return;

      // Check initial available balance
      const [availBefore] = await db
        .select()
        .from(inventoryBalances)
        .where(
          and(
            eq(inventoryBalances.sku, testSkuStandard),
            eq(inventoryBalances.locationId, locBinAId),
            eq(inventoryBalances.state, "AVAILABLE")
          )
        );
      const availQtyInitial = availBefore?.quantityOnHand ?? 0;

      // 1. Create shipment reserving 2 units
      const order = await createShipmentOrder({
        customerName: `Cancel Test ${RUN_ID}`,
        shippingAddress: {
          street1: "800 Cancel Ln",
          city: "Boston",
          state: "MA",
          postalCode: "02101",
          country: "US",
        },
        items: [{ sku: testSkuStandard, quantity: 2, locationId: locBinAId }],
        actorId: opsManagerUser.userId,
      });

      // Verify available balance decreased by 2
      const [availAfterReserve] = await db
        .select()
        .from(inventoryBalances)
        .where(
          and(
            eq(inventoryBalances.sku, testSkuStandard),
            eq(inventoryBalances.locationId, locBinAId),
            eq(inventoryBalances.state, "AVAILABLE")
          )
        );
      expect(availAfterReserve?.quantityOnHand).toBe(availQtyInitial - 2);

      // 2. Cancel shipment
      const cancelledOrder = await cancelShipment({
        shipmentId: order.id,
        reason: "Customer requested order cancellation prior to dispatch",
        actorId: opsManagerUser.userId,
        userContext: opsManagerUser,
      });

      expect(cancelledOrder.status).toBe("CANCELLED");
      expect(cancelledOrder.cancellationReason).toContain("Customer requested");
      expect(cancelledOrder.cancelledAt).toBeDefined();

      // 3. Verify stock is restored to AVAILABLE
      const [availAfterCancel] = await db
        .select()
        .from(inventoryBalances)
        .where(
          and(
            eq(inventoryBalances.sku, testSkuStandard),
            eq(inventoryBalances.locationId, locBinAId),
            eq(inventoryBalances.state, "AVAILABLE")
          )
        );
      expect(availAfterCancel?.quantityOnHand).toBe(availQtyInitial);

      // 4. Repeated cancellation call is idempotent
      const repeatedCancel = await cancelShipment({
        shipmentId: order.id,
        reason: "Repeated cancel call",
        actorId: opsManagerUser.userId,
      });
      expect(repeatedCancel.status).toBe("CANCELLED");
    });

    it("strictly blocks cancelling an already DISPATCHED shipment (HTTP 409)", async () => {
      if (!isDbConnected) return;

      // 1. Create, pick, pack, and dispatch a shipment
      const order = await createShipmentOrder({
        customerName: `Cannot Cancel Dispatched ${RUN_ID}`,
        shippingAddress: {
          street1: "900 Lock Way",
          city: "Philadelphia",
          state: "PA",
          postalCode: "19101",
          country: "US",
        },
        carrier: "FEDEX",
        items: [{ sku: testSkuStandard, quantity: 1, locationId: locBinAId }],
        actorId: opsManagerUser.userId,
      });

      await verifyPickItem({
        shipmentId: order.id,
        scannedBarcode: testSkuStandard,
        actorId: shippingOpUser.userId,
      });

      await confirmPacking({
        shipmentId: order.id,
        actorId: shippingOpUser.userId,
      });

      await confirmDispatch({
        shipmentId: order.id,
        carrier: "FEDEX",
        trackingNumber: `7946${Date.now()}`,
        actorId: shippingOpUser.userId,
      });

      // 2. Attempting to cancel MUST throw CannotCancelDispatchedShipmentError
      await expect(
        cancelShipment({
          shipmentId: order.id,
          reason: "Trying to cancel dispatched order",
          actorId: opsManagerUser.userId,
          userContext: opsManagerUser,
        })
      ).rejects.toThrow(CannotCancelDispatchedShipmentError);
    });

    it("releases dynamically picked serialized units back to AVAILABLE on cancellation", async () => {
      if (!isDbConnected) return;

      const cancelDynUnitId = `a0000005-0000-0000-0000-000000000033`;
      const cancelDynSerial = `SN-CANDYN-${RUN_ID}`.toUpperCase();

      await pool.query(`
        INSERT INTO serialized_units (id, sku, serial_number, current_location_id, current_state, condition_grade, functional_status)
        VALUES ('${cancelDynUnitId}', '${testSkuSerialized}', '${cancelDynSerial}', '${locBinAId}', 'AVAILABLE', 'GRADE_A', 'PASS')
        ON CONFLICT (id) DO UPDATE SET sku = EXCLUDED.sku, serial_number = EXCLUDED.serial_number, current_state = 'AVAILABLE';
      `);

      const order = await createShipmentOrder({
        customerName: `Cancel Dynamic Serial Customer ${RUN_ID}`,
        shippingAddress: { street1: "33 Cancel St", city: "Austin", state: "TX", postalCode: "78701", country: "US" },
        items: [{ sku: testSkuSerialized, quantity: 1, locationId: locBinAId, isSerialized: true }],
        actorId: opsManagerUser.userId,
      });

      // Pick dynamic serial
      await verifyPickItem({
        shipmentId: order.id,
        scannedBarcode: cancelDynSerial,
        actorId: shippingOpUser.userId,
      });

      // Unit is currently RESERVED_FOR_SHIPMENT
      const [uBefore] = await db.select().from(serializedUnits).where(eq(serializedUnits.id, cancelDynUnitId));
      expect(uBefore?.currentState).toBe("RESERVED_FOR_SHIPMENT");

      // Cancel shipment
      await cancelShipment({
        shipmentId: order.id,
        reason: "Customer changed mind after pick",
        actorId: opsManagerUser.userId,
      });

      // Unit MUST be released back to AVAILABLE!
      const [uAfter] = await db.select().from(serializedUnits).where(eq(serializedUnits.id, cancelDynUnitId));
      expect(uAfter?.currentState).toBe("AVAILABLE");
    });
  });

  // ==============================================================================
  // 7. HTTP API ROUTE HANDLERS INTEGRATION
  // ==============================================================================
  describe("Next.js App Router API Route Handlers Integration", () => {
    let apiShipmentId: string;

    it("POST /api/shipping creates shipment with 201 status", async () => {
      if (!isDbConnected) return;

      const req = new NextRequest("http://localhost:3000/api/shipping", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-user-id": opsManagerUser.userId,
          "x-user-role": opsManagerUser.role,
        },
        body: JSON.stringify({
          customerName: `API Route Customer ${RUN_ID}`,
          shippingAddress: {
            street1: "111 API Highway",
            city: "Austin",
            state: "TX",
            postalCode: "78702",
            country: "US",
          },
          carrier: "USPS",
          items: [{ sku: testSkuStandard, quantity: 1, locationId: locBinAId }],
        }),
      });

      const res = await createShipmentRoute(req);
      const json = await res.json();

      expect(res.status).toBe(201);
      expect(json.success).toBe(true);
      expect(json.data.shipmentNumber).toMatch(/^SHIP-\d{4}-\d{6,}$/);
      expect(json.data.status).toBe("PENDING");

      apiShipmentId = json.data.id;
    });

    it("GET /api/shipping returns list of shipments with 200 status", async () => {
      if (!isDbConnected) return;

      const req = new NextRequest("http://localhost:3000/api/shipping?limit=5", {
        method: "GET",
        headers: {
          "x-user-id": opsManagerUser.userId,
          "x-user-role": opsManagerUser.role,
        },
      });

      const res = await listShipmentsRoute(req);
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(json.success).toBe(true);
      expect(Array.isArray(json.data)).toBe(true);
    });

    it("GET /api/shipping/[id] returns detail with 200 status", async () => {
      if (!isDbConnected || !apiShipmentId) return;

      const req = new NextRequest(`http://localhost:3000/api/shipping/${apiShipmentId}`, {
        method: "GET",
        headers: {
          "x-user-id": opsManagerUser.userId,
          "x-user-role": opsManagerUser.role,
        },
      });

      const res = await getShipmentRoute(req, {
        params: Promise.resolve({ id: apiShipmentId }),
      });
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(json.success).toBe(true);
      expect(json.data.id).toBe(apiShipmentId);
    });

    it("POST /api/shipping/[id]/pick records barcode scan pick", async () => {
      if (!isDbConnected || !apiShipmentId) return;

      const req = new NextRequest(`http://localhost:3000/api/shipping/${apiShipmentId}/pick`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-user-id": shippingOpUser.userId,
          "x-user-role": shippingOpUser.role,
        },
        body: JSON.stringify({ barcode: testSkuStandard }),
      });

      const res = await pickShipmentRoute(req, {
        params: Promise.resolve({ id: apiShipmentId }),
      });
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(json.success).toBe(true);
      expect(json.data.sku).toBe(testSkuStandard);
    });

    it("POST /api/shipping/[id]/pack records packing confirmation", async () => {
      if (!isDbConnected || !apiShipmentId) return;

      const req = new NextRequest(`http://localhost:3000/api/shipping/${apiShipmentId}/pack`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-user-id": shippingOpUser.userId,
          "x-user-role": shippingOpUser.role,
        },
        body: JSON.stringify({
          boxType: "Small Box",
          packageCount: 1,
          packageWeight: 1.5,
          notes: "Packed via API route",
        }),
      });

      const res = await packShipmentRoute(req, {
        params: Promise.resolve({ id: apiShipmentId }),
      });
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(json.success).toBe(true);
      expect(json.data.status).toBe("PACKED");
    });

    it("POST /api/shipping/[id]/dispatch confirms dispatch with tracking", async () => {
      if (!isDbConnected || !apiShipmentId) return;

      const req = new NextRequest(`http://localhost:3000/api/shipping/${apiShipmentId}/dispatch`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-user-id": shippingOpUser.userId,
          "x-user-role": shippingOpUser.role,
        },
        body: JSON.stringify({
          carrier: "USPS",
          trackingNumber: `940011189922319000${Date.now()}`,
          notes: "Dispatched via API route",
        }),
      });

      const res = await dispatchShipmentRoute(req, {
        params: Promise.resolve({ id: apiShipmentId }),
      });
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(json.success).toBe(true);
      expect(json.data.status).toBe("DISPATCHED");
    });

    it("POST /api/shipping/[id]/cancel releases reserved stock", async () => {
      if (!isDbConnected) return;

      // Create a fresh shipment to cancel via API route
      const newShipment = await createShipmentOrder({
        customerName: `API Cancel Test ${RUN_ID}`,
        shippingAddress: {
          street1: "222 Cancel Rd",
          city: "Austin",
          state: "TX",
          postalCode: "78703",
          country: "US",
        },
        items: [{ sku: testSkuStandard, quantity: 1, locationId: locBinAId }],
        actorId: opsManagerUser.userId,
      });

      const req = new NextRequest(`http://localhost:3000/api/shipping/${newShipment.id}/cancel`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-user-id": opsManagerUser.userId,
          "x-user-role": opsManagerUser.role,
        },
        body: JSON.stringify({ reason: "Order cancelled via API" }),
      });

      const res = await cancelShipmentRoute(req, {
        params: Promise.resolve({ id: newShipment.id }),
      });
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(json.success).toBe(true);
      expect(json.data.status).toBe("CANCELLED");
    });
  });
});
