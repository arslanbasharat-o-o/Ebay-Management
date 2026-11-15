/**
 * Focused integration test for the inventory listings API: price changes need
 * the price permission, and listing reads are scoped to accessible accounts.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { NextRequest } from "next/server";
import { pool } from "@/lib/db";
import { POST, GET } from "@/app/api/inventory/items/[id]/listings/route";
import { PERMISSIONS } from "@/lib/rbac/roles";

const accountId = "e0000007-0000-4000-8000-000000000001";
const productId = "a0000007-0000-4000-8000-000000000001";
const userId = "u0000007-0000-4000-8000-000000000001";
const sku = "LISTING-API-TEST";

let isDbConnected = false;

function request(
  method: "GET" | "POST",
  permissions: string[],
  body?: unknown
) {
  return new NextRequest(`http://localhost/api/inventory/items/${productId}/listings`, {
    method,
    headers: {
      "content-type": "application/json",
      "x-user-id": userId,
      "x-user-role": "ADMIN",
      "x-user-permissions": JSON.stringify(permissions),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const params = { params: Promise.resolve({ id: productId }) };

const cleanup = async () => {
  await pool.query(`DELETE FROM inventory_listings WHERE inventory_product_id = '${productId}';`);
  await pool.query(`DELETE FROM inventory_products WHERE id = '${productId}';`);
  await pool.query(`DELETE FROM users WHERE id = '${userId}';`);
  await pool.query(`DELETE FROM ebay_accounts WHERE id = '${accountId}';`);
};

beforeAll(async () => {
  try {
    const ping = await pool.query("SELECT 1;");
    if (ping.rows.length > 0) isDbConnected = true;
    await cleanup();
    await pool.query(`
      INSERT INTO users (id, name, email, role, status)
      VALUES ('${userId}', 'Listing API User', 'listing.api@txparts.internal', 'ADMIN', 'ACTIVE')
      ON CONFLICT (id) DO NOTHING;
    `);
    await pool.query(`
      INSERT INTO ebay_accounts (id, account_name, account_code, seller_username, is_active)
      VALUES ('${accountId}', 'Listing API Account', 'ACC-LST-API', 'seller_listing_api', true)
      ON CONFLICT (id) DO NOTHING;
    `);
    await pool.query(`
      INSERT INTO inventory_products (id, sku, name, created_by)
      VALUES ('${productId}', '${sku}', 'Listing API Product', '${userId}')
      ON CONFLICT (id) DO NOTHING;
    `);
  } catch (err) {
    console.warn("PostgreSQL not accessible, skipping integration tests:", err);
  }
});

afterAll(async () => {
  if (isDbConnected) {
    try {
      await cleanup();
    } catch (err) {
      console.warn("Cleanup warning:", err);
    }
  }
});

describe("inventory listings API permissions", () => {
  const base = [PERMISSIONS.INVENTORY_ADJUST, PERMISSIONS.EBAY_ACCOUNT_VIEW, PERMISSIONS.RMA_VIEW_ALL_ACCOUNTS];

  it("rejects a listing price without the price permission", async () => {
    if (!isDbConnected) return;
    const response = await POST(
      request("POST", base, { ebayAccountId: accountId, listedPriceCents: 1299 }),
      params
    );
    expect(response.status).toBe(403);
  });

  it("saves a listing price when the price permission is granted", async () => {
    if (!isDbConnected) return;
    const response = await POST(
      request("POST", [...base, PERMISSIONS.INVENTORY_PRICE_MANAGE], {
        ebayAccountId: accountId,
        ebayItemId: "112233445566",
        listedPriceCents: 1299,
      }),
      params
    );
    expect(response.status, await response.clone().text()).toBe(201);
    const json = await response.json();
    expect(json.data.listedPriceCents).toBe(1299);

    const [row] = await pool.query(
      `SELECT listed_price_cents FROM inventory_listings WHERE inventory_product_id = '${productId}' AND ebay_account_id = '${accountId}';`
    ).then((result) => result.rows);
    expect(row.listed_price_cents).toBe(1299);
  });

  it("keeps the stored price when a caller without price permission omits it", async () => {
    if (!isDbConnected) return;
    const response = await POST(
      request("POST", base, { ebayAccountId: accountId, ebayItemId: "665544332211" }),
      params
    );
    expect(response.status, await response.clone().text()).toBe(201);

    const [row] = await pool.query(
      `SELECT listed_price_cents FROM inventory_listings WHERE inventory_product_id = '${productId}' AND ebay_account_id = '${accountId}';`
    ).then((result) => result.rows);
    expect(row.listed_price_cents).toBe(1299);
  });

  it("rejects an explicit price change when price permission is absent", async () => {
    if (!isDbConnected) return;
    const response = await POST(
      request("POST", base, { ebayAccountId: accountId, listedPriceCents: null }),
      params
    );
    expect(response.status, await response.clone().text()).toBe(403);
  });

  it("returns no listings to a caller without eBay account visibility", async () => {
    if (!isDbConnected) return;
    const response = await GET(request("GET", [PERMISSIONS.INVENTORY_VIEW]), params);
    expect(response.status).toBe(200);
    const json = await response.json();
    expect(json.data).toEqual([]);
  });
});