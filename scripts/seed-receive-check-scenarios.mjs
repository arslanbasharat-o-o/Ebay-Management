/**
 * Local demo data for the merged Receive & check flow.
 *
 * Seeds one return for every step of the page:
 *   RMA-2026-900001  inbound parcel, nothing checked in
 *   RMA-2026-900002  partially checked in (continue check-in)
 *   RMA-2026-900003  fully checked in (finish check-in)
 *   RMA-2026-900004  item check, 1 of 2 lines done
 *   RMA-2026-900005  item check, nothing done
 *   RMA-2026-900006  legacy check-in that needs review
 *
 * Safe to run repeatedly: only these RMA numbers are replaced.
 *
 * Usage: pnpm db:seed-scenarios
 */

import { existsSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import process from "node:process";
import { Pool } from "pg";

const envPath = path.resolve(process.cwd(), ".env");
if (existsSync(envPath) && typeof process.loadEnvFile === "function") {
  process.loadEnvFile(envPath);
}

const connectionString =
  process.env.DATABASE_URL_DOCKER ||
  process.env.DATABASE_URL ||
  "postgresql://txparts_admin:txparts_secure_pass@localhost:5432/txparts_db";
const pool = new Pool({ connectionString });
const client = await pool.connect();

const SCENARIO_NUMBERS = [
  "RMA-2026-900001",
  "RMA-2026-900002",
  "RMA-2026-900003",
  "RMA-2026-900004",
  "RMA-2026-900005",
  "RMA-2026-900006",
];

async function getOrCreateLocation(code, name, zone, locationType) {
  const existing = await client.query(
    "SELECT id FROM warehouse_locations WHERE code = $1 LIMIT 1",
    [code]
  );
  if (existing.rows[0]) return existing.rows[0].id;

  const id = randomUUID();
  await client.query(
    `INSERT INTO warehouse_locations (id, name, code, barcode, zone, location_type, is_active)
     VALUES ($1, $2, $3, $4, $5, $6, true)`,
    [id, name, code, `LOC-${code}`, zone, locationType]
  );
  return id;
}

async function getOrCreateAccount() {
  const existing = await client.query(
    "SELECT id FROM ebay_accounts ORDER BY is_active DESC, created_at, id LIMIT 1"
  );
  if (existing.rows[0]) return existing.rows[0].id;

  const id = randomUUID();
  await client.query(
    `INSERT INTO ebay_accounts (id, account_name, account_code, seller_username, is_active)
     VALUES ($1, 'Apex Tech Deals', 'ATD', 'apex_tech_deals', true)`,
    [id]
  );
  return id;
}

async function deletePreviousScenarios() {
  const existing = await client.query(
    "SELECT id FROM rma_records WHERE rma_number = ANY($1::text[])",
    [SCENARIO_NUMBERS]
  );
  const rmaIds = existing.rows.map((row) => row.id);
  if (rmaIds.length === 0) return;

  await client.query(
    `DELETE FROM inspection_sessions
     WHERE rma_line_item_id IN (SELECT id FROM rma_line_items WHERE rma_id = ANY($1::uuid[]))`,
    [rmaIds]
  );
  await client.query(
    `DELETE FROM physical_receiving_items
     WHERE receiving_session_id IN (SELECT id FROM physical_receiving_sessions WHERE rma_id = ANY($1::uuid[]))`,
    [rmaIds]
  );
  await client.query(
    "DELETE FROM physical_receiving_sessions WHERE rma_id = ANY($1::uuid[])",
    [rmaIds]
  );
  await client.query(
    `DELETE FROM serialized_units
     WHERE rma_line_item_id IN (SELECT id FROM rma_line_items WHERE rma_id = ANY($1::uuid[]))`,
    [rmaIds]
  );
  await client.query("DELETE FROM rma_records WHERE id = ANY($1::uuid[])", [rmaIds]);
}

async function insertHistory(rmaId, actorId, entries, createdAt) {
  for (const [index, entry] of entries.entries()) {
    await client.query(
      `INSERT INTO rma_status_history (id, rma_id, old_status, new_status, actor_id, reason, metadata, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        randomUUID(),
        rmaId,
        entry.from,
        entry.to,
        actorId,
        entry.reason,
        entry.metadata ? JSON.stringify(entry.metadata) : null,
        new Date(createdAt.getTime() + index * 60_000),
      ]
    );
  }
}

async function createScenario({
  adminId,
  accountId,
  receivingLocationId,
  inspectionLocationId,
  sequence,
  status,
  priority,
  carrier,
  trackingNumber,
  createdAt,
  lines,
  received = false,
  packageCondition = "INTACT",
  receivingNotes,
  closure = false,
  inspectedLineIndexes = [],
}) {
  const rmaId = randomUUID();
  const rmaNumber = `RMA-2026-${String(900000 + sequence).slice(-6)}`;

  await client.query(
    `INSERT INTO rma_records (
       id, rma_number, sequence_year, sequence_number, ebay_account_id,
       return_request_id, order_id, created_by, status, priority,
       buyer_username, buyer_name, tracking_number, carrier, reason_category,
       buyer_comments, internal_notes, is_archived, created_at, updated_at
     ) VALUES (
       $1, $2, 2026, $3, $4,
       $5, $6, $7, $8, $9,
       $10, $11, $12, $13, $14,
       $15, $16, false, $17, $17
     )`,
    [
      rmaId,
      rmaNumber,
      sequence,
      accountId,
      `RET-SCENARIO-${sequence}`,
      `ORD-2026-90${String(sequence).padStart(4, "0")}`,
      adminId,
      status,
      priority,
      `buyer_${sequence}`,
      `Demo Buyer ${sequence}`,
      trackingNumber,
      carrier,
      "DEFECTIVE",
      "Seeded demo return for the Receive & check flow.",
      "Local test data.",
      createdAt,
    ]
  );

  const lineIds = [];
  for (const [index, line] of lines.entries()) {
    const lineId = randomUUID();
    lineIds.push(lineId);
    await client.query(
      `INSERT INTO rma_line_items (
         id, rma_id, line_number, sku, item_id, title,
         is_serialized, expected_quantity, received_quantity, item_price_cents
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        lineId,
        rmaId,
        index + 1,
        line.sku,
        line.itemId,
        line.title,
        line.serialized ?? true,
        line.expected,
        line.received ?? 0,
        line.priceCents ?? 0,
      ]
    );
  }

  const history = [
    { from: null, to: "DRAFT", reason: "Return created from demo seed." },
    { from: "DRAFT", to: "ACCEPTED", reason: "Return request accepted." },
  ];
  if (received || status === "DELIVERED_AWAITING_PHYSICAL_RECEIPT") {
    history.push(
      { from: "ACCEPTED", to: "IN_TRANSIT", reason: "Carrier picked up the parcel." },
      {
        from: "IN_TRANSIT",
        to: "DELIVERED_AWAITING_PHYSICAL_RECEIPT",
        reason: "Carrier reports delivered.",
      }
    );
  }
  if (received) {
    history.push({
      from: "DELIVERED_AWAITING_PHYSICAL_RECEIPT",
      to: "RECEIVED",
      reason: "Physical receipt confirmed at the receiving dock.",
    });
  }
  if (closure) {
    history.push({
      from: "RECEIVED",
      to: "INSPECTION_IN_PROGRESS",
      reason: "Receiving closed: All expected quantities were received.",
      metadata: {
        receivingClosed: true,
        remainingQuantity: 0,
        closureReason: "All expected quantities were received.",
        closureMethod: "FINISH_CHECK_IN",
      },
    });
  }
  await insertHistory(rmaId, adminId, history, createdAt);

  if (received) {
    const sessionId = randomUUID();
    await client.query(
      `INSERT INTO physical_receiving_sessions (
         id, rma_id, received_by, package_count, package_condition, carrier,
         delivery_tracking_number, receiving_location_id, receiving_notes, created_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        sessionId,
        rmaId,
        adminId,
        packageCondition === "DAMAGED" ? 2 : 1,
        packageCondition,
        carrier,
        trackingNumber,
        receivingLocationId,
        receivingNotes ?? "Seeded receiving session.",
        new Date(createdAt.getTime() + 5 * 60_000),
      ]
    );

    for (const [index, line] of lines.entries()) {
      const quantityReceived = line.received ?? 0;
      await client.query(
        `INSERT INTO physical_receiving_items (
           id, receiving_session_id, rma_line_item_id, quantity_expected,
           quantity_received, quantity_discrepancy, discrepancy_type, discrepancy_reason
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          randomUUID(),
          sessionId,
          lineIds[index],
          line.expected,
          quantityReceived,
          quantityReceived - line.expected,
          quantityReceived === line.expected
            ? "NONE"
            : quantityReceived > line.expected
              ? "OVER"
              : "SHORT",
          quantityReceived === line.expected
            ? null
            : `Seeded count difference for ${line.sku}.`,
        ]
      );

      if ((line.serialized ?? true) && quantityReceived > 0) {
        for (let unit = 0; unit < quantityReceived; unit += 1) {
          await client.query(
            `INSERT INTO serialized_units (
               id, rma_line_item_id, sku, serial_number, current_location_id,
               current_state, condition_grade, functional_status
             ) VALUES ($1, $2, $3, $4, $5, 'QUARANTINE', 'UNTESTED', 'UNTESTED')`,
            [
              randomUUID(),
              lineIds[index],
              line.sku,
              `${line.sku}-SN-${sequence}${index + 1}${unit + 1}`,
              closure ? inspectionLocationId : receivingLocationId,
            ]
          );
        }
      }
    }
  }

  for (const lineIndex of inspectedLineIndexes) {
    await client.query(
      `INSERT INTO inspection_sessions (
         id, rma_line_item_id, inspector_id, sku_verified, item_id_verified,
         serial_verified, appearance_grade, functional_status, functional_test_passed,
         inspection_details, inspector_notes, completed_at, created_at, updated_at
       ) VALUES ($1, $2, $3, true, true, true, $4, $5, $6, '{}', $7, $8, $8, $8)`,
      [
        randomUUID(),
        lineIds[lineIndex],
        adminId,
        lines[lineIndex].grade ?? "GRADE_B",
        lines[lineIndex].functional ?? "PASS",
        (lines[lineIndex].functional ?? "PASS") === "PASS",
        "Seeded item check result.",
        new Date(createdAt.getTime() + 30 * 60_000),
      ]
    );
  }

  return rmaNumber;
}

