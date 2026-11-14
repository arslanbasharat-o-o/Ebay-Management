import { describe, it, expect, vi } from "vitest";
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
import {
  assertInspectorCannotApprove,
  assertScrapApprovalAuthorized,
  assertPhysicalReceiptAuthorized,
  assertDispatchEligibility,
  SoDViolationError,
} from "@/lib/rbac/sod";
import { redactSensitiveData } from "@/lib/audit/redactor";
import { recordAuditLog, type AuditLogInput } from "@/lib/audit/logger";
import { pgTable, uuid } from "drizzle-orm/pg-core";

const mockRmaTable = pgTable("mock_rmas", {
  ebayAccountId: uuid("ebay_account_id").notNull(),
});

const revoke = (role: Role, permissions: Permission[]) => resolvePermissions(
  role,
  permissions.map((permission) => ({ permission, effect: "REVOKE" as const }))
);

describe("Milestone 1 Adversarial Challenge: RBAC, Scoping, SoD & Audit Redaction", () => {
  // Common personas for adversarial testing
  const acctAlpha = "11111111-1111-1111-1111-111111111111";
  const acctBeta = "22222222-2222-2222-2222-222222222222";
  const acctGammaUnassigned = "99999999-9999-9999-9999-999999999999";

  const locDock1 = "loc-dock-001";
  const locInspectionBay = "loc-insp-001";
  const locAvailableStock = "loc-stock-001";
  const locScrapCage = "loc-scrap-001";
  const locShippingDock = "loc-ship-001";

  const ebayOperatorAlphaBeta: UserSessionContext = {
    userId: "user-op-alpha-beta",
    role: ROLES.EBAY_STAFF,
    email: "operator.ab@txparts.internal",
    assignedAccountIds: [acctAlpha, acctBeta],
    assignedLocationIds: [],
  };

  const ebayOperatorOrphan: UserSessionContext = {
    userId: "user-op-orphan",
    role: ROLES.EBAY_STAFF,
    email: "orphan@txparts.internal",
    assignedAccountIds: [],
    assignedLocationIds: [],
  };

  const superAdmin: UserSessionContext = {
    userId: "user-super-admin",
    role: ROLES.ADMIN,
    email: "super.admin@txparts.internal",
    assignedAccountIds: [],
    assignedLocationIds: [],
  };

  const opsManager: UserSessionContext = {
    userId: "user-ops-mgr",
    role: ROLES.MANAGER,
    email: "ops.mgr@txparts.internal",
    assignedAccountIds: [],
    assignedLocationIds: [],
  };

  const receivingOp: UserSessionContext = {
    userId: "user-rcv-dock",
    role: ROLES.WAREHOUSE_STAFF,
    email: "dock.rcv@txparts.internal",
    assignedAccountIds: [],
    assignedLocationIds: [locDock1],
    permissions: revoke(ROLES.WAREHOUSE_STAFF, [
      PERMISSIONS.INSPECTION_VIEW, PERMISSIONS.INSPECTION_EXECUTE, PERMISSIONS.INSPECTION_RECOMMEND,
      PERMISSIONS.DISPOSITION_VIEW, PERMISSIONS.DISPOSITION_PROPOSE,
      PERMISSIONS.SHIPPING_VIEW, PERMISSIONS.SHIPPING_PICK, PERMISSIONS.SHIPPING_PACK, PERMISSIONS.SHIPPING_DISPATCH,
      PERMISSIONS.VENDOR_VIEW,
      PERMISSIONS.INVENTORY_VIEW_STOCK,
    ]),
  };

  const inspectorUser: UserSessionContext = {
    userId: "user-insp-tech",
    role: ROLES.WAREHOUSE_STAFF,
    email: "tech.insp@txparts.internal",
    assignedAccountIds: [],
    assignedLocationIds: [locInspectionBay],
    permissions: revoke(ROLES.WAREHOUSE_STAFF, [
      PERMISSIONS.RECEIVING_VIEW, PERMISSIONS.RECEIVING_CONFIRM, PERMISSIONS.RECEIVING_LOG_DISCREPANCY,
      PERMISSIONS.SHIPPING_VIEW, PERMISSIONS.SHIPPING_PICK, PERMISSIONS.SHIPPING_PACK, PERMISSIONS.SHIPPING_DISPATCH,
      PERMISSIONS.INVENTORY_VIEW_STOCK,
    ]),
  };

  const inventoryCtrl: UserSessionContext = {
    userId: "user-inv-ctrl",
    role: ROLES.MANAGER,
    email: "inv.ctrl@txparts.internal",
    assignedAccountIds: [],
    assignedLocationIds: [locAvailableStock],
    permissions: revoke(ROLES.MANAGER, [
      PERMISSIONS.EBAY_ACCOUNT_VIEW, PERMISSIONS.CAN_APPROVE_SCRAP,
      PERMISSIONS.RECEIVING_CONFIRM, PERMISSIONS.SHIPPING_DISPATCH,
      PERMISSIONS.DISPOSITION_APPROVE,
    ]),
  };

  const shippingOp: UserSessionContext = {
    userId: "user-ship-dock",
    role: ROLES.WAREHOUSE_STAFF,
    email: "ship.dock@txparts.internal",
    assignedAccountIds: [],
    assignedLocationIds: [locShippingDock],
    permissions: revoke(ROLES.WAREHOUSE_STAFF, [
      PERMISSIONS.RECEIVING_VIEW, PERMISSIONS.RECEIVING_CONFIRM, PERMISSIONS.RECEIVING_LOG_DISCREPANCY,
      PERMISSIONS.INSPECTION_VIEW, PERMISSIONS.INSPECTION_EXECUTE, PERMISSIONS.INSPECTION_RECOMMEND,
      PERMISSIONS.DISPOSITION_VIEW, PERMISSIONS.DISPOSITION_PROPOSE, PERMISSIONS.VENDOR_VIEW,
    ]),
  };

  const viewerUser: UserSessionContext = {
    userId: "user-auditor",
    role: ROLES.VIEW_ONLY,
    email: "auditor@txparts.internal",
    assignedAccountIds: [],
    assignedLocationIds: [],
  };

  // ============================================================================
  // SUITE 1: ACCOUNT-LEVEL & LOCATION-LEVEL SCOPING ADVERSARIAL CHALLENGES
  // ============================================================================
  describe("Suite 1: Adversarial Account & Location Scoping", () => {
    it("CHALLENGE 1.1: EBAY_STAFF cannot access unassigned account Gamma", () => {
      expect(() =>
        assertAccountAccess(ebayOperatorAlphaBeta, acctGammaUnassigned, "view returns")
      ).toThrow(ForbiddenError);
    });

    it("CHALLENGE 1.2: EBAY_STAFF with empty assigned accounts is denied all account access", () => {
      expect(() => assertAccountAccess(ebayOperatorOrphan, acctAlpha)).toThrow(ForbiddenError);
      expect(() => assertAccountAccess(ebayOperatorOrphan, acctBeta)).toThrow(ForbiddenError);
      expect(() => assertAccountAccess(ebayOperatorOrphan, acctGammaUnassigned)).toThrow(
        ForbiddenError
      );
    });

    it("CHALLENGE 1.3: EBAY_STAFF with undefined assigned accounts is denied access gracefully", () => {
      const brokenOperator = {
        ...ebayOperatorAlphaBeta,
        assignedAccountIds: undefined as unknown as string[],
      };
      expect(() => assertAccountAccess(brokenOperator, acctAlpha)).toThrow(ForbiddenError);
    });

    it("CHALLENGE 1.4: Warehouse operational roles are strictly denied direct eBay account operations", () => {
      const warehousePersonas = [receivingOp, inspectorUser, inventoryCtrl, shippingOp];
      for (const persona of warehousePersonas) {
        expect(() =>
          assertAccountAccess(persona, acctAlpha, "create RMA return")
        ).toThrow(ForbiddenError);
      }
    });

    it("CHALLENGE 1.5: Global roles (ADMIN, MANAGER, VIEW_ONLY) have universal account access", () => {
      const globalPersonas = [superAdmin, opsManager, viewerUser];
      for (const persona of globalPersonas) {
        expect(() => assertAccountAccess(persona, acctAlpha)).not.toThrow();
        expect(() => assertAccountAccess(persona, acctBeta)).not.toThrow();
        expect(() => assertAccountAccess(persona, acctGammaUnassigned)).not.toThrow();
      }
    });

    it("CHALLENGE 1.6: buildAccountScopeFilter generates sql '1 = 0' when operator has no assignments", () => {
      const filter = buildAccountScopeFilter(ebayOperatorOrphan, mockRmaTable.ebayAccountId);
      expect(filter).toBeDefined();
      // Inspect generated SQL query snippet
      expect(JSON.stringify(filter)).toContain("1 = 0");
    });

    it("CHALLENGE 1.7: buildAccountScopeFilter blocks warehouse roles from querying eBay accounts", () => {
      const filter = buildAccountScopeFilter(receivingOp, mockRmaTable.ebayAccountId);
      expect(filter).toBeDefined();
      expect(JSON.stringify(filter)).toContain("1 = 0");
    });

    it("CHALLENGE 1.8: Location scoping enforces assigned warehouse station boundaries", () => {
      // Receiving operator assigned to locDock1 attempting access to unassigned dock locDock2
      expect(() =>
        assertLocationAccess(receivingOp, "loc-dock-002", "RECEIVING")
      ).toThrow(ForbiddenError);

      // Accessing assigned dock succeeds
      expect(() =>
        assertLocationAccess(receivingOp, locDock1, "RECEIVING")
      ).not.toThrow();
    });

    it("CHALLENGE 1.9: Location scoping strictly prevents role-to-zone cross-contamination", () => {
      // Receiving operator cannot intake into available stock or scrap
      expect(() =>
        assertLocationAccess(receivingOp, locDock1, "AVAILABLE_STOCK")
      ).toThrow(ForbiddenError);
      expect(() =>
        assertLocationAccess(receivingOp, locDock1, "SCRAP")
      ).toThrow(ForbiddenError);

      // Inspector cannot triage outside INSPECTION bays
      expect(() =>
        assertLocationAccess(inspectorUser, locInspectionBay, "RECEIVING")
      ).toThrow(ForbiddenError);
      expect(() =>
        assertLocationAccess(inspectorUser, locInspectionBay, "AVAILABLE_STOCK")
      ).toThrow(ForbiddenError);

      // Shipping operator can ONLY pick from AVAILABLE_STOCK and dispatch from SHIPPING_DISPATCH
      expect(() =>
        assertLocationAccess(shippingOp, locShippingDock, "RECEIVING")
      ).toThrow(ForbiddenError);
      expect(() =>
        assertLocationAccess(shippingOp, locShippingDock, "INSPECTION")
      ).toThrow(ForbiddenError);
      expect(() =>
        assertLocationAccess(shippingOp, locShippingDock, "SCRAP")
      ).toThrow(ForbiddenError);

      // Shipping operator permitted in AVAILABLE_STOCK and SHIPPING_DISPATCH
      const flexibleShippingOp = { ...shippingOp, assignedLocationIds: [] };
      expect(() =>
        assertLocationAccess(flexibleShippingOp, "any-stock", "AVAILABLE_STOCK")
      ).not.toThrow();
      expect(() =>
        assertLocationAccess(flexibleShippingOp, "any-dock", "SHIPPING_DISPATCH")
      ).not.toThrow();
    });
  });

  // ============================================================================
  // SUITE 2: PRIVILEGE ESCALATION & EXHAUSTIVE ROLE PERMISSIONS MATRIX
  // ============================================================================
  describe("Suite 2: Adversarial Privilege Escalation & Role Matrix", () => {
    it("CHALLENGE 2.1: VIEW_ONLY has ZERO write/mutation permissions across all 34 tokens", () => {
      const writePermissions: Permission[] = [
        PERMISSIONS.RMA_CREATE,
        PERMISSIONS.RMA_UPDATE,
        PERMISSIONS.RMA_DELETE,
        PERMISSIONS.RMA_TRANSITION,
        PERMISSIONS.RMA_OVERRIDE_DUPLICATE,
        PERMISSIONS.RECEIVING_CONFIRM,
        PERMISSIONS.RECEIVING_LOG_DISCREPANCY,
        PERMISSIONS.INSPECTION_EXECUTE,
        PERMISSIONS.INSPECTION_RECOMMEND,
        PERMISSIONS.DISPOSITION_APPROVE,
        PERMISSIONS.CAN_APPROVE_SCRAP,
        PERMISSIONS.INVENTORY_MOVE,
        PERMISSIONS.INVENTORY_ADJUST,
        PERMISSIONS.INVENTORY_PUTAWAY,
        PERMISSIONS.SHIPPING_CREATE_ORDER,
        PERMISSIONS.SHIPPING_PICK,
        PERMISSIONS.SHIPPING_PACK,
        PERMISSIONS.SHIPPING_DISPATCH,
        PERMISSIONS.SHIPPING_CANCEL,
        PERMISSIONS.EBAY_ACCOUNT_MANAGE,
        PERMISSIONS.VENDOR_MANAGE,
        PERMISSIONS.LOCATION_MANAGE,
        PERMISSIONS.USER_MANAGE,
      ];

      for (const perm of writePermissions) {
        expect(hasPermission(ROLES.VIEW_ONLY, perm)).toBe(false);
        expect(() => assertPermission(viewerUser, perm)).toThrow(ForbiddenError);
      }
    });

    it("CHALLENGE 2.2: WAREHOUSE_STAFF is strictly blocked from approving dispositions, scrap, receiving, or shipping", () => {
      const blockedForInspector: Permission[] = [
        PERMISSIONS.DISPOSITION_APPROVE,
        PERMISSIONS.CAN_APPROVE_SCRAP,
        PERMISSIONS.USER_MANAGE,
        PERMISSIONS.INVENTORY_ADJUST,
      ];

      for (const perm of blockedForInspector) {
        expect(hasPermission(ROLES.WAREHOUSE_STAFF, perm)).toBe(false);
        expect(() => assertPermission(inspectorUser, perm)).toThrow(ForbiddenError);
      }

      expect(hasPermission(ROLES.WAREHOUSE_STAFF, PERMISSIONS.RECEIVING_CONFIRM)).toBe(true);
      expect(hasPermission(ROLES.WAREHOUSE_STAFF, PERMISSIONS.SHIPPING_DISPATCH)).toBe(true);
      expect(() => assertPermission(inspectorUser, PERMISSIONS.RECEIVING_CONFIRM)).toThrow(ForbiddenError);
      expect(() => assertPermission(inspectorUser, PERMISSIONS.SHIPPING_DISPATCH)).toThrow(ForbiddenError);
    });

    it("CHALLENGE 2.3: EBAY_STAFF cannot approve scrap, confirm physical receiving, or dispatch", () => {
      const blockedForOperator: Permission[] = [
        PERMISSIONS.CAN_APPROVE_SCRAP,
        PERMISSIONS.RECEIVING_CONFIRM,
        PERMISSIONS.SHIPPING_DISPATCH,
        PERMISSIONS.INSPECTION_EXECUTE,
        PERMISSIONS.USER_MANAGE,
        PERMISSIONS.LOCATION_MANAGE,
      ];

      for (const perm of blockedForOperator) {
        expect(hasPermission(ROLES.EBAY_STAFF, perm)).toBe(false);
        expect(() => assertPermission(ebayOperatorAlphaBeta, perm)).toThrow(ForbiddenError);
      }
    });

    it("CHALLENGE 2.4: MANAGER is restricted from USER_MANAGE and EBAY_ACCOUNT_MANAGE", () => {
      expect(hasPermission(ROLES.MANAGER, PERMISSIONS.USER_MANAGE)).toBe(false);
      expect(hasPermission(ROLES.MANAGER, PERMISSIONS.EBAY_ACCOUNT_MANAGE)).toBe(false);

      expect(() => assertPermission(opsManager, PERMISSIONS.USER_MANAGE)).toThrow(ForbiddenError);
      expect(() => assertPermission(opsManager, PERMISSIONS.EBAY_ACCOUNT_MANAGE)).toThrow(ForbiddenError);
    });

    it("CHALLENGE 2.5: ADMIN is the ONLY role with USER_MANAGE and EBAY_ACCOUNT_MANAGE", () => {
      const nonSuperAdminRoles = Object.values(ROLES).filter((r) => r !== ROLES.ADMIN);

      for (const role of nonSuperAdminRoles) {
        expect(hasPermission(role, PERMISSIONS.USER_MANAGE)).toBe(false);
        expect(hasPermission(role, PERMISSIONS.EBAY_ACCOUNT_MANAGE)).toBe(false);
      }

      expect(hasPermission(ROLES.ADMIN, PERMISSIONS.USER_MANAGE)).toBe(true);
      expect(hasPermission(ROLES.ADMIN, PERMISSIONS.EBAY_ACCOUNT_MANAGE)).toBe(true);
    });

    it("CHALLENGE 2.6: Forged or unknown roles are rejected for all permissions", () => {
      const maliciousRoles = ["ROOT", "SUPERADMIN", "ADMINISTRATOR", "ADMIN ", "null", "", "undefined"] as unknown as Role[];

      for (const badRole of maliciousRoles) {
        expect(hasPermission(badRole, PERMISSIONS.RMA_VIEW)).toBe(false);
        expect(hasPermission(badRole, "FORGED_PERMISSION" as Permission)).toBe(false);

        const maliciousContext: UserSessionContext = {
          userId: "hacker",
          role: badRole,
          email: "hacker@evil.com",
          assignedAccountIds: [],
          assignedLocationIds: [],
        };

        expect(() => assertPermission(maliciousContext, PERMISSIONS.RMA_VIEW)).toThrow(ForbiddenError);
      }
    });
  });

  // ============================================================================
  // SUITE 3: SEPARATION OF DUTIES (SoD) ADVERSARIAL CHALLENGES
  // ============================================================================
  describe("Suite 3: Adversarial Separation of Duties (SoD)", () => {
    describe("Rule 1: Inspector Recommendation Cannot Self-Approve Disposition", () => {
      it("CHALLENGE 3.1: Rejects self-approval when inspectorId === approverId (HTTP 409 SoDViolationError)", () => {
        expect(() =>
          assertInspectorCannotApprove({
            inspectorId: "tech-001",
            approverId: "tech-001",
            rmaNumber: "RMA-2026-000001",
          })
        ).toThrow(SoDViolationError);
      });

      it("CHALLENGE 3.2: Rejects self-approval even if both IDs are empty strings", () => {
        expect(() =>
          assertInspectorCannotApprove({
            inspectorId: "",
            approverId: "",
          })
        ).toThrow(SoDViolationError);
      });

      it("CHALLENGE 3.3: Permits distinct authorized approver", () => {
        expect(() =>
          assertInspectorCannotApprove({
            inspectorId: "tech-001",
            approverId: "mgr-002",
            rmaNumber: "RMA-2026-000001",
          })
        ).not.toThrow();
      });
    });

    describe("Rule 2: Dedicated Authorized Approver for Scrap Disposition", () => {
      it("CHALLENGE 3.4: Rejects unauthorized roles from approving scrap write-offs (HTTP 403 ForbiddenError)", () => {
        const unauthorizedApprovers = [
          inspectorUser,
          receivingOp,
          ebayOperatorAlphaBeta,
          inventoryCtrl,
          shippingOp,
          viewerUser,
        ];

        for (const approver of unauthorizedApprovers) {
          expect(() =>
            assertScrapApprovalAuthorized({
              approver,
              hasScrapDisposition: true,
              scrapQuantity: 5,
            })
          ).toThrow(ForbiddenError);

          // Implicit quantity (undefined) should also be blocked
          expect(() =>
            assertScrapApprovalAuthorized({
              approver,
              hasScrapDisposition: true,
              scrapQuantity: undefined,
            })
          ).toThrow(ForbiddenError);
        }
      });

      it("CHALLENGE 3.5: Permits ADMIN and MANAGER to approve scrap", () => {
        expect(() =>
          assertScrapApprovalAuthorized({
            approver: superAdmin,
            hasScrapDisposition: true,
            scrapQuantity: 10,
          })
        ).not.toThrow();

        expect(() =>
          assertScrapApprovalAuthorized({
            approver: opsManager,
            hasScrapDisposition: true,
            scrapQuantity: 10,
          })
        ).not.toThrow();
      });

      it("CHALLENGE 3.6: Does not require scrap manager approval when scrap disposition is false or quantity is zero", () => {
        expect(() =>
          assertScrapApprovalAuthorized({
            approver: inspectorUser,
            hasScrapDisposition: false,
          })
        ).not.toThrow();

        expect(() =>
          assertScrapApprovalAuthorized({
            approver: inspectorUser,
            hasScrapDisposition: true,
            scrapQuantity: 0,
          })
        ).not.toThrow();
      });
    });

    describe("Rule 3: Physical Receipt Decoupling from Carrier Updates", () => {
      it("CHALLENGE 3.7: Carrier automated updates NEVER confirm physical receipt, even if called by admin", () => {
        // Even Super Admin or Receiving Op cannot use carrier automated status to confirm receipt
        expect(() =>
          assertPhysicalReceiptAuthorized({
            actor: superAdmin,
            isCarrierAutomatedUpdate: true,
          })
        ).toThrow(SoDViolationError);

        expect(() =>
          assertPhysicalReceiptAuthorized({
            actor: opsManager,
            isCarrierAutomatedUpdate: true,
          })
        ).toThrow(SoDViolationError);

        expect(() =>
          assertPhysicalReceiptAuthorized({
            actor: receivingOp,
            isCarrierAutomatedUpdate: true,
          })
        ).toThrow(SoDViolationError);
      });

      it("CHALLENGE 3.8: Non-receiving roles cannot confirm physical receiving", () => {
        const nonReceivingActors = [
          inspectorUser,
          shippingOp,
          ebayOperatorAlphaBeta,
          inventoryCtrl,
          viewerUser,
        ];

        for (const actor of nonReceivingActors) {
          expect(() =>
            assertPhysicalReceiptAuthorized({
              actor,
              isCarrierAutomatedUpdate: false,
            })
          ).toThrow(ForbiddenError);
        }
      });

      it("CHALLENGE 3.9: Authorized Receiving Operator and Managers can confirm physical receipt", () => {
        expect(() =>
          assertPhysicalReceiptAuthorized({
            actor: receivingOp,
            isCarrierAutomatedUpdate: false,
          })
        ).not.toThrow();

        expect(() =>
          assertPhysicalReceiptAuthorized({
            actor: opsManager,
            isCarrierAutomatedUpdate: false,
          })
        ).not.toThrow();

        expect(() =>
          assertPhysicalReceiptAuthorized({
            actor: superAdmin,
            isCarrierAutomatedUpdate: false,
          })
        ).not.toThrow();
      });
    });

    describe("Rule 4: Outbound Dispatch Idempotency & Stock Lock Guard", () => {
      it("CHALLENGE 3.10: Replay on already DISPATCHED shipment returns alreadyDispatched: true without deduction", () => {
        const result = assertDispatchEligibility({
          shipmentStatus: "DISPATCHED",
          totalRequested: 5,
          totalPicked: 5,
          actor: shippingOp,
        });

        expect(result.alreadyDispatched).toBe(true);
      });

      it("CHALLENGE 3.11: Blocks dispatch if order is CANCELLED (HTTP 409 SoDViolationError)", () => {
        expect(() =>
          assertDispatchEligibility({
            shipmentStatus: "CANCELLED",
            totalRequested: 5,
            totalPicked: 5,
            actor: shippingOp,
          })
        ).toThrow(SoDViolationError);
      });

      it("CHALLENGE 3.12: Blocks dispatch if order is not PACKED (e.g. PENDING or PICKING)", () => {
        expect(() =>
          assertDispatchEligibility({
            shipmentStatus: "PENDING",
            totalRequested: 5,
            totalPicked: 5,
            actor: shippingOp,
          })
        ).toThrow(SoDViolationError);

        expect(() =>
          assertDispatchEligibility({
            shipmentStatus: "PICKING",
            totalRequested: 5,
            totalPicked: 5,
            actor: shippingOp,
          })
        ).toThrow(SoDViolationError);
      });

      it("CHALLENGE 3.13: Blocks dispatch when partial pick detected (picked < requested)", () => {
        expect(() =>
          assertDispatchEligibility({
            shipmentStatus: "PACKED",
            totalRequested: 10,
            totalPicked: 9,
            actor: shippingOp,
          })
        ).toThrow(SoDViolationError);
      });

      it("CHALLENGE 3.14: Blocks unauthorized roles from confirming dispatch (HTTP 403 ForbiddenError)", () => {
        const unauthorizedActors = [
          ebayOperatorAlphaBeta,
          inspectorUser,
          receivingOp,
          inventoryCtrl,
          viewerUser,
        ];

        for (const actor of unauthorizedActors) {
          expect(() =>
            assertDispatchEligibility({
              shipmentStatus: "PACKED",
              totalRequested: 5,
              totalPicked: 5,
              actor,
            })
          ).toThrow(ForbiddenError);
        }
      });

      it("CHALLENGE 3.15: Permits Shipping Operator and Managers to dispatch fully packed orders", () => {
        expect(
          assertDispatchEligibility({
            shipmentStatus: "PACKED",
            totalRequested: 5,
            totalPicked: 5,
            actor: shippingOp,
          }).alreadyDispatched
        ).toBe(false);

        expect(
          assertDispatchEligibility({
            shipmentStatus: "PACKED",
            totalRequested: 5,
            totalPicked: 5,
            actor: opsManager,
          }).alreadyDispatched
        ).toBe(false);

        expect(
          assertDispatchEligibility({
            shipmentStatus: "PACKED",
            totalRequested: 5,
            totalPicked: 5,
            actor: superAdmin,
          }).alreadyDispatched
        ).toBe(false);
      });

      it("CHALLENGE 3.16 (VULNERABILITY): assertInspectorCannotApprove fails to catch self-approval with whitespace or case discrepancy", () => {
        // Attack scenario: Inspector tech-001 attempts self-approval by supplying "tech-001 " or "TECH-001"
        // Expected behavior per SoD Rule 1: Must throw SoDViolationError regardless of whitespace/casing
        expect(() =>
          assertInspectorCannotApprove({
            inspectorId: "tech-001",
            approverId: "tech-001 ",
            rmaNumber: "RMA-2026-000001",
          })
        ).toThrow(SoDViolationError);
      });

      it("CHALLENGE 3.17 (VULNERABILITY): assertScrapApprovalAuthorized fails to block unauthorized scrap approval when scrapQuantity is negative", () => {
        // Attack scenario: Unauthorized inspector or operator submits scrap approval with scrapQuantity: -1
        // Expected behavior per SoD Rule 2: Must throw ForbiddenError
        expect(() =>
          assertScrapApprovalAuthorized({
            approver: inspectorUser,
            hasScrapDisposition: true,
            scrapQuantity: -1,
          })
        ).toThrow(ForbiddenError);
      });
    });
  });

  // ============================================================================
  // SUITE 4: AUDIT SECRET REDACTION & HOSTILE PAYLOAD SANITIZATION
  // ============================================================================
  describe("Suite 4: Adversarial Audit Secret Redaction Pipeline", () => {
    it("CHALLENGE 4.1: Recursively redacts 10+ layers of nested sensitive keys", () => {
      const deeplyNested = {
        l1: {
          l2: {
            l3: {
              l4: {
                l5: {
                  l6: {
                    l7: {
                      l8: {
                        l9: {
                          l10: {
                            password: "NestedSecretPassword99!",
                            totpSecret: "TOTPSECRET123",
                            apiKey: "sk_live_123456789",
                            benign: "keep_this_intact",
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      };

      const redacted = redactSensitiveData(deeplyNested) as any;
      const leaf = redacted.l1.l2.l3.l4.l5.l6.l7.l8.l9.l10;
      expect(leaf.password).toBe("[REDACTED]");
      expect(leaf.totpSecret).toBe("[REDACTED]");
      expect(leaf.apiKey).toBe("[REDACTED]");
      expect(leaf.benign).toBe("keep_this_intact");
    });

    it("CHALLENGE 4.2: Redacts all 22 sensitive key variations across camelCase, snake_case, PascalCase, uppercase", () => {
      const sensitiveKeysPayload = {
        password: "val1",
        PASSWORD: "val2",
        PassWord: "val3",
        passwd: "val4",
        secret: "val5",
        client_secret: "val6",
        token: "val7",
        sessionToken: "val8",
        session_token: "val9",
        totp: "val10",
        totpSecret: "val11",
        TOTP_SECRET: "val12",
        mfa: "val13",
        mfaCode: "val14",
        cookie: "val15",
        authorization: "val16",
        bearer: "val17",
        apiKey: "val18",
        api_key: "val19",
        access_token: "val20",
        refresh_token: "val21",
        session_version: "val22",
        privateKey: "val23",
        private_key: "val24",
        creditCard: "val25",
        credit_card: "val26",
        cvv: "val27",
        backup_code: "val28",
        backupCode: "val29",
        // Benign field
        safeUsername: "operational_user",
      };

      const redacted = redactSensitiveData(sensitiveKeysPayload) as Record<string, unknown>;

      for (const [key, val] of Object.entries(redacted)) {
        if (key === "safeUsername") {
          expect(val).toBe("operational_user");
        } else {
          expect(val).toBe("[REDACTED]");
        }
      }
    });

    it("CHALLENGE 4.3: Redacts standalone Bearer tokens and JWT strings embedded in arbitrary fields", () => {
      const payloadWithTokens = {
        customHeader: "Bearer aabbccddeeff11223344556677889900==",
        authPayload: "Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.e30.signature123",
        rawJwt: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signature123456",
        normalString: "BearerNotAToken",
        regularText: "This is a normal log message",
      };

      const redacted = redactSensitiveData(payloadWithTokens) as Record<string, unknown>;
      expect(redacted.customHeader).toBe("[REDACTED_BEARER_TOKEN]");
      expect(redacted.authPayload).toBe("[REDACTED_BEARER_TOKEN]");
      expect(redacted.rawJwt).toBe("[REDACTED_JWT_TOKEN]");
      expect(redacted.normalString).toBe("BearerNotAToken");
      expect(redacted.regularText).toBe("This is a normal log message");
    });

    it("CHALLENGE 4.4: Prevents infinite loop / stack overflow on complex cyclic graphs", () => {
      interface CyclicNode {
        name: string;
        child?: CyclicNode;
        parent?: CyclicNode;
        secretKey?: string;
      }

      const nodeA: CyclicNode = { name: "A", secretKey: "secret-a" };
      const nodeB: CyclicNode = { name: "B", secretKey: "secret-b" };
      const nodeC: CyclicNode = { name: "C", secretKey: "secret-c" };

      // Create cycle: A -> B -> C -> A
      nodeA.child = nodeB;
      nodeB.child = nodeC;
      nodeC.child = nodeA;

      const redacted = redactSensitiveData(nodeA) as any;
      expect(redacted.name).toBe("A");
      expect(redacted.secretKey).toBe("[REDACTED]");
      expect(redacted.child.name).toBe("B");
      expect(redacted.child.secretKey).toBe("[REDACTED]");
      expect(redacted.child.child.name).toBe("C");
      expect(redacted.child.child.secretKey).toBe("[REDACTED]");
      expect(redacted.child.child.child).toBe("[CIRCULAR_REFERENCE]");
    });

    it("CHALLENGE 4.5: recordAuditLog automatically redacts credentials in oldValues, newValues, and metadata", async () => {
      const mockInsertValues = vi.fn().mockResolvedValue({ rowCount: 1 });
      const mockInsert = vi.fn().mockReturnValue({ values: mockInsertValues });
      const mockTx = { insert: mockInsert } as any;

      const hostileInput: AuditLogInput = {
        actorId: "actor-001",
        actorEmail: "actor@txparts.internal",
        actorRole: "ADMIN",
        action: "USER_UPDATE",
        entityType: "USER",
        entityId: "target-user-002",
        oldValues: {
          email: "target@txparts.internal",
          role: "VIEW_ONLY",
          passwordHash: "$argon2id$v=19$m=65536,t=3,p=4$oldHash",
          totpSecret: "OLDSECRET123",
        },
        newValues: {
          email: "target@txparts.internal",
          role: "MANAGER",
          passwordHash: "$argon2id$v=19$m=65536,t=3,p=4$newHash",
          totpSecret: "NEWSECRET456",
          apiKey: "sk_live_new_secret_key_12345",
        },
        metadata: {
          authorization: "Bearer secret-bearer-token",
          requestHeaders: {
            cookie: "session=sensitive_cookie_value",
            clientSecret: "client_secret_999",
          },
        },
      };

      await recordAuditLog(hostileInput, mockTx);

      expect(mockInsertValues).toHaveBeenCalledTimes(1);
      const passedPayload = mockInsertValues.mock.calls[0]![0];

      // Verify oldValues sanitized
      expect(passedPayload.oldValues.email).toBe("target@txparts.internal");
      expect(passedPayload.oldValues.passwordHash).toBe("[REDACTED]");
      expect(passedPayload.oldValues.totpSecret).toBe("[REDACTED]");

      // Verify newValues sanitized
      expect(passedPayload.newValues.passwordHash).toBe("[REDACTED]");
      expect(passedPayload.newValues.totpSecret).toBe("[REDACTED]");
      expect(passedPayload.newValues.apiKey).toBe("[REDACTED]");

      // Verify metadata sanitized
      expect(passedPayload.metadata.authorization).toBe("[REDACTED]");
      expect(passedPayload.metadata.requestHeaders.cookie).toBe("[REDACTED]");
      expect(passedPayload.metadata.requestHeaders.clientSecret).toBe("[REDACTED]");

      // Verify diff computation reflects unredacted changes and newly added secrets without raw leaks
      expect(passedPayload.diff).toBeDefined();
      expect(passedPayload.diff.role.old).toBe("VIEW_ONLY");
      expect(passedPayload.diff.role.new).toBe("MANAGER");
      expect(passedPayload.diff.apiKey.old).toBeNull();
      expect(passedPayload.diff.apiKey.new).toBe("[REDACTED]");
      // When both old and new are sensitive, both are sanitized to [REDACTED], so raw diffs never leak
      expect(passedPayload.diff.passwordHash).toBeUndefined();
    });
  });
});
