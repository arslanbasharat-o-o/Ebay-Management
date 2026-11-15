/**
 * Challenger M4-Fix-2 Empirical Verification & Adversarial Stress Harness
 *
 * Scope:
 * 1. Split Disposition Matrix across all 6 channels simultaneously.
 * 2. Conservation of Quantity under high concurrency (Row locks, rollback, ConservationOfQuantityViolationError, HTTP 422).
 * 3. Separation of Duties (Inspector self-approval prohibition, Requester self-approval prohibition, HTTP 409 SoD).
 * 4. Scrap Approval authorization (Unauthorized roles blocked HTTP 403, authorized roles approved).
 * 5. Relist double-selling prevention (RESERVED_FOR_LISTING locking, exclusion from getSellableAvailableStock).
 * 6. API Route status code verification (422 for quantity conservation & invalid RMA state, 409 for SoD, 403 for unauthorized scrap).
 */

import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { pool, db } from "@/lib/db";
import {
  createDispositionProposal,
  approveDisposition,
  createAndApproveDisposition,
  ConservationOfQuantityViolationError,
  NoReceivedStockError,
  InvalidDispositionQuantityError,
  InvalidRmaStateForDispositionError,
  type DispositionItemInput,
} from "@/lib/disposition/engine";
import {
  getSellableAvailableStock,
  getReservedForListingStock,
  releaseRelistReservation,
} from "@/lib/inventory/relist-lock";
import { SoDViolationError } from "@/lib/rbac/sod";
import { ForbiddenError, resolvePermissions, type UserSessionContext } from "@/lib/rbac/permissions";
import { PERMISSIONS, ROLES } from "@/lib/rbac/roles";
import {
  rmaRecords,
  rmaLineItems,
  dispositionApprovals,
  dispositionItems,
  inventoryMovements,
  inventoryBalances,
} from "@/lib/db/schema";
import { eq, and } from "drizzle-orm";
import { NextRequest } from "next/server";
import { POST as createDispositionApiHandler } from "@/app/api/disposition/route";
import { POST as approveDispositionApiHandler } from "@/app/api/disposition/[id]/approve/route";

// Session mock for API route verification
let activeSession: UserSessionContext | null = null;

vi.mock("@/lib/auth/session-guard", () => ({
  validateAndTouchSession: vi.fn(async () => activeSession),
  getSessionTokenFromCookies: vi.fn(async () => "mock-challenger-session-token"),
}));

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    get: (_name: string) => ({ value: "mock-challenger-session-token" }),
  })),
}));