try {
  await client.query("BEGIN");

  const adminResult = await client.query(
    "SELECT id FROM users WHERE email = 'arslan@txparts.com' LIMIT 1"
  );
  const adminId = adminResult.rows[0]?.id;
  if (!adminId) {
    throw new Error("Admin user arslan@txparts.com not found. Run pnpm db:bootstrap-admin first.");
  }

  const receivingLocationId = await getOrCreateLocation(
    "REC-01",
    "Receiving Dock 1",
    "RECEIVING",
    "RECEIVING"
  );
  const inspectionLocationId = await getOrCreateLocation(
    "INSP-A",
    "Inspection Station A",
    "INSPECTION",
    "INSPECTION"
  );
  const accountId = await getOrCreateAccount();

  await client.query(
    `INSERT INTO user_ebay_account_assignments (id, user_id, ebay_account_id, assigned_by)
     VALUES ($1, $2, $3, $2)
     ON CONFLICT (user_id, ebay_account_id) DO NOTHING`,
    [randomUUID(), adminId, accountId]
  );

  await deletePreviousScenarios();

  const base = { adminId, accountId, receivingLocationId, inspectionLocationId };
  const now = Date.now();
  const seeded = [];

  seeded.push(
    await createScenario({
      ...base,
      sequence: 1,
      status: "DELIVERED_AWAITING_PHYSICAL_RECEIPT",
      priority: "HIGH",
      carrier: "FEDEX",
      trackingNumber: "9200190123456791",
      createdAt: new Date(now - 60 * 60_000),
      lines: [
        {
          sku: "APPL-MBP-14M3",
          itemId: "115892341901",
          title: 'Apple MacBook Pro 14" M3 (512GB Space Gray)',
          expected: 1,
          received: 0,
          serialized: true,
          priceCents: 159900,
        },
        {
          sku: "APPL-CHG-96W",
          itemId: "115892341902",
          title: "Apple 96W USB-C Power Adapter",
          expected: 2,
          received: 0,
          serialized: false,
          priceCents: 7900,
        },
      ],
    })
  );

  seeded.push(
    await createScenario({
      ...base,
      sequence: 2,
      status: "RECEIVED",
      priority: "NORMAL",
      carrier: "UPS",
      trackingNumber: "1Z999AA10123456784",
      createdAt: new Date(now - 26 * 60 * 60_000),
      received: true,
      packageCondition: "TORN",
      receivingNotes: "Box arrived torn; one tablet missing from the parcel.",
      lines: [
        {
          sku: "APPL-IPAD-11M4",
          itemId: "115892341903",
          title: 'Apple iPad Pro 11" M4 (256GB Space Black)',
          expected: 2,
          received: 1,
          serialized: true,
          priceCents: 99900,
        },
        {
          sku: "APPL-PENCIL-PRO",
          itemId: "115892341904",
          title: "Apple Pencil Pro",
          expected: 1,
          received: 0,
          serialized: false,
          priceCents: 12900,
        },
      ],
    })
  );

  seeded.push(
    await createScenario({
      ...base,
      sequence: 3,
      status: "RECEIVED",
      priority: "URGENT",
      carrier: "USPS",
      trackingNumber: "9400111899223344556677",
      createdAt: new Date(now - 2 * 60 * 60_000),
      received: true,
      packageCondition: "DAMAGED",
      receivingNotes: "All units counted; packaging crushed in transit.",
      lines: [
        {
          sku: "APPL-IPHONE-15P",
          itemId: "115892341905",
          title: "Apple iPhone 15 Pro 256GB Natural Titanium",
          expected: 1,
          received: 1,
          serialized: true,
          priceCents: 109900,
        },
      ],
    })
  );

  seeded.push(
    await createScenario({
      ...base,
      sequence: 4,
      status: "INSPECTION_IN_PROGRESS",
      priority: "HIGH",
      carrier: "DHL",
      trackingNumber: "JD014600003456789012",
      createdAt: new Date(now - 5 * 60 * 60_000),
      received: true,
      closure: true,
      packageCondition: "INTACT",
      lines: [
        {
          sku: "APPL-MBA-13M3",
          itemId: "115892341906",
          title: 'Apple MacBook Air 13" M3 (256GB Midnight)',
          expected: 1,
          received: 1,
          serialized: true,
          grade: "GRADE_B",
          functional: "PASS",
          priceCents: 109900,
        },
        {
          sku: "APPL-AIRPODS-PRO2",
          itemId: "115892341907",
          title: "Apple AirPods Pro (2nd generation, USB-C)",
          expected: 1,
          received: 1,
          serialized: true,
          priceCents: 24900,
        },
      ],
      inspectedLineIndexes: [0],
    })
  );

  seeded.push(
    await createScenario({
      ...base,
      sequence: 5,
      status: "INSPECTION_IN_PROGRESS",
      priority: "NORMAL",
      carrier: "FEDEX",
      trackingNumber: "9200190123456792",
      createdAt: new Date(now - 4 * 60 * 60_000),
      received: true,
      closure: true,
      packageCondition: "INTACT",
      lines: [
        {
          sku: "APPL-WATCH-ULTRA2",
          itemId: "115892341908",
          title: "Apple Watch Ultra 2 (49mm Titanium)",
          expected: 1,
          received: 1,
          serialized: true,
          priceCents: 79900,
        },
      ],
    })
  );

  seeded.push(
    await createScenario({
      ...base,
      sequence: 6,
      status: "INSPECTION_IN_PROGRESS",
      priority: "LOW",
      carrier: "UPS",
      trackingNumber: "1Z999AA10123456790",
      createdAt: new Date(now - 30 * 60 * 60_000),
      received: true,
      packageCondition: "INTACT",
      receivingNotes: "Seeded legacy receipt: items counted but check-in was never finished.",
      lines: [
        {
          sku: "APPL-IPAD-AIR-11M2",
          itemId: "115892341909",
          title: 'Apple iPad Air 11" M2 (128GB Blue)',
          expected: 1,
          received: 1,
          serialized: true,
          priceCents: 59900,
        },
      ],
    })
  );

  await client.query("COMMIT");
  console.log("Seeded Receive & check scenarios:");
  for (const number of seeded) {
    console.log(`  ${number}`);
  }
  console.log("Open /receiving to walk through check-in, finish check-in, and item checks.");
} catch (error) {
  await client.query("ROLLBACK");
  console.error("Failed to seed Receive & check scenarios:", error);
  process.exit(1);
} finally {
  client.release();
  await pool.end();
}
