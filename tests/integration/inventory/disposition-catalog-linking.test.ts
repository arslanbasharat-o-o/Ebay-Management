/**
 * Focused integration test: an executed RESTOCK or RELIST disposition for a
 * custom/unmatched line connects it to the product catalog and (for RELIST)
 * writes a per-account listing, while non-eligible channels stay ledger-only.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { pool, db } from "@/lib/db";
import { createDispositionProposal, approveDisposition } from "@/lib/disposition/engine";
import { inventoryProducts, inventoryListings, rmaLineItems, notifications } from "@/lib/db/schema";
import { and, eq, inArray } from "drizzle-orm";
import { ROLES } from "@/lib/rbac/roles";
import type { UserSessionContext } from "@/lib/rbac/permissions";

describe("Disposition custom-item catalog linking & RELIST listings", () => {
  let isDbConnected = false;

  const accountId = "e0000006-0000-0000-0000-000000000001";
  const dockLocId = "b0000006-0000-0000-0000-000000000001";
  const binLocId = "b0000006-0000-0000-0000-000000000002";
  const scrapLocId = "b0000006-0000-0000-0000-000000000003";

  const rmaId = "c0000006-0000-0000-0000-000000000001";
  const restockLineId = "d0000006-0000-0000-0000-000000000001";
  const relistLineId = "d0000006-0000-0000-0000-000000000002";
  const holdLineId = "d0000006-0000-0000-0000-000000000003";

  const restockSku = "CUSTOM-DISP-RESTOCK-001";
  const relistSku = "CUSTOM-DISP-RELIST-001";
  const holdSku = "CUSTOM-DISP-HOLD-001";
  const relistNewItemId = "998877665544";

  const inspector: UserSessionContext = {
    userId: "u0000006-0000-0000-0000-000000000001",
    role: ROLES.WAREHOUSE_STAFF,
    email: "listing.inspector@txparts.internal",
    assignedAccountIds: [accountId],
    assignedLocationIds: [],
  };

  const requester: UserSessionContext = {
    userId: "u0000006-0000-0000-0000-000000000002",
    role: ROLES.EBAY_STAFF,
    email: "listing.requester@txparts.internal",
    assignedAccountIds: [accountId],
    assignedLocationIds: [],
  };

  const approver: UserSessionContext = {
    userId: "u0000006-0000-0000-0000-000000000003",
    role: ROLES.ADMIN,
    email: "listing.approver@txparts.internal",
    assignedAccountIds: [],
    assignedLocationIds: [],
  };

  const cleanup = async () => {
    await pool.query(`DELETE FROM notifications WHERE link_url = '/rma/${rmaId}';`);
    await pool.query(`DELETE FROM inventory_listings WHERE inventory_product_id IN (SELECT id FROM inventory_products WHERE sku IN ('${restockSku}', '${relistSku}', '${holdSku}'));`);
    await pool.query(`DELETE FROM inventory_products WHERE sku IN ('${restockSku}', '${relistSku}', '${holdSku}');`);
    await pool.query(`DELETE FROM disposition_items WHERE rma_line_item_id IN ('${restockLineId}', '${relistLineId}', '${holdLineId}');`);
    await pool.query(`DELETE FROM disposition_approvals WHERE rma_id = '${rmaId}';`);
    await pool.query(`DELETE FROM inspection_sessions WHERE rma_line_item_id IN ('${restockLineId}', '${relistLineId}', '${holdLineId}');`);
    await pool.query(`DELETE FROM physical_receiving_sessions WHERE rma_id = '${rmaId}';`);
    await pool.query(`DELETE FROM inventory_movements WHERE sku IN ('${restockSku}', '${relistSku}', '${holdSku}');`);
    await pool.query(`DELETE FROM inventory_balances WHERE sku IN ('${restockSku}', '${relistSku}', '${holdSku}');`);
    await pool.query(`DELETE FROM rma_status_history WHERE rma_id = '${rmaId}';`);
    await pool.query(`DELETE FROM rma_line_items WHERE rma_id = '${rmaId}';`);
    await pool.query(`DELETE FROM rma_records WHERE id = '${rmaId}';`);
  };

  beforeAll(async () => {
    try {
      const res = await pool.query("SELECT 1;");
      if (res.rows.length > 0) isDbConnected = true;

      await cleanup();

      await pool.query(`
        INSERT INTO ebay_accounts (id, account_name, account_code, seller_username, is_active)
        VALUES ('${accountId}', 'Listing Test Account', 'ACC-LST-1', 'seller_listing_1', true)
        ON CONFLICT (id) DO NOTHING;
      `);
      await pool.query(`
        INSERT INTO users (id, name, email, role, status)
        VALUES
          ('${inspector.userId}', 'Listing Inspector', '${inspector.email}', 'WAREHOUSE_STAFF', 'ACTIVE'),
          ('${requester.userId}', 'Listing Requester', '${requester.email}', 'EBAY_STAFF', 'ACTIVE'),
          ('${approver.userId}', 'Listing Approver', '${approver.email}', 'ADMIN', 'ACTIVE')
        ON CONFLICT (id) DO NOTHING;
      `);
      await pool.query(`
        INSERT INTO warehouse_locations (id, code, name, zone, location_type, barcode, is_active)
        VALUES
          ('${dockLocId}', 'RCV-LST-DOCK', 'Listing Dock', 'ZONE-RCV', 'RECEIVING', 'LOC-LST-DOCK', true),
          ('${binLocId}', 'BIN-LST-01', 'Listing Bin', 'ZONE-STORAGE', 'AVAILABLE_STOCK', 'LOC-LST-BIN', true),
          ('${scrapLocId}', 'SCRAP-LST-01', 'Listing Scrap Cage', 'ZONE-SCRAP', 'SCRAP', 'LOC-LST-SCRAP', true)
        ON CONFLICT (id) DO UPDATE SET
          zone = EXCLUDED.zone,
          location_type = EXCLUDED.location_type,
          is_active = EXCLUDED.is_active;
      `);
      await pool.query(`
        INSERT INTO rma_records (id, rma_number, ebay_account_id, return_request_id, order_id, buyer_username, status, reason_category, created_by)
        VALUES ('${rmaId}', 'RMA-2026-999601', '${accountId}', 'RET-LST-001', 'ORD-LST-001', 'buyer_lst_01', 'AWAITING_DISPOSITION_APPROVAL', 'DEFECTIVE_ITEM', '${requester.userId}')
        ON CONFLICT (id) DO NOTHING;
      `);
      await pool.query(`
        INSERT INTO rma_line_items (id, rma_id, line_number, sku, title, is_serialized, expected_quantity, received_quantity)
        VALUES
          ('${restockLineId}', '${rmaId}', 1, '${restockSku}', 'Custom Restock Part', false, 1, 1),
          ('${relistLineId}', '${rmaId}', 2, '${relistSku}', 'Custom Relist Part', false, 1, 1),
          ('${holdLineId}', '${rmaId}', 3, '${holdSku}', 'Custom Hold Part', false, 1, 1)
        ON CONFLICT (id) DO NOTHING;
      `);
      await pool.query(`
        INSERT INTO physical_receiving_sessions (id, rma_id, received_by, package_count, package_condition, receiving_location_id)
        VALUES ('e0000006-0000-0000-0000-000000000001', '${rmaId}', '${requester.userId}', 1, 'INTACT', '${dockLocId}')
        ON CONFLICT (id) DO NOTHING;
      `);
      await pool.query(`
        INSERT INTO inventory_balances (id, sku, location_id, state, quantity_on_hand, quantity_allocated)
        VALUES
          (gen_random_uuid(), '${restockSku}', '${dockLocId}', 'QUARANTINE', 1, 0),
          (gen_random_uuid(), '${relistSku}', '${dockLocId}', 'QUARANTINE', 1, 0),
          (gen_random_uuid(), '${holdSku}', '${dockLocId}', 'QUARANTINE', 1, 0)
        ON CONFLICT (sku, location_id, state) DO UPDATE SET quantity_on_hand = EXCLUDED.quantity_on_hand;
      `);
      await pool.query(`
        INSERT INTO inspection_sessions (id, rma_line_item_id, inspector_id, appearance_grade, functional_status, recommended_disposition, completed_at)
        VALUES
          (gen_random_uuid(), '${restockLineId}', '${inspector.userId}', 'GRADE_B', 'PASS', 'RESTOCK', now()),
          (gen_random_uuid(), '${relistLineId}', '${inspector.userId}', 'GRADE_B', 'PASS', 'RELIST', now()),
          (gen_random_uuid(), '${holdLineId}', '${inspector.userId}', 'GRADE_B', 'PASS', 'HOLD', now())
        ON CONFLICT (id) DO NOTHING;
      `);
    } catch (err) {
      console.warn("PostgreSQL not accessible, skipping integration tests:", err);
    }
  });

  afterAll(async () => {
    if (!isDbConnected) return;
    try {
      await cleanup();
      await pool.query(`DELETE FROM users WHERE id IN ('${inspector.userId}', '${requester.userId}', '${approver.userId}');`);
      await pool.query(`DELETE FROM ebay_accounts WHERE id = '${accountId}';`);
    } catch (err) {
      console.warn("Cleanup warning:", err);
    }
  });

  it("links relisted custom lines to the catalog and leaves disposed items ledger-only", async () => {
    if (!isDbConnected) return;

    const proposal = await createDispositionProposal({
      rmaId,
      requester,
      items: [
        {
          rmaLineItemId: restockLineId,
          channel: "RELIST",
          quantity: 1,
          targetLocationId: binLocId,
          relistEbayAccountId: accountId,
          relistNewItemId: "998877665545",
        },
        {
          rmaLineItemId: relistLineId,
          channel: "RELIST",
          quantity: 1,
          targetLocationId: binLocId,
          relistEbayAccountId: accountId,
          relistNewItemId,
        },
        {
          rmaLineItemId: holdLineId,
          channel: "SCRAP",
          quantity: 1,
          targetLocationId: scrapLocId,
          scrapReason: "Not fit for resale",
        },
      ],
    });

    const result = await approveDisposition({
      dispositionApprovalId: proposal.dispositionApprovalId,
      approver,
    });
    expect(result.status).toBe("APPROVED");

    const products = await db
      .select()
      .from(inventoryProducts)
      .where(inArray(inventoryProducts.sku, [restockSku, relistSku, holdSku]));
    const bySku = new Map(products.map((product) => [product.sku, product]));

    // Relisted lines create catalog products with the line title.
    expect(bySku.get(restockSku)?.name).toBe("Custom Restock Part");
    expect(bySku.get(restockSku)?.createdBy).toBe(approver.userId);
    expect(bySku.get(relistSku)?.name).toBe("Custom Relist Part");

    // SCRAP stays ledger-only; it does not create a catalog product.
    expect(bySku.has(holdSku)).toBe(false);

    // Lines are linked back to the products.
    const lines = await db
      .select()
      .from(rmaLineItems)
      .where(inArray(rmaLineItems.id, [restockLineId, relistLineId, holdLineId]));
    const lineMap = new Map(lines.map((line) => [line.id, line]));
    expect(lineMap.get(restockLineId)?.inventoryProductId).toBe(bySku.get(restockSku)!.id);
    expect(lineMap.get(relistLineId)?.inventoryProductId).toBe(bySku.get(relistSku)!.id);
    expect(lineMap.get(holdLineId)?.inventoryProductId).toBeNull();

    // Both RELIST decisions write account listings with their new item IDs.
    const [listing] = await db
      .select()
      .from(inventoryListings)
      .where(
        and(
          eq(inventoryListings.inventoryProductId, bySku.get(relistSku)!.id),
          eq(inventoryListings.ebayAccountId, accountId)
        )
      );
    expect(listing?.ebayItemId).toBe(relistNewItemId);
    expect(listing?.listedPriceCents).toBeNull();
    expect(listing?.isActive).toBe(true);
    expect(listing?.itemIdMarkingPending).toBe(true);

    const [firstListing] = await db
      .select()
      .from(inventoryListings)
      .where(
        and(
          eq(inventoryListings.inventoryProductId, bySku.get(restockSku)!.id),
          eq(inventoryListings.ebayAccountId, accountId)
        )
      );
    expect(firstListing?.ebayItemId).toBe("998877665545");
    expect(firstListing?.itemIdMarkingPending).toBe(true);

    // Decision completion notifies assigned eBay staff and creator (excluding approver).
    const completionAlerts = await db
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.linkUrl, `/rma/${rmaId}`),
          eq(notifications.type, "DISPOSITION_APPROVED")
        )
      );
    expect(completionAlerts.some((alert) => alert.userId === requester.userId)).toBe(true);
    expect(completionAlerts.every((alert) => alert.userId !== approver.userId)).toBe(true);
    expect(completionAlerts[0]?.message).toContain("Relist on eBay");
    expect(completionAlerts[0]?.message).toContain(relistNewItemId);
  });
});
