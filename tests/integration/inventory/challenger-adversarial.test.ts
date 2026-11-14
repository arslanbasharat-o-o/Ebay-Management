import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { Client } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import {
  executeInventoryMovement,
  getInventoryBalance,
  getCanonicalBalanceKey,
  InsufficientStockError,
  LedgerError,
} from "@/lib/inventory/ledger";
import {
  sanitizeBarcodeInput,
  parseWedgeBuffer,
  calculateLuhnCheckDigit,
  validateLuhnChecksum,
  isValidImei,
  classifyBarcode,
  attachWedgeScannerListener,
} from "@/lib/scanner/barcode";
import * as schema from "@/lib/db/schema";
import {
  inventoryBalances,
  inventoryMovements,
  warehouseLocations,
  users,
  serializedUnits,
} from "@/lib/db/schema";

const CONNECTION_STRING =
  process.env.DATABASE_URL ||
  "postgresql://txparts_admin:txparts_secure_pass@localhost:5432/txparts_db";

describe("ADVERSARIAL STRESS CHALLENGE: Inventory Ledger, Serialized Tracking & Barcode Scanner", () => {
  let client: Client;
  let db: ReturnType<typeof drizzle>;

  const locAId = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
  const locBId = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
  const actorId = "user-challenger-stress-actor";

  beforeAll(async () => {
    client = new Client({ connectionString: CONNECTION_STRING });
    await client.connect();
    db = drizzle(client, { schema });

    // Seed test user
    await client.query(`
      INSERT INTO users (id, name, email, role, status)
      VALUES ('${actorId}', 'Challenger Stress Actor', 'challenger@txparts.test', 'SUPER_ADMIN', 'ACTIVE')
      ON CONFLICT (id) DO NOTHING;
    `);

    // Seed test warehouse locations
    await client.query(`
      INSERT INTO warehouse_locations (id, code, name, zone, location_type, barcode)
      VALUES 
        ('${locAId}', 'LOC-STRESS-A', 'Stress Bin A', 'ZONE-A', 'BIN', 'LOC-STRESS-A'),
        ('${locBId}', 'LOC-STRESS-B', 'Stress Bin B', 'ZONE-B', 'BIN', 'LOC-STRESS-B')
      ON CONFLICT (id) DO NOTHING;
    `);
  });

  afterAll(async () => {
    if (client) {
      // Clean up test data in correct FK order
      await client.query(`DELETE FROM inventory_movement_serialized_items WHERE serialized_unit_id = '11112222-3333-4444-5555-666677778888';`);
      await client.query(`DELETE FROM serialized_units WHERE id = '11112222-3333-4444-5555-666677778888';`);
      await client.query(`DELETE FROM inventory_movements WHERE actor_id = '${actorId}';`);
      await client.query(`DELETE FROM inventory_balances WHERE location_id IN ('${locAId}', '${locBId}');`);
      await client.query(`DELETE FROM warehouse_locations WHERE id IN ('${locAId}', '${locBId}');`);
      await client.query(`DELETE FROM users WHERE id = '${actorId}';`);
      await client.end();
    }
  });

  // ============================================================================
  // 1. DEADLOCK STRESS: 50 BI-DIRECTIONAL TRANSFERS (A -> B vs B -> A)
  // ============================================================================
  it("executes 50 concurrent bi-directional transfers without PostgreSQL 40P01 deadlocks and maintains zero-sum conservation", async () => {
    const deadlockSku = "SKU-DEADLOCK-TEST";
    await client.query(`DELETE FROM inventory_movements WHERE sku = '${deadlockSku}';`);
    await client.query(`DELETE FROM inventory_balances WHERE sku = '${deadlockSku}';`);

    // Seed 50 units at Loc A and 50 units at Loc B
    await client.query(`
      INSERT INTO inventory_balances (id, sku, location_id, state, quantity_on_hand, quantity_allocated)
      VALUES 
        (gen_random_uuid(), '${deadlockSku}', '${locAId}', 'AVAILABLE', 50, 0),
        (gen_random_uuid(), '${deadlockSku}', '${locBId}', 'AVAILABLE', 50, 0);
    `);

    const deadlockPromises: Promise<any>[] = [];
    for (let i = 0; i < 50; i++) {
      const isForward = i % 2 === 0;
      const src = isForward ? locAId : locBId;
      const dst = isForward ? locBId : locAId;

      deadlockPromises.push(
        executeInventoryMovement({
          sku: deadlockSku,
          quantity: 1,
          sourceLocationId: src,
          sourceState: "AVAILABLE",
          destinationLocationId: dst,
          destinationState: "AVAILABLE",
          movementType: "CYCLE_COUNT_ADJUSTMENT",
          sourceReferenceType: "CYCLE_COUNT_ADJUSTMENT",
          sourceReferenceId: `DEADLOCK-RUN-${i}`,
          actorId,
          reason: `Deadlock stress movement ${i}`,
          idempotencyKey: `IDEM-DEADLOCK-${Date.now()}-${i}`,
        })
      );
    }

    const settled = await Promise.allSettled(deadlockPromises);
    const fulfilled = settled.filter((s) => s.status === "fulfilled");
    const rejected = settled.filter((s) => s.status === "rejected");

    // Zero 40P01 deadlocks
    for (const r of rejected) {
      expect((r.reason as any)?.code).not.toBe("40P01");
    }

    // ALL 50 transfers must succeed because both locations had sufficient initial stock (50 units each)
    expect(fulfilled.length).toBe(50);
    expect(rejected.length).toBe(0);

    const balA = await client.query(
      `SELECT quantity_on_hand FROM inventory_balances WHERE sku = '${deadlockSku}' AND location_id = '${locAId}' AND state = 'AVAILABLE';`
    );
    const balB = await client.query(
      `SELECT quantity_on_hand FROM inventory_balances WHERE sku = '${deadlockSku}' AND location_id = '${locBId}' AND state = 'AVAILABLE';`
    );

    // Initial 50 at A, 25 out, 25 in = 50.
    // Initial 50 at B, 25 out, 25 in = 50.
    expect(balA.rows[0]?.quantity_on_hand).toBe(50);
    expect(balB.rows[0]?.quantity_on_hand).toBe(50);
  });

  // ============================================================================
  // 2. CONCURRENT OVERDRAFT STRESS: 10 COMPETING WITHDRAWALS EXCEEDING BALANCE
  // ============================================================================
  it("prevents negative stock under competing overdrafts: exactly available quantity succeeds and balance never goes negative", async () => {
    const overdraftSku = "SKU-OVERDRAFT-TEST";
    await client.query(`DELETE FROM inventory_movements WHERE sku = '${overdraftSku}';`);
    await client.query(`DELETE FROM inventory_balances WHERE sku = '${overdraftSku}';`);

    // Seed exactly 10 units at Loc A
    await client.query(`
      INSERT INTO inventory_balances (id, sku, location_id, state, quantity_on_hand, quantity_allocated)
      VALUES (gen_random_uuid(), '${overdraftSku}', '${locAId}', 'AVAILABLE', 10, 0);
    `);

    // 10 concurrent requests each attempting to withdraw 2 units (total attempted = 20 from a pool of 10)
    const overdraftPromises: Promise<any>[] = [];
    for (let i = 0; i < 10; i++) {
      overdraftPromises.push(
        executeInventoryMovement({
          sku: overdraftSku,
          quantity: 2,
          sourceLocationId: locAId,
          sourceState: "AVAILABLE",
          destinationLocationId: locBId,
          destinationState: "AVAILABLE",
          movementType: "SHIPMENT_RESERVATION",
          sourceReferenceType: "SHIPMENT",
          sourceReferenceId: `OVERDRAFT-REF-${i}`,
          actorId,
          reason: `Overdraft attempt ${i}`,
          idempotencyKey: `IDEM-OVERDRAFT-${Date.now()}-${i}`,
        })
      );
    }

    const settled = await Promise.allSettled(overdraftPromises);
    const fulfilled = settled.filter((s) => s.status === "fulfilled");
    const rejected = settled.filter((s) => s.status === "rejected");

    // Exactly 5 requests succeed (5 x 2 = 10 units depleted)
    expect(fulfilled.length).toBe(5);
    // Exactly 5 requests are rejected with InsufficientStockError
    expect(rejected.length).toBe(5);

    for (const r of rejected) {
      expect(r.reason).toBeInstanceOf(InsufficientStockError);
      expect((r.reason as InsufficientStockError).statusCode).toBe(422);
      expect((r.reason as InsufficientStockError).code).toBe("INSUFFICIENT_STOCK");
    }

    const balA = await client.query(
      `SELECT quantity_on_hand FROM inventory_balances WHERE sku = '${overdraftSku}' AND location_id = '${locAId}' AND state = 'AVAILABLE';`
    );
    const balB = await client.query(
      `SELECT quantity_on_hand FROM inventory_balances WHERE sku = '${overdraftSku}' AND location_id = '${locBId}' AND state = 'AVAILABLE';`
    );

    // Source is strictly 0 (never negative)
    expect(balA.rows[0]?.quantity_on_hand).toBe(0);
    // Destination has strictly 10
    expect(balB.rows[0]?.quantity_on_hand).toBe(10);
  });

  // ============================================================================
  // 3. IDEMPOTENCY KEY REPLAY ATTACK UNDER HIGH CONCURRENCY
  // ============================================================================
  it("enforces single execution and prevents duplicate balance deductions under concurrent replay attacks", async () => {
    const replaySku = "SKU-IDEMPOTENCY-REPLAY-TEST";
    await client.query(`DELETE FROM inventory_movements WHERE sku = '${replaySku}';`);
    await client.query(`DELETE FROM inventory_balances WHERE sku = '${replaySku}';`);

    // Seed 50 units at Loc A
    await client.query(`
      INSERT INTO inventory_balances (id, sku, location_id, state, quantity_on_hand, quantity_allocated)
      VALUES (gen_random_uuid(), '${replaySku}', '${locAId}', 'AVAILABLE', 50, 0);
    `);

    const replayKey = `ATTACK-REPLAY-KEY-${Date.now()}`;
    const replayPromises: Promise<any>[] = [];

    // Fire 10 simultaneous requests with the identical idempotency key
    for (let i = 0; i < 10; i++) {
      replayPromises.push(
        executeInventoryMovement({
          sku: replaySku,
          quantity: 5,
          sourceLocationId: locAId,
          sourceState: "AVAILABLE",
          destinationLocationId: locBId,
          destinationState: "AVAILABLE",
          movementType: "RESTOCK_AVAILABLE",
          sourceReferenceType: "DISPOSITION",
          sourceReferenceId: "DISP-REPLAY-TEST",
          actorId,
          reason: `Replay attack attempt ${i}`,
          idempotencyKey: replayKey,
        })
      );
    }

    const settled = await Promise.allSettled(replayPromises);

    // Verify database state: Exactly ONE movement record created
    const movRes = await client.query(
      `SELECT COUNT(*) FROM inventory_movements WHERE sku = '${replaySku}';`
    );
    expect(Number(movRes.rows[0]?.count)).toBe(1);

    // Verify balance was deducted EXACTLY ONCE (50 - 5 = 45, NOT 0)
    const balA = await client.query(
      `SELECT quantity_on_hand FROM inventory_balances WHERE sku = '${replaySku}' AND location_id = '${locAId}' AND state = 'AVAILABLE';`
    );
    const balB = await client.query(
      `SELECT quantity_on_hand FROM inventory_balances WHERE sku = '${replaySku}' AND location_id = '${locBId}' AND state = 'AVAILABLE';`
    );

    expect(balA.rows[0]?.quantity_on_hand).toBe(45);
    expect(balB.rows[0]?.quantity_on_hand).toBe(5);

    // Check race responses: At least 1 promise fulfilled
    const fulfilled = settled.filter((s) => s.status === "fulfilled");
    expect(fulfilled.length).toBeGreaterThanOrEqual(1);

    // Verify that all fulfilled promises returned the EXACT same movement ID
    const movementIds = new Set(fulfilled.map((f: any) => f.value.id));
    expect(movementIds.size).toBe(1);
  });

  // ============================================================================
  // 4. SERIALIZED UNIT RACE STRESS: CONCURRENT TRANSITION OF SAME UNIT
  // ============================================================================
  it("strictly enforces single-location constraint when concurrent transactions compete for the same serialized unit", async () => {
    const serializedSku = "SKU-SERIAL-RACE-TEST";
    const unitId = "11112222-3333-4444-5555-666677778888";

    await client.query(`DELETE FROM inventory_movement_serialized_items WHERE serialized_unit_id = '${unitId}';`);
    await client.query(`DELETE FROM serialized_units WHERE id = '${unitId}';`);
    await client.query(`DELETE FROM inventory_movements WHERE sku = '${serializedSku}';`);
    await client.query(`DELETE FROM inventory_balances WHERE sku = '${serializedSku}';`);

    // Seed 1 unit of stock at Loc A in QUARANTINE
    await client.query(`
      INSERT INTO inventory_balances (id, sku, location_id, state, quantity_on_hand, quantity_allocated)
      VALUES (gen_random_uuid(), '${serializedSku}', '${locAId}', 'QUARANTINE', 1, 0);
    `);

    // Seed serialized unit in QUARANTINE at Loc A
    await client.query(`
      INSERT INTO serialized_units (id, sku, serial_number, imei_1, current_location_id, current_state)
      VALUES ('${unitId}', '${serializedSku}', 'SN-STRESS-001', '863412041234561', '${locAId}', 'QUARANTINE');
    `);

    // Two competing transactions:
    // Tx 1: Move to AVAILABLE at Loc B
    // Tx 2: Move to REPAIR_HOLD at Loc B
    const p1 = executeInventoryMovement({
      sku: serializedSku,
      quantity: 1,
      sourceLocationId: locAId,
      sourceState: "QUARANTINE",
      destinationLocationId: locBId,
      destinationState: "AVAILABLE",
      movementType: "RESTOCK_AVAILABLE",
      sourceReferenceType: "DISPOSITION",
      sourceReferenceId: "DISP-UNIT-1",
      actorId,
      reason: "Restock unit",
      idempotencyKey: `IDEM-UNIT-1-${Date.now()}`,
      serializedUnitIds: [unitId],
    });

    const p2 = executeInventoryMovement({
      sku: serializedSku,
      quantity: 1,
      sourceLocationId: locAId,
      sourceState: "QUARANTINE",
      destinationLocationId: locBId,
      destinationState: "REPAIR_HOLD",
      movementType: "REPAIR_TRANSFER",
      sourceReferenceType: "DISPOSITION",
      sourceReferenceId: "DISP-UNIT-2",
      actorId,
      reason: "Repair unit",
      idempotencyKey: `IDEM-UNIT-2-${Date.now()}`,
      serializedUnitIds: [unitId],
    });

    const settled = await Promise.allSettled([p1, p2]);
    const fulfilled = settled.filter((s) => s.status === "fulfilled");
    const rejected = settled.filter((s) => s.status === "rejected");

    // Exactly one transaction succeeds, the other fails (insufficient stock or state mismatch)
    expect(fulfilled.length).toBe(1);
    expect(rejected.length).toBe(1);

    // Verify unit exists in exactly one location and state in DB
    const unitRes = await client.query(
      `SELECT current_location_id, current_state FROM serialized_units WHERE id = '${unitId}';`
    );
    expect(unitRes.rows[0]?.current_location_id).toBe(locBId);
    expect(["AVAILABLE", "REPAIR_HOLD"]).toContain(unitRes.rows[0]?.current_state);
  });

  // ============================================================================
  // 5. BARCODE SCANNER TIMING & LUHN MOD-10 ADVERSARIAL STRESS
  // ============================================================================
  describe("Barcode Scanner Keystroke Timing & Luhn Mod-10 Edge Cases", () => {
    it("distinguishes scanner speed (< 50ms) from human typing (> 50ms) and resets buffer on inter-key pause", async () => {
      let scanResult: any = null;
      const mockTarget = {
        handlers: {} as Record<string, Function>,
        addEventListener(evt: string, fn: Function) {
          this.handlers[evt] = fn;
        },
        removeEventListener(evt: string) {
          delete this.handlers[evt];
        },
      };

      const cleanup = attachWedgeScannerListener(mockTarget as any, {
        onScan: (scanned) => {
          scanResult = scanned;
        },
        maxInterKeyMs: 50,
      });

      // 1. Rapid scan (< 50ms)
      for (const char of "IP14P-OLED-BLK".split("")) {
        mockTarget.handlers["keydown"]?.({ key: char, preventDefault: () => {}, stopPropagation: () => {} });
      }
      mockTarget.handlers["keydown"]?.({ key: "Enter", preventDefault: () => {}, stopPropagation: () => {} });

      expect(scanResult).not.toBeNull();
      expect(scanResult.cleanedValue).toBe("IP14P-OLED-BLK");
      expect(scanResult.type).toBe("SKU");

      // 2. Human typing: pause > 50ms resets buffer
      scanResult = null;
      mockTarget.handlers["keydown"]?.({ key: "A", preventDefault: () => {}, stopPropagation: () => {} });
      await new Promise((r) => setTimeout(r, 60)); // 60ms gap > 50ms threshold
      mockTarget.handlers["keydown"]?.({ key: "B", preventDefault: () => {}, stopPropagation: () => {} });
      mockTarget.handlers["keydown"]?.({ key: "Enter", preventDefault: () => {}, stopPropagation: () => {} });

      // Buffer reset caused "A" to be dropped; remaining "B" is too short (< 3 chars), so onScan is NOT called
      expect(scanResult).toBeNull();

      cleanup();
    });

    it("sanitizes hostile control characters and preamble/postamble noise", () => {
      const hostile = "\x00\x02\x07\x1B\x1FRMA-2026-000042\x03\x7F\r\n";
      expect(sanitizeBarcodeInput(hostile)).toBe("RMA-2026-000042");

      const parsed = parseWedgeBuffer("\x02LOC-REC-01\r\n");
      expect(parsed.barcode).toBe("LOC-REC-01");
      expect(parsed.terminator).toBe("ENTER");
      expect(parsed.hasControlChars).toBe(true);
    });

    it("validates Luhn mod-10 edge cases: zeros, nines, boundary TACs", () => {
      // All zeros: sum is 0, 0 % 10 === 0 -> valid
      expect(validateLuhnChecksum("000000000000000")).toBe(true);

      // All nines: sum is 135, 135 % 10 === 5 !== 0 -> invalid
      expect(validateLuhnChecksum("999999999999999")).toBe(false);

      // TAC + SNR check digit calculation
      const imei14 = "86341204123456";
      const checkDigit = calculateLuhnCheckDigit(imei14);
      expect(checkDigit).toBe(1);
      expect(validateLuhnChecksum(imei14 + checkDigit)).toBe(true);
      expect(isValidImei(imei14 + checkDigit)).toBe(true);

      // Mutated check digit
      expect(validateLuhnChecksum(imei14 + "2")).toBe(false);
      expect(isValidImei(imei14 + "2")).toBe(false);
    });
  });
});
