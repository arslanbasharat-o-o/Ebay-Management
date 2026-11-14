import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { pool, db } from "@/lib/db";
import {
  confirmPhysicalReceiving,
  handleCarrierDeliveryUpdate,
  PhysicalReceivingError,
  InvalidRmaStateForReceivingError,
  InvalidReceivingLocationError,
  LineItemNotFoundError,
  InvalidReceivedQuantityError,
  SerializedIntakeMismatchError,
  DuplicateSerialIntakeError,
} from "@/lib/receiving/session";
import { SoDViolationError } from "@/lib/rbac/sod";
import { ForbiddenError } from "@/lib/rbac/permissions";
import { ROLES } from "@/lib/rbac/roles";
import {
  rmaRecords,
  rmaLineItems,
  inventoryBalances,
  inventoryMovements,
  serializedUnits,
  physicalReceivingSessions,
  physicalReceivingItems,
  rmaStatusHistory,
} from "@/lib/db/schema";
import { eq, and } from "drizzle-orm";
import { calculateLuhnCheckDigit, validateLuhnChecksum } from "@/lib/scanner/barcode";

describe("ADVERSARIAL STRESS CHALLENGE: Physical Receiving, Carrier Decoupling & Quarantine Invariants (Challenger M3-2)", () => {
  let isDbConnected = false;

  // Dedicated test fixtures to prevent collisions
  const testAccountId = "e0000002-0000-0000-0000-000000000001";
  const dockLocId = "b0000002-0000-0000-0000-000000000001"; // RECEIVING dock
  const storageLocId = "b0000002-0000-0000-0000-000000000002"; // STORAGE bin
  const inactiveLocId = "b0000002-0000-0000-0000-000000000003"; // INACTIVE location

  // Dedicated test actors
  const operatorUserId = "u0000002-0000-0000-0000-000000000001"; // Receiving Operator
  const unauthorizedUserId = "u0000002-0000-0000-0000-000000000002"; // eBay Account Operator

  // Test SKUs
  const skuBattery = "ADV-BAT-S23-001";
  const skuScreen = "ADV-OLED-IP14-001";
  const skuOverReceive = "ADV-USB-C-CABLE-001";

  // Operator session context
  const operatorContext = {
    userId: operatorUserId,
    role: ROLES.RECEIVING_OPERATOR,
    email: "dock.op2@txparts.internal",
    assignedAccountIds: [],
    assignedLocationIds: [dockLocId],
  };

  const unauthorizedContext = {
    userId: unauthorizedUserId,
    role: ROLES.EBAY_ACCOUNT_OPERATOR,
    email: "ebay.op2@txparts.internal",
    assignedAccountIds: [testAccountId],
    assignedLocationIds: [],
  };

  beforeAll(async () => {
    try {
      const res = await pool.query("SELECT 1;");
      if (res.rows.length > 0) isDbConnected = true;

      // Ensure test eBay account exists
      await pool.query(`
        INSERT INTO ebay_accounts (id, account_name, account_code, seller_username, is_active)
        VALUES ('${testAccountId}', 'TXParts Adversarial M3-2 Test', 'EBAY-ADV-M32', 'txparts_adv_m32', true)
        ON CONFLICT (id) DO UPDATE SET is_active = true;
      `);

      // Ensure test locations exist: Receiving Dock, Storage Bin, and Inactive Dock
      await pool.query(`
        INSERT INTO warehouse_locations (id, code, name, zone, location_type, barcode, is_active)
        VALUES 
          ('${dockLocId}', 'LOC-ADV-RCV-01', 'Adversarial Receiving Dock', 'RECEIVING', 'RECEIVING', 'BAR-ADV-RCV-01', true),
          ('${storageLocId}', 'LOC-ADV-STR-01', 'Adversarial Storage Bin', 'ZONE-STORAGE', 'STORAGE', 'BAR-ADV-STR-01', true),
          ('${inactiveLocId}', 'LOC-ADV-INA-01', 'Adversarial Inactive Dock', 'RECEIVING', 'RECEIVING', 'BAR-ADV-INA-01', false)
        ON CONFLICT (id) DO UPDATE SET is_active = EXCLUDED.is_active, location_type = EXCLUDED.location_type, zone = EXCLUDED.zone;
      `);

      // Ensure test users exist
      await pool.query(`
        INSERT INTO users (id, name, email, role, status)
        VALUES 
          ('${operatorUserId}', 'Adv Receiving Operator', 'dock.op2@txparts.internal', '${ROLES.RECEIVING_OPERATOR}', 'ACTIVE'),
          ('${unauthorizedUserId}', 'Adv eBay Operator', 'ebay.op2@txparts.internal', '${ROLES.EBAY_ACCOUNT_OPERATOR}', 'ACTIVE')
        ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role, status = 'ACTIVE';
      `);
    } catch (err) {
      console.warn("PostgreSQL not accessible:", err);
    }
  });

  afterAll(async () => {
    if (isDbConnected) {
      // Clean up test data for all adversarial SKUs and accounts
      await pool.query(`
        DELETE FROM physical_receiving_items 
        WHERE rma_line_item_id IN (
          SELECT id FROM rma_line_items WHERE rma_id IN (
            SELECT id FROM rma_records WHERE ebay_account_id = '${testAccountId}'
          )
        );
      `);
      await pool.query(`
        DELETE FROM inventory_movement_serialized_items 
        WHERE serialized_unit_id IN (
          SELECT id FROM serialized_units WHERE sku IN ('${skuBattery}', '${skuScreen}', '${skuOverReceive}')
        );
      `);
      await pool.query(`
        DELETE FROM serialized_units WHERE sku IN ('${skuBattery}', '${skuScreen}', '${skuOverReceive}');
      `);
      await pool.query(`
        DELETE FROM physical_receiving_sessions 
        WHERE rma_id IN (SELECT id FROM rma_records WHERE ebay_account_id = '${testAccountId}');
      `);
      await pool.query(`
        DELETE FROM inventory_movements 
        WHERE sku IN ('${skuBattery}', '${skuScreen}', '${skuOverReceive}');
      `);
      await pool.query(`
        DELETE FROM inventory_balances 
        WHERE sku IN ('${skuBattery}', '${skuScreen}', '${skuOverReceive}');
      `);
      await pool.query(`
        DELETE FROM rma_status_history 
        WHERE rma_id IN (SELECT id FROM rma_records WHERE ebay_account_id = '${testAccountId}');
      `);
      await pool.query(`
        DELETE FROM rma_line_items 
        WHERE rma_id IN (SELECT id FROM rma_records WHERE ebay_account_id = '${testAccountId}');
      `);
      await pool.query(`
        DELETE FROM rma_records WHERE ebay_account_id = '${testAccountId}';
      `);
      await pool.query(`
        DELETE FROM warehouse_locations WHERE id IN ('${dockLocId}', '${storageLocId}', '${inactiveLocId}');
      `);
      await pool.query(`
        DELETE FROM users WHERE id IN ('${operatorUserId}', '${unauthorizedUserId}');
      `);
      await pool.query(`
        DELETE FROM ebay_accounts WHERE id = '${testAccountId}';
      `);
    }
  });

  // Helper to create an RMA in a specific state
  async function createTestRma(
    rmaId: string,
    rmaNumber: string,
    status: string,
    lineItemsList: Array<{
      id: string;
      lineNumber: number;
      sku: string;
      isSerialized: boolean;
      expectedQuantity: number;
    }>
  ) {
    await pool.query(`
      INSERT INTO rma_records (id, rma_number, ebay_account_id, return_request_id, order_id, buyer_username, status, reason_category, created_by, tracking_number, carrier)
      VALUES (
        '${rmaId}',
        '${rmaNumber}',
        '${testAccountId}',
        'RET-ADV-${rmaNumber}',
        'ORD-ADV-${rmaNumber}',
        'buyer_adv_${rmaNumber.replace(/\D/g, "")}',
        '${status}',
        'DEFECTIVE_ITEM',
        '${operatorUserId}',
        '1ZADV999${rmaNumber.replace(/\D/g, "")}',
        'UPS'
      ) ON CONFLICT (id) DO NOTHING;
    `);

    for (const item of lineItemsList) {
      await pool.query(`
        INSERT INTO rma_line_items (id, rma_id, line_number, sku, title, category, device_model, is_serialized, expected_quantity, received_quantity)
        VALUES (
          '${item.id}',
          '${rmaId}',
          ${item.lineNumber},
          '${item.sku}',
          'Adv Item ${item.sku}',
          'BATTERY',
          'Test Model',
          ${item.isSerialized},
          ${item.expectedQuantity},
          0
        ) ON CONFLICT (id) DO NOTHING;
      `);
    }
  }

  // ==============================================================================
  // 1. CARRIER STATUS SPOOFING REJECTION & ZERO INVENTORY MOVEMENT
  // ==============================================================================
  describe("1. Carrier Status Spoofing Rejection", () => {
    it("1.1: Carrier delivery update transitions status strictly to DELIVERED_AWAITING_PHYSICAL_RECEIPT and NEVER RECEIVED", async () => {
      if (!isDbConnected) return;

      const rmaId = "c0000002-1111-0000-0000-000000000001";
      const lineId = "d0000002-1111-0000-0000-000000000001";
      await createTestRma(rmaId, "RMA-2026-888001", "IN_TRANSIT", [
        { id: lineId, lineNumber: 1, sku: skuBattery, isSerialized: false, expectedQuantity: 10 },
      ]);

      // Record baseline DB counts
      const preMovements = await db
        .select()
        .from(inventoryMovements)
        .where(eq(inventoryMovements.sku, skuBattery));
      const preBalances = await db
        .select()
        .from(inventoryBalances)
        .where(eq(inventoryBalances.sku, skuBattery));

      // Trigger carrier webhook delivery update
      const updated = await handleCarrierDeliveryUpdate({
        rmaId,
        trackingNumber: "1ZADV999SPOOF01",
        carrier: "UPS",
        notes: "Automated webhook: Carrier scan says DELIVERED at front desk",
      });

      // Verify status is DELIVERED_AWAITING_PHYSICAL_RECEIPT, NOT RECEIVED
      expect(updated.status).toBe("DELIVERED_AWAITING_PHYSICAL_RECEIPT");
      expect(updated.status).not.toBe("RECEIVED");

      // Verify RMA in DB
      const [rmaInDb] = await db.select().from(rmaRecords).where(eq(rmaRecords.id, rmaId));
      expect(rmaInDb!.status).toBe("DELIVERED_AWAITING_PHYSICAL_RECEIPT");

      // Verify ZERO inventory movements were created by carrier update
      const postMovements = await db
        .select()
        .from(inventoryMovements)
        .where(eq(inventoryMovements.sku, skuBattery));
      expect(postMovements.length).toBe(preMovements.length);

      // Verify ZERO inventory balance changes occurred
      const postBalances = await db
        .select()
        .from(inventoryBalances)
        .where(eq(inventoryBalances.sku, skuBattery));
      expect(postBalances.length).toBe(preBalances.length);

      // Verify ZERO receiving sessions were created
      const sessions = await db
        .select()
        .from(physicalReceivingSessions)
        .where(eq(physicalReceivingSessions.rmaId, rmaId));
      expect(sessions.length).toBe(0);
    });

    it("1.2: Carrier delivery update rejects invalid lifecycle states (e.g. DRAFT, CANCELLED)", async () => {
      if (!isDbConnected) return;

      const rmaIdDraft = "c0000002-1111-0000-0000-000000000002";
      const lineIdDraft = "d0000002-1111-0000-0000-000000000002";
      await createTestRma(rmaIdDraft, "RMA-2026-888002", "DRAFT", [
        { id: lineIdDraft, lineNumber: 1, sku: skuBattery, isSerialized: false, expectedQuantity: 5 },
      ]);

      await expect(
        handleCarrierDeliveryUpdate({
          rmaId: rmaIdDraft,
          trackingNumber: "1ZADV999DRAFT01",
          carrier: "UPS",
        })
      ).rejects.toThrow(InvalidRmaStateForReceivingError);

      const rmaIdCancelled = "c0000002-1111-0000-0000-000000000003";
      const lineIdCancelled = "d0000002-1111-0000-0000-000000000003";
      await createTestRma(rmaIdCancelled, "RMA-2026-888003", "CANCELLED", [
        { id: lineIdCancelled, lineNumber: 1, sku: skuBattery, isSerialized: false, expectedQuantity: 5 },
      ]);

      await expect(
        handleCarrierDeliveryUpdate({
          rmaId: rmaIdCancelled,
          trackingNumber: "1ZADV999CANCEL01",
          carrier: "UPS",
        })
      ).rejects.toThrow(InvalidRmaStateForReceivingError);
    });

    it("1.3: Separation of Duties: confirmPhysicalReceiving with isCarrierAutomatedUpdate: true is strictly rejected with SoDViolationError", async () => {
      if (!isDbConnected) return;

      const rmaId = "c0000002-1111-0000-0000-000000000004";
      const lineId = "d0000002-1111-0000-0000-000000000004";
      await createTestRma(rmaId, "RMA-2026-888004", "DELIVERED_AWAITING_PHYSICAL_RECEIPT", [
        { id: lineId, lineNumber: 1, sku: skuBattery, isSerialized: false, expectedQuantity: 5 },
      ]);

      // Attempt physical confirmation posing as carrier automated webhook
      await expect(
        confirmPhysicalReceiving({
          rmaId,
          actor: operatorContext,
          packageCount: 1,
          packageCondition: "INTACT",
          receivingLocationId: dockLocId,
          isCarrierAutomatedUpdate: true, // Malicious spoof flag
          items: [
            {
              rmaLineItemId: lineId,
              quantityReceived: 5,
            },
          ],
        })
      ).rejects.toThrow(SoDViolationError);
    });

    it("1.4: RBAC Guard: Unauthorized roles (e.g. EBAY_ACCOUNT_OPERATOR) cannot confirm physical receipt", async () => {
      if (!isDbConnected) return;

      const rmaId = "c0000002-1111-0000-0000-000000000005";
      const lineId = "d0000002-1111-0000-0000-000000000005";
      await createTestRma(rmaId, "RMA-2026-888005", "DELIVERED_AWAITING_PHYSICAL_RECEIPT", [
        { id: lineId, lineNumber: 1, sku: skuBattery, isSerialized: false, expectedQuantity: 5 },
      ]);

      // Attempt physical confirmation by non-receiving role
      await expect(
        confirmPhysicalReceiving({
          rmaId,
          actor: unauthorizedContext,
          packageCount: 1,
          packageCondition: "INTACT",
          receivingLocationId: dockLocId,
          items: [
            {
              rmaLineItemId: lineId,
              quantityReceived: 5,
            },
          ],
        })
      ).rejects.toThrow(ForbiddenError);
    });
  });

  // ==============================================================================
  // 2. CONCURRENT PHYSICAL RECEIPTS ON THE SAME RMA FROM TWO TERMINALS
  // ==============================================================================
  describe("2. Concurrent Physical Receipts from Simulated Terminals", () => {
    it("2.1: Concurrent double-intake race: row-level locking serializes intake and marks second terminal as OVER discrepancy", async () => {
      if (!isDbConnected) return;

      const rmaId = "c0000002-2222-0000-0000-000000000001";
      const lineId = "d0000002-2222-0000-0000-000000000001";
      await createTestRma(rmaId, "RMA-2026-888006", "DELIVERED_AWAITING_PHYSICAL_RECEIPT", [
        { id: lineId, lineNumber: 1, sku: skuBattery, isSerialized: false, expectedQuantity: 5 },
      ]);

      // Terminal 1 and Terminal 2 simultaneously attempt to receive 5 units
      const terminal1Call = confirmPhysicalReceiving({
        rmaId,
        actor: operatorContext,
        packageCount: 1,
        packageCondition: "INTACT",
        receivingLocationId: dockLocId,
        receivingNotes: "Terminal 1 dock scan",
        items: [{ rmaLineItemId: lineId, quantityReceived: 5 }],
      });

      const terminal2Call = confirmPhysicalReceiving({
        rmaId,
        actor: operatorContext,
        packageCount: 1,
        packageCondition: "INTACT",
        receivingLocationId: dockLocId,
        receivingNotes: "Terminal 2 dock scan",
        items: [{ rmaLineItemId: lineId, quantityReceived: 5 }],
      });

      // Fire both concurrently
      const results = await Promise.all([terminal1Call, terminal2Call]);

      expect(results.length).toBe(2);

      // Verify that one session had discrepancy NONE (5 of 5) and the other OVER (+5)
      const discrepancies = results.map((r) => r.itemsReceived[0]!.discrepancyType);
      expect(discrepancies).toContain("NONE");
      expect(discrepancies).toContain("OVER");

      // Verify DB line item receivedQuantity is strictly 10 (cumulative conservation, zero lost updates)
      const [lineItemInDb] = await db
        .select()
        .from(rmaLineItems)
        .where(eq(rmaLineItems.id, lineId));
      expect(lineItemInDb!.receivedQuantity).toBe(10);

      // Verify quarantine balance is exactly 10
      const [quarantineBal] = await db
        .select()
        .from(inventoryBalances)
        .where(
          and(
            eq(inventoryBalances.sku, skuBattery),
            eq(inventoryBalances.locationId, dockLocId),
            eq(inventoryBalances.state, "QUARANTINE")
          )
        );
      expect(quarantineBal).toBeDefined();
      expect(quarantineBal!.quantityOnHand).toBe(10);

      // Verify exactly two distinct receiving sessions were persisted
      const sessions = await db
        .select()
        .from(physicalReceivingSessions)
        .where(eq(physicalReceivingSessions.rmaId, rmaId));
      expect(sessions.length).toBe(2);
    });

    it("2.2: Concurrent split partial receiving: Terminal 1 (4 units) and Terminal 2 (6 units) serialize with zero race condition", async () => {
      if (!isDbConnected) return;

      const rmaId = "c0000002-2222-0000-0000-000000000002";
      const lineId = "d0000002-2222-0000-0000-000000000002";
      const splitSku = "ADV-SPLIT-PARTS-001";

      await createTestRma(rmaId, "RMA-2026-888007", "DELIVERED_AWAITING_PHYSICAL_RECEIPT", [
        { id: lineId, lineNumber: 1, sku: splitSku, isSerialized: false, expectedQuantity: 10 },
      ]);

      const t1 = confirmPhysicalReceiving({
        rmaId,
        actor: operatorContext,
        packageCount: 1,
        packageCondition: "INTACT",
        receivingLocationId: dockLocId,
        receivingNotes: "Terminal 1 partial 4",
        items: [{ rmaLineItemId: lineId, quantityReceived: 4 }],
      });

      const t2 = confirmPhysicalReceiving({
        rmaId,
        actor: operatorContext,
        packageCount: 1,
        packageCondition: "INTACT",
        receivingLocationId: dockLocId,
        receivingNotes: "Terminal 2 partial 6",
        items: [{ rmaLineItemId: lineId, quantityReceived: 6 }],
      });

      const [res1, res2] = await Promise.all([t1, t2]);
      expect(res1.newStatus).toBe("RECEIVED");
      expect(res2.newStatus).toBe("RECEIVED");

      // Verify total received in DB is exactly 10
      const [lineItemInDb] = await db
        .select()
        .from(rmaLineItems)
        .where(eq(rmaLineItems.id, lineId));
      expect(lineItemInDb!.receivedQuantity).toBe(10);

      // Verify quarantine balance in DB is exactly 10
      const [quarantineBal] = await db
        .select()
        .from(inventoryBalances)
        .where(
          and(
            eq(inventoryBalances.sku, splitSku),
            eq(inventoryBalances.locationId, dockLocId),
            eq(inventoryBalances.state, "QUARANTINE")
          )
        );
      expect(quarantineBal!.quantityOnHand).toBe(10);

      // Clean up split SKU
      await pool.query(`DELETE FROM inventory_movements WHERE sku = '${splitSku}';`);
      await pool.query(`DELETE FROM inventory_balances WHERE sku = '${splitSku}';`);
    });

    it("2.3: High Concurrency Dock Stress: 5 concurrent dock terminals receiving 2 units each on an RMA line of expected 10", async () => {
      if (!isDbConnected) return;

      const rmaId = "c0000002-2222-0000-0000-000000000003";
      const lineId = "d0000002-2222-0000-0000-000000000003";
      const highConcSku = "ADV-HIGH-CONCUR-SKU-001";

      await createTestRma(rmaId, "RMA-2026-888008", "DELIVERED_AWAITING_PHYSICAL_RECEIPT", [
        { id: lineId, lineNumber: 1, sku: highConcSku, isSerialized: false, expectedQuantity: 10 },
      ]);

      const terminalPromises: Promise<any>[] = [];
      for (let i = 0; i < 5; i++) {
        terminalPromises.push(
          confirmPhysicalReceiving({
            rmaId,
            actor: operatorContext,
            packageCount: 1,
            packageCondition: "INTACT",
            receivingLocationId: dockLocId,
            receivingNotes: `Terminal #${i + 1} stress intake`,
            items: [{ rmaLineItemId: lineId, quantityReceived: 2 }],
          })
        );
      }

      const results = await Promise.all(terminalPromises);
      expect(results.length).toBe(5);

      // Verify cumulative received quantity is 5 * 2 = 10
      const [lineItemInDb] = await db
        .select()
        .from(rmaLineItems)
        .where(eq(rmaLineItems.id, lineId));
      expect(lineItemInDb!.receivedQuantity).toBe(10);

      // Verify quarantine balance is strictly 10
      const [quarantineBal] = await db
        .select()
        .from(inventoryBalances)
        .where(
          and(
            eq(inventoryBalances.sku, highConcSku),
            eq(inventoryBalances.locationId, dockLocId),
            eq(inventoryBalances.state, "QUARANTINE")
          )
        );
      expect(quarantineBal!.quantityOnHand).toBe(10);

      // Verify 5 distinct movement records were appended
      const movements = await db
        .select()
        .from(inventoryMovements)
        .where(eq(inventoryMovements.sku, highConcSku));
      expect(movements.length).toBe(5);

      // Clean up high concurrency SKU
      await pool.query(`DELETE FROM inventory_movements WHERE sku = '${highConcSku}';`);
      await pool.query(`DELETE FROM inventory_balances WHERE sku = '${highConcSku}';`);
    });
  });

  // ==============================================================================
  // 3. QUARANTINE INVENTORY INVARIANT DIRECT DB QUERY VERIFICATION
  // ==============================================================================
  describe("3. Quarantine Inventory Invariant DB Verification", () => {
    it("3.1: Materialized stock increases ONLY in QUARANTINE state and NEVER in AVAILABLE state", async () => {
      if (!isDbConnected) return;

      const rmaId = "c0000002-3333-0000-0000-000000000001";
      const lineId = "d0000002-3333-0000-0000-000000000001";
      const strictSku = "ADV-STRICT-QUARANTINE-SKU-001";

      await createTestRma(rmaId, "RMA-2026-888009", "DELIVERED_AWAITING_PHYSICAL_RECEIPT", [
        { id: lineId, lineNumber: 1, sku: strictSku, isSerialized: false, expectedQuantity: 7 },
      ]);

      await confirmPhysicalReceiving({
        rmaId,
        actor: operatorContext,
        packageCount: 1,
        packageCondition: "INTACT",
        receivingLocationId: dockLocId,
        items: [{ rmaLineItemId: lineId, quantityReceived: 7 }],
      });

      // 1. Direct DB Query: Assert AVAILABLE state balance is ZERO or DOES NOT EXIST
      const availableBalances = await db
        .select()
        .from(inventoryBalances)
        .where(
          and(
            eq(inventoryBalances.sku, strictSku),
            eq(inventoryBalances.state, "AVAILABLE")
          )
        );
      expect(availableBalances.length === 0 || availableBalances[0]?.quantityOnHand === 0).toBe(true);

      // 2. Direct DB Query: Assert QUARANTINE state balance is EXACTLY 7
      const [quarantineBal] = await db
        .select()
        .from(inventoryBalances)
        .where(
          and(
            eq(inventoryBalances.sku, strictSku),
            eq(inventoryBalances.locationId, dockLocId),
            eq(inventoryBalances.state, "QUARANTINE")
          )
        );
      expect(quarantineBal).toBeDefined();
      expect(quarantineBal!.quantityOnHand).toBe(7);
      expect(quarantineBal!.state).toBe("QUARANTINE");

      // 3. Direct DB Query: Assert movements ledger has destinationState = 'QUARANTINE' and movementType = 'RECEIVING_INTO_QUARANTINE'
      const [movement] = await db
        .select()
        .from(inventoryMovements)
        .where(eq(inventoryMovements.sku, strictSku));
      expect(movement).toBeDefined();
      expect(movement!.destinationState).toBe("QUARANTINE");
      expect(movement!.movementType).toBe("RECEIVING_INTO_QUARANTINE");
      expect(movement!.sourceState).toBeNull();
      expect(movement!.quantity).toBe(7);

      // Clean up
      await pool.query(`DELETE FROM inventory_movements WHERE sku = '${strictSku}';`);
      await pool.query(`DELETE FROM inventory_balances WHERE sku = '${strictSku}';`);
    });

    it("3.2: Rejects physical intake into a STORAGE zone (receiving must occur in RECEIVING zone)", async () => {
      if (!isDbConnected) return;

      const rmaId = "c0000002-3333-0000-0000-000000000002";
      const lineId = "d0000002-3333-0000-0000-000000000002";
      await createTestRma(rmaId, "RMA-2026-888010", "DELIVERED_AWAITING_PHYSICAL_RECEIPT", [
        { id: lineId, lineNumber: 1, sku: skuBattery, isSerialized: false, expectedQuantity: 5 },
      ]);

      // Attempt physical receiving into storage bin
      await expect(
        confirmPhysicalReceiving({
          rmaId,
          actor: {
            ...operatorContext,
            assignedLocationIds: [storageLocId],
          },
          packageCount: 1,
          packageCondition: "INTACT",
          receivingLocationId: storageLocId, // Location has locationType = STORAGE
          items: [{ rmaLineItemId: lineId, quantityReceived: 5 }],
        })
      ).rejects.toThrow(InvalidReceivingLocationError);
    });

    it("3.3: Rejects physical intake into an INACTIVE warehouse location", async () => {
      if (!isDbConnected) return;

      const rmaId = "c0000002-3333-0000-0000-000000000003";
      const lineId = "d0000002-3333-0000-0000-000000000003";
      await createTestRma(rmaId, "RMA-2026-888011", "DELIVERED_AWAITING_PHYSICAL_RECEIPT", [
        { id: lineId, lineNumber: 1, sku: skuBattery, isSerialized: false, expectedQuantity: 5 },
      ]);

      await expect(
        confirmPhysicalReceiving({
          rmaId,
          actor: {
            ...operatorContext,
            assignedLocationIds: [inactiveLocId],
          },
          packageCount: 1,
          packageCondition: "INTACT",
          receivingLocationId: inactiveLocId, // Inactive location
          items: [{ rmaLineItemId: lineId, quantityReceived: 5 }],
        })
      ).rejects.toThrow(InvalidReceivingLocationError);
    });
  });

  // ==============================================================================
  // 4. SERIALIZED INTAKE WITH INVALID 15-DIGIT LUHN IMEIS
  // ==============================================================================
  describe("4. Serialized Intake with Invalid 15-Digit Luhn IMEIs", () => {
    // Valid reference IMEI: "354890098765437" (15 digits, passes Luhn check)
    const validImei = "354890098765437";

    it("4.1: Rejects non-numeric characters in IMEI (e.g. alphanumeric, letters)", async () => {
      if (!isDbConnected) return;

      const rmaId = "c0000002-4444-0000-0000-000000000001";
      const lineId = "d0000002-4444-0000-0000-000000000001";
      await createTestRma(rmaId, "RMA-2026-888012", "DELIVERED_AWAITING_PHYSICAL_RECEIPT", [
        { id: lineId, lineNumber: 1, sku: skuScreen, isSerialized: true, expectedQuantity: 1 },
      ]);

      const badImeis = [
        "35489009876543A", // letter at end
        "3548-9009-87654", // hyphens
        "ABCDEFGHIJKLMNO", // all letters
        "354890 09876543", // space
      ];

      for (const badImei of badImeis) {
        await expect(
          confirmPhysicalReceiving({
            rmaId,
            actor: operatorContext,
            packageCount: 1,
            packageCondition: "INTACT",
            receivingLocationId: dockLocId,
            items: [
              {
                rmaLineItemId: lineId,
                quantityReceived: 1,
                serializedUnits: [{ imei1: badImei }],
              },
            ],
          })
        ).rejects.toThrow(PhysicalReceivingError);
      }
    });

    it("4.2: Rejects truncated and excess-length IMEIs (< 15 or > 15 digits)", async () => {
      if (!isDbConnected) return;

      const rmaId = "c0000002-4444-0000-0000-000000000002";
      const lineId = "d0000002-4444-0000-0000-000000000002";
      await createTestRma(rmaId, "RMA-2026-888013", "DELIVERED_AWAITING_PHYSICAL_RECEIPT", [
        { id: lineId, lineNumber: 1, sku: skuScreen, isSerialized: true, expectedQuantity: 1 },
      ]);

      const invalidLengths = [
        "35489009876543",    // 14 digits (missing check digit)
        "3548900987654371",  // 16 digits
        "12345678",          // 8 digits
        "",                  // empty string
      ];

      for (const badImei of invalidLengths) {
        await expect(
          confirmPhysicalReceiving({
            rmaId,
            actor: operatorContext,
            packageCount: 1,
            packageCondition: "INTACT",
            receivingLocationId: dockLocId,
            items: [
              {
                rmaLineItemId: lineId,
                quantityReceived: 1,
                serializedUnits: [{ imei1: badImei }],
              },
            ],
          })
        ).rejects.toThrow(PhysicalReceivingError);
      }
    });

    it("4.3: Rejects 15-digit IMEIs with invalid Luhn mod-10 check digits", async () => {
      if (!isDbConnected) return;

      const rmaId = "c0000002-4444-0000-0000-000000000003";
      const lineId = "d0000002-4444-0000-0000-000000000003";
      await createTestRma(rmaId, "RMA-2026-888014", "DELIVERED_AWAITING_PHYSICAL_RECEIPT", [
        { id: lineId, lineNumber: 1, sku: skuScreen, isSerialized: true, expectedQuantity: 1 },
      ]);

      // Calculate actual check digit for prefix "35489009876543" -> 7
      expect(calculateLuhnCheckDigit("35489009876543")).toBe(7);
      expect(validateLuhnChecksum(validImei)).toBe(true);

      // Invalidate check digit to 8, 9, 0, 1
      const invalidChecksumImeis = [
        "354890098765438",
        "354890098765439",
        "354890098765430",
        "354890098765431",
        "354890098765473", // transposed digits
      ];

      for (const badImei of invalidChecksumImeis) {
        expect(validateLuhnChecksum(badImei)).toBe(false);

        await expect(
          confirmPhysicalReceiving({
            rmaId,
            actor: operatorContext,
            packageCount: 1,
            packageCondition: "INTACT",
            receivingLocationId: dockLocId,
            items: [
              {
                rmaLineItemId: lineId,
                quantityReceived: 1,
                serializedUnits: [{ imei1: badImei }],
              },
            ],
          })
        ).rejects.toThrow(PhysicalReceivingError);
      }
    });

    it("4.4: Rejects when serialized units array length does NOT match quantityReceived", async () => {
      if (!isDbConnected) return;

      const rmaId = "c0000002-4444-0000-0000-000000000004";
      const lineId = "d0000002-4444-0000-0000-000000000004";
      await createTestRma(rmaId, "RMA-2026-888015", "DELIVERED_AWAITING_PHYSICAL_RECEIPT", [
        { id: lineId, lineNumber: 1, sku: skuScreen, isSerialized: true, expectedQuantity: 2 },
      ]);

      // quantityReceived = 2, but only 1 serialized unit provided
      await expect(
        confirmPhysicalReceiving({
          rmaId,
          actor: operatorContext,
          packageCount: 1,
          packageCondition: "INTACT",
          receivingLocationId: dockLocId,
          items: [
            {
              rmaLineItemId: lineId,
              quantityReceived: 2,
              serializedUnits: [{ imei1: validImei }],
            },
          ],
        })
      ).rejects.toThrow(SerializedIntakeMismatchError);
    });

    it("4.5: Rejects duplicate serial/IMEI intake within the same receiving session", async () => {
      if (!isDbConnected) return;

      const rmaId = "c0000002-4444-0000-0000-000000000005";
      const lineId = "d0000002-4444-0000-0000-000000000005";
      await createTestRma(rmaId, "RMA-2026-888016", "DELIVERED_AWAITING_PHYSICAL_RECEIPT", [
        { id: lineId, lineNumber: 1, sku: skuScreen, isSerialized: true, expectedQuantity: 2 },
      ]);

      // Both units provide the exact same valid IMEI
      await expect(
        confirmPhysicalReceiving({
          rmaId,
          actor: operatorContext,
          packageCount: 1,
          packageCondition: "INTACT",
          receivingLocationId: dockLocId,
          items: [
            {
              rmaLineItemId: lineId,
              quantityReceived: 2,
              serializedUnits: [
                { imei1: validImei },
                { imei1: validImei }, // Duplicate!
              ],
            },
          ],
        })
      ).rejects.toThrow(DuplicateSerialIntakeError);
    });

    it("4.6: Transactional Atomicity: Invalid IMEI triggers full rollback with ZERO partial DB writes", async () => {
      if (!isDbConnected) return;

      const rmaId = "c0000002-4444-0000-0000-000000000006";
      const lineId1 = "d0000002-4444-0000-0000-000000000006";
      const lineId2 = "d0000002-4444-0000-0000-000000000007";
      const rollbackSku = "ADV-ROLLBACK-SKU-001";

      await createTestRma(rmaId, "RMA-2026-888017", "DELIVERED_AWAITING_PHYSICAL_RECEIPT", [
        { id: lineId1, lineNumber: 1, sku: rollbackSku, isSerialized: false, expectedQuantity: 5 },
        { id: lineId2, lineNumber: 2, sku: skuScreen, isSerialized: true, expectedQuantity: 1 },
      ]);

      // Multi-line receiving where line 1 is valid, but line 2 has an invalid Luhn IMEI
      try {
        await confirmPhysicalReceiving({
          rmaId,
          actor: operatorContext,
          packageCount: 1,
          packageCondition: "INTACT",
          receivingLocationId: dockLocId,
          items: [
            {
              rmaLineItemId: lineId1,
              quantityReceived: 5,
            },
            {
              rmaLineItemId: lineId2,
              quantityReceived: 1,
              serializedUnits: [{ imei1: "354890098765438" }], // Bad Luhn
            },
          ],
        });
      } catch (err: any) {
        expect(err).toBeInstanceOf(PhysicalReceivingError);
      }

      // Assert rollback: Line 1 receivedQuantity must still be 0!
      const [line1InDb] = await db.select().from(rmaLineItems).where(eq(rmaLineItems.id, lineId1));
      expect(line1InDb!.receivedQuantity).toBe(0);

      // Assert rollback: ZERO receiving sessions persisted
      const sessions = await db
        .select()
        .from(physicalReceivingSessions)
        .where(eq(physicalReceivingSessions.rmaId, rmaId));
      expect(sessions.length).toBe(0);

      // Assert rollback: ZERO inventory movements created for rollbackSku
      const movements = await db
        .select()
        .from(inventoryMovements)
        .where(eq(inventoryMovements.sku, rollbackSku));
      expect(movements.length).toBe(0);

      // Assert rollback: RMA status remained DELIVERED_AWAITING_PHYSICAL_RECEIPT
      const [rmaInDb] = await db.select().from(rmaRecords).where(eq(rmaRecords.id, rmaId));
      expect(rmaInDb!.status).toBe("DELIVERED_AWAITING_PHYSICAL_RECEIPT");

      // Clean up
      await pool.query(`DELETE FROM inventory_balances WHERE sku = '${rollbackSku}';`);
    });
  });

  // ==============================================================================
  // 5. PARTIAL RECEIVING & OVER-RECEIVING HANDLING
  // ==============================================================================
  describe("5. Partial and Over-Receiving Handling", () => {
    it("5.1: Multi-session partial receiving: remaining quantity stays open and converges cleanly", async () => {
      if (!isDbConnected) return;

      const rmaId = "c0000002-5555-0000-0000-000000000001";
      const lineId = "d0000002-5555-0000-0000-000000000001";
      const partialSku = "ADV-PARTIAL-SKU-001";

      await createTestRma(rmaId, "RMA-2026-888018", "DELIVERED_AWAITING_PHYSICAL_RECEIPT", [
        { id: lineId, lineNumber: 1, sku: partialSku, isSerialized: false, expectedQuantity: 10 },
      ]);

      // SESSION 1: Receive 3 units out of 10
      const session1 = await confirmPhysicalReceiving({
        rmaId,
        actor: operatorContext,
        packageCount: 1,
        packageCondition: "INTACT",
        receivingLocationId: dockLocId,
        items: [{ rmaLineItemId: lineId, quantityReceived: 3 }],
      });

      expect(session1.newStatus).toBe("RECEIVED");
      expect(session1.itemsReceived[0]!.quantityReceived).toBe(3);
      expect(session1.itemsReceived[0]!.quantityDiscrepancy).toBe(-7);
      expect(session1.itemsReceived[0]!.discrepancyType).toBe("SHORT");

      let [lineInDb] = await db.select().from(rmaLineItems).where(eq(rmaLineItems.id, lineId));
      expect(lineInDb!.receivedQuantity).toBe(3); // 7 remaining open

      let [balInDb] = await db
        .select()
        .from(inventoryBalances)
        .where(
          and(
            eq(inventoryBalances.sku, partialSku),
            eq(inventoryBalances.locationId, dockLocId),
            eq(inventoryBalances.state, "QUARANTINE")
          )
        );
      expect(balInDb!.quantityOnHand).toBe(3);

      // SESSION 2: Receive 4 more units (total 7 of 10)
      const session2 = await confirmPhysicalReceiving({
        rmaId,
        actor: operatorContext,
        packageCount: 1,
        packageCondition: "INTACT",
        receivingLocationId: dockLocId,
        items: [{ rmaLineItemId: lineId, quantityReceived: 4 }],
      });

      expect(session2.itemsReceived[0]!.quantityReceived).toBe(4);
      expect(session2.itemsReceived[0]!.quantityDiscrepancy).toBe(-3);
      expect(session2.itemsReceived[0]!.discrepancyType).toBe("SHORT");

      [lineInDb] = await db.select().from(rmaLineItems).where(eq(rmaLineItems.id, lineId));
      expect(lineInDb!.receivedQuantity).toBe(7); // 3 remaining open

      [balInDb] = await db
        .select()
        .from(inventoryBalances)
        .where(
          and(
            eq(inventoryBalances.sku, partialSku),
            eq(inventoryBalances.locationId, dockLocId),
            eq(inventoryBalances.state, "QUARANTINE")
          )
        );
      expect(balInDb!.quantityOnHand).toBe(7);

      // SESSION 3: Receive final 3 units (total 10 of 10)
      const session3 = await confirmPhysicalReceiving({
        rmaId,
        actor: operatorContext,
        packageCount: 1,
        packageCondition: "INTACT",
        receivingLocationId: dockLocId,
        items: [{ rmaLineItemId: lineId, quantityReceived: 3 }],
      });

      expect(session3.itemsReceived[0]!.quantityReceived).toBe(3);
      expect(session3.itemsReceived[0]!.quantityDiscrepancy).toBe(0);
      expect(session3.itemsReceived[0]!.discrepancyType).toBe("NONE");

      [lineInDb] = await db.select().from(rmaLineItems).where(eq(rmaLineItems.id, lineId));
      expect(lineInDb!.receivedQuantity).toBe(10); // 0 remaining open

      [balInDb] = await db
        .select()
        .from(inventoryBalances)
        .where(
          and(
            eq(inventoryBalances.sku, partialSku),
            eq(inventoryBalances.locationId, dockLocId),
            eq(inventoryBalances.state, "QUARANTINE")
          )
        );
      expect(balInDb!.quantityOnHand).toBe(10);

      // Verify 3 distinct receiving sessions and 3 movements
      const totalSessions = await db
        .select()
        .from(physicalReceivingSessions)
        .where(eq(physicalReceivingSessions.rmaId, rmaId));
      expect(totalSessions.length).toBe(3);

      const movements = await db
        .select()
        .from(inventoryMovements)
        .where(eq(inventoryMovements.sku, partialSku));
      expect(movements.length).toBe(3);

      // Clean up
      await pool.query(`DELETE FROM inventory_movements WHERE sku = '${partialSku}';`);
      await pool.query(`DELETE FROM inventory_balances WHERE sku = '${partialSku}';`);
    });

    it("5.2: Over-receiving handling: received > expected records OVER discrepancy and increases quarantine stock", async () => {
      if (!isDbConnected) return;

      const rmaId = "c0000002-5555-0000-0000-000000000002";
      const lineId = "d0000002-5555-0000-0000-000000000002";

      await createTestRma(rmaId, "RMA-2026-888019", "DELIVERED_AWAITING_PHYSICAL_RECEIPT", [
        { id: lineId, lineNumber: 1, sku: skuOverReceive, isSerialized: false, expectedQuantity: 4 },
      ]);

      // Operator receives 9 units when only 4 expected
      const session = await confirmPhysicalReceiving({
        rmaId,
        actor: operatorContext,
        packageCount: 1,
        packageCondition: "INTACT",
        receivingLocationId: dockLocId,
        items: [{ rmaLineItemId: lineId, quantityReceived: 9 }],
      });

      expect(session.itemsReceived[0]!.quantityReceived).toBe(9);
      expect(session.itemsReceived[0]!.quantityExpected).toBe(4);
      expect(session.itemsReceived[0]!.quantityDiscrepancy).toBe(5); // +5 over
      expect(session.itemsReceived[0]!.discrepancyType).toBe("OVER");

      // Verify DB line item receivedQuantity is 9
      const [lineInDb] = await db.select().from(rmaLineItems).where(eq(rmaLineItems.id, lineId));
      expect(lineInDb!.receivedQuantity).toBe(9);

      // Verify quarantine balance matches received quantity (9)
      const [balInDb] = await db
        .select()
        .from(inventoryBalances)
        .where(
          and(
            eq(inventoryBalances.sku, skuOverReceive),
            eq(inventoryBalances.locationId, dockLocId),
            eq(inventoryBalances.state, "QUARANTINE")
          )
        );
      expect(balInDb!.quantityOnHand).toBe(9);
    });

    it("5.3: Boundary & malformed input rejection: negative quantities, non-integers, bad package count", async () => {
      if (!isDbConnected) return;

      const rmaId = "c0000002-5555-0000-0000-000000000003";
      const lineId = "d0000002-5555-0000-0000-000000000003";
      await createTestRma(rmaId, "RMA-2026-888020", "DELIVERED_AWAITING_PHYSICAL_RECEIPT", [
        { id: lineId, lineNumber: 1, sku: skuBattery, isSerialized: false, expectedQuantity: 5 },
      ]);

      // 1. Negative quantity received
      await expect(
        confirmPhysicalReceiving({
          rmaId,
          actor: operatorContext,
          packageCount: 1,
          packageCondition: "INTACT",
          receivingLocationId: dockLocId,
          items: [{ rmaLineItemId: lineId, quantityReceived: -2 }],
        })
      ).rejects.toThrow(InvalidReceivedQuantityError);

      // 2. Fractional quantity received
      await expect(
        confirmPhysicalReceiving({
          rmaId,
          actor: operatorContext,
          packageCount: 1,
          packageCondition: "INTACT",
          receivingLocationId: dockLocId,
          items: [{ rmaLineItemId: lineId, quantityReceived: 2.7 }],
        })
      ).rejects.toThrow(InvalidReceivedQuantityError);

      // 3. Zero package count
      await expect(
        confirmPhysicalReceiving({
          rmaId,
          actor: operatorContext,
          packageCount: 0,
          packageCondition: "INTACT",
          receivingLocationId: dockLocId,
          items: [{ rmaLineItemId: lineId, quantityReceived: 1 }],
        })
      ).rejects.toThrow(PhysicalReceivingError);

      // 4. Invalid package condition
      await expect(
        confirmPhysicalReceiving({
          rmaId,
          actor: operatorContext,
          packageCount: 1,
          packageCondition: "OBLITERATED" as any,
          receivingLocationId: dockLocId,
          items: [{ rmaLineItemId: lineId, quantityReceived: 1 }],
        })
      ).rejects.toThrow(PhysicalReceivingError);

      // 5. Empty items array
      await expect(
        confirmPhysicalReceiving({
          rmaId,
          actor: operatorContext,
          packageCount: 1,
          packageCondition: "INTACT",
          receivingLocationId: dockLocId,
          items: [],
        })
      ).rejects.toThrow(PhysicalReceivingError);

      // 6. Unknown line item ID
      await expect(
        confirmPhysicalReceiving({
          rmaId,
          actor: operatorContext,
          packageCount: 1,
          packageCondition: "INTACT",
          receivingLocationId: dockLocId,
          items: [{ rmaLineItemId: "00000000-0000-0000-0000-999999999999", quantityReceived: 1 }],
        })
      ).rejects.toThrow(LineItemNotFoundError);
    });
  });
});
