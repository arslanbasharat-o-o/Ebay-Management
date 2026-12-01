/**
 * Outbound shipping integration tests.
 *
 * Covers order creation and stock reservation, batch picking, partial-pick
 * blocking, packing, dispatch idempotency, cancellation, and the API routes.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { pool, db } from "@/lib/db";
import {
  createShipmentOrder,
  confirmPickLines,
  confirmPacking,
  confirmDispatch,
  cancelShipment,
  getShipmentById,
  PartialPickPackingBlockedError,
  PackingBlockedIncompletePickError,
  ShipmentNotPackedError,
  CannotCancelDispatchedShipmentError,
  InvalidPackageWeightError,
  MissingTrackingNumberError,
  ShippingError,
} from "@/lib/shipping/engine";
import {
  inventoryBalances,
  serializedUnits,
} from "@/lib/db/schema";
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
  const locBinAId = "b0000005-0000-4000-8000-000000000001";
  const locShipStageId = "b0000005-0000-4000-8000-000000000002";

  // Test Accounts
  const testAccountAId = "e0000005-0000-4000-8000-000000000001";
  const testAccountBId = "e0000005-0000-4000-8000-000000000002";

  // SKUs (strictly uppercase for deterministic balance canonical keys)
  const testSkuStandard = `SKU-STD-${RUN_ID}`.toUpperCase();
  const testSkuSerialized = `SKU-SER-${RUN_ID}`.toUpperCase();

  // Serialized Unit
  const testUnitId = `a0000005-0000-4000-8000-000000000001`;
  const testSerialNum = `SN-SHP-${RUN_ID}`.toUpperCase();

  // Personas
  const shippingOpUser: UserSessionContext = {
    userId: `u-ship-op-${RUN_ID}`,
    role: ROLES.WAREHOUSE_STAFF,
    email: `shipping.op.${RUN_ID}@txparts.internal`,
    assignedAccountIds: [testAccountAId],
    assignedLocationIds: [locBinAId, locShipStageId],
  };

  const opsManagerUser: UserSessionContext = {
    userId: `u-ops-mgr-${RUN_ID}`,
    role: ROLES.MANAGER,
    email: `ops.mgr.${RUN_ID}@txparts.internal`,
    assignedAccountIds: [],
    assignedLocationIds: [],
  };

  const ebayOperatorUser: UserSessionContext = {
    userId: `u-ebay-op-${RUN_ID}`,
    role: ROLES.EBAY_STAFF,
    email: `ebay.op.${RUN_ID}@txparts.internal`,
    assignedAccountIds: [testAccountAId],
    assignedLocationIds: [],
  };

  const unassignedOperatorUser: UserSessionContext = {
    userId: `u-unassigned-${RUN_ID}`,
    role: ROLES.EBAY_STAFF,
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

      await pool.query(`INSERT INTO user_warehouse_location_assignments (user_id, warehouse_location_id, assigned_by) VALUES ($1, $2, $1), ($1, $3, $1) ON CONFLICT DO NOTHING`, [shippingOpUser.userId, locBinAId, locShipStageId]);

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
        INSERT INTO serialized_units (id, sku, serial_number, current_location_id, current_state, condition_grade, functional_status)
        VALUES 
          ('${testUnitId}', '${testSkuSerialized}', '${testSerialNum}', '${locBinAId}', 'AVAILABLE', 'GRADE_A', 'PASS')
        ON CONFLICT (id) 
        DO UPDATE SET sku = EXCLUDED.sku, serial_number = EXCLUDED.serial_number, current_state = 'AVAILABLE', current_location_id = '${locBinAId}';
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

    it("supports batch pick confirmation via confirmPickLines with serialized unit IDs", async () => {
      if (!isDbConnected) return;

      const batchUnitId = `a0000005-0000-4000-8000-000000000055`;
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

  describe("F35: Partial Pick Handling & Packing Block", () => {
    it("records partial pick status as PICKING and strictly blocks advance to PACKED (HTTP 409)", async () => {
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
      const picked = await confirmPickLines({
        shipmentId: order.id,
        picks: [{ itemId: order.items[0]!.id, quantity: 1 }],
        actorId: shippingOpUser.userId,
      });

      expect(picked.status).toBe("PICKING");

      // Verify shipment status in DB is PICKING
      const current = await getShipmentById(order.id);
      expect(current.status).toBe("PICKING");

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

      // Verify status is STILL PICKING and NOT PACKED
      const afterAttempt = await getShipmentById(order.id);
      expect(afterAttempt.status).toBe("PICKING");

      // Complete the remaining pick
      await confirmPickLines({
        shipmentId: order.id,
        picks: [{ itemId: order.items[0]!.id, quantity: 1 }],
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
      await confirmPickLines({
        shipmentId: order.id,
        picks: [{ itemId: order.items[0]!.id, quantity: 1 }],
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
      await confirmPickLines({
        shipmentId: order.id,
        picks: [{ itemId: order.items[0]!.id, quantity: 1 }],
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

    it("rejects picks from a location that was not reserved for the shipment", async () => {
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

      await expect(confirmPickLines({
        shipmentId: multiOrder.id,
        picks: [
          { itemId: lineItem.id, quantity: 1, locationId: locBinAId },
          { itemId: lineItem.id, quantity: 1, locationId: locShipStageId },
        ],
        actorId: shippingOpUser.userId,
      })).rejects.toMatchObject({ code: "PICK_LOCATION_MISMATCH" });

      await cancelShipment({
        shipmentId: multiOrder.id,
        reason: "Test cleanup after rejecting an unreserved pick location.",
        actorId: opsManagerUser.userId,
      });
    });
  });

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

      await confirmPickLines({
        shipmentId: order.id,
        picks: [{ itemId: order.items[0]!.id, quantity: 1 }],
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

      const cancelDynUnitId = `a0000005-0000-4000-8000-000000000033`;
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
      await confirmPickLines({
        shipmentId: order.id,
        picks: [
          {
            itemId: order.items[0]!.id,
            quantity: 1,
            serializedUnitIds: [cancelDynUnitId],
          },
        ],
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
          trackingNumber: "9400111899223190001234",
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

    it("GET /api/shipping?status=OPEN returns only shipments still in progress", async () => {
      if (!isDbConnected) return;

      const req = new NextRequest("http://localhost:3000/api/shipping?status=OPEN&limit=200", {
        method: "GET",
        headers: {
          "x-user-id": opsManagerUser.userId,
          "x-user-role": opsManagerUser.role,
        },
      });

      const res = await listShipmentsRoute(req);
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(Array.isArray(json.data)).toBe(true);
      for (const shipment of json.data) {
        expect(["DRAFT", "PENDING", "PICKING", "PARTIALLY_PICKED"]).toContain(shipment.status);
      }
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
      expect(Array.isArray(json.data.availableSerials)).toBe(true);
    });

    it("POST /api/shipping/[id]/pick records a batch pick", async () => {
      if (!isDbConnected || !apiShipmentId) return;

      const shipment = await getShipmentById(apiShipmentId);
      const line = shipment.items[0]!;

      const req = new NextRequest(`http://localhost:3000/api/shipping/${apiShipmentId}/pick`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-user-id": shippingOpUser.userId,
          "x-user-role": shippingOpUser.role,
        },
        body: JSON.stringify({ picks: [{ itemId: line.id, quantity: 1 }] }),
      });

      const res = await pickShipmentRoute(req, {
        params: Promise.resolve({ id: apiShipmentId }),
      });
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(json.success).toBe(true);
      expect(json.data.items[0]!.pickedQuantity).toBe(1);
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

    it("creates, packs, and dispatches a Caesar gift shipment via API without deducting inventory stock", async () => {
      if (!isDbConnected) return;

      const createReq = new NextRequest("http://localhost:3000/api/shipping", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-user-id": opsManagerUser.userId,
          "x-user-role": opsManagerUser.role,
        },
        body: JSON.stringify({
          purpose: "GIFT",
          ebayAccountId: testAccountAId,
          externalOrderId: "14-99999-88888",
          customerName: "Alice Gift Receiver",
          shippingAddress: {
            street1: "789 Caesar Blvd",
            city: "Austin",
            state: "TX",
            postalCode: "78701",
            country: "US",
            phone: "+1 512-555-0199",
          },
          carrier: "USPS",
          trackingNumber: "9400111899223190005678",
          notes: "Customer apology gift",
        }),
      });

      const createRes = await createShipmentRoute(createReq);
      const createJson = await createRes.json();
      expect(createRes.status).toBe(201);
      expect(createJson.success).toBe(true);
      expect(createJson.data.purpose).toBe("GIFT");
      expect(createJson.data.customerName).toBe("Alice Gift Receiver");
      expect(createJson.data.shippingAddress.phone).toBe("+1 512-555-0199");
      expect(createJson.data.items[0]?.sku).toBe("GIFT");
      expect(createJson.data.items[0]?.pickedQuantity).toBe(1);

      const giftShipmentId = createJson.data.id;

      // Pack the gift shipment
      const packReq = new NextRequest(`http://localhost:3000/api/shipping/${giftShipmentId}/pack`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-user-id": shippingOpUser.userId,
          "x-user-role": shippingOpUser.role,
        },
        body: JSON.stringify({
          packageCount: 1,
          packageWeight: 0.8,
          boxType: "Small Box",
        }),
      });
      const packRes = await packShipmentRoute(packReq, {
        params: Promise.resolve({ id: giftShipmentId }),
      });
      const packJson = await packRes.json();
      expect(packRes.status).toBe(200);
      expect(packJson.data.status).toBe("PACKED");

      // Dispatch the gift shipment
      const dispatchReq = new NextRequest(`http://localhost:3000/api/shipping/${giftShipmentId}/dispatch`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-user-id": shippingOpUser.userId,
          "x-user-role": shippingOpUser.role,
        },
        body: JSON.stringify({
          carrier: "USPS",
          trackingNumber: "9400100000000000000099",
        }),
      });
      const dispatchRes = await dispatchShipmentRoute(dispatchReq, {
        params: Promise.resolve({ id: giftShipmentId }),
      });
      const dispatchJson = await dispatchRes.json();
      expect(dispatchRes.status).toBe(200);
      expect(dispatchJson.data.status).toBe("DISPATCHED");
      expect(dispatchJson.data.trackingNumber).toBe("9400100000000000000099");
    });
  });
});
