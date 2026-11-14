/**
 * Adversarial Stress & Concurrency Hardening Test Suite: Milestone 5
 * Outbound Warehouse Shipping, Picking, Packing & Dispatch (F33–F38)
 *
 * Scope:
 * 1. Concurrent Reservation Invariant & Negative Stock Guard (F33)
 * 2. Two-Tier Double-Dispatch Idempotency Under High Concurrency (F37)
 * 3. Strict Partial Pick Blocking Invariant (F35)
 * 4. Shipment Cancellation Stock Release & Dispatched Protection (F38)
 * 5. Barcode Wedge Sanitization, Serial Segregation & Luhn IMEI Invariants (F34)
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
  PackingBlockedIncompletePickError,
  PartialPickPackingBlockedError,
  SerializedScanRequiredError,
  ShipmentNotPackedError,
  CannotCancelDispatchedShipmentError,
  InvalidPickBarcodeError,
  DuplicatePickError,
  PickQuantityExceededError,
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
import { NextRequest } from "next/server";
import { POST as packRoute } from "@/app/api/shipping/[id]/pack/route";
import { POST as dispatchRoute } from "@/app/api/shipping/[id]/dispatch/route";
import { POST as cancelRoute } from "@/app/api/shipping/[id]/cancel/route";
import { POST as pickRoute } from "@/app/api/shipping/[id]/pick/route";

describe("Milestone 5 Adversarial Stress & Concurrency Hardening (F33–F38)", () => {
  let isDbConnected = false;
  const RUN_ID = `ADV_SHP_${Date.now()}`;

  // Test Locations
  const locStorageId = "b0000006-0000-0000-0000-000000000001";
  const locShippingStageId = "b0000006-0000-0000-0000-000000000002";

  // Test Accounts
  const testAccountId = "e0000006-0000-0000-0000-000000000001";

  // SKUs (strictly uppercase)
  const skuStressStd = `SKU-STR-STD-${RUN_ID}`.toUpperCase();
  const skuStressSer = `SKU-STR-SER-${RUN_ID}`.toUpperCase();

  // Serialized Unit IDs & Barcodes
  const unitValidId = `a0000006-0000-0000-0000-000000000001`;
  const unitValidSerial = `SN-ADV-${RUN_ID}-01`.toUpperCase();
  const unitValidImei = `359339079999016`; // Valid Luhn: sum=70, % 10 === 0

  const unitQuarantineId = `a0000006-0000-0000-0000-000000000002`;
  const unitQuarantineSerial = `SN-ADV-${RUN_ID}-02`.toUpperCase();
  const unitQuarantineImei = `359339079999024`; // Valid Luhn: sum=70, % 10 === 0

  // Personas
  const shippingOp: UserSessionContext = {
    userId: `u-adv-ship-${RUN_ID}`,
    role: ROLES.SHIPPING_OPERATOR,
    email: `ship.adv.${RUN_ID}@txparts.internal`,
    assignedAccountIds: [testAccountId],
    assignedLocationIds: [locStorageId, locShippingStageId],
  };

  const opsManager: UserSessionContext = {
    userId: `u-adv-mgr-${RUN_ID}`,
    role: ROLES.OPERATIONS_MANAGER,
    email: `mgr.adv.${RUN_ID}@txparts.internal`,
    assignedAccountIds: [testAccountId],
    assignedLocationIds: [locStorageId, locShippingStageId],
  };

  beforeAll(async () => {
    try {
      const ping = await pool.query("SELECT 1;");
      if (ping.rows.length > 0) isDbConnected = true;

      // 1. Seed Users
      for (const u of [shippingOp, opsManager]) {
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
          ('${locStorageId}', 'LOC_STR_${RUN_ID}', 'Stress Storage Bin', 'ZONE-STORAGE', 'AVAILABLE_STOCK', 'BAR_STR_${RUN_ID}', true),
          ('${locShippingStageId}', 'LOC_STG_${RUN_ID}', 'Stress Shipping Staging', 'ZONE-SHIPPING', 'SHIPPING_STAGING', 'BAR_STG_${RUN_ID}', true)
        ON CONFLICT (id) DO UPDATE SET code = EXCLUDED.code;
      `);

      // 3. Seed eBay Account
      await pool.query(`
        INSERT INTO ebay_accounts (id, account_name, account_code, seller_username, is_active)
        VALUES ('${testAccountId}', 'Stress Account ${RUN_ID}', 'STR_${RUN_ID}', 'seller_str_${RUN_ID}', true)
        ON CONFLICT (id) DO UPDATE SET account_code = EXCLUDED.account_code;
      `);

      // 4. Seed Inventory Balances: Exactly 5 units of skuStressStd available
      await pool.query(`
        INSERT INTO inventory_balances (id, sku, location_id, state, quantity_on_hand, quantity_allocated)
        VALUES 
          (gen_random_uuid(), '${skuStressStd}', '${locStorageId}', 'AVAILABLE', 5, 0),
          (gen_random_uuid(), '${skuStressSer}', '${locStorageId}', 'AVAILABLE', 5, 0)
        ON CONFLICT (sku, location_id, state) 
        DO UPDATE SET quantity_on_hand = EXCLUDED.quantity_on_hand, quantity_allocated = 0;
      `);

      // 5. Seed Serialized Units: one AVAILABLE, one QUARANTINE
      await pool.query(`
        INSERT INTO serialized_units (id, sku, serial_number, imei_1, current_location_id, current_state, condition_grade, functional_status)
        VALUES 
          ('${unitValidId}', '${skuStressSer}', '${unitValidSerial}', '${unitValidImei}', '${locStorageId}', 'AVAILABLE', 'GRADE_A', 'PASS'),
          ('${unitQuarantineId}', '${skuStressSer}', '${unitQuarantineSerial}', '${unitQuarantineImei}', '${locStorageId}', 'QUARANTINE', 'GRADE_C', 'FAIL')
        ON CONFLICT (id) 
        DO UPDATE SET sku = EXCLUDED.sku, serial_number = EXCLUDED.serial_number, imei_1 = EXCLUDED.imei_1, current_state = EXCLUDED.current_state;
      `);
    } catch (e) {
      console.warn("PostgreSQL connection error during adversarial test setup:", e);
    }
  });

  afterAll(async () => {
    if (isDbConnected) {
      try {
        await pool.query(`
          DELETE FROM shipment_picks WHERE barcode_scanned LIKE '%${RUN_ID}%' OR picked_by IN ('${shippingOp.userId}', '${opsManager.userId}');
          DELETE FROM outbound_shipment_items WHERE sku IN ('${skuStressStd}', '${skuStressSer}');
          DELETE FROM outbound_shipments WHERE customer_name LIKE '%${RUN_ID}%';
          DELETE FROM inventory_movement_serialized_items WHERE serialized_unit_id IN ('${unitValidId}', '${unitQuarantineId}');
          DELETE FROM serialized_units WHERE id IN ('${unitValidId}', '${unitQuarantineId}');
          DELETE FROM inventory_movements WHERE sku IN ('${skuStressStd}', '${skuStressSer}');
          DELETE FROM inventory_balances WHERE sku IN ('${skuStressStd}', '${skuStressSer}');
          DELETE FROM warehouse_locations WHERE id IN ('${locStorageId}', '${locShippingStageId}');
          DELETE FROM ebay_accounts WHERE id = '${testAccountId}';
          DELETE FROM users WHERE id IN ('${shippingOp.userId}', '${opsManager.userId}');
        `);
      } catch (e) {
        console.warn("Cleanup warning in adversarial test:", e);
      }
    }
  });

  // ==============================================================================
  // 1. CONCURRENT RESERVATION RACE & NEGATIVE STOCK GUARD (F33)
  // ==============================================================================
  describe("1. Concurrent Reservation Race & Negative Stock Guard (F33)", () => {
    it("safely resolves 10 concurrent reservation requests against 5 available units without negative balance", async () => {
      if (!isDbConnected) return;

      // 10 concurrent requests, each attempting to reserve 1 unit of skuStressStd
      const attempts = Array.from({ length: 10 }, (_, i) =>
        createShipmentOrder({
          ebayAccountId: testAccountId,
          customerName: `Concurrent Res ${RUN_ID} - ${i}`,
          shippingAddress: {
            street1: "100 Race Track",
            city: "Austin",
            state: "TX",
            postalCode: "78701",
            country: "US",
          },
          items: [{ sku: skuStressStd, quantity: 1, locationId: locStorageId }],
          actorId: opsManager.userId,
          userContext: opsManager,
        })
          .then((order) => ({ success: true, order }))
          .catch((error) => ({ success: false, error }))
      );

      const results = await Promise.all(attempts);

      const successes = results.filter(
        (r): r is { success: true; order: any } => r.success
      );
      const failures = results.filter(
        (r): r is { success: false; error: any } => !r.success
      );

      // Exactly 5 must succeed because initial available stock was 5
      expect(successes.length).toBe(5);
      // Exactly 5 must fail with INSUFFICIENT_STOCK
      expect(failures.length).toBe(5);

      for (const f of failures) {
        expect(f.error).toBeDefined();
        expect((f.error as any).message).toMatch(/Insufficient stock/i);
      }

      // Verify DB balances: AVAILABLE must be 0, RESERVED_FOR_SHIPMENT must be 5
      const [availBal] = await db
        .select()
        .from(inventoryBalances)
        .where(
          and(
            eq(inventoryBalances.sku, skuStressStd),
            eq(inventoryBalances.locationId, locStorageId),
            eq(inventoryBalances.state, "AVAILABLE")
          )
        );
      expect(availBal?.quantityOnHand).toBe(0);

      const [resBal] = await db
        .select()
        .from(inventoryBalances)
        .where(
          and(
            eq(inventoryBalances.sku, skuStressStd),
            eq(inventoryBalances.locationId, locStorageId),
            eq(inventoryBalances.state, "RESERVED_FOR_SHIPMENT")
          )
        );
      expect(resBal?.quantityOnHand).toBe(5);
    });
  });

  // ==============================================================================
  // 2. TWO-TIER DOUBLE-DISPATCH IDEMPOTENCY RACE (F37)
  // ==============================================================================
  describe("2. Two-Tier Double-Dispatch Idempotency Race (F37)", () => {
    it("guarantees exactly one stock deduction when multiple concurrent dispatch requests are received", async () => {
      if (!isDbConnected) return;

      // Seed 2 units of available stock for this test
      await pool.query(`
        UPDATE inventory_balances 
        SET quantity_on_hand = 2, quantity_allocated = 0
        WHERE sku = '${skuStressStd}' AND location_id = '${locStorageId}' AND state = 'AVAILABLE';
      `);

      const order = await createShipmentOrder({
        ebayAccountId: testAccountId,
        customerName: `Double Dispatch ${RUN_ID}`,
        shippingAddress: {
          street1: "200 Double Blvd",
          city: "Dallas",
          state: "TX",
          postalCode: "75201",
          country: "US",
        },
        items: [{ sku: skuStressStd, quantity: 2, locationId: locStorageId }],
        actorId: opsManager.userId,
        userContext: opsManager,
      });

      // Pick all 2 units
      await verifyPickItem({
        shipmentId: order.id,
        scannedBarcode: skuStressStd,
        quantity: 2,
        actorId: shippingOp.userId,
        userContext: shippingOp,
      });

      // Pack order
      await confirmPacking({
        shipmentId: order.id,
        boxType: "Small Box",
        packageWeight: 1.0,
        actorId: shippingOp.userId,
        userContext: shippingOp,
      });

      // Read balance in RESERVED_FOR_SHIPMENT before dispatch
      const [balBefore] = await db
        .select()
        .from(inventoryBalances)
        .where(
          and(
            eq(inventoryBalances.sku, skuStressStd),
            eq(inventoryBalances.locationId, locStorageId),
            eq(inventoryBalances.state, "RESERVED_FOR_SHIPMENT")
          )
        );
      const reservedBefore = balBefore?.quantityOnHand ?? 0;

      // Launch 10 concurrent dispatch confirmations with same tracking and idempotency key
      const idempotencyKey = `IDEMP_DISP_${order.id}_${Date.now()}`;
      const tracking = `1Z${RUN_ID.slice(0, 15)}`;

      const dispatchPromises = Array.from({ length: 10 }, () =>
        confirmDispatch({
          shipmentId: order.id,
          carrier: "UPS",
          trackingNumber: tracking,
          idempotencyKey,
          actorId: shippingOp.userId,
          userContext: shippingOp,
        })
      );

      const results = await Promise.all(dispatchPromises);

      // All 10 should resolve successfully to status DISPATCHED with identical payload fields
      expect(results.length).toBe(10);
      const firstResult = results[0]!;
      for (const res of results) {
        expect(res.status).toBe("DISPATCHED");
        expect(res.trackingNumber).toBe(tracking);
        expect(res.id).toBe(order.id);
        expect(res.carrier).toBe("UPS");
        expect(res.shipmentNumber).toBe(firstResult.shipmentNumber);
        expect(res.items.length).toBe(firstResult.items.length);
      }

      // Check balance: stock in RESERVED_FOR_SHIPMENT must have decreased by EXACTLY 2 (never 20!)
      const [balAfter] = await db
        .select()
        .from(inventoryBalances)
        .where(
          and(
            eq(inventoryBalances.sku, skuStressStd),
            eq(inventoryBalances.locationId, locStorageId),
            eq(inventoryBalances.state, "RESERVED_FOR_SHIPMENT")
          )
        );
      expect(balAfter?.quantityOnHand).toBe(reservedBefore - 2);

      // Check inventory movements ledger: exactly 1 SHIPMENT_DISPATCH movement for this shipment
      const movements = await db
        .select()
        .from(inventoryMovements)
        .where(
          and(
            eq(inventoryMovements.sourceReferenceType, "SHIPMENT"),
            eq(inventoryMovements.sourceReferenceId, order.id),
            eq(inventoryMovements.movementType, "SHIPMENT_DISPATCH")
          )
        );
      expect(movements.length).toBe(1);
      expect(movements[0]?.quantity).toBe(2);
    });

    it("returns identical response payloads for repeat dispatch requests with the same idempotency key", async () => {
      if (!isDbConnected) return;

      // Seed 2 units of available stock for this test
      await pool.query(`
        UPDATE inventory_balances 
        SET quantity_on_hand = 2, quantity_allocated = 0
        WHERE sku = '${skuStressStd}' AND location_id = '${locStorageId}' AND state = 'AVAILABLE';
      `);

      const order = await createShipmentOrder({
        ebayAccountId: testAccountId,
        customerName: `Repeat Dispatch ${RUN_ID}`,
        shippingAddress: {
          street1: "250 Repeat Way",
          city: "Fort Worth",
          state: "TX",
          postalCode: "76101",
          country: "US",
        },
        items: [{ sku: skuStressStd, quantity: 2, locationId: locStorageId }],
        actorId: opsManager.userId,
        userContext: opsManager,
      });

      await verifyPickItem({
        shipmentId: order.id,
        scannedBarcode: skuStressStd,
        quantity: 2,
        actorId: shippingOp.userId,
        userContext: shippingOp,
      });

      await confirmPacking({
        shipmentId: order.id,
        boxType: "Small Box",
        packageWeight: 1.0,
        actorId: shippingOp.userId,
        userContext: shippingOp,
      });

      const idempotencyKey = `REPEAT_DISP_${order.id}_${Date.now()}`;
      const tracking = `1Z${RUN_ID.slice(0, 15)}RPT`;

      // Dispatch #1 via engine
      const dispatch1 = await confirmDispatch({
        shipmentId: order.id,
        carrier: "FEDEX",
        trackingNumber: tracking,
        idempotencyKey,
        actorId: shippingOp.userId,
        userContext: shippingOp,
      });

      // Dispatch #2 (repeat) via engine with identical idempotencyKey
      const dispatch2 = await confirmDispatch({
        shipmentId: order.id,
        carrier: "FEDEX",
        trackingNumber: tracking,
        idempotencyKey,
        actorId: shippingOp.userId,
        userContext: shippingOp,
      });

      // Dispatch #3 (repeat) via API route POST /api/shipping/[id]/dispatch
      const dispReq = new NextRequest(`http://localhost:3000/api/shipping/${order.id}/dispatch`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-user-id": shippingOp.userId,
          "x-user-role": shippingOp.role,
        },
        body: JSON.stringify({
          carrier: "FEDEX",
          trackingNumber: tracking,
          idempotencyKey,
        }),
      });

      const dispRes = await dispatchRoute(dispReq, {
        params: Promise.resolve({ id: order.id }),
      });
      expect(dispRes.status).toBe(200);
      const dispBody = await dispRes.json();

      // Verify identical payload properties between calls
      expect(dispatch1.id).toBe(dispatch2.id);
      expect(dispatch1.shipmentNumber).toBe(dispatch2.shipmentNumber);
      expect(dispatch1.status).toBe("DISPATCHED");
      expect(dispatch2.status).toBe("DISPATCHED");
      expect(dispatch1.carrier).toBe("FEDEX");
      expect(dispatch2.carrier).toBe("FEDEX");
      expect(dispatch1.trackingNumber).toBe(dispatch2.trackingNumber);
      expect(dispatch1.items[0]?.packedQuantity).toBe(dispatch2.items[0]?.packedQuantity);

      // Verify API payload matches engine payload
      expect(dispBody.data.id).toBe(dispatch1.id);
      expect(dispBody.data.status).toBe("DISPATCHED");
      expect(dispBody.data.trackingNumber).toBe(tracking);

      // Verify ledger has only 1 dispatch movement
      const movements = await db
        .select()
        .from(inventoryMovements)
        .where(
          and(
            eq(inventoryMovements.sourceReferenceType, "SHIPMENT"),
            eq(inventoryMovements.sourceReferenceId, order.id),
            eq(inventoryMovements.movementType, "SHIPMENT_DISPATCH")
          )
        );
      expect(movements.length).toBe(1);
    });
  });

  // ==============================================================================
  // 3. STRICT PARTIAL PICK BLOCKING INVARIANT (F35)
  // ==============================================================================
  describe("3. Strict Partial Pick Blocking Invariant (F35)", () => {
    it("strictly blocks advancement to PACKED or DISPATCHED when any line item is incomplete", async () => {
      if (!isDbConnected) return;

      // Seed 10 units of available stock for this test
      await pool.query(`
        UPDATE inventory_balances 
        SET quantity_on_hand = 10, quantity_allocated = 0
        WHERE sku = '${skuStressStd}' AND location_id = '${locStorageId}' AND state = 'AVAILABLE';
      `);

      const order = await createShipmentOrder({
        customerName: `Partial Pick Gate ${RUN_ID}`,
        shippingAddress: {
          street1: "300 Gate Way",
          city: "Houston",
          state: "TX",
          postalCode: "77001",
          country: "US",
        },
        items: [{ sku: skuStressStd, quantity: 3, locationId: locStorageId }],
        actorId: opsManager.userId,
        userContext: opsManager,
      });

      // Pick only 1 out of 3 units
      const pickRes = await verifyPickItem({
        shipmentId: order.id,
        scannedBarcode: skuStressStd,
        quantity: 1,
        actorId: shippingOp.userId,
        userContext: shippingOp,
      });

      expect(pickRes.shipmentStatus).toBe("PARTIALLY_PICKED");

      // 1. Engine check: confirmPacking throws PackingBlockedIncompletePickError
      await expect(
        confirmPacking({
          shipmentId: order.id,
          boxType: "Medium Box",
          packageWeight: 1.5,
          actorId: shippingOp.userId,
          userContext: shippingOp,
        })
      ).rejects.toThrow(PackingBlockedIncompletePickError);

      // 2. Engine check: confirmDispatch throws ShipmentNotPackedError
      await expect(
        confirmDispatch({
          shipmentId: order.id,
          carrier: "USPS",
          trackingNumber: "9400111899223190000000",
          actorId: shippingOp.userId,
          userContext: shippingOp,
        })
      ).rejects.toThrow(ShipmentNotPackedError);

      // 3. API Route check: POST /api/shipping/[id]/pack returns HTTP 422
      const packReq = new NextRequest(`http://localhost:3000/api/shipping/${order.id}/pack`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-user-id": shippingOp.userId,
          "x-user-role": shippingOp.role,
        },
        body: JSON.stringify({
          boxType: "Medium Box",
          packageWeight: 1.5,
        }),
      });

      const packResponse = await packRoute(packReq, {
        params: Promise.resolve({ id: order.id }),
      });
      expect(packResponse.status).toBe(422);

      // 4. API Route check: POST /api/shipping/[id]/dispatch returns HTTP 409
      const dispReq = new NextRequest(`http://localhost:3000/api/shipping/${order.id}/dispatch`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-user-id": shippingOp.userId,
          "x-user-role": shippingOp.role,
        },
        body: JSON.stringify({
          carrier: "USPS",
          trackingNumber: "9400111899223190000000",
        }),
      });

      const dispResponse = await dispatchRoute(dispReq, {
        params: Promise.resolve({ id: order.id }),
      });
      expect(dispResponse.status).toBe(409);

      // Verify status in DB is still PARTIALLY_PICKED
      const current = await getShipmentById(order.id);
      expect(current.status).toBe("PARTIALLY_PICKED");
    });

    it("unconditionally rejects packing with PackingBlockedIncompletePickError on completely unpicked or multi-line partial picks", async () => {
      if (!isDbConnected) return;

      // Seed stock for SKU
      await pool.query(`
        UPDATE inventory_balances 
        SET quantity_on_hand = 10, quantity_allocated = 0
        WHERE sku = '${skuStressStd}' AND location_id = '${locStorageId}' AND state = 'AVAILABLE';
      `);

      // Create multi-line order: 2 units of Line 1, 3 units of Line 2
      const order = await createShipmentOrder({
        customerName: `MultiLine Partial Block ${RUN_ID}`,
        shippingAddress: {
          street1: "350 Incomplete Ave",
          city: "Austin",
          state: "TX",
          postalCode: "78701",
          country: "US",
        },
        items: [
          { sku: skuStressStd, quantity: 2, locationId: locStorageId },
          { sku: skuStressStd, quantity: 3, locationId: locStorageId },
        ],
        actorId: opsManager.userId,
        userContext: opsManager,
      });

      // 1. Zero picks out of 5: confirmPacking must reject with PackingBlockedIncompletePickError
      await expect(
        confirmPacking({
          shipmentId: order.id,
          boxType: "Large Box",
          packageWeight: 2.5,
          actorId: shippingOp.userId,
          userContext: shippingOp,
        })
      ).rejects.toThrow(PackingBlockedIncompletePickError);

      // 2. Pick only Line 1 (2 units), leave Line 2 completely unpicked
      await verifyPickItem({
        shipmentId: order.id,
        scannedBarcode: skuStressStd,
        quantity: 2,
        actorId: shippingOp.userId,
        userContext: shippingOp,
      });

      // Still incomplete (3 missing on Line 2)
      await expect(
        confirmPacking({
          shipmentId: order.id,
          boxType: "Large Box",
          packageWeight: 2.5,
          actorId: shippingOp.userId,
          userContext: shippingOp,
        })
      ).rejects.toThrow(PackingBlockedIncompletePickError);

      // 3. Pick 1 unit of Line 2 (still missing 2 units)
      await verifyPickItem({
        shipmentId: order.id,
        scannedBarcode: skuStressStd,
        quantity: 1,
        actorId: shippingOp.userId,
        userContext: shippingOp,
      });

      // Still incomplete
      await expect(
        confirmPacking({
          shipmentId: order.id,
          boxType: "Large Box",
          packageWeight: 2.5,
          actorId: shippingOp.userId,
          userContext: shippingOp,
        })
      ).rejects.toThrow(PackingBlockedIncompletePickError);

      // Attempting to dispatch must reject with ShipmentNotPackedError (HTTP 409)
      await expect(
        confirmDispatch({
          shipmentId: order.id,
          carrier: "UPS",
          trackingNumber: "1Z9999999999999999",
          actorId: shippingOp.userId,
          userContext: shippingOp,
        })
      ).rejects.toThrow(ShipmentNotPackedError);

      // API route POST /api/shipping/[id]/pack returns 422
      const packReq = new NextRequest(`http://localhost:3000/api/shipping/${order.id}/pack`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-user-id": shippingOp.userId,
          "x-user-role": shippingOp.role,
        },
        body: JSON.stringify({ boxType: "Large Box", packageWeight: 2.5 }),
      });
      const packRes = await packRoute(packReq, { params: Promise.resolve({ id: order.id }) });
      expect(packRes.status).toBe(422);

      // API route POST /api/shipping/[id]/dispatch returns 409
      const dispReq = new NextRequest(`http://localhost:3000/api/shipping/${order.id}/dispatch`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-user-id": shippingOp.userId,
          "x-user-role": shippingOp.role,
        },
        body: JSON.stringify({ carrier: "UPS", trackingNumber: "1Z9999999999999999" }),
      });
      const dispRes = await dispatchRoute(dispReq, { params: Promise.resolve({ id: order.id }) });
      expect(dispRes.status).toBe(409);
    });
  });

  // ==============================================================================
  // 4. SHIPMENT CANCELLATION STOCK RELEASE & DISPATCH PROTECTION (F38)
  // ==============================================================================
  describe("4. Shipment Cancellation Stock Release & Dispatch Protection (F38)", () => {
    it("releases reserved stock back to AVAILABLE on cancellation and prohibits cancelling dispatched orders", async () => {
      if (!isDbConnected) return;

      // Seed 5 units of available stock
      await pool.query(`
        UPDATE inventory_balances 
        SET quantity_on_hand = 5, quantity_allocated = 0
        WHERE sku = '${skuStressStd}' AND location_id = '${locStorageId}' AND state = 'AVAILABLE';
      `);

      // 1. Create order for 3 units
      const order = await createShipmentOrder({
        customerName: `Cancel Release ${RUN_ID}`,
        shippingAddress: {
          street1: "400 Cancel Way",
          city: "San Antonio",
          state: "TX",
          postalCode: "78201",
          country: "US",
        },
        items: [{ sku: skuStressStd, quantity: 3, locationId: locStorageId }],
        actorId: opsManager.userId,
        userContext: opsManager,
      });

      // AVAILABLE is now 2, RESERVED_FOR_SHIPMENT has 3
      const [availMid] = await db
        .select()
        .from(inventoryBalances)
        .where(
          and(
            eq(inventoryBalances.sku, skuStressStd),
            eq(inventoryBalances.locationId, locStorageId),
            eq(inventoryBalances.state, "AVAILABLE")
          )
        );
      expect(availMid?.quantityOnHand).toBe(2);

      // 2. Cancel shipment
      const cancelled = await cancelShipment({
        shipmentId: order.id,
        reason: "Customer cancelled before packing",
        actorId: opsManager.userId,
        userContext: opsManager,
      });

      expect(cancelled.status).toBe("CANCELLED");

      // AVAILABLE is restored back to 5
      const [availRestored] = await db
        .select()
        .from(inventoryBalances)
        .where(
          and(
            eq(inventoryBalances.sku, skuStressStd),
            eq(inventoryBalances.locationId, locStorageId),
            eq(inventoryBalances.state, "AVAILABLE")
          )
        );
      expect(availRestored?.quantityOnHand).toBe(5);

      // Check ledger for SHIPMENT_CANCEL_RELEASE movement
      const releaseMovements = await db
        .select()
        .from(inventoryMovements)
        .where(
          and(
            eq(inventoryMovements.sourceReferenceType, "SHIPMENT"),
            eq(inventoryMovements.sourceReferenceId, order.id),
            eq(inventoryMovements.movementType, "SHIPMENT_CANCEL_RELEASE")
          )
        );
      expect(releaseMovements.length).toBe(1);
      expect(releaseMovements[0]?.quantity).toBe(3);

      // 3. Repeated cancellation is idempotent (no second stock release)
      const repeatCancel = await cancelShipment({
        shipmentId: order.id,
        reason: "Repeat cancel call",
        actorId: opsManager.userId,
        userContext: opsManager,
      });
      expect(repeatCancel.status).toBe("CANCELLED");

      const [availAfterRepeat] = await db
        .select()
        .from(inventoryBalances)
        .where(
          and(
            eq(inventoryBalances.sku, skuStressStd),
            eq(inventoryBalances.locationId, locStorageId),
            eq(inventoryBalances.state, "AVAILABLE")
          )
        );
      expect(availAfterRepeat?.quantityOnHand).toBe(5);

      // 4. Cannot cancel an already DISPATCHED shipment
      const order2 = await createShipmentOrder({
        customerName: `Dispatched Protected ${RUN_ID}`,
        shippingAddress: {
          street1: "500 Protect Rd",
          city: "Austin",
          state: "TX",
          postalCode: "78701",
          country: "US",
        },
        items: [{ sku: skuStressStd, quantity: 1, locationId: locStorageId }],
        actorId: opsManager.userId,
        userContext: opsManager,
      });

      await verifyPickItem({
        shipmentId: order2.id,
        scannedBarcode: skuStressStd,
        actorId: shippingOp.userId,
        userContext: shippingOp,
      });

      await confirmPacking({
        shipmentId: order2.id,
        boxType: "Small Box",
        packageWeight: 1.0,
        actorId: shippingOp.userId,
        userContext: shippingOp,
      });

      await confirmDispatch({
        shipmentId: order2.id,
        carrier: "USPS",
        trackingNumber: "9400111899223190001234",
        actorId: shippingOp.userId,
        userContext: shippingOp,
      });

      // Attempting to cancel dispatched order throws CannotCancelDispatchedShipmentError
      await expect(
        cancelShipment({
          shipmentId: order2.id,
          reason: "Trying to cancel after dispatch",
          actorId: opsManager.userId,
          userContext: opsManager,
        })
      ).rejects.toThrow(CannotCancelDispatchedShipmentError);

      // API Route check: POST /api/shipping/[id]/cancel returns HTTP 409
      const cancelReq = new NextRequest(`http://localhost:3000/api/shipping/${order2.id}/cancel`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-user-id": opsManager.userId,
          "x-user-role": opsManager.role,
        },
        body: JSON.stringify({ reason: "Late cancellation attempt" }),
      });

      const cancelResponse = await cancelRoute(cancelReq, {
        params: Promise.resolve({ id: order2.id }),
      });
      expect(cancelResponse.status).toBe(409);
    });

    it("releases reserved stock for multi-line shipments back to AVAILABLE on cancellation", async () => {
      if (!isDbConnected) return;

      // Seed stock: 10 units for skuStressStd
      await pool.query(`
        UPDATE inventory_balances 
        SET quantity_on_hand = 10, quantity_allocated = 0
        WHERE sku = '${skuStressStd}' AND location_id = '${locStorageId}' AND state = 'AVAILABLE';
      `);

      // Read reserved balance before order creation
      const [resBefore] = await db
        .select()
        .from(inventoryBalances)
        .where(
          and(
            eq(inventoryBalances.sku, skuStressStd),
            eq(inventoryBalances.locationId, locStorageId),
            eq(inventoryBalances.state, "RESERVED_FOR_SHIPMENT")
          )
        );
      const reservedBefore = resBefore?.quantityOnHand ?? 0;

      // Create multi-line shipment: line 1 = 3 units, line 2 = 2 units (total 5 units)
      const order = await createShipmentOrder({
        customerName: `MultiLine Cancel Release ${RUN_ID}`,
        shippingAddress: {
          street1: "450 Release Way",
          city: "Plano",
          state: "TX",
          postalCode: "75024",
          country: "US",
        },
        items: [
          { sku: skuStressStd, quantity: 3, locationId: locStorageId },
          { sku: skuStressStd, quantity: 2, locationId: locStorageId },
        ],
        actorId: opsManager.userId,
        userContext: opsManager,
      });

      // AVAILABLE stock should now be 5, RESERVED_FOR_SHIPMENT should have increased by 5
      const [availMid] = await db
        .select()
        .from(inventoryBalances)
        .where(
          and(
            eq(inventoryBalances.sku, skuStressStd),
            eq(inventoryBalances.locationId, locStorageId),
            eq(inventoryBalances.state, "AVAILABLE")
          )
        );
      expect(availMid?.quantityOnHand).toBe(5);

      const [resMid] = await db
        .select()
        .from(inventoryBalances)
        .where(
          and(
            eq(inventoryBalances.sku, skuStressStd),
            eq(inventoryBalances.locationId, locStorageId),
            eq(inventoryBalances.state, "RESERVED_FOR_SHIPMENT")
          )
        );
      expect(resMid?.quantityOnHand).toBe(reservedBefore + 5);

      // Cancel shipment
      const cancelled = await cancelShipment({
        shipmentId: order.id,
        reason: "Multi-line customer cancellation",
        actorId: opsManager.userId,
        userContext: opsManager,
      });

      expect(cancelled.status).toBe("CANCELLED");

      // AVAILABLE stock is fully restored to 10
      const [availRestored] = await db
        .select()
        .from(inventoryBalances)
        .where(
          and(
            eq(inventoryBalances.sku, skuStressStd),
            eq(inventoryBalances.locationId, locStorageId),
            eq(inventoryBalances.state, "AVAILABLE")
          )
        );
      expect(availRestored?.quantityOnHand).toBe(10);

      // Verify RESERVED_FOR_SHIPMENT returns exactly to reservedBefore (all 5 released)
      const [resAfter] = await db
        .select()
        .from(inventoryBalances)
        .where(
          and(
            eq(inventoryBalances.sku, skuStressStd),
            eq(inventoryBalances.locationId, locStorageId),
            eq(inventoryBalances.state, "RESERVED_FOR_SHIPMENT")
          )
        );
      expect(resAfter?.quantityOnHand).toBe(reservedBefore);

      // Ledger must have SHIPMENT_CANCEL_RELEASE movements totaling 5 units
      const releaseMovements = await db
        .select()
        .from(inventoryMovements)
        .where(
          and(
            eq(inventoryMovements.sourceReferenceType, "SHIPMENT"),
            eq(inventoryMovements.sourceReferenceId, order.id),
            eq(inventoryMovements.movementType, "SHIPMENT_CANCEL_RELEASE")
          )
        );
      const totalReleased = releaseMovements.reduce((sum, m) => sum + m.quantity, 0);
      expect(totalReleased).toBe(5);
    });
  });

  // ==============================================================================
  // 5. BARCODE WEDGE SANITIZATION & SERIAL/IMEI SEGREGATION INVARIANTS (F34)
  // ==============================================================================
  describe("5. Barcode Wedge Sanitization & Serial/IMEI Segregation Invariants (F34)", () => {
    it("prohibits picking serialized items via generic SKU scan (SerializedScanRequiredError)", async () => {
      if (!isDbConnected) return;

      const order = await createShipmentOrder({
        customerName: `Serial Guard ${RUN_ID}`,
        shippingAddress: {
          street1: "600 Wedge Blvd",
          city: "Austin",
          state: "TX",
          postalCode: "78701",
          country: "US",
        },
        items: [{ sku: skuStressSer, quantity: 1, locationId: locStorageId, isSerialized: true }],
        actorId: opsManager.userId,
        userContext: opsManager,
      });

      // Scanning SKU instead of Serial/IMEI throws SerializedScanRequiredError
      await expect(
        verifyPickItem({
          shipmentId: order.id,
          scannedBarcode: skuStressSer,
          actorId: shippingOp.userId,
          userContext: shippingOp,
        })
      ).rejects.toThrow(SerializedScanRequiredError);

      // API route returns HTTP 422
      const pickReq = new NextRequest(`http://localhost:3000/api/shipping/${order.id}/pick`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-user-id": shippingOp.userId,
          "x-user-role": shippingOp.role,
        },
        body: JSON.stringify({ barcode: skuStressSer }),
      });

      const pickRes = await pickRoute(pickReq, {
        params: Promise.resolve({ id: order.id }),
      });
      expect(pickRes.status).toBe(422);
    });

    it("rejects 15-digit barcodes that fail Luhn mod-10 check digit verification", async () => {
      if (!isDbConnected) return;

      const order = await createShipmentOrder({
        customerName: `Luhn Corrupt ${RUN_ID}`,
        shippingAddress: {
          street1: "700 Luhn St",
          city: "Austin",
          state: "TX",
          postalCode: "78701",
          country: "US",
        },
        items: [{ sku: skuStressSer, quantity: 1, locationId: locStorageId, isSerialized: true }],
        actorId: opsManager.userId,
        userContext: opsManager,
      });

      // 15 digits with corrupted checksum
      await expect(
        verifyPickItem({
          shipmentId: order.id,
          scannedBarcode: "359339079999017", // Corrupted check digit (sum=71)
          actorId: shippingOp.userId,
          userContext: shippingOp,
        })
      ).rejects.toThrow(InvalidPickBarcodeError);
    });

    it("rejects picking a unit that is in QUARANTINE state", async () => {
      if (!isDbConnected) return;

      const order = await createShipmentOrder({
        customerName: `Quarantine Unit Block ${RUN_ID}`,
        shippingAddress: {
          street1: "800 Quarantine Way",
          city: "Austin",
          state: "TX",
          postalCode: "78701",
          country: "US",
        },
        items: [{ sku: skuStressSer, quantity: 1, locationId: locStorageId, isSerialized: true }],
        actorId: opsManager.userId,
        userContext: opsManager,
      });

      // Scanning a quarantined unit must fail
      await expect(
        verifyPickItem({
          shipmentId: order.id,
          scannedBarcode: unitQuarantineImei,
          actorId: shippingOp.userId,
          userContext: shippingOp,
        })
      ).rejects.toThrow(ShippingError);
    });

    it("sanitizes hardware scanner preambles and control characters (STX, ETX, CR, LF)", async () => {
      if (!isDbConnected) return;

      const order = await createShipmentOrder({
        customerName: `Wedge Scanner Sanitize ${RUN_ID}`,
        shippingAddress: {
          street1: "900 Scanner Alley",
          city: "Austin",
          state: "TX",
          postalCode: "78701",
          country: "US",
        },
        items: [{ sku: skuStressSer, quantity: 1, locationId: locStorageId, isSerialized: true }],
        actorId: opsManager.userId,
        userContext: opsManager,
      });

      // Barcode with USB wedge STX (\x02), ETX (\x03), CR (\r), LF (\n)
      const dirtyBarcode = `\x02${unitValidImei}\x03\r\n`;

      const result = await verifyPickItem({
        shipmentId: order.id,
        scannedBarcode: dirtyBarcode,
        actorId: shippingOp.userId,
        userContext: shippingOp,
      });

      expect(result.success).toBe(true);
      expect(result.serializedUnitId).toBe(unitValidId);
      expect(result.isItemFullyPicked).toBe(true);
    });
  });
});
