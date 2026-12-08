import { describe, it, expect } from "vitest";
import {
  VALID_RMA_TRANSITIONS,
  canTransitionRmaStatus,
  isTerminalRmaStatus,
  assertValidTransition,
  assertTransitionPermissionAuthorization,
  InvalidRmaTransitionError,
} from "@/lib/rma/lifecycle";
import { DISPOSITION_ELIGIBLE_RMA_STATUSES } from "@/lib/disposition/states";
import { type RmaStatus } from "@/lib/rma/intake";
import { ROLES } from "@/lib/rbac/roles";
import { ForbiddenError, resolvePermissions, type UserSessionContext } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";

describe("F20: RMA Finite State Machine Unit Suite", () => {
  const ALL_STATUSES: RmaStatus[] = [
    "DRAFT",
    "ACCEPTED",
    "AWAITING_SHIPMENT",
    "IN_TRANSIT",
    "DELIVERED_AWAITING_PHYSICAL_RECEIPT",
    "RECEIVED",
    "INSPECTION_IN_PROGRESS",
    "AWAITING_SUPPLIER_APPROVAL",
    "REQUIRE_NEW_CHECKIN_IMAGES",
    "AWAITING_DISPOSITION_APPROVAL",
    "APPROVED_FOR_PROCESSING",
    "PROCESSING",
    "COMPLETED",
    "CANCELLED",
  ];

  describe("FSM Transition Matrix Integrity", () => {
    it("defines valid transitions for all statuses without undefined states", () => {
      for (const status of ALL_STATUSES) {
        expect(VALID_RMA_TRANSITIONS[status]).toBeDefined();
        expect(Array.isArray(VALID_RMA_TRANSITIONS[status])).toBe(true);
      }
    });

    it("verifies terminal states (COMPLETED and CANCELLED) have zero outgoing transitions", () => {
      expect(VALID_RMA_TRANSITIONS.COMPLETED).toHaveLength(0);
      expect(VALID_RMA_TRANSITIONS.CANCELLED).toHaveLength(0);
      expect(isTerminalRmaStatus("COMPLETED")).toBe(true);
      expect(isTerminalRmaStatus("CANCELLED")).toBe(true);
      expect(isTerminalRmaStatus("DRAFT")).toBe(false);
      expect(isTerminalRmaStatus("RECEIVED")).toBe(false);
    });

    it("strictly prohibits self-transitions (A -> A)", () => {
      for (const status of ALL_STATUSES) {
        expect(canTransitionRmaStatus(status, status)).toBe(false);
        expect(() => assertValidTransition(status, status, "test-rma")).toThrow(
          InvalidRmaTransitionError
        );
      }
    });

    it("verifies standard linear happy-path forward transitions", () => {
      const happyPath: [RmaStatus, RmaStatus][] = [
        ["DRAFT", "ACCEPTED"],
        ["ACCEPTED", "AWAITING_SHIPMENT"],
        ["AWAITING_SHIPMENT", "IN_TRANSIT"],
        ["IN_TRANSIT", "DELIVERED_AWAITING_PHYSICAL_RECEIPT"],
        ["DELIVERED_AWAITING_PHYSICAL_RECEIPT", "RECEIVED"],
        ["RECEIVED", "INSPECTION_IN_PROGRESS"],
        ["INSPECTION_IN_PROGRESS", "AWAITING_DISPOSITION_APPROVAL"],
        ["AWAITING_DISPOSITION_APPROVAL", "APPROVED_FOR_PROCESSING"],
        ["APPROVED_FOR_PROCESSING", "PROCESSING"],
        ["PROCESSING", "COMPLETED"],
      ];

      for (const [from, to] of happyPath) {
        expect(canTransitionRmaStatus(from, to)).toBe(true);
        expect(() => assertValidTransition(from, to, "test-rma")).not.toThrow();
      }
    });

    it("verifies carrier delivery decoupling invariant: carrier updates NEVER skip directly to inspection", () => {
      // Hard invariant from R2: Carrier delivery NEVER confirms physical receipt or bypasses receiving dock
      expect(canTransitionRmaStatus("DELIVERED_AWAITING_PHYSICAL_RECEIPT", "INSPECTION_IN_PROGRESS")).toBe(false);
      expect(canTransitionRmaStatus("DELIVERED_AWAITING_PHYSICAL_RECEIPT", "AWAITING_DISPOSITION_APPROVAL")).toBe(false);
      expect(canTransitionRmaStatus("DELIVERED_AWAITING_PHYSICAL_RECEIPT", "COMPLETED")).toBe(false);

      expect(() =>
        assertValidTransition("DELIVERED_AWAITING_PHYSICAL_RECEIPT", "INSPECTION_IN_PROGRESS", "rma-123")
      ).toThrow(InvalidRmaTransitionError);
    });

    it("prohibits backwards transitions from completed or cancelled terminal states", () => {
      for (const target of ALL_STATUSES) {
        expect(canTransitionRmaStatus("COMPLETED", target)).toBe(false);
        expect(canTransitionRmaStatus("CANCELLED", target)).toBe(false);
      }
    });
  });

  describe("Permission Authorization & Separation of Duties", () => {
    const inspectorUser: UserSessionContext = {
      userId: "u-inspector",
      role: ROLES.WAREHOUSE_STAFF,
      email: "inspector@txparts.internal",
      assignedAccountIds: [],
      assignedLocationIds: [],
    };

    const opsManagerUser: UserSessionContext = {
      userId: "u-ops",
      role: ROLES.MANAGER,
      email: "ops@txparts.internal",
      assignedAccountIds: [],
      assignedLocationIds: [],
    };

    const receivingUser: UserSessionContext = {
      userId: "u-rcv",
      role: ROLES.WAREHOUSE_STAFF,
      email: "rcv@txparts.internal",
      assignedAccountIds: [],
      assignedLocationIds: [],
    };

    it("keeps disposition approval restricted to users with approval permission", () => {
      expect(() =>
        assertTransitionPermissionAuthorization(
          "AWAITING_DISPOSITION_APPROVAL",
          "APPROVED_FOR_PROCESSING",
          inspectorUser
        )
      ).toThrow(ForbiddenError);
    });

    it("reserves disposition approval for ADMIN", () => {
      expect(() =>
        assertTransitionPermissionAuthorization(
          "AWAITING_DISPOSITION_APPROVAL",
          "APPROVED_FOR_PROCESSING",
          opsManagerUser
        )
      ).toThrow(ForbiddenError);

      expect(() =>
        assertTransitionPermissionAuthorization(
          "AWAITING_DISPOSITION_APPROVAL",
          "APPROVED_FOR_PROCESSING",
          { ...opsManagerUser, role: ROLES.ADMIN }
        )
      ).not.toThrow();
    });

    it("closes supplier returns only through admin approval or rejection", () => {
      expect(canTransitionRmaStatus("AWAITING_SUPPLIER_APPROVAL", "COMPLETED")).toBe(true);
      expect(canTransitionRmaStatus("AWAITING_SUPPLIER_APPROVAL", "CANCELLED")).toBe(true);
      expect(canTransitionRmaStatus("AWAITING_SUPPLIER_APPROVAL", "RECEIVED")).toBe(false);
      expect(canTransitionRmaStatus("AWAITING_SUPPLIER_APPROVAL", "INSPECTION_IN_PROGRESS")).toBe(false);
      expect(canTransitionRmaStatus("AWAITING_SUPPLIER_APPROVAL", "AWAITING_DISPOSITION_APPROVAL")).toBe(false);

      expect(() =>
        assertTransitionPermissionAuthorization("AWAITING_SUPPLIER_APPROVAL", "COMPLETED", opsManagerUser)
      ).toThrow(ForbiddenError);
      expect(() =>
        assertTransitionPermissionAuthorization("AWAITING_SUPPLIER_APPROVAL", "CANCELLED", opsManagerUser)
      ).toThrow(ForbiddenError);
      expect(() =>
        assertTransitionPermissionAuthorization("AWAITING_SUPPLIER_APPROVAL", "COMPLETED", {
          ...opsManagerUser,
          role: ROLES.ADMIN,
        })
      ).not.toThrow();
      expect(() =>
        assertTransitionPermissionAuthorization("AWAITING_SUPPLIER_APPROVAL", "CANCELLED", {
          ...opsManagerUser,
          role: ROLES.ADMIN,
        })
      ).not.toThrow();
    });

    it("reserves carrier delivery status updates for the tracking provider", () => {      expect(() =>
        assertTransitionPermissionAuthorization(
          "IN_TRANSIT",
          "DELIVERED_AWAITING_PHYSICAL_RECEIPT",
          opsManagerUser
        )
      ).toThrow(ForbiddenError);
    });

    it("allows WAREHOUSE_STAFF to confirm physical dock arrival to RECEIVED", () => {
      expect(() =>
        assertTransitionPermissionAuthorization(
          "DELIVERED_AWAITING_PHYSICAL_RECEIPT",
          "RECEIVED",
          receivingUser
        )
      ).not.toThrow();
    });

    it("allows MANAGER and WAREHOUSE_STAFF to accept submitted returns", () => {
      for (const actor of [opsManagerUser, receivingUser]) {
        expect(() => assertTransitionPermissionAuthorization("DRAFT", "ACCEPTED", actor)).not.toThrow();
      }
    });

    it("does not let EBAY_STAFF accept submitted returns", () => {
      const ebayStaff: UserSessionContext = {
        userId: "u-ebay",
        role: ROLES.EBAY_STAFF,
        email: "ebay@txparts.internal",
        assignedAccountIds: [],
        assignedLocationIds: [],
      };
      expect(() => assertTransitionPermissionAuthorization("DRAFT", "ACCEPTED", ebayStaff)).toThrow(ForbiddenError);
    });

    it("allows WAREHOUSE_STAFF to continue from check-in into inspection", () => {
      expect(() =>
        assertTransitionPermissionAuthorization(
          "RECEIVED",
          "INSPECTION_IN_PROGRESS",
          receivingUser
        )
      ).not.toThrow();
    });

    it("requires cancellation permission and keeps post-check-in cancellation manager-only", () => {
      const migratedInventoryManager: UserSessionContext = {
        ...opsManagerUser,
        userId: "u-migrated-stock-manager",
        permissions: resolvePermissions(ROLES.MANAGER, [
          { permission: PERMISSIONS.RMA_CANCEL, effect: "REVOKE" },
          { permission: PERMISSIONS.RMA_CANCEL_AFTER_RECEIPT, effect: "REVOKE" },
        ]),
      };

      expect(() =>
        assertTransitionPermissionAuthorization("ACCEPTED", "CANCELLED", opsManagerUser)
      ).not.toThrow();
      expect(() =>
        assertTransitionPermissionAuthorization("ACCEPTED", "CANCELLED", migratedInventoryManager)
      ).toThrow(ForbiddenError);
      expect(() =>
        assertTransitionPermissionAuthorization("RECEIVED", "CANCELLED", migratedInventoryManager)
      ).toThrow(ForbiddenError);
      expect(() =>
        assertTransitionPermissionAuthorization("RECEIVED", "CANCELLED", opsManagerUser)
      ).not.toThrow();
    });

    it("supports requesting new check-in images only from pre-approval review states and pauses disposition", () => {
      const ebayStaff: UserSessionContext = {
        userId: "u-ebay-images",
        role: ROLES.EBAY_STAFF,
        email: "ebay@txparts.internal",
        assignedAccountIds: [],
        assignedLocationIds: [],
      };

      expect(DISPOSITION_ELIGIBLE_RMA_STATUSES).not.toContain("REQUIRE_NEW_CHECKIN_IMAGES");

      expect(canTransitionRmaStatus("RECEIVED", "REQUIRE_NEW_CHECKIN_IMAGES")).toBe(true);
      expect(canTransitionRmaStatus("INSPECTION_IN_PROGRESS", "REQUIRE_NEW_CHECKIN_IMAGES")).toBe(true);
      expect(canTransitionRmaStatus("AWAITING_DISPOSITION_APPROVAL", "REQUIRE_NEW_CHECKIN_IMAGES")).toBe(true);

      expect(canTransitionRmaStatus("DRAFT", "REQUIRE_NEW_CHECKIN_IMAGES")).toBe(false);
      expect(canTransitionRmaStatus("APPROVED_FOR_PROCESSING", "REQUIRE_NEW_CHECKIN_IMAGES")).toBe(false);
      expect(canTransitionRmaStatus("PROCESSING", "REQUIRE_NEW_CHECKIN_IMAGES")).toBe(false);
      expect(canTransitionRmaStatus("COMPLETED", "REQUIRE_NEW_CHECKIN_IMAGES")).toBe(false);

      expect(canTransitionRmaStatus("REQUIRE_NEW_CHECKIN_IMAGES", "RECEIVED")).toBe(true);
      expect(canTransitionRmaStatus("REQUIRE_NEW_CHECKIN_IMAGES", "INSPECTION_IN_PROGRESS")).toBe(true);
      expect(canTransitionRmaStatus("REQUIRE_NEW_CHECKIN_IMAGES", "AWAITING_DISPOSITION_APPROVAL")).toBe(true);
      expect(canTransitionRmaStatus("REQUIRE_NEW_CHECKIN_IMAGES", "APPROVED_FOR_PROCESSING")).toBe(false);
      expect(canTransitionRmaStatus("REQUIRE_NEW_CHECKIN_IMAGES", "COMPLETED")).toBe(false);

      expect(() =>
        assertTransitionPermissionAuthorization("AWAITING_DISPOSITION_APPROVAL", "REQUIRE_NEW_CHECKIN_IMAGES", receivingUser)
      ).toThrow(ForbiddenError);
      expect(() =>
        assertTransitionPermissionAuthorization("AWAITING_DISPOSITION_APPROVAL", "REQUIRE_NEW_CHECKIN_IMAGES", ebayStaff)
      ).not.toThrow();
      expect(() =>
        assertTransitionPermissionAuthorization("REQUIRE_NEW_CHECKIN_IMAGES", "AWAITING_DISPOSITION_APPROVAL", receivingUser)
      ).not.toThrow();
    });
  });
});
