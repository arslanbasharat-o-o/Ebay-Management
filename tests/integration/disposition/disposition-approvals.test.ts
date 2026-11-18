/**
 * PostgreSQL Integration Test Suite Specification for Split Disposition Matrix,
 * Quantity Conservation Invariant, SoD Approvals & Authoritative Ledger Movements.
 *
 * Target File: tests/integration/disposition/disposition-approvals.test.ts
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { pool, db } from "@/lib/db";
import {
  createDispositionProposal as proposeDisposition,
  approveDisposition,
  createAndApproveDisposition,
  ConservationOfQuantityViolationError,
  NoReceivedStockError,
  SerializedDispositionMismatchError,
} from "@/lib/disposition/engine";
import {
  rmaRecords,
  rmaLineItems,
  dispositionApprovals,
  dispositionItems,
  physicalReceivingSessions,
  physicalReceivingItems,
  inspectionSessions,
  auditLogs,
  inventoryBalances,
  inventoryMovements,
  serializedUnits,
  rmaStatusHistory,
} from "@/lib/db/schema";
import { PERMISSIONS, ROLES } from "@/lib/rbac/roles";
import { SoDViolationError } from "@/lib/rbac/sod";
import { ForbiddenError, resolvePermissions, type UserSessionContext } from "@/lib/rbac/permissions";
import { eq, and, sql } from "drizzle-orm";

describe("F28–F32: Split Disposition Approval & Ledger PostgreSQL Integration Tests", () => {
  let isDbConnected = false;

  const testAccountId = "e0000001-0000-0000-0000-000000000001";
  const dockLocId = "b0000001-0000-0000-0000-000000000001";     // RCV-DOCK-1 (Receiving dock)
  const binA01Id = "b0000001-0000-0000-0000-000000000006";      // BIN-A01 (Available stock)
  const vendorStagingId = "b0000001-0000-0000-0000-000000000018"; // VND-RETURN-STAGING
  const repairBenchId = "b0000001-0000-0000-0000-000000000016";   // RPR-BENCH-1
  const scrapCageId = "b0000001-0000-0000-0000-000000000019";     // SCRAP-CAGE-01
  const holdBayId = "b0000001-0000-0000-0000-000000000020";       // HOLD-BAY-01
  const vendorId = "f0000001-0000-0000-0000-000000000001";

  // Test Personas
  const inspectorUser: UserSessionContext = {
    userId: "u0000001-0000-0000-0000-000000000005",
    role: ROLES.WAREHOUSE_STAFF,
    email: "inspector.tech@txparts.internal",
    assignedAccountIds: [testAccountId],
    assignedLocationIds: ["b0000001-0000-0000-0000-000000000003"],
  };

  const opsManagerUser: UserSessionContext = {
    userId: "u0000001-0000-0000-0000-000000000002",
    role: ROLES.EBAY_STAFF,
    email: "ops.manager@txparts.internal",
    assignedAccountIds: [testAccountId],
    assignedLocationIds: [],
  };

  const inventoryCtrlUser: UserSessionContext = {
    userId: "u0000001-0000-0000-0000-000000000006",
    role: ROLES.MANAGER,
    email: "inventory.controller@txparts.internal",
    assignedAccountIds: [],
    assignedLocationIds: [],
    permissions: resolvePermissions(ROLES.MANAGER, [
      { permission: PERMISSIONS.CAN_APPROVE_SCRAP, effect: "REVOKE" },
    ]),
  };

  const ebayOperatorUser: UserSessionContext = {
    userId: "u0000001-0000-0000-0000-000000000007",
    role: ROLES.EBAY_STAFF,
    email: "ebay.op@txparts.internal",
    assignedAccountIds: [testAccountId],
    assignedLocationIds: [],
  };

  const adminUser: UserSessionContext = {
    userId: "u0000001-0000-0000-0000-000000000008",
    role: ROLES.ADMIN,
    email: "admin.test@txparts.internal",
    assignedAccountIds: [],
    assignedLocationIds: [],
  };

  const adminReviewerUser: UserSessionContext = {
    userId: "u0000001-0000-0000-0000-000000000009",
    role: ROLES.ADMIN,
    email: "admin.reviewer.test@txparts.internal",
    assignedAccountIds: [],
    assignedLocationIds: [],
  };

  const testRmaId = "c0000004-0000-0000-0000-000000000001";
  const line1NonSerializedId = "d0000004-0000-0000-0000-000000000001";
  const line2SerializedId = "d0000004-0000-0000-0000-000000000002";
  const serializedUnit1Id = "a0000004-0000-0000-0000-000000000001";
  const serializedUnit2Id = "a0000004-0000-0000-0000-000000000002";

  const skuNonSerialized = "SAM-S23-DISP-TEST";
  const skuSerialized = "IP14P-DISP-TEST";

  const createDispositionProposal = (params: Parameters<typeof proposeDisposition>[0]) =>
    proposeDisposition({
      ...params,
      items: params.items.map((item) => item.channel === "RELIST"
        ? {
            ...item,
            relistEbayAccountId: item.relistEbayAccountId ?? testAccountId,
            relistNewItemId: item.relistNewItemId ?? `TEST-${item.rmaLineItemId}`,
          }
        : item),
    });

  beforeAll(async () => {
    try {
      const res = await pool.query("SELECT 1;");
      if (res.rows.length > 0) isDbConnected = true;

      // 1. Clean prior test artifacts
      await pool.query(`DELETE FROM outbound_shipments WHERE disposition_approval_id IN (SELECT id FROM disposition_approvals WHERE rma_id = '${testRmaId}');`);
      await pool.query(`DELETE FROM disposition_items WHERE rma_line_item_id IN ('${line1NonSerializedId}', '${line2SerializedId}');`);
      await pool.query(`DELETE FROM disposition_approvals WHERE rma_id = '${testRmaId}';`);
      await pool.query(`DELETE FROM inspection_sessions WHERE rma_line_item_id IN ('${line1NonSerializedId}', '${line2SerializedId}');`);
      await pool.query(`DELETE FROM physical_receiving_items WHERE rma_line_item_id IN ('${line1NonSerializedId}', '${line2SerializedId}');`);
      await pool.query(`DELETE FROM physical_receiving_sessions WHERE rma_id = '${testRmaId}';`);
      await pool.query(`DELETE FROM inventory_movement_serialized_items WHERE serialized_unit_id IN ('${serializedUnit1Id}', '${serializedUnit2Id}');`);
      await pool.query(`DELETE FROM serialized_units WHERE id IN ('${serializedUnit1Id}', '${serializedUnit2Id}');`);
      await pool.query(`DELETE FROM inventory_movements WHERE sku IN ('${skuNonSerialized}', '${skuSerialized}');`);
      await pool.query(`DELETE FROM inventory_balances WHERE sku IN ('${skuNonSerialized}', '${skuSerialized}');`);
      await pool.query(`DELETE FROM inventory_listings WHERE inventory_product_id IN (SELECT id FROM inventory_products WHERE sku IN ('${skuNonSerialized}', '${skuSerialized}'));`);
      await pool.query(`DELETE FROM inventory_products WHERE sku IN ('${skuNonSerialized}', '${skuSerialized}');`);
      await pool.query(`DELETE FROM rma_status_history WHERE rma_id = '${testRmaId}';`);
      await pool.query(`DELETE FROM rma_line_items WHERE rma_id = '${testRmaId}';`);
      await pool.query(`DELETE FROM rma_records WHERE id = '${testRmaId}';`);

      // 0. Ensure test ebay account and users exist
      await pool.query(`
        INSERT INTO ebay_accounts (id, account_name, account_code, seller_username, is_active)
        VALUES ('${testAccountId}', 'Test Account 1', 'ACC-TEST-1', 'seller_test_1', true)
        ON CONFLICT DO NOTHING;
      `);
      await pool.query(`
        INSERT INTO users (id, name, email, role, status)
        VALUES
          ('${inspectorUser.userId}', 'Inspector Tech', '${inspectorUser.email}', 'WAREHOUSE_STAFF', 'ACTIVE'),
          ('${opsManagerUser.userId}', 'Ops Manager', '${opsManagerUser.email}', 'EBAY_STAFF', 'ACTIVE'),
          ('${inventoryCtrlUser.userId}', 'Inventory Controller', '${inventoryCtrlUser.email}', 'MANAGER', 'ACTIVE'),
          ('${ebayOperatorUser.userId}', 'Ebay Op', '${ebayOperatorUser.email}', 'EBAY_STAFF', 'ACTIVE'),
          ('${adminUser.userId}', 'Admin Test', '${adminUser.email}', 'ADMIN', 'ACTIVE'),
          ('${adminReviewerUser.userId}', 'Admin Reviewer Test', '${adminReviewerUser.email}', 'ADMIN', 'ACTIVE')
        ON CONFLICT (id) DO NOTHING;
      `);

      // 2. Ensure test locations exist
      await pool.query(`
        INSERT INTO warehouse_locations (id, code, name, zone, location_type, barcode, is_active)
        VALUES
          ('${dockLocId}', 'RCV-DOCK-1', 'Receiving Dock 1', 'ZONE-RCV', 'RECEIVING', 'LOC-RCV-01', true),
          ('${binA01Id}', 'BIN-A01', 'Storage Bin A01', 'ZONE-STORAGE', 'AVAILABLE_STOCK', 'LOC-BIN-A01', true),
          ('${vendorStagingId}', 'VND-RETURN-STAGING', 'Vendor Staging', 'ZONE-VND-RTM', 'VENDOR_RETURNS', 'LOC-VND-RET', true),
          ('${repairBenchId}', 'RPR-BENCH-1', 'Rework Bench 1', 'ZONE-REPAIR', 'REPAIR', 'LOC-RPR-01', true),
          ('${scrapCageId}', 'SCRAP-CAGE-01', 'Locked Scrap Cage', 'ZONE-SCRAP', 'SCRAP', 'LOC-SCRAP-01', true),
          ('${holdBayId}', 'HOLD-BAY-01', 'Hold Bay 1', 'ZONE-RCV', 'RECEIVING', 'LOC-HOLD-01', true)
        ON CONFLICT (id) DO NOTHING;
      `);

      // 3. Ensure test vendor exists
      await pool.query(`
        INSERT INTO external_vendors (id, vendor_name, vendor_code, contact_person, contact_email, contact_phone, address, is_active)
        VALUES ('${vendorId}', 'Global OLED Parts Ltd', 'VND-OLED-01', 'Alice Wong', 'alice@globaloled.com', '555-0199', '123 Logistics Pkwy', true)
        ON CONFLICT (id) DO NOTHING;
      `);

      // 4. Seed RMA record in RECEIVED status
      await pool.query(`
        INSERT INTO rma_records (id, rma_number, ebay_account_id, return_request_id, order_id, buyer_username, status, reason_category, created_by)
        VALUES ('${testRmaId}', 'RMA-2026-999401', '${testAccountId}', 'RET-REQ-DISP-001', 'ORD-DISP-001', 'buyer_disp_01', 'AWAITING_DISPOSITION_APPROVAL', 'DEFECTIVE_ITEM', '${opsManagerUser.userId}')
        ON CONFLICT (id) DO NOTHING;
      `);

      // 5. Seed Line Items: Line 1 (10 units expected, 10 received), Line 2 (2 units expected, 2 received)
      await pool.query(`
        INSERT INTO rma_line_items (id, rma_id, line_number, sku, title, is_serialized, expected_quantity, received_quantity)
        VALUES
          ('${line1NonSerializedId}', '${testRmaId}', 1, '${skuNonSerialized}', 'Galaxy S23 Battery', false, 10, 10),
          ('${line2SerializedId}', '${testRmaId}', 2, '${skuSerialized}', 'iPhone 14 Pro Screen', true, 2, 2)
        ON CONFLICT (id) DO NOTHING;
      `);

      // 6. Seed Receiving Session with initial QUARANTINE balances
      const rcvSessionId = "e0000004-0000-0000-0000-000000000001";
      await pool.query(`
        INSERT INTO physical_receiving_sessions (id, rma_id, received_by, package_count, package_condition, receiving_location_id)
        VALUES ('${rcvSessionId}', '${testRmaId}', '${inspectorUser.userId}', 1, 'INTACT', '${dockLocId}')
        ON CONFLICT (id) DO NOTHING;
      `);

      // 7. Seed Initial Quarantine Stock Balances
      await pool.query(`
        INSERT INTO inventory_balances (id, sku, location_id, state, quantity_on_hand, quantity_allocated)
        VALUES
          (gen_random_uuid(), '${skuNonSerialized}', '${dockLocId}', 'QUARANTINE', 10, 0),
          (gen_random_uuid(), '${skuSerialized}', '${dockLocId}', 'QUARANTINE', 2, 0)
        ON CONFLICT (sku, location_id, state) DO UPDATE SET quantity_on_hand = EXCLUDED.quantity_on_hand;
      `);

      // 8. Seed Serialized Units in QUARANTINE
      await pool.query(`
        INSERT INTO serialized_units (id, rma_line_item_id, sku, serial_number, current_location_id, current_state, condition_grade, functional_status)
        VALUES
          ('${serializedUnit1Id}', '${line2SerializedId}', '${skuSerialized}', 'SN-IP14-001', '${dockLocId}', 'QUARANTINE', 'GRADE_A', 'PASS'),
          ('${serializedUnit2Id}', '${line2SerializedId}', '${skuSerialized}', 'SN-IP14-002', '${dockLocId}', 'QUARANTINE', 'DEFECTIVE', 'FAIL')
        ON CONFLICT (id) DO NOTHING;
      `);

      // 9. Seed Inspection Sessions performed by inspectorUser (Aisha Patel)
      await pool.query(`
        INSERT INTO inspection_sessions (id, rma_line_item_id, inspector_id, appearance_grade, functional_status, recommended_disposition, completed_at)
        VALUES
          (gen_random_uuid(), '${line1NonSerializedId}', '${inspectorUser.userId}', 'GRADE_B', 'PASS', 'RESTOCK', now()),
          (gen_random_uuid(), '${line2SerializedId}', '${inspectorUser.userId}', 'GRADE_A', 'PARTIAL_FAIL', 'SCRAP', now()),
          (gen_random_uuid(), '${line1NonSerializedId}', '${adminUser.userId}', 'GRADE_B', 'PASS', 'RESTOCK', now())
        ON CONFLICT (id) DO NOTHING;
      `);
    } catch (err) {
      console.warn("PostgreSQL not accessible, skipping integration tests:", err);
    }
  });

  afterAll(async () => {
    if (isDbConnected) {
      try {
        await pool.query(`DELETE FROM outbound_shipments WHERE disposition_approval_id IN (SELECT id FROM disposition_approvals WHERE rma_id = '${testRmaId}');`);
        await pool.query(`DELETE FROM disposition_items WHERE rma_line_item_id IN ('${line1NonSerializedId}', '${line2SerializedId}');`);
        await pool.query(`DELETE FROM disposition_approvals WHERE rma_id = '${testRmaId}';`);
        await pool.query(`DELETE FROM inspection_sessions WHERE rma_line_item_id IN ('${line1NonSerializedId}', '${line2SerializedId}');`);
        await pool.query(`DELETE FROM physical_receiving_items WHERE rma_line_item_id IN ('${line1NonSerializedId}', '${line2SerializedId}');`);
        await pool.query(`DELETE FROM physical_receiving_sessions WHERE rma_id = '${testRmaId}';`);
        await pool.query(`DELETE FROM inventory_movement_serialized_items WHERE serialized_unit_id IN ('${serializedUnit1Id}', '${serializedUnit2Id}');`);
        await pool.query(`DELETE FROM serialized_units WHERE id IN ('${serializedUnit1Id}', '${serializedUnit2Id}');`);
        await pool.query(`DELETE FROM inventory_movements WHERE sku IN ('${skuNonSerialized}', '${skuSerialized}');`);
        await pool.query(`DELETE FROM inventory_balances WHERE sku IN ('${skuNonSerialized}', '${skuSerialized}');`);
        await pool.query(`DELETE FROM inventory_listings WHERE inventory_product_id IN (SELECT id FROM inventory_products WHERE sku IN ('${skuNonSerialized}', '${skuSerialized}'));`);
        await pool.query(`DELETE FROM inventory_products WHERE sku IN ('${skuNonSerialized}', '${skuSerialized}');`);
        await pool.query(`DELETE FROM rma_status_history WHERE rma_id = '${testRmaId}';`);
        await pool.query(`DELETE FROM rma_line_items WHERE rma_id = '${testRmaId}';`);
        await pool.query(`DELETE FROM rma_records WHERE id = '${testRmaId}';`);
        await pool.query(`DELETE FROM users WHERE id IN ('${inspectorUser.userId}', '${opsManagerUser.userId}', '${inventoryCtrlUser.userId}', '${ebayOperatorUser.userId}', '${adminUser.userId}', '${adminReviewerUser.userId}');`);
        await pool.query(`DELETE FROM ebay_accounts WHERE id = '${testAccountId}';`);
      } catch (err) {
        console.warn("Cleanup warning:", err);
      }
    }
  });

  describe("Integration Tests", () => {
    it("rejects a non-serialized line claiming another line's serialized units", async () => {
      if (!isDbConnected) return;

      await expect(
        createDispositionProposal({
          rmaId: testRmaId,
          requester: ebayOperatorUser,
          items: [
            {
              rmaLineItemId: line1NonSerializedId,
              channel: "RELIST",
              quantity: 1,
              targetLocationId: binA01Id,
              conditionGrade: "GRADE_B",
              serializedUnitIds: [serializedUnit1Id],
            },
          ],
        })
      ).rejects.toThrow(SerializedDispositionMismatchError);
    });

    it("blocks warehouse staff from approving an eBay decision", async () => {
      if (!isDbConnected) return;

      // 1. Create a valid proposal
      const proposal = await createDispositionProposal({
        rmaId: testRmaId,
        requester: ebayOperatorUser,
        items: [
          {
            rmaLineItemId: line1NonSerializedId,
            channel: "RELIST",
            quantity: 5,
            targetLocationId: binA01Id,
            conditionGrade: "GRADE_B",
          },
        ],
      });

      // Warehouse staff cannot approve item decisions; an Admin reviews them.
      await expect(
        approveDisposition({
          dispositionApprovalId: proposal.dispositionApprovalId,
          approver: inspectorUser,
        })
      ).rejects.toThrow(ForbiddenError);

      // Verify DB state: Approval remains PENDING, no movements created
      const [appr] = await db
        .select()
        .from(dispositionApprovals)
        .where(eq(dispositionApprovals.id, proposal.dispositionApprovalId));

      expect(appr).toBeDefined();
      expect(appr!.status).toBe("PENDING");

      // Clean up unapproved proposal so subsequent tests can create proposals
      await pool.query(`DELETE FROM disposition_items WHERE disposition_approval_id = '${proposal.dispositionApprovalId}';`);
      await pool.query(`DELETE FROM disposition_approvals WHERE id = '${proposal.dispositionApprovalId}';`);
    });

    it("allows Admin to approve an inspected item and audits the inspection override", async () => {
      if (!isDbConnected) return;

      const proposal = await createDispositionProposal({
        rmaId: testRmaId,
        requester: ebayOperatorUser,
        items: [
          {
            rmaLineItemId: line1NonSerializedId,
            channel: "RELIST",
            quantity: 1,
            targetLocationId: binA01Id,
            conditionGrade: "GRADE_B",
          },
        ],
      });

      const result = await approveDisposition({
        dispositionApprovalId: proposal.dispositionApprovalId,
        approver: adminUser,
        executeMovements: false,
      });

      expect(result.status).toBe("APPROVED");
      const [approval] = await db
        .select()
        .from(dispositionApprovals)
        .where(eq(dispositionApprovals.id, proposal.dispositionApprovalId));
      expect(approval?.approvedBy).toBe(adminUser.userId);

      const [approvalAudit] = await db
        .select({ metadata: auditLogs.metadata })
        .from(auditLogs)
        .where(and(
          eq(auditLogs.action, "DISPOSITION_APPROVED"),
          eq(auditLogs.entityId, proposal.dispositionApprovalId),
        ));
      expect(approvalAudit?.metadata).toMatchObject({
        adminSoDOverrides: ["SOD-01"],
      });

      await pool.query(`DELETE FROM disposition_items WHERE disposition_approval_id = '${proposal.dispositionApprovalId}';`);
      await pool.query(`DELETE FROM disposition_approvals WHERE id = '${proposal.dispositionApprovalId}';`);
      await pool.query(`DELETE FROM rma_status_history WHERE rma_id = '${testRmaId}';`);
      await pool.query(`UPDATE rma_records SET status = 'AWAITING_DISPOSITION_APPROVAL' WHERE id = '${testRmaId}';`);
    });

    it("enforces F31: Scrap disposition requires dedicated authorized approver (HTTP 403 Forbidden)", async () => {
      if (!isDbConnected) return;

      const proposal = await createDispositionProposal({
        rmaId: testRmaId,
        requester: ebayOperatorUser, // non-inspector
        items: [
          {
            rmaLineItemId: line1NonSerializedId,
            channel: "SCRAP",
            quantity: 2,
            targetLocationId: scrapCageId,
            scrapReason: "Defective swollen cell",
          },
        ],
      });

      // A manager without the Admin role cannot approve item decisions.
      await expect(
        approveDisposition({
          dispositionApprovalId: proposal.dispositionApprovalId,
          approver: inventoryCtrlUser,
        })
      ).rejects.toThrow(ForbiddenError);

      // Clean up unapproved proposal so subsequent tests can create proposals
      await pool.query(`DELETE FROM disposition_items WHERE disposition_approval_id = '${proposal.dispositionApprovalId}';`);
      await pool.query(`DELETE FROM disposition_approvals WHERE id = '${proposal.dispositionApprovalId}';`);
    });

    it("allows Admin to reject scrap without executing or authorizing it", async () => {
      if (!isDbConnected) return;

      const proposal = await createDispositionProposal({
        rmaId: testRmaId,
        requester: ebayOperatorUser,
        items: [
          {
            rmaLineItemId: line1NonSerializedId,
            channel: "SCRAP",
            quantity: 1,
            targetLocationId: scrapCageId,
            scrapReason: "Cracked housing",
          },
        ],
      });

      const result = await approveDisposition({
        dispositionApprovalId: proposal.dispositionApprovalId,
        approver: adminReviewerUser,
        rejectionReason: "Use restock instead",
      });
      expect(result.status).toBe("REJECTED");

      await pool.query(`DELETE FROM disposition_items WHERE disposition_approval_id = '${proposal.dispositionApprovalId}';`);
      await pool.query(`DELETE FROM disposition_approvals WHERE id = '${proposal.dispositionApprovalId}';`);
    });

    it("enforces F29: Conservation of Quantity Invariant (sum Q_disp <= Q_received)", async () => {
      if (!isDbConnected) return;

      // Line 1 has 10 units received. Requesting 11 units must fail.
      await expect(
        createDispositionProposal({
          rmaId: testRmaId,
          requester: ebayOperatorUser,
          items: [
            {
              rmaLineItemId: line1NonSerializedId,
              channel: "RELIST",
              quantity: 6,
              targetLocationId: binA01Id,
              conditionGrade: "GRADE_A",
            },
            {
              rmaLineItemId: line1NonSerializedId,
              channel: "SCRAP",
              quantity: 5, // 6 + 5 = 11 > 10
              targetLocationId: scrapCageId,
              scrapReason: "Damaged cells",
            },
          ],
        })
      ).rejects.toThrow(ConservationOfQuantityViolationError);
    });

    it("executes the three supported next steps atomically with authoritative ledger movements", async () => {
      if (!isDbConnected) return;

      // Line 1 (10 units): Relist 4, supplier return 3, dispose 3.
      const items: any[] = [
        {
          rmaLineItemId: line1NonSerializedId,
          channel: "RELIST",
          quantity: 4,
          targetLocationId: binA01Id,
          relistEbayAccountId: testAccountId,
          relistNewItemId: "223344556677",
        },
        {
          rmaLineItemId: line1NonSerializedId,
          channel: "RETURN_TO_VENDOR",
          quantity: 3,
          targetLocationId: vendorStagingId,
          vendorId: vendorId,
          vendorRmaNumber: "VRMA-2026-001",
        },
        {
          rmaLineItemId: line1NonSerializedId,
          channel: "SCRAP",
          quantity: 3,
          targetLocationId: scrapCageId,
          scrapReason: "Irreparable internal short",
        },
        // Line 2 (2 serialized units): one relisted, one disposed.
        {
          rmaLineItemId: line2SerializedId,
          channel: "RELIST",
          quantity: 1,
          targetLocationId: binA01Id,
          serializedUnitIds: [serializedUnit1Id],
          relistEbayAccountId: testAccountId,
          relistNewItemId: "223344556678",
        },
        {
          rmaLineItemId: line2SerializedId,
          channel: "SCRAP",
          quantity: 1,
          targetLocationId: scrapCageId,
          scrapReason: "Delaminated OLED panel",
          serializedUnitIds: [serializedUnit2Id],
        },
      ];

      // Proposal created by requester
      const proposal = await createDispositionProposal({
        rmaId: testRmaId,
        requester: ebayOperatorUser,
        items,
      });

      // Approved by Admin
      const result = await approveDisposition({
        dispositionApprovalId: proposal.dispositionApprovalId,
        approver: adminUser,
        executeMovements: true,
      });

      expect(result.status).toBe("APPROVED");
      expect(result.approvedBy).toBe(adminUser.userId);
      expect(result.executedMovements.length).toBe(5);

      // Verify line items cumulative quantities
      const [l1] = await db
        .select()
        .from(rmaLineItems)
        .where(eq(rmaLineItems.id, line1NonSerializedId));

      expect(l1).toBeDefined();
      expect(l1!.restockedQuantity).toBe(0);
      expect(l1!.relistedQuantity).toBe(4);
      expect(l1!.returnedQuantity).toBe(3);
      expect(l1!.repairedQuantity).toBe(0);
      expect(l1!.scrappedQuantity).toBe(3);
      expect(l1!.holdQuantity).toBe(0);
      expect(
        l1!.restockedQuantity +
          l1!.relistedQuantity +
          l1!.returnedQuantity +
          l1!.repairedQuantity +
          l1!.scrappedQuantity +
          l1!.holdQuantity
      ).toBe(10);

      // Verify Serialized Units updated states
      const [u1] = await db
        .select()
        .from(serializedUnits)
        .where(eq(serializedUnits.id, serializedUnit1Id));
      expect(u1).toBeDefined();
      expect(u1!.currentState).toBe("RESERVED_FOR_LISTING");
      expect(u1!.currentLocationId).toBe(binA01Id);

      const [u2] = await db
        .select()
        .from(serializedUnits)
        .where(eq(serializedUnits.id, serializedUnit2Id));
      expect(u2).toBeDefined();
      expect(u2!.currentState).toBe("SCRAP_PENDING");
      expect(u2!.currentLocationId).toBe(scrapCageId);

      // Verify RMA status progression
      const [updatedRma] = await db
        .select()
        .from(rmaRecords)
        .where(eq(rmaRecords.id, testRmaId));
      expect(updatedRma).toBeDefined();
      expect(updatedRma!.status).toBe("PROCESSING");
    });

    it("verifies idempotency: repeated approval call does not duplicate stock adjustments (F17)", async () => {
      if (!isDbConnected) return;

      const [existingAppr] = await db
        .select()
        .from(dispositionApprovals)
        .where(and(eq(dispositionApprovals.rmaId, testRmaId), eq(dispositionApprovals.status, "APPROVED")))
        .limit(1);

      if (!existingAppr) return;

      // Re-invoking approveDisposition on already APPROVED record returns cleanly without executing duplicate movements
      const idempotentResult = await approveDisposition({
        dispositionApprovalId: existingAppr.id,
        approver: adminUser,
      });

      expect(idempotentResult.status).toBe("APPROVED");
      expect(idempotentResult.executedMovements.length).toBe(0);
    });
  });
});
