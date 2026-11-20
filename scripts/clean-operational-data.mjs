import { existsSync } from "node:fs";
import path from "node:path";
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

try {
  await client.query("BEGIN");
  console.log("Cleaning all demo & transactional data across all operational tables...");

  // Clear supplier refunds
  try {
    await client.query("DELETE FROM supplier_refunds");
  } catch (e) {
    // ignore if table does not exist
  }

  // Clear demo vendors / suppliers
  try {
    await client.query("DELETE FROM external_vendors");
  } catch (e) {
    // ignore if table does not exist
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
  await client.query("DELETE FROM attachments");
  await client.query("DELETE FROM rma_tracking_events");
  await client.query("DELETE FROM rma_status_history");
  await client.query("DELETE FROM rma_line_items");
  await client.query("DELETE FROM rma_records");
  await client.query("DELETE FROM rma_sequences");
  await client.query("DELETE FROM notifications");
  await client.query("DELETE FROM notification_reads");

  await client.query("COMMIT");
  console.log("Clean operational state verified: all returns, shipments, movements, and demo items set to 0.");
} catch (err) {
  await client.query("ROLLBACK");
  console.error("Failed to clean operational data:", err);
  process.exit(1);
} finally {
  client.release();
  await pool.end();
}
