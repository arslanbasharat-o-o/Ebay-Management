import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { pool, db } from "@/lib/db";
import {
  confirmPhysicalReceiving,
  handleCarrierDeliveryUpdate,
} from "@/lib/receiving/session";
import {
  rmaRecords,
  rmaLineItems,
  inventoryBalances,
  serializedUnits,
  rmaStatusHistory,
} from "@/lib/db/schema";
import { ROLES } from "@/lib/rbac/roles";
import { eq } from "drizzle-orm";

describe("F24-F25: Physical Receiving & Quarantine Dock PostgreSQL Integration Tests", () => {
  let isDbConnected = false;

  const testAccountId = "e0000001-0000-0000-0000-000000000001";
  const dockLocId = "b0000001-0000-0000-0000-000000000001"; // RCV-DOCK-1
  const actorUserId = "u0000001-0000-0000-0000-000000000004"; // Receiving Operator

  const testRmaId = "c0000001-0000-0000-0000-000000000001";
  const testLine1Id = "d0000001-0000-0000-0000-000000000001";
  const testLine2Id = "d0000001-0000-0000-0000-000000000002";

  const skuNonSerialized = "SAM-S23-BAT";
  const skuSerialized = "IP14P-OLED-BLK";

  beforeAll(async () => {
    try {
      const res = await pool.query("SELECT 1;");
      if (res.rows.length > 0) isDbConnected = true;

      // Clean prior test artifacts
      await pool.query(`DELETE FROM physical_receiving_items WHERE rma_line_item_id IN ('${testLine1Id}', '${testLine2Id}');`);
      await pool.query(`DELETE FROM physical_receiving_sessions WHERE rma_id = '${testRmaId}';`);
      await pool.query(`DELETE FROM inventory_movement_serialized_items WHERE serialized_unit_id IN (SELECT id FROM serialized_units WHERE rma_line_item_id IN ('${testLine1Id}', '${testLine2Id}'));`);
      await pool.query(`DELETE FROM serialized_units WHERE rma_line_item_id IN ('${testLine1Id}', '${testLine2Id}');`);
      await pool.query(`DELETE FROM inventory_movements WHERE source_reference_id IN (SELECT id::text FROM physical_receiving_sessions WHERE rma_id = '${testRmaId}') OR sku IN ('${skuNonSerialized}', '${skuSerialized}');`);
      await pool.query(`DELETE FROM inventory_balances WHERE sku IN ('${skuNonSerialized}', '${skuSerialized}') AND location_id = '${dockLocId}';`);
      await pool.query(`DELETE FROM rma_status_history WHERE rma_id = '${testRmaId}';`);
      await pool.query(`DELETE FROM rma_line_items WHERE rma_id = '${testRmaId}';`);
      await pool.query(`DELETE FROM rma_records WHERE id = '${testRmaId}';`);

      // Ensure test eBay account exists
      await pool.query(`
        INSERT INTO ebay_accounts (id, account_name, account_code, seller_username, is_active)
        VALUES ('${testAccountId}', 'TXParts-Direct Test', 'EBAY-DIR-TEST', 'txparts_direct_test', true)
        ON CONFLICT (id) DO UPDATE SET is_active = true;
      `);

      // Ensure dock location exists
      await pool.query(`
        INSERT INTO warehouse_locations (id, code, name, zone, location_type, barcode, is_active)
        VALUES ('${dockLocId}', 'RCV-DOCK-1', 'Receiving Dock Lane 1', 'ZONE-RCV', 'RECEIVING', 'LOC-RCV-01', true)
        ON CONFLICT (id) DO UPDATE SET is_active = true, location_type = 'RECEIVING';
      `);

      // Ensure actor user exists
      await pool.query(`
        INSERT INTO users (id, name, email, role, status)
        VALUES ('${actorUserId}', 'David Kim', 'receiving.dock@txparts.internal', '${ROLES.RECEIVING_OPERATOR}', 'ACTIVE')
        ON CONFLICT (id) DO UPDATE SET role = '${ROLES.RECEIVING_OPERATOR}', status = 'ACTIVE';
      `);

      // Seed test RMA in DELIVERED_AWAITING_PHYSICAL_RECEIPT status
      await pool.query(`
        INSERT INTO rma_records (id, rma_number, ebay_account_id, return_request_id, order_id, buyer_username, status, reason_category, created_by, tracking_number, carrier)
        VALUES (
          '${testRmaId}',
          'RMA-2026-999001',
          '${testAccountId}',
          'RET-REQ-TEST-001',
          'ORD-TEST-001',
          'test_buyer_99',
          'DELIVERED_AWAITING_PHYSICAL_RECEIPT',
          'DEFECTIVE_ITEM',
          '${actorUserId}',
          '1Z9999999999999999',
          'UPS'
        ) ON CONFLICT (id) DO NOTHING;
      `);

      // Seed line items: Line 1 (Non-serialized, qty 5), Line 2 (Serialized, qty 1)
      await pool.query(`
        INSERT INTO rma_line_items (id, rma_id, line_number, sku, title, category, device_model, is_serialized, expected_quantity, received_quantity)
        VALUES 
          ('${testLine1Id}', '${testRmaId}', 1, '${skuNonSerialized}', 'Galaxy S23 Battery', 'BATTERY', 'Galaxy S23', false, 5, 0),
          ('${testLine2Id}', '${testRmaId}', 2, '${skuSerialized}', 'iPhone 14 Pro Screen', 'LCD_ASSEMBLY', 'iPhone 14 Pro', true, 1, 0)
        ON CONFLICT (id) DO NOTHING;
      `);
    } catch (err) {
      console.warn("PostgreSQL not accessible, skipping integration tests:", err);
    }
  });

  afterAll(async () => {
    if (isDbConnected) {
      await pool.query(`DELETE FROM physical_receiving_items WHERE rma_line_item_id IN ('${testLine1Id}', '${testLine2Id}');`);
      await pool.query(`DELETE FROM inventory_movement_serialized_items WHERE serialized_unit_id IN (SELECT id FROM serialized_units WHERE rma_line_item_id IN ('${testLine1Id}', '${testLine2Id}'));`);
      await pool.query(`DELETE FROM inventory_movements WHERE sku IN ('${skuNonSerialized}', '${skuSerialized}');`);
      await pool.query(`DELETE FROM physical_receiving_sessions WHERE rma_id = '${testRmaId}';`);
      await pool.query(`DELETE FROM serialized_units WHERE rma_line_item_id IN ('${testLine1Id}', '${testLine2Id}');`);
      await pool.query(`DELETE FROM inventory_balances WHERE sku IN ('${skuNonSerialized}', '${skuSerialized}') AND location_id = '${dockLocId}';`);
      await pool.query(`DELETE FROM rma_status_history WHERE rma_id = '${testRmaId}';`);
      await pool.query(`DELETE FROM rma_line_items WHERE rma_id = '${testRmaId}';`);
      await pool.query(`DELETE FROM rma_records WHERE id = '${testRmaId}';`);
    }
  });

  it("Carrier Decoupling: carrier status update only marks DELIVERED_AWAITING_PHYSICAL_RECEIPT without stock movements", async () => {
    if (!isDbConnected) return;

    // Reset status to IN_TRANSIT
    await pool.query(`UPDATE rma_records SET status = 'IN_TRANSIT' WHERE id = '${testRmaId}';`);

    const updated = await handleCarrierDeliveryUpdate({
      rmaId: testRmaId,
      trackingNumber: "1Z9999999999999999",
      carrier: "UPS",
      notes: "Driver dropped package at receiving gate",
    });

    expect(updated.status).toBe("DELIVERED_AWAITING_PHYSICAL_RECEIPT");

    // Verify ZERO inventory balances exist for these SKUs in quarantine
    const balances = await db
      .select()
      .from(inventoryBalances)
      .where(eq(inventoryBalances.locationId, dockLocId));

    const matchedBalances = balances.filter(
      (b) => b.sku === skuNonSerialized || b.sku === skuSerialized
    );
    expect(matchedBalances.length).toBe(0);
  });

  it("Physical Receiving: confirms receipt, logs discrepancies, and atomically places stock into QUARANTINE", async () => {
    if (!isDbConnected) return;

    // Operator receives partial shipment: 3 out of 5 batteries (SHORT), and 1 serialized screen (EXACT)
    // Valid 15-digit Luhn IMEI for testing: 356938035643803
    const result = await confirmPhysicalReceiving({
      rmaId: testRmaId,
      actor: {
        userId: actorUserId,
        role: ROLES.RECEIVING_OPERATOR,
        email: "rcv@txparts.internal",
        assignedAccountIds: [],
        assignedLocationIds: [dockLocId],
      },
      packageCount: 1,
      packageCondition: "INTACT",
      carrier: "UPS",
      deliveryTrackingNumber: "1Z9999999999999999",
      receivingLocationId: dockLocId,
      receivingNotes: "Intact carton received from UPS driver",
      items: [
        {
          rmaLineItemId: testLine1Id,
          quantityReceived: 3, // Expected 5, received 3 -> SHORT discrepancy (-2)
          discrepancyType: "SHORT",
          discrepancyReason: "Customer only included 3 batteries in parcel",
        },
        {
          rmaLineItemId: testLine2Id,
          quantityReceived: 1, // Expected 1, received 1 -> EXACT
          discrepancyType: "NONE",
          serializedUnits: [
            {
              serialNumber: "SCR-2026-X01",
              imei1: "354890098765437", // Luhn valid
            },
          ],
        },
      ],
    });

    expect(result.newStatus).toBe("RECEIVED");
    expect(result.itemsReceived.length).toBe(2);

    // 1. Verify RMA status updated to RECEIVED
    const [rma] = await db
      .select()
      .from(rmaRecords)
      .where(eq(rmaRecords.id, testRmaId));
    expect(rma!.status).toBe("RECEIVED");

    // 2. Verify Line Item 1 cumulative received quantity is 3 (2 remaining open)
    const [line1] = await db
      .select()
      .from(rmaLineItems)
      .where(eq(rmaLineItems.id, testLine1Id));
    expect(line1!.receivedQuantity).toBe(3);

    // 3. Verify Line Item 2 cumulative received quantity is 1 (0 remaining)
    const [line2] = await db
      .select()
      .from(rmaLineItems)
      .where(eq(rmaLineItems.id, testLine2Id));
    expect(line2!.receivedQuantity).toBe(1);

    // 4. HARD INVARIANT VERIFICATION: Materialized balances must be in QUARANTINE, NOT AVAILABLE
    const [batBalance] = await db
      .select()
      .from(inventoryBalances)
      .where(
        eq(inventoryBalances.sku, skuNonSerialized)
      );
    expect(batBalance).toBeDefined();
    expect(batBalance!.state).toBe("QUARANTINE");
    expect(batBalance!.quantityOnHand).toBe(3);

    const [scrBalance] = await db
      .select()
      .from(inventoryBalances)
      .where(
        eq(inventoryBalances.sku, skuSerialized)
      );
    expect(scrBalance).toBeDefined();
    expect(scrBalance!.state).toBe("QUARANTINE");
    expect(scrBalance!.quantityOnHand).toBe(1);

    // 5. Verify Serialized Unit created with state QUARANTINE
    const [serUnit] = await db
      .select()
      .from(serializedUnits)
      .where(eq(serializedUnits.rmaLineItemId, testLine2Id));
    expect(serUnit).toBeDefined();
    expect(serUnit!.currentState).toBe("QUARANTINE");
    expect(serUnit!.serialNumber).toBe("SCR-2026-X01");
    expect(serUnit!.imei1).toBe("354890098765437");

    // 6. Verify Status History entry
    const history = await db
      .select()
      .from(rmaStatusHistory)
      .where(eq(rmaStatusHistory.rmaId, testRmaId));
    expect(history.length).toBeGreaterThanOrEqual(1);
    const lastTransition = history[history.length - 1];
    expect(lastTransition!.newStatus).toBe("RECEIVED");
  });
});