describe("Challenger M4-Fix-2: Empirical Verification & Adversarial Invariant Stress Suite", () => {
  let isDbConnected = false;

  // Dedicated Test Fixture IDs
  const testAccountId = "e000000e-0000-4000-8000-000000000001";
  const dockLocId = "b000000e-0000-4000-8000-000000000001";
  const availBinLocId = "b000000e-0000-4000-8000-000000000002";
  const vendorStagingId = "b000000e-0000-4000-8000-000000000003";
  const repairBenchId = "b000000e-0000-4000-8000-000000000004";
  const scrapCageId = "b000000e-0000-4000-8000-000000000005";
  const holdBayId = "b000000e-0000-4000-8000-000000000006";
  const vendorId = "f000000e-0000-4000-8000-000000000001";

  // Personas
  const inspectorAlice: UserSessionContext = {
    userId: "u000000e-0000-0000-0000-000000000001",
    role: ROLES.WAREHOUSE_STAFF,
    email: "inspector.alice@txparts.internal",
    assignedAccountIds: [testAccountId],
    assignedLocationIds: [dockLocId],
  };

  const opsManagerBob: UserSessionContext = {
    userId: "u000000e-0000-0000-0000-000000000002",
    role: ROLES.MANAGER,
    email: "ops.bob@txparts.internal",
    assignedAccountIds: [testAccountId],
    assignedLocationIds: [],
  };

  const superAdminCarol: UserSessionContext = {
    userId: "u000000e-0000-0000-0000-000000000003",
    role: ROLES.ADMIN,
    email: "admin.carol@txparts.internal",
    assignedAccountIds: [],
    assignedLocationIds: [],
  };

  const receivingDave: UserSessionContext = {
    userId: "u000000e-0000-0000-0000-000000000004",
    role: ROLES.WAREHOUSE_STAFF,
    email: "rcv.dave@txparts.internal",
    assignedAccountIds: [testAccountId],
    assignedLocationIds: [dockLocId],
  };

  const shippingEve: UserSessionContext = {
    userId: "u000000e-0000-0000-0000-000000000005",
    role: ROLES.WAREHOUSE_STAFF,
    email: "ship.eve@txparts.internal",
    assignedAccountIds: [testAccountId],
    assignedLocationIds: [],
  };

  const invCtrlFrank: UserSessionContext = {
    userId: "u000000e-0000-0000-0000-000000000006",
    role: ROLES.MANAGER,
    email: "inv.frank@txparts.internal",
    assignedAccountIds: [testAccountId],
    assignedLocationIds: [],
    permissions: resolvePermissions(ROLES.MANAGER, [
      { permission: PERMISSIONS.CAN_APPROVE_SCRAP, effect: "REVOKE" },
    ]),
  };

  const ebayOpGrace: UserSessionContext = {
    userId: "u000000e-0000-0000-0000-000000000007",
    role: ROLES.EBAY_STAFF,
    email: "ebay.grace@txparts.internal",
    assignedAccountIds: [testAccountId],
    assignedLocationIds: [],
  };

  const viewerHeidi: UserSessionContext = {
    userId: "u000000e-0000-0000-0000-000000000008",
    role: ROLES.VIEW_ONLY,
    email: "viewer.heidi@txparts.internal",
    assignedAccountIds: [testAccountId],
    assignedLocationIds: [],
  };

  // Test RMAs
  const rmaSplit6Id = "c000000e-0000-4000-8000-000000000001"; // 12 units received for full 6-channel split
  const lineSplit6Id = "d000000e-0000-4000-8000-000000000001";
  const skuSplit6 = "CHALLENGE-SPLIT-6";

  const rmaConcurId = "c000000e-0000-4000-8000-000000000002"; // 10 units received for concurrent race stress
  const lineConcurId = "d000000e-0000-4000-8000-000000000002";
  const skuConcur = "CHALLENGE-CONCUR-SKU";

  const rmaDraftId = "c000000e-0000-4000-8000-000000000003"; // DRAFT status RMA
  const lineDraftId = "d000000e-0000-4000-8000-000000000003";
  const skuDraft = "CHALLENGE-DRAFT-SKU";

  const allTestRmaIds = [rmaSplit6Id, rmaConcurId, rmaDraftId];
  const allTestLineIds = [lineSplit6Id, lineConcurId, lineDraftId];
  const allTestSkus = [skuSplit6, skuConcur, skuDraft];

  beforeAll(async () => {
    try {
      const ping = await pool.query("SELECT 1;");
      if (ping.rows.length > 0) isDbConnected = true;

      // Clean old test fixtures
      await pool.query(`DELETE FROM disposition_items WHERE rma_line_item_id = ANY($1::uuid[]);`, [allTestLineIds]);
      await pool.query(`DELETE FROM disposition_approvals WHERE rma_id = ANY($1::uuid[]);`, [allTestRmaIds]);
      await pool.query(`DELETE FROM inspection_sessions WHERE rma_line_item_id = ANY($1::uuid[]);`, [allTestLineIds]);
      await pool.query(`DELETE FROM physical_receiving_items WHERE rma_line_item_id = ANY($1::uuid[]);`, [allTestLineIds]);
      await pool.query(`DELETE FROM physical_receiving_sessions WHERE rma_id = ANY($1::uuid[]);`, [allTestRmaIds]);
      await pool.query(`DELETE FROM inventory_movements WHERE sku = ANY($1::text[]);`, [allTestSkus]);
      await pool.query(`DELETE FROM inventory_balances WHERE sku = ANY($1::text[]);`, [allTestSkus]);
      await pool.query(`DELETE FROM inventory_listings WHERE inventory_product_id IN (SELECT id FROM inventory_products WHERE sku = ANY($1::text[]));`, [allTestSkus]);
      await pool.query(`DELETE FROM inventory_products WHERE sku = ANY($1::text[]);`, [allTestSkus]);
      await pool.query(`DELETE FROM rma_status_history WHERE rma_id = ANY($1::uuid[]);`, [allTestRmaIds]);
      await pool.query(`DELETE FROM rma_line_items WHERE rma_id = ANY($1::uuid[]);`, [allTestRmaIds]);
      await pool.query(`DELETE FROM rma_records WHERE id = ANY($1::uuid[]);`, [allTestRmaIds]);

      // Seed Account
      // Remove any stale fixture row left by an earlier run with a different id.
      await pool.query(`DELETE FROM ebay_accounts WHERE account_name = 'CHALLENGER-ACC' AND id <> $1;`, [testAccountId]);
      await pool.query(
        `DELETE FROM warehouse_locations WHERE code = ANY($1::text[]) AND NOT (id = ANY($2::uuid[]));`,
        [
          ["RCV-DOCK-CHAL", "BIN-CHAL-01", "VND-CHAL-01", "RPR-CHAL-01", "SCRAP-CHAL-01", "HOLD-CHAL-01"],
          [dockLocId, availBinLocId, vendorStagingId, repairBenchId, scrapCageId, holdBayId],
        ]
      );
      await pool.query(`DELETE FROM external_vendors WHERE vendor_code = 'VND-CHAL-001' AND id <> $1;`, [vendorId]);
      await pool.query(`
        INSERT INTO ebay_accounts (id, account_name, account_code, seller_username, is_active)
        VALUES ('${testAccountId}', 'CHALLENGER-ACC', 'CHALLENGE-01', 'challenger_seller', true)
        ON CONFLICT DO NOTHING;
      `);

      // Seed Locations
      await pool.query(`
        INSERT INTO warehouse_locations (id, code, name, zone, location_type, barcode, is_active)
        VALUES 
          ('${dockLocId}', 'RCV-DOCK-CHAL', 'Challenger Dock', 'ZONE-RCV', 'RECEIVING', 'LOC-RCV-CHAL', true),
          ('${availBinLocId}', 'BIN-CHAL-01', 'Challenger Bin 01', 'ZONE-STORAGE', 'AVAILABLE_STOCK', 'LOC-BIN-CHAL', true),
          ('${vendorStagingId}', 'VND-CHAL-01', 'Challenger Vendor Staging', 'ZONE-VND-RTM', 'VENDOR_RETURNS', 'LOC-VND-CHAL', true),
          ('${repairBenchId}', 'RPR-CHAL-01', 'Challenger Repair Bench', 'ZONE-REPAIR', 'REPAIR', 'LOC-RPR-CHAL', true),
          ('${scrapCageId}', 'SCRAP-CHAL-01', 'Challenger Scrap Cage', 'ZONE-SCRAP', 'SCRAP', 'LOC-SCRAP-CHAL', true),
          ('${holdBayId}', 'HOLD-CHAL-01', 'Challenger Hold Bay', 'ZONE-RCV', 'RECEIVING', 'LOC-HOLD-CHAL', true)
        ON CONFLICT (id) DO NOTHING;
      `);

      // Seed Vendor
      await pool.query(`
        INSERT INTO external_vendors (id, vendor_name, vendor_code, contact_person, contact_email, contact_phone, address, is_active)
        VALUES ('${vendorId}', 'Challenger Vendor', 'VND-CHAL-001', 'Challenger Contact', 'vendor@chal.com', '555-9999', '777 Test Blvd', true)
        ON CONFLICT (id) DO NOTHING;
      `);

      // Seed Users
      const usersList = [
        inspectorAlice,
        opsManagerBob,
        superAdminCarol,
        receivingDave,
        shippingEve,
        invCtrlFrank,
        ebayOpGrace,
        viewerHeidi,
      ];
      for (const u of usersList) {
        await pool.query(`
          INSERT INTO users (id, name, email, role, status)
          VALUES ('${u.userId}', '${u.email}', '${u.email}', '${u.role}', 'ACTIVE')
          ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role;
        `);
      }

      // Seed RMA 1: 12 units received for full 6-channel split
      await pool.query(`
        INSERT INTO rma_records (id, rma_number, ebay_account_id, return_request_id, order_id, buyer_username, status, reason_category, created_by)
        VALUES ('${rmaSplit6Id}', 'RMA-2026-880001', '${testAccountId}', 'RET-CHAL-001', 'ORD-CHAL-001', 'buyer_chal_1', 'AWAITING_DISPOSITION_APPROVAL', 'DEFECTIVE_ITEM', '${opsManagerBob.userId}');
      `);
      await pool.query(`
        INSERT INTO rma_line_items (id, rma_id, line_number, sku, title, is_serialized, expected_quantity, received_quantity)
        VALUES ('${lineSplit6Id}', '${rmaSplit6Id}', 1, '${skuSplit6}', 'Challenger Split Part', false, 12, 12);
      `);
      await pool.query(`
        INSERT INTO physical_receiving_sessions (id, rma_id, received_by, package_count, package_condition, receiving_location_id)
        VALUES (gen_random_uuid(), '${rmaSplit6Id}', '${receivingDave.userId}', 1, 'INTACT', '${dockLocId}');
      `);
      await pool.query(`
        INSERT INTO inspection_sessions (id, rma_line_item_id, inspector_id, appearance_grade, functional_status, recommended_disposition, completed_at)
        VALUES (gen_random_uuid(), '${lineSplit6Id}', '${inspectorAlice.userId}', 'GRADE_B', 'PARTIAL_FAIL', 'RESTOCK', now());
      `);
      await pool.query(`
        INSERT INTO inventory_balances (id, sku, location_id, state, quantity_on_hand, quantity_allocated)
        VALUES (gen_random_uuid(), '${skuSplit6}', '${dockLocId}', 'QUARANTINE', 12, 0)
        ON CONFLICT (sku, location_id, state) DO UPDATE SET quantity_on_hand = 12;
      `);

      // Seed RMA 2: 10 units received for concurrent race stress
      await pool.query(`
        INSERT INTO rma_records (id, rma_number, ebay_account_id, return_request_id, order_id, buyer_username, status, reason_category, created_by)
        VALUES ('${rmaConcurId}', 'RMA-2026-880002', '${testAccountId}', 'RET-CHAL-002', 'ORD-CHAL-002', 'buyer_chal_2', 'AWAITING_DISPOSITION_APPROVAL', 'DEFECTIVE_ITEM', '${opsManagerBob.userId}');
      `);
      await pool.query(`
        INSERT INTO rma_line_items (id, rma_id, line_number, sku, title, is_serialized, expected_quantity, received_quantity)
        VALUES ('${lineConcurId}', '${rmaConcurId}', 1, '${skuConcur}', 'Challenger Concur Battery', false, 10, 10);
      `);
      await pool.query(`
        INSERT INTO physical_receiving_sessions (id, rma_id, received_by, package_count, package_condition, receiving_location_id)
        VALUES (gen_random_uuid(), '${rmaConcurId}', '${receivingDave.userId}', 1, 'INTACT', '${dockLocId}');
      `);
      await pool.query(`
        INSERT INTO inspection_sessions (id, rma_line_item_id, inspector_id, appearance_grade, functional_status, recommended_disposition, completed_at)
        VALUES (gen_random_uuid(), '${lineConcurId}', '${inspectorAlice.userId}', 'GRADE_A', 'PASS', 'RESTOCK', now());
      `);
      await pool.query(`
        INSERT INTO inventory_balances (id, sku, location_id, state, quantity_on_hand, quantity_allocated)
        VALUES (gen_random_uuid(), '${skuConcur}', '${dockLocId}', 'QUARANTINE', 10, 0)
        ON CONFLICT (sku, location_id, state) DO UPDATE SET quantity_on_hand = 10;
      `);

      // Seed RMA 3: DRAFT status
      await pool.query(`
        INSERT INTO rma_records (id, rma_number, ebay_account_id, return_request_id, order_id, buyer_username, status, reason_category, created_by)
        VALUES ('${rmaDraftId}', 'RMA-2026-880003', '${testAccountId}', 'RET-CHAL-003', 'ORD-CHAL-003', 'buyer_chal_3', 'DRAFT', 'DEFECTIVE_ITEM', '${opsManagerBob.userId}');
      `);
      await pool.query(`
        INSERT INTO rma_line_items (id, rma_id, line_number, sku, title, is_serialized, expected_quantity, received_quantity)
        VALUES ('${lineDraftId}', '${rmaDraftId}', 1, '${skuDraft}', 'Challenger Draft Item', false, 5, 0);
      `);
    } catch (err) {
      console.error("Test setup failure:", err);
    }
  });

  afterAll(async () => {
    if (!isDbConnected) return;
    try {
      await pool.query(`DELETE FROM disposition_items WHERE rma_line_item_id = ANY($1::uuid[]);`, [allTestLineIds]);
      await pool.query(`DELETE FROM disposition_approvals WHERE rma_id = ANY($1::uuid[]);`, [allTestRmaIds]);
      await pool.query(`DELETE FROM inspection_sessions WHERE rma_line_item_id = ANY($1::uuid[]);`, [allTestLineIds]);
      await pool.query(`DELETE FROM physical_receiving_items WHERE rma_line_item_id = ANY($1::uuid[]);`, [allTestLineIds]);
      await pool.query(`DELETE FROM physical_receiving_sessions WHERE rma_id = ANY($1::uuid[]);`, [allTestRmaIds]);
      await pool.query(`DELETE FROM inventory_movements WHERE sku = ANY($1::text[]);`, [allTestSkus]);
      await pool.query(`DELETE FROM inventory_balances WHERE sku = ANY($1::text[]);`, [allTestSkus]);
      await pool.query(`DELETE FROM inventory_listings WHERE inventory_product_id IN (SELECT id FROM inventory_products WHERE sku = ANY($1::text[]));`, [allTestSkus]);
      await pool.query(`DELETE FROM inventory_products WHERE sku = ANY($1::text[]);`, [allTestSkus]);
      await pool.query(`DELETE FROM rma_status_history WHERE rma_id = ANY($1::uuid[]);`, [allTestRmaIds]);
      await pool.query(`DELETE FROM rma_line_items WHERE rma_id = ANY($1::uuid[]);`, [allTestRmaIds]);
      await pool.query(`DELETE FROM rma_records WHERE id = ANY($1::uuid[]);`, [allTestRmaIds]);
    } catch (err) {
      console.error("Test teardown error:", err);
    }
  });

  describe("1. Split Disposition Matrix Across All 6 Channels Simultaneously", () => {
    it("executes full split: 2 RESTOCK + 2 RELIST + 2 VENDOR_RETURN + 2 REPAIR + 2 SCRAP + 2 HOLD = 12 units", async () => {
      if (!isDbConnected) return;

      const items: DispositionItemInput[] = [
        {
          rmaLineItemId: lineSplit6Id,
          channel: "RESTOCK",
          quantity: 2,
          targetLocationId: availBinLocId,
          conditionGrade: "GRADE_A",
        },
        {
          rmaLineItemId: lineSplit6Id,
          channel: "RELIST",
          quantity: 2,
          targetLocationId: availBinLocId,
          relistEbayAccountId: testAccountId,
          relistNewItemId: "223344556677",
        },
        {
          rmaLineItemId: lineSplit6Id,
          channel: "RETURN_TO_VENDOR",
          quantity: 2,
          targetLocationId: vendorStagingId,
          vendorId: vendorId,
          vendorRmaNumber: "VRMA-CHAL-999",
          vendorTrackingNumber: "1Z9999999999999999",
        },
        {
          rmaLineItemId: lineSplit6Id,
          channel: "REPAIR",
          quantity: 2,
          targetLocationId: repairBenchId,
          repairWorkOrderId: "WO-CHAL-001",
          repairTechnicianId: "tech-chal-01",
        },
        {
          rmaLineItemId: lineSplit6Id,
          channel: "SCRAP",
          quantity: 2,
          targetLocationId: scrapCageId,
          scrapReason: "Beyond economical repair",
        },
        {
          rmaLineItemId: lineSplit6Id,
          channel: "HOLD",
          quantity: 2,
          targetLocationId: holdBayId,
          holdReason: "Awaiting management forensic review",
        },
      ];

      // Step A: Propose disposition by ebayOpGrace
      const proposal = await createDispositionProposal({
        rmaId: rmaSplit6Id,
        requester: ebayOpGrace,
        items,
        notes: "Full 6-channel split disposition test",
      });

      expect(proposal.dispositionApprovalId).toBeDefined();
      expect(proposal.itemCount).toBe(6);

      // Step B: Approve disposition by opsManagerBob (has SCRAP approval rights)
      const approvalResult = await approveDisposition({
        dispositionApprovalId: proposal.dispositionApprovalId,
        approver: opsManagerBob,
      });

      expect(approvalResult.status).toBe("APPROVED");
      expect(approvalResult.executedMovements.length).toBe(6);

      // Step C: Verify line item channel cumulative quantities in DB
      const [lineItem] = await db
        .select()
        .from(rmaLineItems)
        .where(eq(rmaLineItems.id, lineSplit6Id));

      expect(lineItem).toBeDefined();
      expect(lineItem?.restockedQuantity).toBe(2);
      expect(lineItem?.relistedQuantity).toBe(2);
      expect(lineItem?.returnedQuantity).toBe(2);
      expect(lineItem?.repairedQuantity).toBe(2);
      expect(lineItem?.scrappedQuantity).toBe(2);
      expect(lineItem?.holdQuantity).toBe(2);

      // Total disposed = 12, received = 12
      const totalDisposed =
        (lineItem?.restockedQuantity ?? 0) +
        (lineItem?.relistedQuantity ?? 0) +
        (lineItem?.returnedQuantity ?? 0) +
        (lineItem?.repairedQuantity ?? 0) +
        (lineItem?.scrappedQuantity ?? 0) +
        (lineItem?.holdQuantity ?? 0);
      expect(totalDisposed).toBe(12);

      // Step D: Verify RMA status transitioned to PROCESSING
      const [rma] = await db
        .select()
        .from(rmaRecords)
        .where(eq(rmaRecords.id, rmaSplit6Id));
      expect(rma?.status).toBe("PROCESSING");

      // Step E: Verify destination states in inventory_movements
      const movements = await db
        .select()
        .from(inventoryMovements)
        .where(eq(inventoryMovements.sku, skuSplit6));
      expect(movements.length).toBe(6);

      const states = movements.map((m) => m.destinationState).sort();
      expect(states).toEqual([
        "AVAILABLE",
        "QUARANTINE",
        "REPAIR_HOLD",
        "RESERVED_FOR_LISTING",
        "SCRAP_PENDING",
        "VENDOR_RETURN_PENDING",
      ].sort());
    });
  });

  describe("2. Conservation of Quantity Under Concurrent Split Attempts", () => {
    it("rejects over-allocation under concurrent approvals: 2 concurrent proposals of 6 on 10 received -> exactly 1 succeeds, 1 throws ConservationOfQuantityViolationError", async () => {
      if (!isDbConnected) return;

      // rmaConcurId has receivedQuantity = 10
      // Create Proposal A (6 units) and Proposal B (6 units)
      // Both individually valid (6 <= 10), but cumulative sum = 12 > 10.
      const proposalA = await createDispositionProposal({
        rmaId: rmaConcurId,
        requester: ebayOpGrace,
        items: [
          {
            rmaLineItemId: lineConcurId,
            channel: "RESTOCK",
            quantity: 6,
            targetLocationId: availBinLocId,
            conditionGrade: "GRADE_A",
          },
        ],
      });

      const proposalB = await createDispositionProposal({
        rmaId: rmaConcurId,
        requester: ebayOpGrace,
        items: [
          {
            rmaLineItemId: lineConcurId,
            channel: "RESTOCK",
            quantity: 6,
            targetLocationId: availBinLocId,
            conditionGrade: "GRADE_A",
          },
        ],
      });

      // Fire concurrent approvals simultaneously
      const results = await Promise.allSettled([
        approveDisposition({
          dispositionApprovalId: proposalA.dispositionApprovalId,
          approver: opsManagerBob,
        }),
        approveDisposition({
          dispositionApprovalId: proposalB.dispositionApprovalId,
          approver: opsManagerBob,
        }),
      ]);

      const fulfilled = results.filter((r) => r.status === "fulfilled");
      const rejected = results.filter((r) => r.status === "rejected");

      expect(fulfilled.length).toBe(1);
      expect(rejected.length).toBe(1);

      // The rejected one MUST be a ConservationOfQuantityViolationError
      const rejectionReason = (rejected[0] as PromiseRejectedResult).reason;
      expect(rejectionReason).toBeInstanceOf(ConservationOfQuantityViolationError);
      expect((rejectionReason as ConservationOfQuantityViolationError).statusCode).toBe(422);

      // Verify line item in DB: restockedQuantity must be EXACTLY 6 (<= 10)
      const [lineItem] = await db
        .select()
        .from(rmaLineItems)
        .where(eq(rmaLineItems.id, lineConcurId));
      expect(lineItem?.restockedQuantity).toBe(6);
    });

    it("verifies API route POST /api/disposition returns HTTP 422 for ConservationOfQuantityViolationError", async () => {
      if (!isDbConnected) return;

      activeSession = opsManagerBob;

      // Line item lineConcurId currently has restockedQuantity = 6, receivedQuantity = 10.
      // Requesting 5 units: 6 + 5 = 11 > 10 -> MUST throw ConservationOfQuantityViolationError (HTTP 422).
      const req = new NextRequest("http://localhost:3000/api/disposition", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rmaId: rmaConcurId,
          items: [
            {
              rmaLineItemId: lineConcurId,
              channel: "RESTOCK",
              quantity: 5,
              targetLocationId: availBinLocId,
              conditionGrade: "GRADE_A",
            },
          ],
        }),
      });

      const res = await createDispositionApiHandler(req);
      const json = await res.json();

      expect(res.status, JSON.stringify(json)).toBe(422);
      expect(json.code).toBe("CONSERVATION_OF_QUANTITY_VIOLATION");
    });

    it("verifies API route POST /api/disposition returns HTTP 422 for InvalidRmaStateForDispositionError", async () => {
      if (!isDbConnected) return;

      activeSession = opsManagerBob;

      // rmaDraftId is in DRAFT status -> cannot propose disposition (HTTP 422)
      const req = new NextRequest("http://localhost:3000/api/disposition", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rmaId: rmaDraftId,
          items: [
            {
              rmaLineItemId: lineDraftId,
              channel: "RESTOCK",
              quantity: 1,
              targetLocationId: availBinLocId,
              conditionGrade: "GRADE_A",
            },
          ],
        }),
      });

      const res = await createDispositionApiHandler(req);
      const json = await res.json();

      expect(res.status, JSON.stringify(json)).toBe(422);
      expect(json.code).toBe("INVALID_RMA_STATE_FOR_DISPOSITION");
    });
  });

  // 3. SEPARATION OF DUTIES (SoD): WAREHOUSE_STAFF CANNOT SELF-APPROVE (HTTP 409)
  describe("3. Separation of Duties: Inspector Cannot Self-Approve", () => {
    it("rejects inspector self-approval attempt: inspectorAlice who graded lineSplit6Id cannot approve proposal", async () => {
      if (!isDbConnected) return;

      // Create a fresh proposal on rmaConcurId (inspected by inspectorAlice)
      const proposal = await createDispositionProposal({
        rmaId: rmaConcurId,
        requester: opsManagerBob,
        items: [
          {
            rmaLineItemId: lineConcurId,
            channel: "RESTOCK",
            quantity: 1,
            targetLocationId: availBinLocId,
            conditionGrade: "GRADE_A",
          },
        ],
      });

      // inspectorAlice attempts approval
      await expect(
        approveDisposition({
          dispositionApprovalId: proposal.dispositionApprovalId,
          approver: inspectorAlice,
        })
      ).rejects.toThrow(SoDViolationError);
    });

    it("verifies API route POST /api/disposition/[id]/approve returns HTTP 409 for SoDViolationError", async () => {
      if (!isDbConnected) return;

      // Create a fresh test proposal on rmaConcurId (inspected by inspectorAlice)
      const proposal = await createDispositionProposal({
        rmaId: rmaConcurId,
        requester: superAdminCarol,
        items: [
          {
            rmaLineItemId: lineConcurId,
            channel: "RESTOCK",
            quantity: 1,
            targetLocationId: availBinLocId,
            conditionGrade: "GRADE_A",
          },
        ],
      });

      // Attempt approval as inspectorAlice (who inspected lineConcurId)
      // Even if role was elevated or attempted, SoD blocks it
      const elevatedAlice: UserSessionContext = {
        ...inspectorAlice,
        role: ROLES.MANAGER, // Pretend inspector has approval permission
      };
      activeSession = elevatedAlice;

      const req = new NextRequest(`http://localhost:3000/api/disposition/${proposal.dispositionApprovalId}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "APPROVE" }),
      });

      const res = await approveDispositionApiHandler(req, {
        params: Promise.resolve({ id: proposal.dispositionApprovalId }),
      });
      const json = await res.json();

      expect(res.status).toBe(409);
      expect(json.code).toBe("SOD_VIOLATION");
    });

    it("rejects proposal requester self-approval bypass attempt (HTTP 409 SoD)", async () => {
      if (!isDbConnected) return;

      // opsManagerBob creates a proposal
      const proposal = await createDispositionProposal({
        rmaId: rmaConcurId,
        requester: opsManagerBob,
        items: [
          {
            rmaLineItemId: lineConcurId,
            channel: "RESTOCK",
            quantity: 1,
            targetLocationId: availBinLocId,
            conditionGrade: "GRADE_A",
          },
        ],
      });

      // opsManagerBob attempts to self-approve own proposal
      activeSession = opsManagerBob;

      const req = new NextRequest(`http://localhost:3000/api/disposition/${proposal.dispositionApprovalId}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "APPROVE" }),
      });

      const res = await approveDispositionApiHandler(req, {
        params: Promise.resolve({ id: proposal.dispositionApprovalId }),
      });
      const json = await res.json();

      expect(res.status).toBe(409);
      expect(json.code).toBe("SOD_VIOLATION");
    });
  });

  describe("4. Scrap Approval Authorization", () => {
    it("blocks non-authorized users (Receiving, Shipping, eBay Op, Inventory Ctrl, Viewer) from approving Scrap channel", async () => {
      if (!isDbConnected) return;

      // Propose scrap allocation on rmaConcurId
      const proposal = await createDispositionProposal({
        rmaId: rmaConcurId,
        requester: ebayOpGrace,
        items: [
          {
            rmaLineItemId: lineConcurId,
            channel: "SCRAP",
            quantity: 1,
            targetLocationId: scrapCageId,
            scrapReason: "Severe degradation",
          },
        ],
      });

      const unauthorizedUsers = [
        receivingDave,
        shippingEve,
        ebayOpGrace,
        invCtrlFrank,
        viewerHeidi,
      ];

      for (const unauthorizedUser of unauthorizedUsers) {
        activeSession = unauthorizedUser;

        const req = new NextRequest(
          `http://localhost:3000/api/disposition/${proposal.dispositionApprovalId}/approve`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "APPROVE" }),
          }
        );

        const res = await approveDispositionApiHandler(req, {
          params: Promise.resolve({ id: proposal.dispositionApprovalId }),
        });

        expect(res.status).toBe(403);
      }
    });

    it("allows authorized Operations Manager to approve Scrap channel and stamps scrapAuthorizedBy", async () => {
      if (!isDbConnected) return;

      // Propose scrap allocation
      const proposal = await createDispositionProposal({
        rmaId: rmaConcurId,
        requester: ebayOpGrace,
        items: [
          {
            rmaLineItemId: lineConcurId,
            channel: "SCRAP",
            quantity: 1,
            targetLocationId: scrapCageId,
            scrapReason: "Punctured cell",
          },
        ],
      });

      // Operations Manager approves
      activeSession = opsManagerBob;

      const req = new NextRequest(
        `http://localhost:3000/api/disposition/${proposal.dispositionApprovalId}/approve`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "APPROVE" }),
        }
      );

      const res = await approveDispositionApiHandler(req, {
        params: Promise.resolve({ id: proposal.dispositionApprovalId }),
      });
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(json.success).toBe(true);
      expect(json.data.status).toBe("APPROVED");

      // Verify DB record has scrapAuthorizedBy set to opsManagerBob.userId
      const [scrapItem] = await db
        .select()
        .from(dispositionItems)
        .where(
          and(
            eq(dispositionItems.dispositionApprovalId, proposal.dispositionApprovalId),
            eq(dispositionItems.dispositionChannel, "SCRAP")
          )
        );

      expect(scrapItem?.scrapAuthorizedBy).toBe(opsManagerBob.userId);
      expect(scrapItem?.targetInventoryState).toBe("SCRAP_PENDING");
    });
  });

  describe("5. Relist Double-Selling Prevention", () => {
    it("locks relisted stock into RESERVED_FOR_LISTING and strictly excludes from available inventory", async () => {
      if (!isDbConnected) return;

      // Check current sellable available stock for skuSplit6
      // Initially, 2 units RESTOCK (AVAILABLE) and 2 units RELIST (RESERVED_FOR_LISTING)
      const sellable = await getSellableAvailableStock(skuSplit6);
      expect(sellable).toBe(2);

      const reserved = await getReservedForListingStock(skuSplit6);
      expect(reserved).toBe(2);

      // Release 1 reserved relist unit back to AVAILABLE
      await releaseRelistReservation({
        sku: skuSplit6,
        quantity: 1,
        locationId: availBinLocId,
        actorId: opsManagerBob.userId,
        reason: "Delisted from eBay",
        idempotencyKey: `DELIST-CHAL-${Date.now()}`,
      });

      // Sellable must now be 3, reserved must now be 1
      const sellableAfter = await getSellableAvailableStock(skuSplit6);
      expect(sellableAfter).toBe(3);

      const reservedAfter = await getReservedForListingStock(skuSplit6);
      expect(reservedAfter).toBe(1);
    });
  });
});
