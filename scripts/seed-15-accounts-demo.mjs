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

const EBAY_ACCOUNTS = [
  { name: "Apex Tech Deals", code: "ATD", seller: "apex_tech_deals" },
  { name: "Bayfront Electronics", code: "BFE", seller: "bayfront_elec" },
  { name: "Calibre Auto Parts", code: "CAP", seller: "calibre_auto" },
  { name: "Delta Surplus Distributors", code: "DSD", seller: "delta_surplus" },
  { name: "Echo Precision Tools", code: "EPT", seller: "echo_precision" },
  { name: "Falcon Fasteners & Tech", code: "FFT", seller: "falcon_fasteners" },
  { name: "Gold Coast Global Supply", code: "GCG", seller: "gold_coast_global" },
  { name: "Horizon Audio & Video", code: "HAV", seller: "horizon_audio" },
  { name: "Ironclad Industrial Gear", code: "IIG", seller: "ironclad_gear" },
  { name: "Jupiter Electronics Supply", code: "JES", seller: "jupiter_elec" },
  { name: "Keystone Component Depot", code: "KCD", seller: "keystone_comp" },
  { name: "Liberty Logic Systems", code: "LLS", seller: "liberty_logic" },
  { name: "Maverick Mobile Spares", code: "MMS", seller: "maverick_spares" },
  { name: "Nexus Network Hardware", code: "NNH", seller: "nexus_hardware" },
  { name: "Orbit Online Outlets", code: "OOO", seller: "orbit_outlets" },
];

const PRODUCTS = [
  { sku: "APPL-MBP-14M3", name: 'Apple MacBook Pro 14" M3 (512GB Space Gray)', cost: 120000, price: 159900 },
  { sku: "DELL-XPS-15OLED", name: 'Dell XPS 15 9530 OLED (i7 13th Gen, 32GB, 1TB)', cost: 140000, price: 184900 },
  { sku: "LEN-T14-GEN4", name: 'Lenovo ThinkPad T14 Gen 4 (Ryzen 7 PRO, 16GB)', cost: 85000, price: 114900 },
  { sku: "HP-ELITE-840G10", name: 'HP EliteBook 840 G10 (i5, 16GB, 512GB)', cost: 72000, price: 98900 },
  { sku: "LOGI-MX-MST3S", name: 'Logitech MX Master 3S Wireless Performance Mouse', cost: 6500, price: 9900 },
  { sku: "SAMS-990-2TB", name: 'Samsung 990 PRO NVMe M.2 SSD 2TB PCIe 4.0', cost: 13000, price: 17900 },
  { sku: "SONY-WH-1000XM5", name: 'Sony WH-1000XM5 Wireless Noise-Canceling Headphones', cost: 26000, price: 34900 },
  { sku: "ASUS-ROG-STRIX-4080", name: 'ASUS ROG Strix GeForce RTX 4080 16GB OC', cost: 95000, price: 119900 },
  { sku: "CRU-DDR5-32GB", name: 'Crucial Pro 32GB Kit (2x16GB) DDR5-5600 UDIMM', cost: 7500, price: 10500 },
  { sku: "SEAG-EXOS-16TB", name: 'Seagate Exos X18 16TB 7200RPM Enterprise SATA HDD', cost: 19000, price: 24900 },
  { sku: "CISCO-CAT-9300", name: 'Cisco Catalyst 9300 Series 48-Port PoE+ Switch', cost: 185000, price: 235000 },
  { sku: "UBI-U6-PRO", name: 'Ubiquiti UniFi6 Pro WiFi 6 Access Point', cost: 12000, price: 15900 },
  { sku: "ANK-737-PWRBNK", name: 'Anker 737 Power Bank (PowerCore 24K, 140W)', cost: 9500, price: 13900 },
  { sku: "COR-RM850X", name: 'Corsair RM850x 850W 80 PLUS Gold Fully Modular PSU', cost: 10500, price: 14400 },
  { sku: "SAM-T7-2TB", name: 'Samsung T7 Shield 2TB Portable SSD USB 3.2', cost: 14000, price: 18900 },
];

