import { describe, it, expect } from "vitest";
import {
  assertInspectorCannotApprove,
  assertScrapApprovalAuthorized,
  assertPhysicalReceiptAuthorized,
  assertDispatchEligibility,
  SoDViolationError,
} from "@/lib/rbac/sod";
import { ForbiddenError, resolvePermissions, type UserSessionContext } from "@/lib/rbac/permissions";
import { PERMISSIONS, ROLES } from "@/lib/rbac/roles";

describe("F10: Separation of Duties (SoD) Engine", () => {
  const inspector: UserSessionContext = {
    userId: "user-tech-1",
    role: ROLES.WAREHOUSE_STAFF,
    email: "inspector@txparts.internal",
    assignedAccountIds: [],
    assignedLocationIds: ["loc-insp"],
    permissions: resolvePermissions(ROLES.WAREHOUSE_STAFF, [
      { permission: PERMISSIONS.RECEIVING_CONFIRM, effect: "REVOKE" },
    ]),
  };

  const opsManager: UserSessionContext = {
    userId: "user-manager-2",
    role: ROLES.MANAGER,
    email: "manager@txparts.internal",
    assignedAccountIds: [],
    assignedLocationIds: [],
  };

  const admin: UserSessionContext = {
    userId: "user-admin-5",
    role: ROLES.ADMIN,
    email: "admin@txparts.internal",
    assignedAccountIds: [],
    assignedLocationIds: [],
  };

  const receivingOp: UserSessionContext = {
    userId: "user-rcv-3",
    role: ROLES.WAREHOUSE_STAFF,
    email: "rcv@txparts.internal",
    assignedAccountIds: [],
    assignedLocationIds: ["loc-rcv"],
  };

  const shippingOp: UserSessionContext = {
    userId: "user-ship-4",
    role: ROLES.WAREHOUSE_STAFF,
    email: "ship@txparts.internal",
    assignedAccountIds: [],
    assignedLocationIds: ["loc-ship"],
  };

  describe("Rule 1: Inspector Recommendation Cannot Self-Approve Disposition", () => {
    it("throws SoDViolationError (409) when inspector attempts to self-approve disposition", () => {
      expect(() =>
        assertInspectorCannotApprove({
          inspectorId: "user-tech-1",
          approverId: "user-tech-1",
          rmaNumber: "RMA-2026-000001",
        })
      ).toThrow(SoDViolationError);
    });

    it("allows distinct authorized approver to approve disposition", () => {
      expect(() =>
        assertInspectorCannotApprove({
          inspectorId: "user-tech-1",
          approverId: "user-manager-2",
          rmaNumber: "RMA-2026-000001",
        })
      ).not.toThrow();
    });
  });

  describe("Rule 2: Dedicated Authorized Approver for Scrap", () => {
    it("allows ADMIN and denies MANAGER from approving scrap disposition", () => {
      expect(() =>
        assertScrapApprovalAuthorized({
          approver: admin,
          hasScrapDisposition: true,
          scrapQuantity: 5,
        })
      ).not.toThrow();
      expect(() =>
        assertScrapApprovalAuthorized({
          approver: opsManager,
          hasScrapDisposition: true,
          scrapQuantity: 5,
        })
      ).toThrow(ForbiddenError);
    });

    it("throws ForbiddenError (403) when non-authorized role attempts to approve scrap", () => {
      expect(() =>
        assertScrapApprovalAuthorized({
          approver: inspector,
          hasScrapDisposition: true,
          scrapQuantity: 1,
        })
      ).toThrow(ForbiddenError);

      expect(() =>
        assertScrapApprovalAuthorized({
          approver: receivingOp,
          hasScrapDisposition: true,
          scrapQuantity: 1,
        })
      ).toThrow(ForbiddenError);
    });

    it("does not throw when disposition has no scrap items", () => {
      expect(() =>
        assertScrapApprovalAuthorized({
          approver: inspector,
          hasScrapDisposition: false,
        })
      ).not.toThrow();
    });
  });

  describe("Rule 3: Physical Receipt Decoupling from Carrier Tracking", () => {
    it("throws SoDViolationError (409) if carrier automated tracking update attempts physical receipt", () => {
      expect(() =>
        assertPhysicalReceiptAuthorized({
          actor: receivingOp,
          isCarrierAutomatedUpdate: true,
        })
      ).toThrow(SoDViolationError);
    });

    it("permits authorized Receiving Operator to confirm physical receiving", () => {
      expect(() =>
        assertPhysicalReceiptAuthorized({
          actor: receivingOp,
          isCarrierAutomatedUpdate: false,
        })
      ).not.toThrow();
    });

    it("blocks non-receiving roles from confirming physical receipt", () => {
      expect(() =>
        assertPhysicalReceiptAuthorized({
          actor: inspector,
          isCarrierAutomatedUpdate: false,
        })
      ).toThrow(ForbiddenError);
    });
  });

  describe("Rule 4: Outbound Dispatch Confirmation Idempotency", () => {
    it("returns alreadyDispatched: true without error if order is already DISPATCHED", () => {
      const res = assertDispatchEligibility({
        shipmentStatus: "DISPATCHED",
        totalRequested: 10,
        totalPicked: 10,
        actor: shippingOp,
      });
      expect(res.alreadyDispatched).toBe(true);
    });

    it("permits dispatch when status is PACKED and 100% picked", () => {
      const res = assertDispatchEligibility({
        shipmentStatus: "PACKED",
        totalRequested: 10,
        totalPicked: 10,
        actor: shippingOp,
      });
      expect(res.alreadyDispatched).toBe(false);
    });

    it("blocks dispatch when partial pick detected (picked < requested)", () => {
      expect(() =>
        assertDispatchEligibility({
          shipmentStatus: "PACKED",
          totalRequested: 10,
          totalPicked: 8,
          actor: shippingOp,
        })
      ).toThrow(SoDViolationError);
    });

    it("blocks dispatch when shipment status is not PACKED (e.g. PICKING)", () => {
      expect(() =>
        assertDispatchEligibility({
          shipmentStatus: "PICKING",
          totalRequested: 10,
          totalPicked: 10,
          actor: shippingOp,
        })
      ).toThrow(SoDViolationError);
    });
  });

  describe("Rule 1 Boundary Hardening: Whitespace & Case Normalization", () => {
    it("rejects self-approval when approverId has trailing whitespace", () => {
      expect(() =>
        assertInspectorCannotApprove({
          inspectorId: "user-tech-1",
          approverId: "user-tech-1 ",
          rmaNumber: "RMA-2026-000001",
        })
      ).toThrow(SoDViolationError);
    });

    it("rejects self-approval when approverId has leading whitespace", () => {
      expect(() =>
        assertInspectorCannotApprove({
          inspectorId: "user-tech-1",
          approverId: "  user-tech-1",
          rmaNumber: "RMA-2026-000001",
        })
      ).toThrow(SoDViolationError);
    });

    it("rejects self-approval when inspectorId and approverId differ only in casing", () => {
      expect(() =>
        assertInspectorCannotApprove({
          inspectorId: "USER-TECH-1",
          approverId: "user-tech-1",
          rmaNumber: "RMA-2026-000001",
        })
      ).toThrow(SoDViolationError);
    });

    it("rejects self-approval when both IDs are whitespace-only", () => {
      expect(() =>
        assertInspectorCannotApprove({
          inspectorId: "   ",
          approverId: "   ",
        })
      ).toThrow(SoDViolationError);
    });
  });

  describe("Rule 2 Boundary Hardening: Negative & Invalid Scrap Quantities", () => {
    it("rejects negative scrap quantity with ForbiddenError for unauthorized inspector", () => {
      expect(() =>
        assertScrapApprovalAuthorized({
          approver: inspector,
          hasScrapDisposition: true,
          scrapQuantity: -1,
        })
      ).toThrow(ForbiddenError);
    });

    it("rejects negative scrap quantity even when attempted by Super Admin", () => {
      const superAdminUser: UserSessionContext = {
        userId: "admin-1",
        role: ROLES.ADMIN,
        email: "admin@txparts.internal",
        assignedAccountIds: [],
        assignedLocationIds: [],
      };

      expect(() =>
        assertScrapApprovalAuthorized({
          approver: superAdminUser,
          hasScrapDisposition: true,
          scrapQuantity: -5,
        })
      ).toThrow(ForbiddenError);
    });

    it("rejects NaN scrap quantity", () => {
      expect(() =>
        assertScrapApprovalAuthorized({
          approver: inspector,
          hasScrapDisposition: true,
          scrapQuantity: NaN,
        })
      ).toThrow(ForbiddenError);
    });

    it("permits scrap quantity of 0 without requiring scrap manager role", () => {
      expect(() =>
        assertScrapApprovalAuthorized({
          approver: inspector,
          hasScrapDisposition: true,
          scrapQuantity: 0,
        })
      ).not.toThrow();
    });
  });
});
