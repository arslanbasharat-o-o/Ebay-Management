import { existsSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import process from "node:process";
import { Pool } from "pg";

const envPath = path.resolve(process.cwd(), ".env");
if (existsSync(envPath) && typeof process.loadEnvFile === "function") {
  process.loadEnvFile(envPath);
}

const connectionString = process.env.DATABASE_URL_DOCKER || process.env.DATABASE_URL || "postgresql://txparts_admin:txparts_secure_pass@localhost:5432/txparts_db";
const pool = new Pool({ connectionString });
const client = await pool.connect();

try {
  await client.query("BEGIN");
  console.log("Cleaning and seeding minimal local data: 1 account, 1 return, 1 item...");

  // Get Admin user
  const userRes = await client.query("SELECT id FROM users WHERE email = 'arslan@txparts.com' LIMIT 1");
  const adminId = userRes.rows[0]?.id;
  if (!adminId) {
    throw new Error("Admin user arslan@txparts.com not found!");
  }

  // Clear child & operational tables
  await client.query("DELETE FROM outbound_shipment_items");
  await client.query("DELETE FROM outbound_shipments");
  await client.query("DELETE FROM shipment_picks");
  await client.query("DELETE FROM shipment_sequences");
  await client.query("DELETE FROM disposition_items");
  await client.query("DELETE FROM disposition_approvals");
  await client.query("DELETE FROM physical_receiving_items");
  await client.query("DELETE FROM physical_receiving_sessions");
  await client.query("DELETE FROM inspection_sessions");
  await client.query("DELETE FROM inventory_movement_serialized_items");
  await client.query("DELETE FROM inventory_movements");
  await client.query("DELETE FROM inventory_balances");
  await client.query("DELETE FROM inventory_listings");
  await client.query("DELETE FROM inventory_products");
  await client.query("DELETE FROM serialized_units");
  await client.query("DELETE FROM rma_status_history");
  await client.query("DELETE FROM rma_line_items");
  await client.query("DELETE FROM rma_records");
  await client.query("DELETE FROM rma_sequences");
  await client.query("DELETE FROM notifications");
  await client.query("DELETE FROM notification_reads");
  await client.query("DELETE FROM user_ebay_account_assignments");
  await client.query("DELETE FROM ebay_accounts");
  await client.query("DELETE FROM warehouse_locations");

  // 1. Warehouse Locations
  const locRecId = randomUUID();
  const locInspId = randomUUID();
  const locStkId = randomUUID();
  const locScrapId = randomUUID();

  await client.query(`
    INSERT INTO warehouse_locations (id, name, code, barcode, zone, location_type, is_active)
    VALUES 
      ($1, 'Receiving Dock 1', 'REC-01', 'LOC-REC-01', 'RECEIVING', 'RECEIVING', true),
      ($2, 'Inspection Station A', 'INSP-A', 'LOC-INSP-A', 'INSPECTION', 'INSPECTION', true),
      ($3, 'Main Storage A1', 'STK-A1', 'LOC-STK-A1', 'AVAILABLE_STOCK', 'AVAILABLE_STOCK', true),
      ($4, 'Scrap Bin 1', 'SCRAP-01', 'LOC-SCRAP-01', 'SCRAP', 'SCRAP', true)
  `, [locRecId, locInspId, locStkId, locScrapId]);

  // 2. Exactly 1 eBay Account
  const acctId = randomUUID();
  await client.query(`
    INSERT INTO ebay_accounts (id, account_name, account_code, seller_username, is_active)
    VALUES ($1, 'Apex Tech Deals', 'ATD', 'apex_tech_deals', true)
  `, [acctId]);

  // Assign user to this account
  await client.query(`
    INSERT INTO user_ebay_account_assignments (id, user_id, ebay_account_id, assigned_by)
    VALUES ($1, $2, $3, $2)
  `, [randomUUID(), adminId, acctId]);

  // 3. Exactly 1 Catalog Product
  const prodId = randomUUID();
  const sku = "APPL-MBP-14M3";
  await client.query(`
    INSERT INTO inventory_products (
      id, sku, name, description, created_by, unit_cost_cents, ebay_price_cents, created_at, updated_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), NOW())
  `, [
    prodId,
    sku,
    'Apple MacBook Pro 14" M3 (512GB Space Gray)',
    '14-inch Liquid Retina XDR, Apple M3 chip, 8-core CPU, 10-core GPU, 8GB Unified Memory, 512GB SSD',
    adminId,
    120000,
    159900
  ]);

  // 1 Listing for this product on Apex Tech Deals
  const listingId = randomUUID();
  await client.query(`
    INSERT INTO inventory_listings (
      id, inventory_product_id, ebay_account_id, ebay_item_id, listed_price_cents, is_active, created_by, created_at, updated_at
    ) VALUES ($1, $2, $3, '115892341901', 159900, true, $4, NOW(), NOW())
  `, [listingId, prodId, acctId, adminId]);

  // Initial balance of 5 units in main storage
  await client.query(`
    INSERT INTO inventory_balances (
      id, sku, location_id, state, quantity_on_hand, quantity_allocated, updated_at
    ) VALUES ($1, $2, $3, 'AVAILABLE', 5, 0, NOW())
  `, [randomUUID(), sku, locStkId]);

  // 4. Sequence entry for 2026
  await client.query(`
    INSERT INTO rma_sequences (year, last_sequence, updated_at)
    VALUES (2026, 1, NOW())
  `);

  // 5. Exactly 1 RMA Record (Status: ACCEPTED, ready for check-in)
  const rmaId = randomUUID();
  const rmaNumber = "RMA-2026-000001";
  await client.query(`
    INSERT INTO rma_records (
      id, rma_number, sequence_year, sequence_number, ebay_account_id,
      return_request_id, order_id, created_by, status, priority,
      buyer_username, buyer_name, tracking_number, carrier, reason_category,
      buyer_comments, internal_notes, is_archived, created_at, updated_at
    ) VALUES (
      $1, $2, 2026, 1, $3,
      'RET-REQ-0001', 'ORD-2026-1001', $4, 'ACCEPTED', 'NORMAL',
      'alex_taylor', 'Alex Taylor', '9200190123456701', 'FEDEX', 'DEFECTIVE',
      'Screen flickers intermittently under load', 'Customer reported display defect on receipt', false, NOW(), NOW()
    )
  `, [rmaId, rmaNumber, acctId, adminId]);

  // 1 Line Item
  const lineItemId = randomUUID();
  await client.query(`
    INSERT INTO rma_line_items (
      id, rma_id, line_number, sku, item_id, inventory_product_id, title,
      is_serialized, expected_quantity, received_quantity, restocked_quantity,
      relisted_quantity, returned_quantity, repaired_quantity, scrapped_quantity,
      hold_quantity, item_price_cents
    ) VALUES (
      $1, $2, 1, $3, '115892341901', $4, 'Apple MacBook Pro 14" M3 (512GB Space Gray)',
      true, 2, 0, 0, 0, 0, 0, 0, 0, 159900
    )
  `, [lineItemId, rmaId, sku, prodId]);

  // Status History
  await client.query(`
    INSERT INTO rma_status_history (
      id, rma_id, old_status, new_status, reason, actor_id, created_at
    ) VALUES 
      ($1, $2, null, 'DRAFT', 'RMA return created from customer return request', $3, NOW() - INTERVAL '1 hour'),
      ($4, $2, 'DRAFT', 'ACCEPTED', 'Return request approved and accepted by seller', $3, NOW() - INTERVAL '30 minutes')
  `, [randomUUID(), rmaId, adminId, randomUUID()]);

  await client.query("COMMIT");
  console.log("Successfully seeded single clean demo: 1 account (Apex Tech Deals), 1 return (RMA-2026-000001), 1 line item.");
} catch (err) {
  await client.query("ROLLBACK");
  console.error("Failed to seed demo data:", err);
  process.exit(1);
} finally {
  client.release();
  await pool.end();
}