try {
  await client.query("BEGIN");
  console.log("Seeding all 15 eBay accounts with listings and unsold monitor scenarios...");

  // Get Admin user
  const userRes = await client.query("SELECT id FROM users WHERE email = 'arslan@txparts.com' LIMIT 1");
  const adminId = userRes.rows[0]?.id;
  if (!adminId) {
    throw new Error("Admin user arslan@txparts.com not found!");
  }

  // Get or create warehouse storage location
  let locRes = await client.query("SELECT id FROM warehouse_locations WHERE code = 'STK-A1' LIMIT 1");
  let storageLocId = locRes.rows[0]?.id;
  if (!storageLocId) {
    storageLocId = randomUUID();
    await client.query(
      `INSERT INTO warehouse_locations (id, name, code, barcode, zone, location_type, is_active)
       VALUES ($1, 'Main Storage A1', 'STK-A1', 'LOC-STK-A1', 'AVAILABLE_STOCK', 'AVAILABLE_STOCK', true)`,
      [storageLocId]
    );
  }

  // 1. Ensure all 15 eBay accounts exist
  const accountIds = [];
  for (const acc of EBAY_ACCOUNTS) {
    let existing = await client.query("SELECT id FROM ebay_accounts WHERE account_code = $1 LIMIT 1", [acc.code]);
    let accId;
    if (existing.rows.length > 0) {
      accId = existing.rows[0].id;
    } else {
      accId = randomUUID();
      await client.query(
        `INSERT INTO ebay_accounts (id, account_name, account_code, seller_username, is_active)
         VALUES ($1, $2, $3, $4, true)`,
        [accId, acc.name, acc.code, acc.seller]
      );
    }
    accountIds.push({ id: accId, name: acc.name, code: acc.code });

    // Ensure Admin is assigned to all accounts
    await client.query(
      `INSERT INTO user_ebay_account_assignments (id, user_id, ebay_account_id, assigned_by)
       VALUES ($1, $2, $3, $2)
       ON CONFLICT (user_id, ebay_account_id) DO NOTHING`,
      [randomUUID(), adminId, accId]
    );
  }

  // 2. Ensure catalog products exist
  const productIds = [];
  for (const p of PRODUCTS) {
    let existing = await client.query("SELECT id FROM inventory_products WHERE sku = $1 LIMIT 1", [p.sku]);
    let prodId;
    if (existing.rows.length > 0) {
      prodId = existing.rows[0].id;
    } else {
      prodId = randomUUID();
      await client.query(
        `INSERT INTO inventory_products (id, sku, name, unit_cost_cents, ebay_price_cents, created_by, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, NOW() - INTERVAL '30 days', NOW() - INTERVAL '30 days')`,
        [prodId, p.sku, p.name, p.cost, p.price, adminId]
      );
    }
    productIds.push({ id: prodId, ...p });

    // Ensure inventory balance has units
    await client.query(
      `INSERT INTO inventory_balances (id, sku, location_id, state, quantity_on_hand, quantity_allocated, updated_at)
       VALUES ($1, $2, $3, 'AVAILABLE', 12, 0, NOW())
       ON CONFLICT (sku, location_id, state) 
       DO UPDATE SET quantity_on_hand = GREATEST(inventory_balances.quantity_on_hand, 12)`,
      [randomUUID(), p.sku, storageLocId]
    );
  }

  // 3. Create per-account inventory listings with various days without order:
  // - First 5 accounts: unsold for 18-25 days (Critical: 15+ days)
  // - Next 5 accounts: unsold for 11-14 days (Warning: 10-14 days)
  // - Remaining 5 accounts: recently active (sold 2-4 days ago)
  for (let accIdx = 0; accIdx < accountIds.length; accIdx++) {
    const acc = accountIds[accIdx];
    const prod = productIds[accIdx % productIds.length];

    let listingDate;
    if (accIdx < 5) {
      // 18-25 days ago (Critical)
      listingDate = `NOW() - INTERVAL '${18 + accIdx * 2} days'`;
    } else if (accIdx < 10) {
      // 11-14 days ago (Warning)
      listingDate = `NOW() - INTERVAL '${11 + (accIdx - 5)} days'`;
    } else {
      // 3 days ago (Healthy/Recent)
      listingDate = `NOW() - INTERVAL '3 days'`;
    }

    const listingItemId = `1100${10000000 + accIdx}`;
    await client.query(
      `INSERT INTO inventory_listings (
         id, inventory_product_id, ebay_account_id, ebay_item_id, listed_price_cents, is_active, created_by, created_at, updated_at
       ) VALUES ($1, $2, $3, $4, $5, true, $6, ${listingDate}, ${listingDate})
       ON CONFLICT (inventory_product_id, ebay_account_id)
       DO UPDATE SET is_active = true, listed_price_cents = $5, created_at = ${listingDate}`,
      [randomUUID(), prod.id, acc.id, listingItemId, prod.price, adminId]
    );
  }

  await client.query("COMMIT");
  console.log(`Successfully seeded ${accountIds.length} eBay accounts and listings with unsold 10/15-day monitors.`);
} catch (err) {
  await client.query("ROLLBACK");
  console.error("Failed to seed 15 accounts demo:", err);
  process.exit(1);
} finally {
  client.release();
  await pool.end();
}
