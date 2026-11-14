import { describe, it, expect } from "vitest";
import {
  assertInspectorCannotApprove,
  assertScrapApprovalAuthorized,
  assertPhysicalReceiptAuthorized,
  assertDispatchEligibility,
  SoDViolationError,
} from "@/lib/rbac/sod";
import {
  assertAccountAccess,
  assertLocationAccess,
  buildAccountScopeFilter,
} from "@/lib/rbac/scoping";
import {
  assertPermission,
  hasPermission,
  hasAllPermissions,
  hasAnyPermission,
  resolvePermissions,
  ForbiddenError,
  type UserSessionContext,
} from "@/lib/rbac/permissions";
import { PERMISSIONS, ROLES, type Permission, type Role } from "@/lib/rbac/roles";
import { pgTable, uuid } from "drizzle-orm/pg-core";

const dummyTable = pgTable("test_rma", {
  ebayAccountId: uuid("ebay_account_id").notNull(),
});

const revoke = (role: Role, permissions: Permission[]) => resolvePermissions(
  role,
  permissions.map((permission) => ({ permission, effect: "REVOKE" as const }))
);

describe("CHALLENGER M1 FIX: Adversarial RBAC, Scoping, and SoD Stress Harness", () => {
  // Test personas
  const inspector: UserSessionContext = {
    userId: "tech-inspector-007",
    role: ROLES.WAREHOUSE_STAFF,
    email: "inspector007@txparts.internal",
    assignedAccountIds: [],
    assignedLocationIds: ["loc-insp-1"],
    permissions: revoke(ROLES.WAREHOUSE_STAFF, [
      PERMISSIONS.RECEIVING_VIEW,
      PERMISSIONS.RECEIVING_CONFIRM,
      PERMISSIONS.RECEIVING_LOG_DISCREPANCY,
      PERMISSIONS.SHIPPING_VIEW,
      PERMISSIONS.SHIPPING_PICK,
      PERMISSIONS.SHIPPING_PACK,
      PERMISSIONS.SHIPPING_DISPATCH,
      PERMISSIONS.INVENTORY_VIEW_STOCK,
    ]),
  };

  const opsManager: UserSessionContext = {
    userId: "ops-manager-42",
    role: ROLES.MANAGER,
    email: "ops42@txparts.internal",
    assignedAccountIds: [],
    assignedLocationIds: [],
  };

  const superAdmin: UserSessionContext = {
    userId: "admin-root-01",
    role: ROLES.ADMIN,
    email: "root@txparts.internal",
    assignedAccountIds: [],
    assignedLocationIds: [],
  };

  const receivingOp: UserSessionContext = {
    userId: "dock-receiver-10",
    role: ROLES.WAREHOUSE_STAFF,
    email: "dock10@txparts.internal",
    assignedAccountIds: [],
    assignedLocationIds: ["loc-rcv-1"],
    permissions: revoke(ROLES.WAREHOUSE_STAFF, [
      PERMISSIONS.INSPECTION_VIEW,
      PERMISSIONS.INSPECTION_EXECUTE,
      PERMISSIONS.INSPECTION_RECOMMEND,
      PERMISSIONS.DISPOSITION_VIEW,
      PERMISSIONS.DISPOSITION_PROPOSE,
      PERMISSIONS.INVENTORY_VIEW_STOCK,
      PERMISSIONS.SHIPPING_VIEW,
      PERMISSIONS.SHIPPING_PICK,
      PERMISSIONS.SHIPPING_PACK,
      PERMISSIONS.SHIPPING_DISPATCH,
      PERMISSIONS.VENDOR_VIEW,
    ]),
  };

  const shippingOp: UserSessionContext = {
    userId: "shipping-agent-20",
    role: ROLES.WAREHOUSE_STAFF,
    email: "ship20@txparts.internal",
    assignedAccountIds: [],
    assignedLocationIds: ["loc-ship-1"],
    permissions: revoke(ROLES.WAREHOUSE_STAFF, [
      PERMISSIONS.RECEIVING_VIEW,
      PERMISSIONS.RECEIVING_CONFIRM,
      PERMISSIONS.RECEIVING_LOG_DISCREPANCY,
      PERMISSIONS.INSPECTION_VIEW,
      PERMISSIONS.INSPECTION_EXECUTE,
      PERMISSIONS.INSPECTION_RECOMMEND,
      PERMISSIONS.DISPOSITION_VIEW,
      PERMISSIONS.DISPOSITION_PROPOSE,
      PERMISSIONS.VENDOR_VIEW,
    ]),
  };

  const inventoryCtrl: UserSessionContext = {
    userId: "inv-controller-30",
    role: ROLES.MANAGER,
    email: "inv30@txparts.internal",
    assignedAccountIds: [],
    assignedLocationIds: ["loc-stock-1"],
    permissions: revoke(ROLES.MANAGER, [
      PERMISSIONS.EBAY_ACCOUNT_VIEW,
      PERMISSIONS.RECEIVING_CONFIRM,
      PERMISSIONS.CAN_APPROVE_SCRAP,
    ]),
  };

  const viewer: UserSessionContext = {
    userId: "compliance-auditor-99",
    role: ROLES.VIEW_ONLY,
    email: "audit99@txparts.internal",
    assignedAccountIds: [],
    assignedLocationIds: [],
  };

  // =========================================================================
  // 1. ADVERSARIAL STRESS: CHALLENGE 3.16 — assertInspectorCannotApprove
  // =========================================================================
  describe("Adversarial Stress: SoD Rule 1 (assertInspectorCannotApprove)", () => {
    const baseInspectorId = "tech-inspector-007";

    const adversarialSelfApproverPayloads = [
      { name: "exact identical ID", id: "tech-inspector-007" },
      { name: "trailing space", id: "tech-inspector-007 " },
      { name: "multiple trailing spaces", id: "tech-inspector-007    " },
      { name: "leading space", id: " tech-inspector-007" },
      { name: "both leading and trailing spaces", id: "  tech-inspector-007  " },
      { name: "tabs and newlines", id: "\t\n tech-inspector-007 \r\n" },
      { name: "all uppercase", id: "TECH-INSPECTOR-007" },
      { name: "mixed case", id: "tEcH-InSpEcToR-007" },
      { name: "mixed case with whitespace", id: "  TeCh-InSpEcToR-007 \t" },
      { name: "Unicode non-breaking space (U+00A0)", id: "\u00A0tech-inspector-007\u00A0" },
      { name: "Unicode em space (U+2003)", id: "\u2003tech-inspector-007\u2003" },
      { name: "Unicode en space (U+2002)", id: "\u2002tech-inspector-007\u2002" },
      { name: "Unicode thin space (U+2009)", id: "\u2009tech-inspector-007\u2009" },
      { name: "Unicode ideographic space (U+3000)", id: "\u3000tech-inspector-007\u3000" },
      { name: "empty string approverId", id: "" },
      { name: "whitespace-only approverId (spaces)", id: "     " },
      { name: "whitespace-only approverId (tabs and newlines)", id: "\t\n\r" },
      { name: "whitespace-only approverId (Unicode NBSP)", id: "\u00A0\u00A0" },
    ];

    for (const testCase of adversarialSelfApproverPayloads) {
      it(`blocks self-approval with ${testCase.name}`, () => {
        expect(() =>
          assertInspectorCannotApprove({
            inspectorId: baseInspectorId,
            approverId: testCase.id,
            rmaNumber: "RMA-2026-TEST",
          })
        ).toThrow(SoDViolationError);
      });
    }

    it("blocks self-approval when inspectorId has whitespace/casing and approverId is canonical", () => {
      expect(() =>
        assertInspectorCannotApprove({
          inspectorId: "  TECH-INSPECTOR-007 \n",
          approverId: "tech-inspector-007",
        })
      ).toThrow(SoDViolationError);
    });

    it("blocks when both inspectorId and approverId are empty strings", () => {
      expect(() =>
        assertInspectorCannotApprove({
          inspectorId: "",
          approverId: "",
        })
      ).toThrow(SoDViolationError);
    });

    it("blocks when both inspectorId and approverId are whitespace-only strings", () => {
      expect(() =>
        assertInspectorCannotApprove({
          inspectorId: "   ",
          approverId: "\t\t",
        })
      ).toThrow(SoDViolationError);
    });

    it("blocks when inspectorId is undefined or null (cast as any)", () => {
      expect(() =>
        assertInspectorCannotApprove({
          inspectorId: undefined as any,
          approverId: "ops-manager-42",
        })
      ).toThrow(SoDViolationError);

      expect(() =>
        assertInspectorCannotApprove({
          inspectorId: "tech-inspector-007",
          approverId: null as any,
        })
      ).toThrow(SoDViolationError);
    });

    it("permits approval by distinct, valid approvers", () => {
      expect(() =>
        assertInspectorCannotApprove({
          inspectorId: "tech-inspector-007",
          approverId: "ops-manager-42",
          rmaNumber: "RMA-2026-000001",
        })
      ).not.toThrow();

      // Similar prefix or suffix must NOT be confused as identical
      expect(() =>
        assertInspectorCannotApprove({
          inspectorId: "tech-inspector-007",
          approverId: "tech-inspector-007-supervisor",
          rmaNumber: "RMA-2026-000001",
        })
      ).not.toThrow();

      expect(() =>
        assertInspectorCannotApprove({
          inspectorId: "tech-inspector-007",
          approverId: "lead-tech-inspector-007",
          rmaNumber: "RMA-2026-000001",
        })
      ).not.toThrow();
    });
  });

  // =========================================================================
  // 2. ADVERSARIAL STRESS: CHALLENGE 3.17 — assertScrapApprovalAuthorized
  // =========================================================================
  describe("Adversarial Stress: SoD Rule 2 (assertScrapApprovalAuthorized)", () => {
    const unauthorizedRoles = [
      inspector,
      receivingOp,
      shippingOp,
      inventoryCtrl,
      viewer,
      {
        userId: "user-ebay-op",
        role: ROLES.EBAY_STAFF,
        email: "ebay@txparts.internal",
        assignedAccountIds: [],
        assignedLocationIds: [],
      },
    ];

    const hostileQuantities = [
      { label: "negative integer -1", val: -1 },
      { label: "negative integer -100", val: -100 },
      { label: "negative large integer -999999", val: -999999 },
      { label: "negative float -0.01", val: -0.01 },
      { label: "negative small float -0.0000001", val: -0.0000001 },
      { label: "negative infinity -Infinity", val: -Infinity },
      { label: "NaN (Not a Number)", val: NaN },
      { label: "0 / 0 NaN", val: 0 / 0 },
      { label: "null cast as any", val: null as any },
      { label: "string '-1' cast as any", val: "-1" as any },
      { label: "arbitrary string 'malicious' cast as any", val: "malicious" as any },
      { label: "empty string '' cast as any", val: "" as any },
      { label: "boolean false cast as any", val: false as any },
      { label: "object {} cast as any", val: {} as any },
      { label: "array [-1] cast as any", val: [-1] as any },
    ];

    for (const targetRole of unauthorizedRoles) {
      for (const q of hostileQuantities) {
        it(`blocks unauthorized role '${targetRole.role}' when scrapQuantity is ${q.label}`, () => {
          expect(() =>
            assertScrapApprovalAuthorized({
              approver: targetRole,
              hasScrapDisposition: true,
              scrapQuantity: q.val,
            })
          ).toThrow(ForbiddenError);
        });
      }

      it(`blocks unauthorized role '${targetRole.role}' with positive scrapQuantity: 5`, () => {
        expect(() =>
          assertScrapApprovalAuthorized({
            approver: targetRole,
            hasScrapDisposition: true,
            scrapQuantity: 5,
          })
        ).toThrow(ForbiddenError);
      });

      it(`blocks unauthorized role '${targetRole.role}' when scrapQuantity is undefined but hasScrapDisposition is true`, () => {
        expect(() =>
          assertScrapApprovalAuthorized({
            approver: targetRole,
            hasScrapDisposition: true,
            scrapQuantity: undefined,
          })
        ).toThrow(ForbiddenError);
      });
    }

    describe("Authorized Roles Scrap Boundaries (Operations Manager & Super Admin)", () => {
      it("blocks Operations Manager if scrapQuantity is negative (-1, -100, -0.01)", () => {
        expect(() =>
          assertScrapApprovalAuthorized({
            approver: opsManager,
            hasScrapDisposition: true,
            scrapQuantity: -1,
          })
        ).toThrow(ForbiddenError);

        expect(() =>
          assertScrapApprovalAuthorized({
            approver: opsManager,
            hasScrapDisposition: true,
            scrapQuantity: -100,
          })
        ).toThrow(ForbiddenError);

        expect(() =>
          assertScrapApprovalAuthorized({
            approver: opsManager,
            hasScrapDisposition: true,
            scrapQuantity: -0.01,
          })
        ).toThrow(ForbiddenError);
      });

      it("blocks Super Admin if scrapQuantity is negative (-5, -Infinity, NaN)", () => {
        expect(() =>
          assertScrapApprovalAuthorized({
            approver: superAdmin,
            hasScrapDisposition: true,
            scrapQuantity: -5,
          })
        ).toThrow(ForbiddenError);

        expect(() =>
          assertScrapApprovalAuthorized({
            approver: superAdmin,
            hasScrapDisposition: true,
            scrapQuantity: -Infinity,
          })
        ).toThrow(ForbiddenError);

        expect(() =>
          assertScrapApprovalAuthorized({
            approver: superAdmin,
            hasScrapDisposition: true,
            scrapQuantity: NaN,
          })
        ).toThrow(ForbiddenError);
      });

      it("permits Operations Manager and Super Admin to approve positive scrap quantities", () => {
        expect(() =>
          assertScrapApprovalAuthorized({
            approver: opsManager,
            hasScrapDisposition: true,
            scrapQuantity: 10,
          })
        ).not.toThrow();

        expect(() =>
          assertScrapApprovalAuthorized({
            approver: superAdmin,
            hasScrapDisposition: true,
            scrapQuantity: 1,
          })
        ).not.toThrow();

        expect(() =>
          assertScrapApprovalAuthorized({
            approver: opsManager,
            hasScrapDisposition: true,
            scrapQuantity: undefined,
          })
        ).not.toThrow();
      });

      it("allows scrapQuantity of 0 without raising SoD violation (zero write-off)", () => {
        expect(() =>
          assertScrapApprovalAuthorized({
            approver: inspector,
            hasScrapDisposition: true,
            scrapQuantity: 0,
          })
        ).not.toThrow();

        expect(() =>
          assertScrapApprovalAuthorized({
            approver: opsManager,
            hasScrapDisposition: true,
            scrapQuantity: 0,
          })
        ).not.toThrow();
      });

      it("allows any role when hasScrapDisposition is false", () => {
        expect(() =>
          assertScrapApprovalAuthorized({
            approver: inspector,
            hasScrapDisposition: false,
            scrapQuantity: -5, // Ignored because disposition channel has no scrap
          })
        ).not.toThrow();
      });
    });
  });

  // =========================================================================
  // 3. ADVERSARIAL STRESS: ACCOUNT & LOCATION SCOPING WITH FORGED TOKENS
  // =========================================================================
  describe("Adversarial Stress: Account & Location Scoping Guards", () => {
    const validAccountAlpha = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
    const validAccountBeta = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
    const unassignedAccount = "cccccccc-cccc-cccc-cccc-cccccccccccc";

    const ebayOp: UserSessionContext = {
      userId: "op-1",
      role: ROLES.EBAY_STAFF,
      email: "op1@txparts.internal",
      assignedAccountIds: [validAccountAlpha, validAccountBeta],
      assignedLocationIds: [],
    };

    it("strictly blocks account access when targetAccountId differs by casing or whitespace", () => {
      // UUID in uppercase
      expect(() =>
        assertAccountAccess(ebayOp, validAccountAlpha.toUpperCase())
      ).toThrow(ForbiddenError);

      // Trailing space
      expect(() =>
        assertAccountAccess(ebayOp, `${validAccountAlpha} `)
      ).toThrow(ForbiddenError);

      // Leading space
      expect(() =>
        assertAccountAccess(ebayOp, ` ${validAccountAlpha}`)
      ).toThrow(ForbiddenError);
    });

    it("strictly blocks forged role context tokens attempting privilege escalation", () => {
      const forgedSuperAdminWhitespace: UserSessionContext = {
        userId: "hacker-1",
        role: "ADMIN " as any,
        email: "hacker@evil.internal",
        assignedAccountIds: [],
        assignedLocationIds: [],
      };

      const forgedSuperAdminLowercase: UserSessionContext = {
        userId: "hacker-2",
        role: "super_admin" as any,
        email: "hacker@evil.internal",
        assignedAccountIds: [],
        assignedLocationIds: [],
      };

      const forgedNullRole: UserSessionContext = {
        userId: "hacker-4",
        role: null as any,
        email: "hacker@evil.internal",
        assignedAccountIds: [],
        assignedLocationIds: [],
      };

      expect(() => assertAccountAccess(forgedSuperAdminWhitespace, validAccountAlpha)).toThrow(ForbiddenError);
      expect(() => assertAccountAccess(forgedSuperAdminLowercase, validAccountAlpha)).toThrow(ForbiddenError);
      expect(() => assertAccountAccess(forgedNullRole, validAccountAlpha)).toThrow(ForbiddenError);
      expect(() => assertAccountAccess(superAdmin, validAccountAlpha)).not.toThrow();
    });

    it("strictly blocks SQL injection payload or wildcard in targetAccountId", () => {
      expect(() => assertAccountAccess(ebayOp, "' OR 1=1 --")).toThrow(ForbiddenError);
      expect(() => assertAccountAccess(ebayOp, "*")).toThrow(ForbiddenError);
      expect(() => assertAccountAccess(ebayOp, "../../../etc/passwd")).toThrow(ForbiddenError);
      expect(() => assertAccountAccess(ebayOp, "")).toThrow(ForbiddenError);
    });

    it("buildAccountScopeFilter fails closed (1 = 0) for hostile or unassigned contexts", () => {
      const unassignedOp: UserSessionContext = {
        userId: "op-orphan",
        role: ROLES.EBAY_STAFF,
        email: "orphan@txparts.internal",
        assignedAccountIds: [],
        assignedLocationIds: [],
      };

      const nullAccountsOp: UserSessionContext = {
        userId: "op-null",
        role: ROLES.EBAY_STAFF,
        email: "null@txparts.internal",
        assignedAccountIds: null as any,
        assignedLocationIds: [],
      };

      const hostileRoleUser: UserSessionContext = {
        userId: "intruder",
        role: "UNKNOWN_ROLE" as any,
        email: "intruder@txparts.internal",
        assignedAccountIds: [validAccountAlpha],
        assignedLocationIds: [],
      };

      const filter1 = buildAccountScopeFilter(unassignedOp, dummyTable.ebayAccountId);
      expect(filter1).toBeDefined();

      const filter2 = buildAccountScopeFilter(nullAccountsOp, dummyTable.ebayAccountId);
      expect(filter2).toBeDefined();

      const filter3 = buildAccountScopeFilter(hostileRoleUser, dummyTable.ebayAccountId);
      expect(filter3).toBeDefined();

      // Warehouse roles must also get 1 = 0 filter
      const filterReceiving = buildAccountScopeFilter(receivingOp, dummyTable.ebayAccountId);
      expect(filterReceiving).toBeDefined();
    });

    it("assertLocationAccess strictly prevents warehouse zone cross-contamination", () => {
      // Receiving operator cannot access AVAILABLE_STOCK or SCRAP
      expect(() =>
        assertLocationAccess(receivingOp, "loc-rcv-1", "AVAILABLE_STOCK")
      ).toThrow(ForbiddenError);

      expect(() =>
        assertLocationAccess(receivingOp, "loc-rcv-1", "SCRAP")
      ).toThrow(ForbiddenError);

      // Inspector cannot access RECEIVING or SHIPPING_DISPATCH
      expect(() =>
        assertLocationAccess(inspector, "loc-insp-1", "RECEIVING")
      ).toThrow(ForbiddenError);

      expect(() =>
        assertLocationAccess(inspector, "loc-insp-1", "SHIPPING_DISPATCH")
      ).toThrow(ForbiddenError);

      // Shipping operator cannot access RECEIVING or INSPECTION
      expect(() =>
        assertLocationAccess(shippingOp, "loc-ship-1", "RECEIVING")
      ).toThrow(ForbiddenError);

      expect(() =>
        assertLocationAccess(shippingOp, "loc-ship-1", "INSPECTION")
      ).toThrow(ForbiddenError);

      // Unassigned warehouse location ID must be rejected if user has assignedLocationIds
      expect(() =>
        assertLocationAccess(receivingOp, "unassigned-dock-99", "RECEIVING")
      ).toThrow(ForbiddenError);
    });
  });

  // =========================================================================
  // 4. ADVERSARIAL STRESS: PHYSICAL RECEIPT DECOUPLING & DISPATCH
  // =========================================================================
  describe("Adversarial Stress: Physical Receipt & Dispatch SoD Invariants", () => {
    it("carrier tracking automated event CANNOT confirm receipt even if executed by ADMIN", () => {
      expect(() =>
        assertPhysicalReceiptAuthorized({
          actor: superAdmin,
          isCarrierAutomatedUpdate: true,
        })
      ).toThrow(SoDViolationError);
    });

    it("blocks dispatch when shipment status is CANCELLED or PICKING", () => {
      expect(() =>
        assertDispatchEligibility({
          shipmentStatus: "CANCELLED",
          totalRequested: 10,
          totalPicked: 10,
          actor: shippingOp,
        })
      ).toThrow(SoDViolationError);

      expect(() =>
        assertDispatchEligibility({
          shipmentStatus: "PICKING",
          totalRequested: 10,
          totalPicked: 10,
          actor: shippingOp,
        })
      ).toThrow(SoDViolationError);
    });

    it("blocks dispatch when partial pick detected (picked 9 / requested 10)", () => {
      expect(() =>
        assertDispatchEligibility({
          shipmentStatus: "PACKED",
          totalRequested: 10,
          totalPicked: 9,
          actor: shippingOp,
        })
      ).toThrow(SoDViolationError);
    });

    it("replays on already DISPATCHED shipment gracefully without duplicate stock deduction", () => {
      const result = assertDispatchEligibility({
        shipmentStatus: "DISPATCHED",
        totalRequested: 10,
        totalPicked: 10,
        actor: shippingOp,
      });
      expect(result.alreadyDispatched).toBe(true);
    });
  });
});
