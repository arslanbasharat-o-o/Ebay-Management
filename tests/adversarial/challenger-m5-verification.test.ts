/**
 * Challenger M5-1 Empirical Stress & Concurrency Hardening Verification Suite
 * Milestone 5: Outbound Warehouse Shipping, Picking, Packing & Dispatch (F33–F38)
 *
 * Scope:
 * 1. High-concurrency stock reservation races (over-allocation rejection & non-negative invariant)
 * 2. Multi-SKU atomic rollback under reservation race (zero stock leakage when partial allocation fails)
 * 3. Wedge scanner dirty input stress (CR, LF, TAB, GS, STX, ETX, spaces, case insensitivity)
 * 4. Exhaustive 15-digit IMEI Luhn mod-10 corruption testing
 * 5. Generic SKU bypass resistance on serialized line items (SerializedScanRequiredError)
 * 6. Cross-shipment serialized unit collision prevention (DuplicatePickError)
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { pool, db } from "@/lib/db";
import {
  createShipmentOrder,
  verifyPickItem,
  confirmPacking,
  confirmDispatch,
  cancelShipment,
  getShipmentById,
  SerializedScanRequiredError,
  InvalidPickBarcodeError,
  DuplicatePickError,
  ShippingError,
} from "@/lib/shipping/engine";
import {
  outboundShipments,
  outboundShipmentItems,
  shipmentPicks,
  inventoryBalances,
  inventoryMovements,
  serializedUnits,
} from "@/lib/db/schema";
import { eq, and } from "drizzle-orm";
import { ROLES } from "@/lib/rbac/roles";
import type { UserSessionContext } from "@/lib/rbac/permissions";
import { calculateLuhnCheckDigit, validateLuhnChecksum } from "@/lib/scanner/barcode";
import { randomUUID } from "crypto";

describe("Challenger M5-1: Empirical Concurrency & Scanner Stress Suite", () => {
  let isDbConnected = false;
  const RUN_ID = `CHAL_${Date.now()}`;

  // Dedicated test locations
  const locStorageId = randomUUID();
  const locStageId = randomUUID();

  // Dedicated test account
  const testAccountId = randomUUID();

  // Dedicated test SKUs
  const skuSingle = `SKU-CHAL-SNGL-${RUN_ID}`.toUpperCase();
  const skuMultiA = `SKU-CHAL-MA-${RUN_ID}`.toUpperCase();
  const skuMultiB = `SKU-CHAL-MB-${RUN_ID}`.toUpperCase();
  const skuSerialized = `SKU-CHAL-SER-${RUN_ID}`.toUpperCase();

  // Serialized unit attributes
  const unit1Id = randomUUID();
  const unit1Serial = `SN-CHAL-${RUN_ID}-01`.toUpperCase();
  // Construct a mathematically valid 15-digit IMEI
  const base14 = "35933907999812";
  const checkDigit = calculateLuhnCheckDigit(base14);
  const unit1Imei = `${base14}${checkDigit}`;

  // Operator personas
  const shippingOp: UserSessionContext = {
    userId: `u-chal-ship-${RUN_ID}`,
    role: ROLES.SHIPPING_OPERATOR,
    email: `chal.ship.${RUN_ID}@txparts.internal`,
    assignedAccountIds: [testAccountId],
    assignedLocationIds: [locStorageId, locStageId],
  };

  const opsManager: UserSessionContext = {
    userId: `u-chal-mgr-${RUN_ID}`,
    role: ROLES.OPERATIONS_MANAGER,
    email: `chal.mgr.${RUN_ID}@txparts.internal`,
    assignedAccountIds: [testAccountId],
    assignedLocationIds: [locStorageId, locStageId],
  };

  beforeAll(async () => {
    try {
      const ping = await pool.query("SELECT 1;");
      if (ping.rows.length > 0) isDbConnected = true;

      // 1. Users
      for (const u of [shippingOp, opsManager]) {
        await pool.query(`
          INSERT INTO users (id, name, email, role, status)
          VALUES ('${u.userId}', '${u.userId}', '${u.email}', '${u.role}', 'ACTIVE')
          ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role, status = 'ACTIVE';
        `);
      }

      // 2. Locations
      await pool.query(`
        INSERT INTO warehouse_locations (id, code, name, zone, location_type, barcode, is_active)
        VALUES 
          ('${locStorageId}', 'LOC_CHAL_STR_${RUN_ID}', 'Challenger Storage Bin', 'ZONE-STORAGE', 'AVAILABLE_STOCK', 'BAR_CHAL_STR_${RUN_ID}', true),
          ('${locStageId}', 'LOC_CHAL_STG_${RUN_ID}', 'Challenger Staging Area', 'ZONE-SHIPPING', 'SHIPPING_STAGING', 'BAR_CHAL_STG_${RUN_ID}', true)
        ON CONFLICT (id) DO UPDATE SET code = EXCLUDED.code;
      `);

      // 3. eBay Account
      await pool.query(`
        INSERT INTO ebay_accounts (id, account_name, account_code, seller_username, is_active)
        VALUES ('${testAccountId}', 'Challenger Account ${RUN_ID}', 'CH_${RUN_ID}', 'seller_ch_${RUN_ID}', true)
        ON CONFLICT (id) DO UPDATE SET account_code = EXCLUDED.account_code;
      `);

      // 4. Inventory Balances:
      // skuSingle: exactly 7 available
      // skuMultiA: 4 available
      // skuMultiB: 3 available
      // skuSerialized: 10 available
      await pool.query(`
        INSERT INTO inventory_balances (id, sku, location_id, state, quantity_on_hand, quantity_allocated)
        VALUES 
          (gen_random_uuid(), '${skuSingle}', '${locStorageId}', 'AVAILABLE', 7, 0),
          (gen_random_uuid(), '${skuMultiA}', '${locStorageId}', 'AVAILABLE', 4, 0),
          (gen_random_uuid(), '${skuMultiB}', '${locStorageId}', 'AVAILABLE', 3, 0),
          (gen_random_uuid(), '${skuSerialized}', '${locStorageId}', 'AVAILABLE', 10, 0)
        ON CONFLICT (sku, location_id, state) 
        DO UPDATE SET quantity_on_hand = EXCLUDED.quantity_on_hand, quantity_allocated = 0;
      `);

      // 5. Serialized unit
      await pool.query(`
        INSERT INTO serialized_units (id, sku, serial_number, imei_1, current_location_id, current_state, condition_grade, functional_status)
        VALUES 
          ('${unit1Id}', '${skuSerialized}', '${unit1Serial}', '${unit1Imei}', '${locStorageId}', 'AVAILABLE', 'GRADE_A', 'PASS')
        ON CONFLICT (id) 
        DO UPDATE SET sku = EXCLUDED.sku, serial_number = EXCLUDED.serial_number, imei_1 = EXCLUDED.imei_1, current_state = EXCLUDED.current_state;
      `);
    } catch (e) {
      console.warn("DB setup error in challenger tests:", e);
    }
  });

  afterAll(async () => {
    if (isDbConnected) {
      try {
        await pool.query(`
          DELETE FROM shipment_picks WHERE serialized_unit_id = '${unit1Id}' OR picked_by IN ('${shippingOp.userId}', '${opsManager.userId}');
          DELETE FROM outbound_shipment_items WHERE sku IN ('${skuSingle}', '${skuMultiA}', '${skuMultiB}', '${skuSerialized}');
          DELETE FROM outbound_shipments WHERE customer_name LIKE '%${RUN_ID}%' OR created_by IN ('${shippingOp.userId}', '${opsManager.userId}');
          DELETE FROM inventory_movement_serialized_items WHERE serialized_unit_id = '${unit1Id}';
          DELETE FROM serialized_units WHERE id = '${unit1Id}';
          DELETE FROM inventory_movements WHERE sku IN ('${skuSingle}', '${skuMultiA}', '${skuMultiB}', '${skuSerialized}');
          DELETE FROM inventory_balances WHERE sku IN ('${skuSingle}', '${skuMultiA}', '${skuMultiB}', '${skuSerialized}');
          DELETE FROM warehouse_locations WHERE id IN ('${locStorageId}', '${locStageId}');
          DELETE FROM ebay_accounts WHERE id = '${testAccountId}';
          DELETE FROM users WHERE id IN ('${shippingOp.userId}', '${opsManager.userId}');
        `);
      } catch (e) {
        console.warn("Cleanup warning in challenger tests:", e);
      }
    }
  });

  // ==============================================================================
  // 1. EMPIRICAL CONCURRENT STOCK RESERVATION (F33)
  // ==============================================================================
  describe("1. Empirical Concurrent Stock Reservation Under Race Conditions", () => {
    it("safely handles 15 parallel requests for 7 units: over-allocation is rejected and balance is strictly 0", async () => {
      if (!isDbConnected) return;

      // Initial balance is 7 units.
      // We launch 15 parallel requests: 5 for 2 units, 10 for 1 unit (total requested = 20 units).
      const requestPlan: number[] = [
        2, 2, 2, 2, 2, // 5 requests of 2
        1, 1, 1, 1, 1, 1, 1, 1, 1, 1, // 10 requests of 1
      ];

      const promises = requestPlan.map((qty, index) =>
        createShipmentOrder({
          ebayAccountId: testAccountId,
          customerName: `Parallel Order ${RUN_ID} - ${index}`,
          shippingAddress: {
            street1: "123 Race Way",
            city: "Austin",
            state: "TX",
            postalCode: "78701",
            country: "US",
          },
          items: [{ sku: skuSingle, quantity: qty, locationId: locStorageId }],
          actorId: opsManager.userId,
          userContext: opsManager,
        })
          .then((res) => ({ success: true, qty, order: res }))
          .catch((err) => ({ success: false, qty, error: err }))
      );

      const results = await Promise.all(promises);

      const successful = results.filter((r) => r.success);
      const failed = results.filter((r) => !r.success);

      // Sum of allocated quantities among successful orders must be EXACTLY 7 (or <= 7 if an order for 2 couldn't fit into remaining 1)
      const totalAllocated = successful.reduce((sum, r) => sum + r.qty, 0);
      expect(totalAllocated).toBeLessThanOrEqual(7);
      // It must have allocated at least 6 (since the remaining 1 or 0 would reject further 2s)
      expect(totalAllocated).toBeGreaterThanOrEqual(6);

      // Verify all failures threw INSUFFICIENT_STOCK
      for (const f of failed) {
        expect((f as any).error).toBeDefined();
        expect((f as any).error.message).toMatch(/Insufficient stock/i);
      }

      // Read PostgreSQL inventory_balances directly:
      const [availBal] = await db
        .select()
        .from(inventoryBalances)
        .where(
          and(
            eq(inventoryBalances.sku, skuSingle),
            eq(inventoryBalances.locationId, locStorageId),
            eq(inventoryBalances.state, "AVAILABLE")
          )
        );

      const [resBal] = await db
        .select()
        .from(inventoryBalances)
        .where(
          and(
            eq(inventoryBalances.sku, skuSingle),
            eq(inventoryBalances.locationId, locStorageId),
            eq(inventoryBalances.state, "RESERVED_FOR_SHIPMENT")
          )
        );

      // Non-negative invariant:
      expect(availBal!.quantityOnHand).toBeGreaterThanOrEqual(0);
      expect(availBal!.quantityOnHand).toBe(7 - totalAllocated);
      expect(resBal!.quantityOnHand).toBe(totalAllocated);
      expect(availBal!.quantityOnHand + resBal!.quantityOnHand).toBe(7);
    });

    it("ensures atomic rollback across multi-SKU orders under contention (no partial stock leakage)", async () => {
      if (!isDbConnected) return;

      // skuMultiA has 4 available, skuMultiB has 3 available.
      // Launch 6 concurrent orders, each requesting 1 of skuMultiA AND 1 of skuMultiB.
      // Only 3 orders can possibly succeed because skuMultiB only has 3 units.
      // The 3 orders that fail because of skuMultiB must rollback skuMultiA reservation as well!
      const promises = Array.from({ length: 6 }, (_, idx) =>
        createShipmentOrder({
          customerName: `Multi-SKU Race ${RUN_ID} - ${idx}`,
          shippingAddress: {
            street1: "456 Multi Way",
            city: "Austin",
            state: "TX",
            postalCode: "78701",
            country: "US",
          },
          items: [
            { sku: skuMultiA, quantity: 1, locationId: locStorageId },
            { sku: skuMultiB, quantity: 1, locationId: locStorageId },
          ],
          actorId: opsManager.userId,
          userContext: opsManager,
        })
          .then((order) => ({ success: true, order }))
          .catch((error) => ({ success: false, error }))
      );

      const results = await Promise.all(promises);

      const successful = results.filter((r) => r.success);
      const failed = results.filter((r) => !r.success);

      expect(successful.length).toBe(3);
      expect(failed.length).toBe(3);

      // Check PostgreSQL balances:
      // skuMultiB had 3, 3 succeeded -> AVAILABLE = 0, RESERVED = 3
      const [balB_Avail] = await db
        .select()
        .from(inventoryBalances)
        .where(
          and(
            eq(inventoryBalances.sku, skuMultiB),
            eq(inventoryBalances.locationId, locStorageId),
            eq(inventoryBalances.state, "AVAILABLE")
          )
        );
      const [balB_Res] = await db
        .select()
        .from(inventoryBalances)
        .where(
          and(
            eq(inventoryBalances.sku, skuMultiB),
            eq(inventoryBalances.locationId, locStorageId),
            eq(inventoryBalances.state, "RESERVED_FOR_SHIPMENT")
          )
        );

      expect(balB_Avail?.quantityOnHand).toBe(0);
      expect(balB_Res?.quantityOnHand).toBe(3);

      // skuMultiA had 4, exactly 3 succeeded -> AVAILABLE = 1, RESERVED = 3 (NO LEAKAGE of the 4th!)
      const [balA_Avail] = await db
        .select()
        .from(inventoryBalances)
        .where(
          and(
            eq(inventoryBalances.sku, skuMultiA),
            eq(inventoryBalances.locationId, locStorageId),
            eq(inventoryBalances.state, "AVAILABLE")
          )
        );
      const [balA_Res] = await db
        .select()
        .from(inventoryBalances)
        .where(
          and(
            eq(inventoryBalances.sku, skuMultiA),
            eq(inventoryBalances.locationId, locStorageId),
            eq(inventoryBalances.state, "RESERVED_FOR_SHIPMENT")
          )
        );

      expect(balA_Avail?.quantityOnHand).toBe(1);
      expect(balA_Res?.quantityOnHand).toBe(3);
    });
  });

  // ==============================================================================
  // 2. STRESS TEST ITEM-BY-ITEM WEDGE PICKING (F34)
  // ==============================================================================
  describe("2. Item-by-Item Barcode Wedge Picking Stress Tests", () => {
    it("handles leading/trailing whitespace, control characters (CR, LF, TAB, GS, STX, ETX), and case variations", async () => {
      if (!isDbConnected) return;

      // Seed 5 units for skuSingle
      await pool.query(`
        UPDATE inventory_balances 
        SET quantity_on_hand = 5, quantity_allocated = 0
        WHERE sku = '${skuSingle}' AND location_id = '${locStorageId}' AND state = 'AVAILABLE';
      `);

      const order = await createShipmentOrder({
        customerName: `Dirty Wedge Test ${RUN_ID}`,
        shippingAddress: {
          street1: "789 Scanner Rd",
          city: "Austin",
          state: "TX",
          postalCode: "78701",
          country: "US",
        },
        items: [{ sku: skuSingle, quantity: 4, locationId: locStorageId }],
        actorId: opsManager.userId,
        userContext: opsManager,
      });

      // 1. Pick unit 1 with leading & trailing spaces and lowercase variation
      const pick1 = await verifyPickItem({
        shipmentId: order.id,
        scannedBarcode: `   ${skuSingle.toLowerCase()}   `,
        actorId: shippingOp.userId,
        userContext: shippingOp,
      });
      expect(pick1.success).toBe(true);
      expect(pick1.itemPickedQuantity).toBe(1);

      // 2. Pick unit 2 with CR, LF, and TAB characters
      const pick2 = await verifyPickItem({
        shipmentId: order.id,
        scannedBarcode: `\t${skuSingle}\r\n`,
        actorId: shippingOp.userId,
        userContext: shippingOp,
      });
      expect(pick2.success).toBe(true);
      expect(pick2.itemPickedQuantity).toBe(2);

      // 3. Pick unit 3 with STX (\x02), ETX (\x03), GS (\x1D) control characters
      const pick3 = await verifyPickItem({
        shipmentId: order.id,
        scannedBarcode: `\x02\x1D${skuSingle.toLowerCase()}\x03`,
        actorId: shippingOp.userId,
        userContext: shippingOp,
      });
      expect(pick3.success).toBe(true);
      expect(pick3.itemPickedQuantity).toBe(3);

      // 4. Pick unit 4 with mixed casing and multiple control codes
      const mixedCaseSku = skuSingle
        .split("")
        .map((c, i) => (i % 2 === 0 ? c.toLowerCase() : c.toUpperCase()))
        .join("");
      const pick4 = await verifyPickItem({
        shipmentId: order.id,
        scannedBarcode: `\x1D  \x02${mixedCaseSku}\x03  \r\n`,
        actorId: shippingOp.userId,
        userContext: shippingOp,
      });
      expect(pick4.success).toBe(true);
      expect(pick4.itemPickedQuantity).toBe(4);
      expect(pick4.isItemFullyPicked).toBe(true);
      expect(pick4.shipmentStatus).toBe("PICKING");
    });

    it("exhaustively tests Luhn mod-10 IMEI checksum verification across all 9 corrupted check digits", async () => {
      if (!isDbConnected) return;

      const order = await createShipmentOrder({
        customerName: `IMEI Luhn Exhaustive ${RUN_ID}`,
        shippingAddress: {
          street1: "101 Luhn Blvd",
          city: "Austin",
          state: "TX",
          postalCode: "78701",
          country: "US",
        },
        items: [{ sku: skuSerialized, quantity: 1, locationId: locStorageId, isSerialized: true }],
        actorId: opsManager.userId,
        userContext: opsManager,
      });

      // Our base 14 digits are base14, and valid check digit is checkDigit.
      // Every digit d from 0 to 9 except checkDigit must be rejected with InvalidPickBarcodeError.
      for (let d = 0; d <= 9; d++) {
        if (d === checkDigit) continue;
        const corruptedImei = `${base14}${d}`;
        expect(validateLuhnChecksum(corruptedImei)).toBe(false);

        await expect(
          verifyPickItem({
            shipmentId: order.id,
            scannedBarcode: corruptedImei,
            actorId: shippingOp.userId,
            userContext: shippingOp,
          })
        ).rejects.toThrow(InvalidPickBarcodeError);
      }

      // Also test truncated 14-digit and extended 16-digit barcodes
      await expect(
        verifyPickItem({
          shipmentId: order.id,
          scannedBarcode: base14, // 14 digits
          actorId: shippingOp.userId,
          userContext: shippingOp,
        })
      ).rejects.toThrow();

      await expect(
        verifyPickItem({
          shipmentId: order.id,
          scannedBarcode: `${base14}${checkDigit}9`, // 16 digits
          actorId: shippingOp.userId,
          userContext: shippingOp,
        })
      ).rejects.toThrow();
    });

    it("strictly rejects generic SKU scans for serialized items with SerializedScanRequiredError regardless of formatting", async () => {
      if (!isDbConnected) return;

      const order = await createShipmentOrder({
        customerName: `Serialized Scan Required ${RUN_ID}`,
        shippingAddress: {
          street1: "202 Strict Ave",
          city: "Austin",
          state: "TX",
          postalCode: "78701",
          country: "US",
        },
        items: [{ sku: skuSerialized, quantity: 1, locationId: locStorageId, isSerialized: true }],
        actorId: opsManager.userId,
        userContext: opsManager,
      });

      // 1. Standard SKU scan
      await expect(
        verifyPickItem({
          shipmentId: order.id,
          scannedBarcode: skuSerialized,
          actorId: shippingOp.userId,
          userContext: shippingOp,
        })
      ).rejects.toThrow(SerializedScanRequiredError);

      // 2. Lowercase SKU scan
      await expect(
        verifyPickItem({
          shipmentId: order.id,
          scannedBarcode: skuSerialized.toLowerCase(),
          actorId: shippingOp.userId,
          userContext: shippingOp,
        })
      ).rejects.toThrow(SerializedScanRequiredError);

      // 3. Dirty scanner SKU scan with whitespace and control characters
      await expect(
        verifyPickItem({
          shipmentId: order.id,
          scannedBarcode: `\x02\x1D  ${skuSerialized.toLowerCase()}  \r\n\x03`,
          actorId: shippingOp.userId,
          userContext: shippingOp,
        })
      ).rejects.toThrow(SerializedScanRequiredError);

      // 4. Successful pick using valid IMEI with wedge control characters
      const dirtyValidImei = `\x02  ${unit1Imei}  \r\n\x03`;
      const pickValid = await verifyPickItem({
        shipmentId: order.id,
        scannedBarcode: dirtyValidImei,
        actorId: shippingOp.userId,
        userContext: shippingOp,
      });

      expect(pickValid.success).toBe(true);
      expect(pickValid.serializedUnitId).toBe(unit1Id);
      expect(pickValid.isItemFullyPicked).toBe(true);
    });

    it("prohibits picking the same serialized unit across multiple shipments (DuplicatePickError)", async () => {
      if (!isDbConnected) return;

      // Create a second shipment order requiring a serialized unit
      const order2 = await createShipmentOrder({
        customerName: `Cross Shipment Duplicate ${RUN_ID}`,
        shippingAddress: {
          street1: "303 Conflict Rd",
          city: "Austin",
          state: "TX",
          postalCode: "78701",
          country: "US",
        },
        items: [{ sku: skuSerialized, quantity: 1, locationId: locStorageId, isSerialized: true }],
        actorId: opsManager.userId,
        userContext: opsManager,
      });

      // unit1Id was already picked in the previous test for 'order'.
      // Attempting to pick the same IMEI for order2 MUST throw DuplicatePickError!
      await expect(
        verifyPickItem({
          shipmentId: order2.id,
          scannedBarcode: unit1Imei,
          actorId: shippingOp.userId,
          userContext: shippingOp,
        })
      ).rejects.toThrow(DuplicatePickError);
    });
  });
});
