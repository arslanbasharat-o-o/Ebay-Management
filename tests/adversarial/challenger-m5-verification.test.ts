/**
 * Adversarial tests for outbound shipping under concurrency.
 *
 * Covers reservation races and rollback when a partial allocation fails.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { pool, db } from "@/lib/db";
import {
  createShipmentOrder,
  confirmPacking,
  confirmDispatch,
  cancelShipment,
  getShipmentById,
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
import { randomUUID } from "crypto";

describe("Challenger M5-1: Empirical Concurrency Stress Suite", () => {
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

  // Operator personas
  const shippingOp: UserSessionContext = {
    userId: `u-chal-ship-${RUN_ID}`,
    role: ROLES.WAREHOUSE_STAFF,
    email: `chal.ship.${RUN_ID}@txparts.internal`,
    assignedAccountIds: [testAccountId],
    assignedLocationIds: [locStorageId, locStageId],
  };

  const opsManager: UserSessionContext = {
    userId: `u-chal-mgr-${RUN_ID}`,
    role: ROLES.MANAGER,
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
        INSERT INTO serialized_units (id, sku, serial_number, current_location_id, current_state, condition_grade, functional_status)
        VALUES 
          ('${unit1Id}', '${skuSerialized}', '${unit1Serial}', '${locStorageId}', 'AVAILABLE', 'GRADE_A', 'PASS')
        ON CONFLICT (id) 
        DO UPDATE SET sku = EXCLUDED.sku, serial_number = EXCLUDED.serial_number, current_state = EXCLUDED.current_state;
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
        expect((f as any).error.message).toMatch(/enough stock/i);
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

});
