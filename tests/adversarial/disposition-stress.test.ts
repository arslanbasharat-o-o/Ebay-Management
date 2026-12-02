/**
 * Adversarial tests for split disposition.
 *
 * Covers quantity conservation, separation-of-duties bypass attempts, scrap
 * authorization, relist stock isolation, concurrent double approval, and
 * invalid input.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { pool, db } from "@/lib/db";
import {
  createDispositionProposal as proposeDisposition,
  approveDisposition,
  ConservationOfQuantityViolationError,
  NoReceivedStockError,
  InvalidDispositionQuantityError,
  InvalidDispositionChannelError,
  MissingChannelMetadataError,
  DispositionAlreadyProcessedError,
  InvalidRmaStateForDispositionError,
  SerializedDispositionMismatchError,
  DispositionError,
} from "@/lib/disposition/engine";
import {
  getSellableAvailableStock,
  getReservedForListingStock,
  releaseRelistReservation,
} from "@/lib/inventory/relist-lock";
import {
  assertScrapApprovalAuthorized,
} from "@/lib/rbac/sod";
import { ForbiddenError, resolvePermissions, type UserSessionContext } from "@/lib/rbac/permissions";
import { SoDViolationError } from "@/lib/rbac/sod";
import { PERMISSIONS, ROLES } from "@/lib/rbac/roles";
import {
  rmaLineItems,
  dispositionApprovals,
  dispositionItems,
  inventoryMovements,
} from "@/lib/db/schema";
import { eq, and } from "drizzle-orm";

describe("Adversarial Challenger M4-2: Disposition Services & Invariant Stress Tests", () => {
  let isDbConnected = false;

  // Dedicated Test Fixture IDs
  const advAccountId = "e000000a-0000-0000-0000-000000000001";
  const dockLocId = "b000000a-0000-0000-0000-000000000001";      // RCV-DOCK-ADV
  const binLocId = "b000000a-0000-0000-0000-000000000002";       // BIN-ADV-01
  const vendorStagingId = "b000000a-0000-0000-0000-000000000003"; // VND-STAGING-ADV
  const repairBenchId = "b000000a-0000-0000-0000-000000000004";   // RPR-BENCH-ADV
  const scrapCageId = "b000000a-0000-0000-0000-000000000005";     // SCRAP-CAGE-ADV
  const holdBayId = "b000000a-0000-0000-0000-000000000006";       // HOLD-BAY-ADV
  const advVendorId = "f000000a-0000-0000-0000-000000000001";

  const createDispositionProposal = (params: Parameters<typeof proposeDisposition>[0]) =>
    proposeDisposition({
      ...params,
      items: params.items.map((item) => item.channel === "RELIST"
        ? {
            ...item,
            relistEbayAccountId: item.relistEbayAccountId ?? advAccountId,
            relistNewItemId: item.relistNewItemId ?? `TEST-${item.rmaLineItemId}`,
          }
        : item),
    });

  // Personas
  const inspectorUser1: UserSessionContext = {
    userId: "u000000a-0000-0000-0000-000000000001",
    role: ROLES.WAREHOUSE_STAFF,
    email: "inspector.adv1@txparts.internal",
    assignedAccountIds: [advAccountId],
    assignedLocationIds: [dockLocId],
  };

  const inspectorUser2: UserSessionContext = {
    userId: "u000000a-0000-0000-0000-000000000002",
    role: ROLES.WAREHOUSE_STAFF,
    email: "inspector.adv2@txparts.internal",
    assignedAccountIds: [advAccountId],
    assignedLocationIds: [dockLocId],
  };

  // Use an approver-capable role with the inspector's identity so these tests
  // reach the separation-of-duties guard instead of failing permission checks.
  const eBayInspectorUser1: UserSessionContext = {
    ...inspectorUser1,
    role: ROLES.EBAY_STAFF,
  };
  const eBayInspectorUser2: UserSessionContext = {
    ...inspectorUser2,
    role: ROLES.EBAY_STAFF,
  };

  const opsManagerUser: UserSessionContext = {
    userId: "u000000a-0000-0000-0000-000000000003",
    role: ROLES.EBAY_STAFF,
    email: "ops.mgr.adv@txparts.internal",
    assignedAccountIds: [advAccountId],
    assignedLocationIds: [],
  };

  const superAdminUser: UserSessionContext = {
    userId: "u000000a-0000-0000-0000-000000000004",
    role: ROLES.ADMIN,
    email: "super.admin.adv@txparts.internal",
    assignedAccountIds: [],
    assignedLocationIds: [],
  };

  const receivingOpUser: UserSessionContext = {
    userId: "u000000a-0000-0000-0000-000000000005",
    role: ROLES.WAREHOUSE_STAFF,
    email: "rcv.op.adv@txparts.internal",
    assignedAccountIds: [advAccountId],
    assignedLocationIds: [dockLocId],
  };

  const shippingOpUser: UserSessionContext = {
    userId: "u000000a-0000-0000-0000-000000000006",
    role: ROLES.WAREHOUSE_STAFF,
    email: "ship.op.adv@txparts.internal",
    assignedAccountIds: [advAccountId],
    assignedLocationIds: [],
  };

  const inventoryCtrlUser: UserSessionContext = {
    userId: "u000000a-0000-0000-0000-000000000007",
    role: ROLES.MANAGER,
    email: "inv.ctrl.adv@txparts.internal",
    assignedAccountIds: [advAccountId],
    assignedLocationIds: [],
    permissions: resolvePermissions(ROLES.MANAGER, [
      { permission: PERMISSIONS.CAN_APPROVE_SCRAP, effect: "REVOKE" },
    ]),
  };

  const ebayOpUser: UserSessionContext = {
    userId: "u000000a-0000-0000-0000-000000000008",
    role: ROLES.EBAY_STAFF,
    email: "ebay.op.adv@txparts.internal",
    assignedAccountIds: [advAccountId],
    assignedLocationIds: [],
  };

  const viewerUser: UserSessionContext = {
    userId: "u000000a-0000-0000-0000-000000000009",
    role: ROLES.VIEW_ONLY,
    email: "viewer.adv@txparts.internal",
    assignedAccountIds: [advAccountId],
    assignedLocationIds: [],
  };

  // Test RMAs
  const rmaRcv5Id = "c000000a-0000-0000-0000-000000000001"; // 5 units received
  const lineRcv5Id = "d000000a-0000-0000-0000-000000000001";
  const skuRcv5 = "ADV-BATTERY-5";

  const rmaRcv1Id = "c000000a-0000-0000-0000-000000000002"; // 1 unit received
  const lineRcv1Id = "d000000a-0000-0000-0000-000000000002";
  const skuRcv1 = "ADV-SCREEN-1";

  const rmaMultiLineId = "c000000a-0000-0000-0000-000000000003"; // Multi-line & multi-inspector
  const lineMulti1Id = "d000000a-0000-0000-0000-000000000003"; // 5 received, inspected by inspectorUser1
  const lineMulti2Id = "d000000a-0000-0000-0000-000000000004"; // 3 received, inspected by inspectorUser2
  const skuMulti1 = "ADV-MULTI-SKU1";
  const skuMulti2 = "ADV-MULTI-SKU2";

  const rmaSerializedId = "c000000a-0000-0000-0000-000000000004"; // Serialized items
  const lineSerializedId = "d000000a-0000-0000-0000-000000000005";
  const serUnit1Id = "a000000a-0000-0000-0000-000000000001";
  const serUnit2Id = "a000000a-0000-0000-0000-000000000002";
  const skuSerialized = "ADV-IP15-SERIAL";

  const rmaUnreceivedId = "c000000a-0000-0000-0000-000000000005"; // 0 received
  const lineUnreceivedId = "d000000a-0000-0000-0000-000000000006";
  const skuUnreceived = "ADV-UNRECEIVED-SKU";

  const rmaRelistStressId = "c000000a-0000-0000-0000-000000000006"; // Relist locking stress
  const lineRelistStressId = "d000000a-0000-0000-0000-000000000007";
  const skuRelistStress = "ADV-RELIST-SKU";

  const rmaDraftId = "c000000a-0000-0000-0000-000000000007"; // RMA in DRAFT state
  const lineDraftId = "d000000a-0000-0000-0000-000000000008";

  const allTestRmaIds = [
    rmaRcv5Id,
    rmaRcv1Id,
    rmaMultiLineId,
    rmaSerializedId,
    rmaUnreceivedId,
    rmaRelistStressId,
    rmaDraftId,
  ];
  const allTestLineIds = [
    lineRcv5Id,
    lineRcv1Id,
    lineMulti1Id,
    lineMulti2Id,
    lineSerializedId,
    lineUnreceivedId,
    lineRelistStressId,
    lineDraftId,
  ];
  const allTestSkus = [
    skuRcv5,
    skuRcv1,
    skuMulti1,
    skuMulti2,
    skuSerialized,
    skuUnreceived,
    skuRelistStress,
  ];

  beforeAll(async () => {
    try {
      const res = await pool.query("SELECT 1;");
      if (res.rows.length > 0) isDbConnected = true;

      // Clean old test artifacts
      await pool.query(`DELETE FROM disposition_items WHERE rma_line_item_id = ANY($1::uuid[]);`, [allTestLineIds]);
      await pool.query(`DELETE FROM disposition_approvals WHERE rma_id = ANY($1::uuid[]);`, [allTestRmaIds]);
      await pool.query(`DELETE FROM inspection_sessions WHERE rma_line_item_id = ANY($1::uuid[]);`, [allTestLineIds]);
      await pool.query(`DELETE FROM physical_receiving_items WHERE rma_line_item_id = ANY($1::uuid[]);`, [allTestLineIds]);
      await pool.query(`DELETE FROM physical_receiving_sessions WHERE rma_id = ANY($1::uuid[]);`, [allTestRmaIds]);
      await pool.query(`DELETE FROM inventory_movement_serialized_items WHERE serialized_unit_id IN ('${serUnit1Id}', '${serUnit2Id}');`);
      await pool.query(`DELETE FROM serialized_units WHERE id IN ('${serUnit1Id}', '${serUnit2Id}');`);
      await pool.query(`DELETE FROM inventory_movements WHERE sku = ANY($1::text[]);`, [allTestSkus]);
      await pool.query(`DELETE FROM inventory_balances WHERE sku = ANY($1::text[]);`, [allTestSkus]);
      await pool.query(`DELETE FROM rma_status_history WHERE rma_id = ANY($1::uuid[]);`, [allTestRmaIds]);
      await pool.query(`DELETE FROM rma_line_items WHERE rma_id = ANY($1::uuid[]);`, [allTestRmaIds]);
      await pool.query(`DELETE FROM rma_records WHERE id = ANY($1::uuid[]);`, [allTestRmaIds]);

      // Seed Account
      await pool.query(`
        INSERT INTO ebay_accounts (id, account_name, account_code, seller_username, is_active)
        VALUES ('${advAccountId}', 'ADV-TEST-ACCOUNT', 'ADV-ACC-01', 'adv_seller', true)
        ON CONFLICT DO NOTHING;
      `);

      // Seed Locations
      await pool.query(`
        INSERT INTO warehouse_locations (id, code, name, zone, location_type, barcode, is_active)
        VALUES 
          ('${dockLocId}', 'RCV-DOCK-ADV', 'Adv Receiving Dock', 'ZONE-RCV', 'RECEIVING', 'LOC-RCV-ADV', true),
          ('${binLocId}', 'BIN-ADV-01', 'Adv Storage Bin 01', 'ZONE-STORAGE', 'AVAILABLE_STOCK', 'LOC-BIN-ADV', true),
          ('${vendorStagingId}', 'VND-STAGING-ADV', 'Adv Vendor Staging', 'ZONE-VND-RTM', 'VENDOR_RETURNS', 'LOC-VND-ADV', true),
          ('${repairBenchId}', 'RPR-BENCH-ADV', 'Adv Rework Bench', 'ZONE-REPAIR', 'REPAIR', 'LOC-RPR-ADV', true),
          ('${scrapCageId}', 'SCRAP-CAGE-ADV', 'Adv Scrap Cage', 'ZONE-SCRAP', 'SCRAP', 'LOC-SCRAP-ADV', true),
          ('${holdBayId}', 'HOLD-BAY-ADV', 'Adv Hold Bay', 'ZONE-RCV', 'RECEIVING', 'LOC-HOLD-ADV', true)
        ON CONFLICT (id) DO NOTHING;
      `);

      // Seed Vendor
      await pool.query(`
        INSERT INTO external_vendors (id, vendor_name, vendor_code, contact_person, contact_email, contact_phone, address, is_active)
        VALUES ('${advVendorId}', 'Adv Supplier Corp', 'VND-ADV-001', 'John Vendor', 'vendor@adv.com', '555-0100', '123 Supplier Lane', true)
        ON CONFLICT (id) DO NOTHING;
      `);

      // Seed Users
      const testUsers = [
        inspectorUser1,
        inspectorUser2,
        opsManagerUser,
        superAdminUser,
        receivingOpUser,
        shippingOpUser,
        inventoryCtrlUser,
        ebayOpUser,
        viewerUser,
      ];
      for (const u of testUsers) {
        await pool.query(`
          INSERT INTO users (id, name, email, role, status)
          VALUES ('${u.userId}', '${u.email}', '${u.email}', '${u.role}', 'ACTIVE')
          ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role;
        `);
      }

      // Seed RMA 1: 5 units received
      await pool.query(`
        INSERT INTO rma_records (id, rma_number, ebay_account_id, return_request_id, order_id, buyer_username, status, reason_category, created_by)
        VALUES ('${rmaRcv5Id}', 'RMA-2026-900001', '${advAccountId}', 'RET-ADV-001', 'ORD-ADV-001', 'buyer_adv_1', 'AWAITING_DISPOSITION_APPROVAL', 'DEFECTIVE_ITEM', '${opsManagerUser.userId}');
      `);
      await pool.query(`
        INSERT INTO rma_line_items (id, rma_id, line_number, sku, title, is_serialized, expected_quantity, received_quantity)
        VALUES ('${lineRcv5Id}', '${rmaRcv5Id}', 1, '${skuRcv5}', 'Adv Battery Pack', false, 5, 5);
      `);
      await pool.query(`
        INSERT INTO physical_receiving_sessions (id, rma_id, received_by, package_count, package_condition, receiving_location_id)
        VALUES (gen_random_uuid(), '${rmaRcv5Id}', '${receivingOpUser.userId}', 1, 'INTACT', '${dockLocId}');
      `);
      await pool.query(`
        INSERT INTO inspection_sessions (id, rma_line_item_id, inspector_id, appearance_grade, functional_status, recommended_disposition, completed_at)
        VALUES (gen_random_uuid(), '${lineRcv5Id}', '${inspectorUser1.userId}', 'GRADE_B', 'PASS', 'RESTOCK', now());
      `);
      await pool.query(`
        INSERT INTO inventory_balances (id, sku, location_id, state, quantity_on_hand, quantity_allocated)
        VALUES (gen_random_uuid(), '${skuRcv5}', '${dockLocId}', 'QUARANTINE', 10, 0)
        ON CONFLICT (sku, location_id, state) DO UPDATE SET quantity_on_hand = EXCLUDED.quantity_on_hand;
      `);

      // Seed RMA 2: 1 unit received
      await pool.query(`
        INSERT INTO rma_records (id, rma_number, ebay_account_id, return_request_id, order_id, buyer_username, status, reason_category, created_by)
        VALUES ('${rmaRcv1Id}', 'RMA-2026-900002', '${advAccountId}', 'RET-ADV-002', 'ORD-ADV-002', 'buyer_adv_2', 'AWAITING_DISPOSITION_APPROVAL', 'DEFECTIVE_ITEM', '${opsManagerUser.userId}');
      `);
      await pool.query(`
        INSERT INTO rma_line_items (id, rma_id, line_number, sku, title, is_serialized, expected_quantity, received_quantity)
        VALUES ('${lineRcv1Id}', '${rmaRcv1Id}', 1, '${skuRcv1}', 'Adv Screen Assembly', false, 1, 1);
      `);
      await pool.query(`
        INSERT INTO physical_receiving_sessions (id, rma_id, received_by, package_count, package_condition, receiving_location_id)
        VALUES (gen_random_uuid(), '${rmaRcv1Id}', '${receivingOpUser.userId}', 1, 'INTACT', '${dockLocId}');
      `);
      await pool.query(`
        INSERT INTO inspection_sessions (id, rma_line_item_id, inspector_id, appearance_grade, functional_status, recommended_disposition, completed_at)
        VALUES (gen_random_uuid(), '${lineRcv1Id}', '${inspectorUser1.userId}', 'GRADE_A', 'PASS', 'RESTOCK', now());
      `);
      await pool.query(`
        INSERT INTO inventory_balances (id, sku, location_id, state, quantity_on_hand, quantity_allocated)
        VALUES (gen_random_uuid(), '${skuRcv1}', '${dockLocId}', 'QUARANTINE', 5, 0)
        ON CONFLICT (sku, location_id, state) DO UPDATE SET quantity_on_hand = EXCLUDED.quantity_on_hand;
      `);

      // Seed RMA 3: Multi-Line & Multi-Inspector
      await pool.query(`
        INSERT INTO rma_records (id, rma_number, ebay_account_id, return_request_id, order_id, buyer_username, status, reason_category, created_by)
        VALUES ('${rmaMultiLineId}', 'RMA-2026-900003', '${advAccountId}', 'RET-ADV-003', 'ORD-ADV-003', 'buyer_adv_3', 'AWAITING_DISPOSITION_APPROVAL', 'DEFECTIVE_ITEM', '${opsManagerUser.userId}');
      `);
      await pool.query(`
        INSERT INTO rma_line_items (id, rma_id, line_number, sku, title, is_serialized, expected_quantity, received_quantity)
        VALUES 
          ('${lineMulti1Id}', '${rmaMultiLineId}', 1, '${skuMulti1}', 'Multi Part 1', false, 5, 5),
          ('${lineMulti2Id}', '${rmaMultiLineId}', 2, '${skuMulti2}', 'Multi Part 2', false, 3, 3);
      `);
      await pool.query(`
        INSERT INTO physical_receiving_sessions (id, rma_id, received_by, package_count, package_condition, receiving_location_id)
        VALUES (gen_random_uuid(), '${rmaMultiLineId}', '${receivingOpUser.userId}', 1, 'INTACT', '${dockLocId}');
      `);
      await pool.query(`
        INSERT INTO inspection_sessions (id, rma_line_item_id, inspector_id, appearance_grade, functional_status, recommended_disposition, completed_at)
        VALUES 
          (gen_random_uuid(), '${lineMulti1Id}', '${inspectorUser1.userId}', 'GRADE_B', 'PASS', 'RESTOCK', now()),
          (gen_random_uuid(), '${lineMulti2Id}', '${inspectorUser2.userId}', 'GRADE_C', 'PARTIAL_FAIL', 'REPAIR', now());
      `);
      await pool.query(`
        INSERT INTO inventory_balances (id, sku, location_id, state, quantity_on_hand, quantity_allocated)
        VALUES 
          (gen_random_uuid(), '${skuMulti1}', '${dockLocId}', 'QUARANTINE', 10, 0),
          (gen_random_uuid(), '${skuMulti2}', '${dockLocId}', 'QUARANTINE', 10, 0)
        ON CONFLICT (sku, location_id, state) DO UPDATE SET quantity_on_hand = EXCLUDED.quantity_on_hand;
      `);

      // Seed RMA 4: Serialized Items
      await pool.query(`
        INSERT INTO rma_records (id, rma_number, ebay_account_id, return_request_id, order_id, buyer_username, status, reason_category, created_by)
        VALUES ('${rmaSerializedId}', 'RMA-2026-900004', '${advAccountId}', 'RET-ADV-004', 'ORD-ADV-004', 'buyer_adv_4', 'AWAITING_DISPOSITION_APPROVAL', 'DEFECTIVE_ITEM', '${opsManagerUser.userId}');
      `);
      await pool.query(`
        INSERT INTO rma_line_items (id, rma_id, line_number, sku, title, is_serialized, expected_quantity, received_quantity)
        VALUES ('${lineSerializedId}', '${rmaSerializedId}', 1, '${skuSerialized}', 'Adv Serialized Phone', true, 2, 2);
      `);
      await pool.query(`
        INSERT INTO physical_receiving_sessions (id, rma_id, received_by, package_count, package_condition, receiving_location_id)
        VALUES (gen_random_uuid(), '${rmaSerializedId}', '${receivingOpUser.userId}', 1, 'INTACT', '${dockLocId}');
      `);
      await pool.query(`
        INSERT INTO serialized_units (id, rma_line_item_id, sku, serial_number, current_location_id, current_state, condition_grade, functional_status)
        VALUES 
          ('${serUnit1Id}', '${lineSerializedId}', '${skuSerialized}', 'SN-ADV-001', '${dockLocId}', 'QUARANTINE', 'GRADE_A', 'PASS'),
          ('${serUnit2Id}', '${lineSerializedId}', '${skuSerialized}', 'SN-ADV-002', '${dockLocId}', 'QUARANTINE', 'GRADE_B', 'PASS');
      `);
      await pool.query(`
        INSERT INTO inspection_sessions (id, rma_line_item_id, inspector_id, appearance_grade, functional_status, recommended_disposition, completed_at)
        VALUES (gen_random_uuid(), '${lineSerializedId}', '${inspectorUser1.userId}', 'GRADE_A', 'PASS', 'RESTOCK', now());
      `);
      await pool.query(`
        INSERT INTO inventory_balances (id, sku, location_id, state, quantity_on_hand, quantity_allocated)
        VALUES (gen_random_uuid(), '${skuSerialized}', '${dockLocId}', 'QUARANTINE', 2, 0)
        ON CONFLICT (sku, location_id, state) DO UPDATE SET quantity_on_hand = EXCLUDED.quantity_on_hand;
      `);

      // Seed RMA 5: Unreceived Line Item (receivedQuantity = 0)
      await pool.query(`
        INSERT INTO rma_records (id, rma_number, ebay_account_id, return_request_id, order_id, buyer_username, status, reason_category, created_by)
        VALUES ('${rmaUnreceivedId}', 'RMA-2026-900005', '${advAccountId}', 'RET-ADV-005', 'ORD-ADV-005', 'buyer_adv_5', 'RECEIVED', 'DEFECTIVE_ITEM', '${opsManagerUser.userId}');
      `);
      await pool.query(`
        INSERT INTO rma_line_items (id, rma_id, line_number, sku, title, is_serialized, expected_quantity, received_quantity)
        VALUES ('${lineUnreceivedId}', '${rmaUnreceivedId}', 1, '${skuUnreceived}', 'Adv Unreceived Item', false, 5, 0);
      `);

      // Seed RMA 6: Relist Locking Stress (10 units received)
      await pool.query(`
        INSERT INTO rma_records (id, rma_number, ebay_account_id, return_request_id, order_id, buyer_username, status, reason_category, created_by)
        VALUES ('${rmaRelistStressId}', 'RMA-2026-900006', '${advAccountId}', 'RET-ADV-006', 'ORD-ADV-006', 'buyer_adv_6', 'AWAITING_DISPOSITION_APPROVAL', 'DEFECTIVE_ITEM', '${opsManagerUser.userId}');
      `);
      await pool.query(`
        INSERT INTO rma_line_items (id, rma_id, line_number, sku, title, is_serialized, expected_quantity, received_quantity)
        VALUES ('${lineRelistStressId}', '${rmaRelistStressId}', 1, '${skuRelistStress}', 'Adv Relist Stock SKU', false, 10, 10);
      `);
      await pool.query(`
        INSERT INTO physical_receiving_sessions (id, rma_id, received_by, package_count, package_condition, receiving_location_id)
        VALUES (gen_random_uuid(), '${rmaRelistStressId}', '${receivingOpUser.userId}', 1, 'INTACT', '${dockLocId}');
      `);
      await pool.query(`
        INSERT INTO inspection_sessions (id, rma_line_item_id, inspector_id, appearance_grade, functional_status, recommended_disposition, completed_at)
        VALUES (gen_random_uuid(), '${lineRelistStressId}', '${inspectorUser1.userId}', 'GRADE_A', 'PASS', 'RELIST', now());
      `);
      await pool.query(`
        INSERT INTO inventory_balances (id, sku, location_id, state, quantity_on_hand, quantity_allocated)
        VALUES (gen_random_uuid(), '${skuRelistStress}', '${dockLocId}', 'QUARANTINE', 10, 0)
        ON CONFLICT (sku, location_id, state) DO UPDATE SET quantity_on_hand = EXCLUDED.quantity_on_hand;
      `);

      // Seed RMA 7: Invalid State (DRAFT)
      await pool.query(`
        INSERT INTO rma_records (id, rma_number, ebay_account_id, return_request_id, order_id, buyer_username, status, reason_category, created_by)
        VALUES ('${rmaDraftId}', 'RMA-2026-900007', '${advAccountId}', 'RET-ADV-007', 'ORD-ADV-007', 'buyer_adv_7', 'DRAFT', 'DEFECTIVE_ITEM', '${opsManagerUser.userId}');
      `);
      await pool.query(`
        INSERT INTO rma_line_items (id, rma_id, line_number, sku, title, is_serialized, expected_quantity, received_quantity)
        VALUES ('${lineDraftId}', '${rmaDraftId}', 1, 'SKU-DRAFT-ITEM', 'Adv Draft Item', false, 5, 0);
      `);
    } catch (err) {
      console.warn("PostgreSQL setup failed:", err);
    }
  });

  beforeEach(async () => {
    if (isDbConnected) {
      await pool.query(
        `DELETE FROM disposition_items WHERE disposition_approval_id IN (SELECT id FROM disposition_approvals WHERE rma_id = ANY($1::uuid[]) AND status = 'PENDING');`,
        [allTestRmaIds]
      );
      await pool.query(
        `DELETE FROM disposition_approvals WHERE rma_id = ANY($1::uuid[]) AND status = 'PENDING';`,
        [allTestRmaIds]
      );
    }
  });

  afterAll(async () => {
    if (isDbConnected) {
      try {
        await pool.query(`DELETE FROM disposition_items WHERE rma_line_item_id = ANY($1::uuid[]);`, [allTestLineIds]);
        await pool.query(`DELETE FROM disposition_approvals WHERE rma_id = ANY($1::uuid[]);`, [allTestRmaIds]);
        await pool.query(`DELETE FROM inspection_sessions WHERE rma_line_item_id = ANY($1::uuid[]);`, [allTestLineIds]);
        await pool.query(`DELETE FROM physical_receiving_items WHERE rma_line_item_id = ANY($1::uuid[]);`, [allTestLineIds]);
        await pool.query(`DELETE FROM physical_receiving_sessions WHERE rma_id = ANY($1::uuid[]);`, [allTestRmaIds]);
        await pool.query(`DELETE FROM inventory_movement_serialized_items WHERE serialized_unit_id IN ('${serUnit1Id}', '${serUnit2Id}');`);
        await pool.query(`DELETE FROM serialized_units WHERE id IN ('${serUnit1Id}', '${serUnit2Id}');`);
        await pool.query(`DELETE FROM inventory_movements WHERE sku = ANY($1::text[]);`, [allTestSkus]);
        await pool.query(`DELETE FROM inventory_balances WHERE sku = ANY($1::text[]);`, [allTestSkus]);
        await pool.query(`DELETE FROM rma_status_history WHERE rma_id = ANY($1::uuid[]);`, [allTestRmaIds]);
        await pool.query(`DELETE FROM rma_line_items WHERE rma_id = ANY($1::uuid[]);`, [allTestRmaIds]);
        await pool.query(`DELETE FROM rma_records WHERE id = ANY($1::uuid[]);`, [allTestRmaIds]);
      } catch (err) {
        console.warn("Cleanup error:", err);
      }
    }
  });

  describe("Vector 1: Conservation of Quantity Invariant Stress Tests", () => {
    it("rejects split disposition when sum(Q_disp) > Q_received (5 received, 4 restock + 2 scrap = 6)", async () => {
      if (!isDbConnected) return;

      await expect(
        createDispositionProposal({
          rmaId: rmaRcv5Id,
          requester: opsManagerUser,
          items: [
            {
              rmaLineItemId: lineRcv5Id,
              channel: "RELIST",
              quantity: 4,
              targetLocationId: binLocId,
              conditionGrade: "GRADE_A",
            },
            {
              rmaLineItemId: lineRcv5Id,
              channel: "SCRAP",
              quantity: 2, // 4 + 2 = 6 > 5
              targetLocationId: scrapCageId,
              scrapReason: "Cell swelling",
            },
          ],
        })
      ).rejects.toThrow(ConservationOfQuantityViolationError);
    });

    it("rejects minimal overflow when Q_received = 1 and sum(Q_disp) = 2 (1 restock + 1 scrap)", async () => {
      if (!isDbConnected) return;

      await expect(
        createDispositionProposal({
          rmaId: rmaRcv1Id,
          requester: opsManagerUser,
          items: [
            {
              rmaLineItemId: lineRcv1Id,
              channel: "RELIST",
              quantity: 1,
              targetLocationId: binLocId,
              conditionGrade: "GRADE_A",
            },
            {
              rmaLineItemId: lineRcv1Id,
              channel: "SCRAP",
              quantity: 1, // 1 + 1 = 2 > 1
              targetLocationId: scrapCageId,
              scrapReason: "Cracked digitizer",
            },
          ],
        })
      ).rejects.toThrow(ConservationOfQuantityViolationError);
    });

    it("rejects negative quantities in split disposition allocations", async () => {
      if (!isDbConnected) return;

      await expect(
        createDispositionProposal({
          rmaId: rmaRcv5Id,
          requester: opsManagerUser,
          items: [
            {
              rmaLineItemId: lineRcv5Id,
              channel: "RELIST",
              quantity: -1,
              targetLocationId: binLocId,
              conditionGrade: "GRADE_A",
            },
          ],
        })
      ).rejects.toThrow(InvalidDispositionQuantityError);
    });

    it("rejects non-integer floating point quantities", async () => {
      if (!isDbConnected) return;

      await expect(
        createDispositionProposal({
          rmaId: rmaRcv5Id,
          requester: opsManagerUser,
          items: [
            {
              rmaLineItemId: lineRcv5Id,
              channel: "RELIST",
              quantity: 2.5,
              targetLocationId: binLocId,
              conditionGrade: "GRADE_A",
            },
          ],
        })
      ).rejects.toThrow(InvalidDispositionQuantityError);
    });

    it("rejects zero quantities in split disposition allocations", async () => {
      if (!isDbConnected) return;

      await expect(
        createDispositionProposal({
          rmaId: rmaRcv5Id,
          requester: opsManagerUser,
          items: [
            {
              rmaLineItemId: lineRcv5Id,
              channel: "RELIST",
              quantity: 0,
              targetLocationId: binLocId,
              conditionGrade: "GRADE_A",
            },
          ],
        })
      ).rejects.toThrow(InvalidDispositionQuantityError);
    });

    it("rejects empty items allocation array", async () => {
      if (!isDbConnected) return;

      await expect(
        createDispositionProposal({
          rmaId: rmaRcv5Id,
          requester: opsManagerUser,
          items: [],
        })
      ).rejects.toThrow(DispositionError);
    });

    it("rejects disposition allocation for line item with 0 received stock", async () => {
      if (!isDbConnected) return;

      await expect(
        createDispositionProposal({
          rmaId: rmaUnreceivedId,
          requester: opsManagerUser,
          items: [
            {
              rmaLineItemId: lineUnreceivedId,
              channel: "RELIST",
              quantity: 1,
              targetLocationId: binLocId,
              conditionGrade: "GRADE_A",
            },
          ],
        })
      ).rejects.toThrow(NoReceivedStockError);
    });

    it("enforces atomic multi-line rollback: Line 1 valid (3<=5) but Line 2 invalid (4>3) rejects entire transaction", async () => {
      if (!isDbConnected) return;

      await expect(
        createDispositionProposal({
          rmaId: rmaMultiLineId,
          requester: opsManagerUser,
          items: [
            {
              rmaLineItemId: lineMulti1Id,
              channel: "RELIST",
              quantity: 3, // Valid (3 <= 5)
              targetLocationId: binLocId,
              conditionGrade: "GRADE_A",
            },
            {
              rmaLineItemId: lineMulti2Id,
              channel: "RELIST",
              quantity: 4, // Invalid (4 > 3)
              targetLocationId: binLocId,
              conditionGrade: "GRADE_A",
            },
          ],
        })
      ).rejects.toThrow(ConservationOfQuantityViolationError);

      // Verify no proposal was created in DB
      const existingApprovals = await db
        .select()
        .from(dispositionApprovals)
        .where(eq(dispositionApprovals.rmaId, rmaMultiLineId));

      expect(existingApprovals.length).toBe(0);
    });

    it("enforces conservation across incremental sequential proposals (5 received, 3 approved, subsequent 3 rejected)", async () => {
      if (!isDbConnected) return;

      // 1. Propose and approve 3 units
      const proposal1 = await createDispositionProposal({
        rmaId: rmaRcv5Id,
        requester: ebayOpUser,
        items: [
          {
            rmaLineItemId: lineRcv5Id,
            channel: "RELIST",
            quantity: 3,
            targetLocationId: binLocId,
            conditionGrade: "GRADE_A",
          },
        ],
      });

      await approveDisposition({
        dispositionApprovalId: proposal1.dispositionApprovalId,
        approver: superAdminUser,
      });

      // 2. Attempt to propose 3 more units (3 + 3 = 6 > 5) -> Must throw ConservationOfQuantityViolationError
      await expect(
        createDispositionProposal({
          rmaId: rmaRcv5Id,
          requester: ebayOpUser,
          items: [
            {
              rmaLineItemId: lineRcv5Id,
              channel: "RELIST",
              quantity: 3,
              targetLocationId: binLocId,
              conditionGrade: "GRADE_A",
            },
          ],
        })
      ).rejects.toThrow(ConservationOfQuantityViolationError);

      // 3. Propose remaining eligible 2 units (3 + 2 = 5 <= 5) -> Must succeed
      const proposal2 = await createDispositionProposal({
        rmaId: rmaRcv5Id,
        requester: ebayOpUser,
        items: [
          {
            rmaLineItemId: lineRcv5Id,
            channel: "RELIST",
            quantity: 2,
            targetLocationId: binLocId,
            conditionGrade: "GRADE_A",
          },
        ],
      });

      expect(proposal2.dispositionApprovalId).toBeDefined();

      await approveDisposition({
        dispositionApprovalId: proposal2.dispositionApprovalId,
        approver: superAdminUser,
      });

      // Relisted units return to available warehouse inventory.
      const [line] = await db
        .select()
        .from(rmaLineItems)
        .where(eq(rmaLineItems.id, lineRcv5Id));
      expect(line?.relistedQuantity).toBe(5);
    });
  });

  describe("Vector 2: Separation of Duties (SoD) Bypass Attempts", () => {
    it("rejects exact match inspector self-approval attempt (HTTP 409 SoD)", async () => {
      if (!isDbConnected) return;

      const proposal = await createDispositionProposal({
        rmaId: rmaRcv1Id,
        requester: ebayOpUser,
        items: [
          {
            rmaLineItemId: lineRcv1Id,
            channel: "RELIST",
            quantity: 1,
            targetLocationId: binLocId,
            conditionGrade: "GRADE_A",
          },
        ],
      });

      // inspectorUser1 inspected lineRcv1Id
      await expect(
        approveDisposition({
          dispositionApprovalId: proposal.dispositionApprovalId,
          approver: eBayInspectorUser1,
        })
      ).rejects.toThrow(SoDViolationError);
    });

    it("rejects case-variant inspector self-approval bypass attempt (uppercase userId)", async () => {
      if (!isDbConnected) return;

      const proposal = await createDispositionProposal({
        rmaId: rmaRcv1Id,
        requester: ebayOpUser,
        items: [
          {
            rmaLineItemId: lineRcv1Id,
            channel: "RELIST",
            quantity: 1,
            targetLocationId: binLocId,
            conditionGrade: "GRADE_A",
          },
        ],
      });

      const uppercaseInspector: UserSessionContext = {
        ...eBayInspectorUser1,
        userId: eBayInspectorUser1.userId.toUpperCase(),
      };

      await expect(
        approveDisposition({
          dispositionApprovalId: proposal.dispositionApprovalId,
          approver: uppercaseInspector,
        })
      ).rejects.toThrow(SoDViolationError);
    });

    it("rejects whitespace-padded inspector self-approval bypass attempt (leading/trailing spaces)", async () => {
      if (!isDbConnected) return;

      const proposal = await createDispositionProposal({
        rmaId: rmaRcv1Id,
        requester: ebayOpUser,
        items: [
          {
            rmaLineItemId: lineRcv1Id,
            channel: "RELIST",
            quantity: 1,
            targetLocationId: binLocId,
            conditionGrade: "GRADE_A",
          },
        ],
      });

      const paddedInspector: UserSessionContext = {
        ...eBayInspectorUser1,
        userId: `   ${eBayInspectorUser1.userId}   \t`,
      };

      await expect(
        approveDisposition({
          dispositionApprovalId: proposal.dispositionApprovalId,
          approver: paddedInspector,
        })
      ).rejects.toThrow(SoDViolationError);
    });

    it("enforces SoD across multi-line RMA: any inspector who graded any line item is disqualified from approving", async () => {
      if (!isDbConnected) return;

      // rmaMultiLineId: Line 1 graded by inspectorUser1, Line 2 graded by inspectorUser2
      const proposal = await createDispositionProposal({
        rmaId: rmaMultiLineId,
        requester: ebayOpUser,
        items: [
          {
            rmaLineItemId: lineMulti1Id,
            channel: "RELIST",
            quantity: 2,
            targetLocationId: binLocId,
            conditionGrade: "GRADE_A",
          },
        ],
      });

      // Inspector 1 attempts to approve -> Rejected
      await expect(
        approveDisposition({
          dispositionApprovalId: proposal.dispositionApprovalId,
          approver: eBayInspectorUser1,
        })
      ).rejects.toThrow(SoDViolationError);

      // Inspector 2 attempts to approve -> Rejected
      await expect(
        approveDisposition({
          dispositionApprovalId: proposal.dispositionApprovalId,
          approver: eBayInspectorUser2,
        })
      ).rejects.toThrow(SoDViolationError);

      // Distinct Operations Manager approves -> Succeeds
      const result = await approveDisposition({
        dispositionApprovalId: proposal.dispositionApprovalId,
        approver: superAdminUser,
      });

      expect(result.status).toBe("APPROVED");
    });

    it("rejects requester self-approval bypass attempt (requester cannot approve own proposal)", async () => {
      if (!isDbConnected) return;

      // An eBay operator proposes the disposition.
      const proposal = await createDispositionProposal({
        rmaId: rmaMultiLineId,
        requester: opsManagerUser,
        items: [
          {
            rmaLineItemId: lineMulti2Id,
            channel: "RELIST",
            quantity: 1,
            targetLocationId: binLocId,
          },
        ],
      });

      // eBay staff cannot approve their own proposal.
      await expect(
        approveDisposition({
          dispositionApprovalId: proposal.dispositionApprovalId,
          approver: opsManagerUser,
        })
      ).rejects.toThrow(SoDViolationError);

      // Case variant of requester ID
      const uppercaseOpsMgr: UserSessionContext = {
        ...opsManagerUser,
        userId: opsManagerUser.userId.toUpperCase(),
      };
      await expect(
        approveDisposition({
          dispositionApprovalId: proposal.dispositionApprovalId,
          approver: uppercaseOpsMgr,
        })
      ).rejects.toThrow(SoDViolationError);

      // A distinct Admin approves -> Succeeds.
      const result = await approveDisposition({
        dispositionApprovalId: proposal.dispositionApprovalId,
        approver: superAdminUser,
      });
      expect(result.status).toBe("APPROVED");
    });
  });

  describe("Vector 3: Scrap Approver Role Bypass & Unauthorized Write-Offs", () => {
    it("rejects scrap disposition approval by unauthorized roles (WAREHOUSE_STAFF, RECEIVING, SHIPPING, VIEWER, EBAY_OP, INVENTORY)", async () => {
      if (!isDbConnected) return;

      const proposal = await createDispositionProposal({
        rmaId: rmaMultiLineId,
        requester: ebayOpUser,
        items: [
          {
            rmaLineItemId: lineMulti2Id,
            channel: "SCRAP",
            quantity: 1,
            targetLocationId: scrapCageId,
            scrapReason: "Corroded mainboard",
          },
        ],
      });

      const unauthorizedRoles = [
        receivingOpUser,
        shippingOpUser,
        inventoryCtrlUser,
        opsManagerUser,
        viewerUser,
      ];

      for (const unauthorizedActor of unauthorizedRoles) {
        await expect(
          approveDisposition({
            dispositionApprovalId: proposal.dispositionApprovalId,
            approver: unauthorizedActor,
          })
        ).rejects.toThrow(ForbiddenError);
      }
    });

    it("authorizes scrap disposition approval by Admin", async () => {
      if (!isDbConnected) return;

      // 1. Propose scrap on rmaMultiLineId line 2
      const proposal = await createDispositionProposal({
        rmaId: rmaMultiLineId,
        requester: ebayOpUser,
        items: [
          {
            rmaLineItemId: lineMulti2Id,
            channel: "SCRAP",
            quantity: 1,
            targetLocationId: scrapCageId,
            scrapReason: "Shattered OLED display",
          },
        ],
      });

      // Admin approves.
      const result = await approveDisposition({
        dispositionApprovalId: proposal.dispositionApprovalId,
        approver: superAdminUser,
      });

      expect(result.status).toBe("APPROVED");

      // Verify in DB that scrapAuthorizedBy is immutably stamped
      const [item] = await db
        .select()
        .from(dispositionItems)
        .where(eq(dispositionItems.dispositionApprovalId, proposal.dispositionApprovalId));
      expect(item?.scrapAuthorizedBy).toBe(superAdminUser.userId);
    });

    it("unit stress: assertScrapApprovalAuthorized rejects invalid / negative scrap quantities", () => {
      // Unauthorized role with scrap > 0
      expect(() =>
        assertScrapApprovalAuthorized({
          approver: receivingOpUser,
          hasScrapDisposition: true,
          scrapQuantity: 5,
        })
      ).toThrow(ForbiddenError);

      // Negative scrap quantity attempt
      expect(() =>
        assertScrapApprovalAuthorized({
          approver: opsManagerUser,
          hasScrapDisposition: true,
          scrapQuantity: -3,
        })
      ).toThrow(ForbiddenError);

      // NaN scrap quantity
      expect(() =>
        assertScrapApprovalAuthorized({
          approver: opsManagerUser,
          hasScrapDisposition: true,
          scrapQuantity: NaN,
        })
      ).toThrow(ForbiddenError);

      // scrapQuantity === 0 does not throw even for unauthorized role
      expect(() =>
        assertScrapApprovalAuthorized({
          approver: receivingOpUser,
          hasScrapDisposition: true,
          scrapQuantity: 0,
        })
      ).not.toThrow();

      // hasScrapDisposition: false does not throw
      expect(() =>
        assertScrapApprovalAuthorized({
          approver: receivingOpUser,
          hasScrapDisposition: false,
        })
      ).not.toThrow();
    });
  });

  describe("Vector 4: Relist Double-Selling Prevention & RESERVED_FOR_LISTING Locking", () => {
    it("locks relisted inventory into RESERVED_FOR_LISTING and strictly excludes from getSellableAvailableStock", async () => {
      if (!isDbConnected) return;

      // Check initial stock for skuRelistStress: 10 in QUARANTINE
      const initSellable = await getSellableAvailableStock(skuRelistStress);
      expect(initSellable).toBe(0);

      // The eBay decision lists all received units again.
      const proposal = await createDispositionProposal({
        rmaId: rmaRelistStressId,
        requester: ebayOpUser,
        items: [
          {
            rmaLineItemId: lineRelistStressId,
            channel: "RELIST",
            quantity: 10,
            targetLocationId: binLocId,
            relistEbayAccountId: advAccountId,
            relistNewItemId: "112233445566",
          },
        ],
      });

      // Approve proposal
      const result = await approveDisposition({
        dispositionApprovalId: proposal.dispositionApprovalId,
        approver: superAdminUser,
      });

      expect(result.status).toBe("APPROVED");

      // Approved eBay listings reserve stock directly in the disposition ledger.
      const sellableStock = await getSellableAvailableStock(skuRelistStress);
      expect(sellableStock).toBe(0);

      // All 10 units are reserved for the active eBay listing.
      // Verify reserved-for-listing quantity matches the approved quantity.
      const reservedStock = await getReservedForListingStock(skuRelistStress);
      expect(reservedStock).toBe(10);

      // Check ledger movements in DB
      const [relistMovement] = await db
        .select()
        .from(inventoryMovements)
        .where(
          and(
            eq(inventoryMovements.sku, skuRelistStress),
            eq(inventoryMovements.movementType, "RELIST_RESERVED")
          )
        );

      expect(relistMovement).toBeDefined();
      expect(relistMovement?.destinationState).toBe("RESERVED_FOR_LISTING");
      expect(relistMovement?.quantity).toBe(10);
    });

    it("releases delisted stock back to AVAILABLE and updates sellable stock correctly", async () => {
      if (!isDbConnected) return;

      // Release 2 reserved units back to AVAILABLE.
      await releaseRelistReservation({
        sku: skuRelistStress,
        quantity: 2,
        locationId: binLocId,
        actorId: opsManagerUser.userId,
        reason: "Cancelled relisting",
        idempotencyKey: `REL-TEST-${Date.now()}`,
      });

      // Sellable stock should now be 2 and 8 remain reserved.
      const sellable = await getSellableAvailableStock(skuRelistStress);
      expect(sellable).toBe(2);

      // Reserved stock should now be 10 - 2 = 8.
      const reserved = await getReservedForListingStock(skuRelistStress);
      expect(reserved).toBe(8);
    });
  });

  describe("Vector 5: Concurrent Double-Approval / Race Conditions", () => {
    it("handles 5 simultaneous concurrent approvals of the same proposal with strict row locking and idempotency", async () => {
      if (!isDbConnected) return;

      // Setup a fresh RMA for concurrency testing
      const concurRmaId = "c000000a-0000-0000-0000-000000000099";
      const concurLineId = "d000000a-0000-0000-0000-000000000099";
      const concurSku = "ADV-CONCUR-SKU";

      // Reset any leftover fixture from an aborted run before reusing these ids.
      await pool.query(`DELETE FROM disposition_items WHERE rma_line_item_id = '${concurLineId}';`);
      await pool.query(`DELETE FROM disposition_approvals WHERE rma_id = '${concurRmaId}';`);
      await pool.query(`DELETE FROM inspection_sessions WHERE rma_line_item_id = '${concurLineId}';`);
      await pool.query(`DELETE FROM physical_receiving_sessions WHERE rma_id = '${concurRmaId}';`);
      await pool.query(`DELETE FROM inventory_movements WHERE sku = '${concurSku}';`);
      await pool.query(`DELETE FROM inventory_balances WHERE sku = '${concurSku}';`);
      await pool.query(`DELETE FROM rma_line_items WHERE id = '${concurLineId}';`);
      await pool.query(`DELETE FROM rma_records WHERE id = '${concurRmaId}';`);

      await pool.query(`
        INSERT INTO rma_records (id, rma_number, ebay_account_id, return_request_id, order_id, buyer_username, status, reason_category, created_by)
        VALUES ('${concurRmaId}', 'RMA-2026-900099', '${advAccountId}', 'RET-CONCUR-01', 'ORD-CONCUR-01', 'buyer_concur', 'AWAITING_DISPOSITION_APPROVAL', 'DEFECTIVE_ITEM', '${opsManagerUser.userId}')
        ON CONFLICT (id) DO NOTHING;
      `);
      await pool.query(`
        INSERT INTO rma_line_items (id, rma_id, line_number, sku, title, is_serialized, expected_quantity, received_quantity)
        VALUES ('${concurLineId}', '${concurRmaId}', 1, '${concurSku}', 'Concur Battery', false, 10, 10)
        ON CONFLICT (id) DO NOTHING;
      `);
      await pool.query(`
        INSERT INTO physical_receiving_sessions (id, rma_id, received_by, package_count, package_condition, receiving_location_id)
        VALUES (gen_random_uuid(), '${concurRmaId}', '${receivingOpUser.userId}', 1, 'INTACT', '${dockLocId}');
      `);
      await pool.query(`
        INSERT INTO inspection_sessions (id, rma_line_item_id, inspector_id, appearance_grade, functional_status, recommended_disposition, completed_at)
        VALUES (gen_random_uuid(), '${concurLineId}', '${inspectorUser1.userId}', 'GRADE_A', 'PASS', 'RESTOCK', now());
      `);
      await pool.query(`
        INSERT INTO inventory_balances (id, sku, location_id, state, quantity_on_hand, quantity_allocated)
        VALUES (gen_random_uuid(), '${concurSku}', '${dockLocId}', 'QUARANTINE', 10, 0)
        ON CONFLICT (sku, location_id, state) DO UPDATE SET quantity_on_hand = 10;
      `);

      const proposal = await createDispositionProposal({
        rmaId: concurRmaId,
        requester: ebayOpUser,
        items: [
          {
            rmaLineItemId: concurLineId,
            channel: "RELIST",
            quantity: 5,
            targetLocationId: binLocId,
            conditionGrade: "GRADE_A",
          },
        ],
      });

      // Fire 5 simultaneous approvals concurrently
      const concurrentPromises = Array.from({ length: 5 }).map(() =>
        approveDisposition({
          dispositionApprovalId: proposal.dispositionApprovalId,
          approver: superAdminUser,
        })
      );

      const results = await Promise.allSettled(concurrentPromises);

      // All 5 must resolve successfully (first one executes, remaining 4 idempotent return)
      for (const res of results) {
        expect(res.status).toBe("fulfilled");
        if (res.status === "fulfilled") {
          expect(res.value.status).toBe("APPROVED");
        }
      }

      // Check DB: exactly 1 inventory movement must have been executed
      const movements = await db
        .select()
        .from(inventoryMovements)
        .where(eq(inventoryMovements.sku, concurSku));

      expect(movements.length).toBe(1);
      expect(movements[0]?.quantity).toBe(5);

      // Check DB balances: the 5 relisted units are reserved from available stock.
      const availableBalance = await getSellableAvailableStock(concurSku);
      expect(availableBalance).toBe(0);
      expect(await getReservedForListingStock(concurSku)).toBe(5);

      // Cleanup concur test fixtures
      await pool.query(`DELETE FROM disposition_items WHERE rma_line_item_id = '${concurLineId}';`);
      await pool.query(`DELETE FROM disposition_approvals WHERE rma_id = '${concurRmaId}';`);
      await pool.query(`DELETE FROM inspection_sessions WHERE rma_line_item_id = '${concurLineId}';`);
      await pool.query(`DELETE FROM physical_receiving_sessions WHERE rma_id = '${concurRmaId}';`);
      await pool.query(`DELETE FROM inventory_movements WHERE sku = '${concurSku}';`);
      await pool.query(`DELETE FROM inventory_balances WHERE sku = '${concurSku}';`);
      await pool.query(`DELETE FROM rma_line_items WHERE id = '${concurLineId}';`);
      await pool.query(`DELETE FROM rma_records WHERE id = '${concurRmaId}';`);
    });

    it("stresses concurrent proposals on multi-line RMA when two operators propose allocations that together exceed received stock", async () => {
      if (!isDbConnected) return;

      const multiRmaId = "c000000a-0000-0000-0000-000000000098";
      const line1Id = "d000000a-0000-0000-0000-000000000097";
      const line2Id = "d000000a-0000-0000-0000-000000000098";
      const sku1 = "ADV-CONCUR-MULTI-1";
      const sku2 = "ADV-CONCUR-MULTI-2";

      // Setup multi-line RMA: line 1 has 5 received, line 2 has 4 received
      await pool.query(`
        INSERT INTO rma_records (id, rma_number, ebay_account_id, return_request_id, order_id, buyer_username, status, reason_category, created_by)
        VALUES ('${multiRmaId}', 'RMA-2026-900098', '${advAccountId}', 'RET-CONCUR-02', 'ORD-CONCUR-02', 'buyer_concur_2', 'AWAITING_DISPOSITION_APPROVAL', 'DEFECTIVE_ITEM', '${opsManagerUser.userId}')
        ON CONFLICT (id) DO NOTHING;
      `);
      await pool.query(`
        INSERT INTO rma_line_items (id, rma_id, line_number, sku, title, is_serialized, expected_quantity, received_quantity)
        VALUES 
          ('${line1Id}', '${multiRmaId}', 1, '${sku1}', 'Multi Line 1', false, 5, 5),
          ('${line2Id}', '${multiRmaId}', 2, '${sku2}', 'Multi Line 2', false, 4, 4)
        ON CONFLICT (id) DO NOTHING;
      `);
      await pool.query(`
        INSERT INTO physical_receiving_sessions (id, rma_id, received_by, package_count, package_condition, receiving_location_id)
        VALUES (gen_random_uuid(), '${multiRmaId}', '${receivingOpUser.userId}', 1, 'INTACT', '${dockLocId}');
      `);
      await pool.query(`
        INSERT INTO inspection_sessions (id, rma_line_item_id, inspector_id, appearance_grade, functional_status, recommended_disposition, completed_at)
        VALUES
          (gen_random_uuid(), '${line1Id}', '${inspectorUser1.userId}', 'GRADE_A', 'PASS', 'RESTOCK', now()),
          (gen_random_uuid(), '${line2Id}', '${inspectorUser2.userId}', 'GRADE_A', 'PASS', 'RESTOCK', now());
      `);
      await pool.query(`
        INSERT INTO inventory_balances (id, sku, location_id, state, quantity_on_hand, quantity_allocated)
        VALUES 
          (gen_random_uuid(), '${sku1}', '${dockLocId}', 'QUARANTINE', 5, 0),
          (gen_random_uuid(), '${sku2}', '${dockLocId}', 'QUARANTINE', 4, 0)
        ON CONFLICT (sku, location_id, state) DO UPDATE SET quantity_on_hand = EXCLUDED.quantity_on_hand;
      `);

      // Operator A proposes: Line 1 = 3, Line 2 = 2 (valid by itself: 3 <= 5, 2 <= 4)
      const proposalA = await createDispositionProposal({
        rmaId: multiRmaId,
        requester: ebayOpUser,
        items: [
          { rmaLineItemId: line1Id, channel: "RELIST", quantity: 3, targetLocationId: binLocId, conditionGrade: "GRADE_A" },
          { rmaLineItemId: line2Id, channel: "RELIST", quantity: 2, targetLocationId: binLocId, conditionGrade: "GRADE_A" },
        ],
      });

      // Operator B concurrently proposes: Line 1 = 3, Line 2 = 3 (valid by itself: 3 <= 5, 3 <= 4)
      // Combined Line 1 = 3 + 3 = 6 > 5; Combined Line 2 = 2 + 3 = 5 > 4
      const proposalB = await createDispositionProposal({
        rmaId: multiRmaId,
        requester: ebayOpUser,
        items: [
          { rmaLineItemId: line1Id, channel: "RELIST", quantity: 3, targetLocationId: binLocId, conditionGrade: "GRADE_A" },
          { rmaLineItemId: line2Id, channel: "RELIST", quantity: 3, targetLocationId: binLocId, conditionGrade: "GRADE_A" },
        ],
      });

      // Concurrently execute approval for both proposals
      const results = await Promise.allSettled([
        approveDisposition({ dispositionApprovalId: proposalA.dispositionApprovalId, approver: superAdminUser }),
        approveDisposition({ dispositionApprovalId: proposalB.dispositionApprovalId, approver: superAdminUser }),
      ]);

      // Exactly ONE must succeed, and the second MUST fail with ConservationOfQuantityViolationError
      const fulfilled = results.filter((r) => r.status === "fulfilled");
      const rejected = results.filter((r) => r.status === "rejected");

      expect(fulfilled.length).toBe(1);
      expect(rejected.length).toBe(1);

      const rejectionReason = (rejected[0] as PromiseRejectedResult).reason;
      expect(rejectionReason).toBeInstanceOf(ConservationOfQuantityViolationError);

      // Verify DB balances never exceeded received stock
      const sellable1 = await getSellableAvailableStock(sku1);
      const sellable2 = await getSellableAvailableStock(sku2);
      expect(sellable1).toBeLessThanOrEqual(5);
      expect(sellable2).toBeLessThanOrEqual(4);

      // Cleanup
      await pool.query(`DELETE FROM disposition_items WHERE rma_line_item_id IN ('${line1Id}', '${line2Id}');`);
      await pool.query(`DELETE FROM disposition_approvals WHERE rma_id = '${multiRmaId}';`);
      await pool.query(`DELETE FROM inspection_sessions WHERE rma_line_item_id IN ('${line1Id}', '${line2Id}');`);
      await pool.query(`DELETE FROM physical_receiving_sessions WHERE rma_id = '${multiRmaId}';`);
      await pool.query(`DELETE FROM inventory_movements WHERE sku IN ('${sku1}', '${sku2}');`);
      await pool.query(`DELETE FROM inventory_balances WHERE sku IN ('${sku1}', '${sku2}');`);
      await pool.query(`DELETE FROM rma_line_items WHERE id IN ('${line1Id}', '${line2Id}');`);
      await pool.query(`DELETE FROM rma_records WHERE id = '${multiRmaId}';`);
    });
  });

  describe("Vector 6: Edge Cases, Missing Metadata & Serialized Constraints", () => {
    it("rejects channels when mandatory channel-specific metadata is missing", async () => {
      if (!isDbConnected) return;

      // Legacy RESTOCK is no longer an available next step.
      await expect(
        proposeDisposition({
          rmaId: rmaRcv1Id,
          requester: ebayOpUser,
          items: [
            {
              rmaLineItemId: lineRcv1Id,
              channel: "RESTOCK",
              quantity: 1,
              targetLocationId: binLocId,
            },
          ],
        })
      ).rejects.toThrow(InvalidDispositionChannelError);

      // 2. RELIST without relistEbayAccountId
      await expect(
        proposeDisposition({
          rmaId: rmaRcv1Id,
          requester: ebayOpUser,
          items: [
            {
              rmaLineItemId: lineRcv1Id,
              channel: "RELIST",
              quantity: 1,
              targetLocationId: binLocId,
              relistEbayAccountId: "",
            },
          ],
        })
      ).rejects.toThrow(MissingChannelMetadataError);

      // 3. RELIST without a new eBay item number.
      await expect(
        proposeDisposition({
          rmaId: rmaRcv1Id,
          requester: ebayOpUser,
          items: [
            {
              rmaLineItemId: lineRcv1Id,
              channel: "RELIST",
              quantity: 1,
              targetLocationId: binLocId,
              relistEbayAccountId: advAccountId,
              relistNewItemId: "",
            },
          ],
        })
      ).rejects.toThrow(MissingChannelMetadataError);

      // 4. RETURN_TO_VENDOR without vendorId
      await expect(
        proposeDisposition({
          rmaId: rmaRcv1Id,
          requester: ebayOpUser,
          items: [
            {
              rmaLineItemId: lineRcv1Id,
              channel: "RETURN_TO_VENDOR",
              quantity: 1,
              targetLocationId: vendorStagingId,
              vendorId: "",
              vendorRmaNumber: "VRMA-123",
            },
          ],
        })
      ).rejects.toThrow(MissingChannelMetadataError);

      // 5. SCRAP without scrapReason
      await expect(
        proposeDisposition({
          rmaId: rmaRcv1Id,
          requester: ebayOpUser,
          items: [
            {
              rmaLineItemId: lineRcv1Id,
              channel: "SCRAP",
              quantity: 1,
              targetLocationId: scrapCageId,
              scrapReason: "",
            },
          ],
        })
      ).rejects.toThrow(MissingChannelMetadataError);

      // Legacy REPAIR and HOLD channels are rejected.
      await expect(
        proposeDisposition({
          rmaId: rmaRcv1Id,
          requester: ebayOpUser,
          items: [
            {
              rmaLineItemId: lineRcv1Id,
              channel: "REPAIR",
              quantity: 1,
              targetLocationId: repairBenchId,
              repairWorkOrderId: "WO-1",
              repairTechnicianId: "tech-1",
            },
          ],
        })
      ).rejects.toThrow(InvalidDispositionChannelError);
      await expect(
        proposeDisposition({
          rmaId: rmaRcv1Id,
          requester: ebayOpUser,
          items: [
            {
              rmaLineItemId: lineRcv1Id,
              channel: "HOLD",
              quantity: 1,
              targetLocationId: holdBayId,
              holdReason: "",
            },
          ],
        })
      ).rejects.toThrow(InvalidDispositionChannelError);
    });

    it("rejects serialized line item disposition when serializedUnitIds count does not match quantity", async () => {
      if (!isDbConnected) return;

      // lineSerializedId has 2 units, requesting quantity 2 but providing 1 serializedUnitId
      await expect(
        createDispositionProposal({
          rmaId: rmaSerializedId,
          requester: ebayOpUser,
          items: [
            {
              rmaLineItemId: lineSerializedId,
              channel: "RELIST",
              quantity: 2,
              targetLocationId: binLocId,
              conditionGrade: "GRADE_A",
              serializedUnitIds: [serUnit1Id], // 1 ID for quantity 2
            },
          ],
        })
      ).rejects.toThrow(SerializedDispositionMismatchError);
    });

    it("rejects serialized unit disposition if serialized unit is not in QUARANTINE state", async () => {
      if (!isDbConnected) return;

      // Set serUnit2Id state to SCRAPPED in DB
      await pool.query(`UPDATE serialized_units SET current_state = 'SCRAPPED' WHERE id = '${serUnit2Id}';`);

      await expect(
        createDispositionProposal({
          rmaId: rmaSerializedId,
          requester: ebayOpUser,
          items: [
            {
              rmaLineItemId: lineSerializedId,
              channel: "RELIST",
              quantity: 1,
              targetLocationId: binLocId,
              conditionGrade: "GRADE_A",
              serializedUnitIds: [serUnit2Id],
            },
          ],
        })
      ).rejects.toThrow(SerializedDispositionMismatchError);

      // Restore serUnit2Id back to QUARANTINE
      await pool.query(`UPDATE serialized_units SET current_state = 'QUARANTINE' WHERE id = '${serUnit2Id}';`);
    });

    it("rejects disposition proposal for RMA in DRAFT status (HTTP 422)", async () => {
      if (!isDbConnected) return;

      await expect(
        createDispositionProposal({
          rmaId: rmaDraftId,
          requester: opsManagerUser,
          items: [
            {
              rmaLineItemId: lineDraftId,
              channel: "RELIST",
              quantity: 1,
              targetLocationId: binLocId,
              conditionGrade: "GRADE_A",
            },
          ],
        })
      ).rejects.toThrow(InvalidRmaStateForDispositionError);
    });

    it("rejects approval of an already REJECTED disposition proposal", async () => {
      if (!isDbConnected) return;

      // 1. Propose disposition
      const proposal = await createDispositionProposal({
        rmaId: rmaSerializedId,
        requester: ebayOpUser,
        items: [
          {
            rmaLineItemId: lineSerializedId,
            channel: "RELIST",
            quantity: 1,
            targetLocationId: binLocId,
            conditionGrade: "GRADE_A",
            serializedUnitIds: [serUnit1Id],
          },
        ],
      });

      // 2. Reject proposal
      const rejection = await approveDisposition({
        dispositionApprovalId: proposal.dispositionApprovalId,
        approver: superAdminUser,
        rejectionReason: "Item does not meet grade criteria",
      });
      expect(rejection.status).toBe("REJECTED");

      // 3. Attempt to approve rejected proposal -> Throws DispositionAlreadyProcessedError
      await expect(
        approveDisposition({
          dispositionApprovalId: proposal.dispositionApprovalId,
          approver: superAdminUser,
        })
      ).rejects.toThrow(DispositionAlreadyProcessedError);
    });
  });
});
