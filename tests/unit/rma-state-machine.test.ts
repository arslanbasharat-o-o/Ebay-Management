import { describe, it, expect } from "vitest";
import {
  VALID_RMA_TRANSITIONS,
  canTransitionRmaStatus,
  isTerminalRmaStatus,
  assertValidTransition,
  assertTransitionRoleAuthorization,
  InvalidRmaTransitionError,
} from "@/lib/rma/lifecycle";
import { type RmaStatus } from "@/lib/rma/intake";
import { ROLES } from "@/lib/rbac/roles";
import { ForbiddenError, type UserSessionContext } from "@/lib/rbac/permissions";

describe("F20: 12-State RMA Finite State Machine Unit Suite", () => {
  const ALL_STATUSES: RmaStatus[] = [
    "DRAFT",
    "ACCEPTED",
    "AWAITING_SHIPMENT",
    "IN_TRANSIT",
    "DELIVERED_AWAITING_PHYSICAL_RECEIPT",
    "RECEIVED",
    "INSPECTION_IN_PROGRESS",
    "AWAITING_DISPOSITION_APPROVAL",
    "APPROVED_FOR_PROCESSING",
    "PROCESSING",
    "COMPLETED",
    "CANCELLED",
  ];

  describe("FSM Transition Matrix Integrity", () => {
    it("defines valid transitions for all 12 statuses without undefined states", () => {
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

  describe("Role Authorization & Separation of Duties", () => {
    const inspectorUser: UserSessionContext = {
      userId: "u-inspector",
      role: ROLES.INSPECTOR,
      email: "inspector@txparts.internal",
      assignedAccountIds: [],
      assignedLocationIds: [],
    };

    const opsManagerUser: UserSessionContext = {
      userId: "u-ops",
      role: ROLES.OPERATIONS_MANAGER,
      email: "ops@txparts.internal",
      assignedAccountIds: [],
      assignedLocationIds: [],
    };

    const receivingUser: UserSessionContext = {
      userId: "u-rcv",
      role: ROLES.RECEIVING_OPERATOR,
      email: "rcv@txparts.internal",
      assignedAccountIds: [],
      assignedLocationIds: [],
    };

    it("enforces Separation of Duties: INSPECTOR is strictly prohibited from approving disposition", () => {
      expect(() =>
        assertTransitionRoleAuthorization(
          "AWAITING_DISPOSITION_APPROVAL",
          "APPROVED_FOR_PROCESSING",
          inspectorUser
        )
      ).toThrow(ForbiddenError);
    });

    it("allows OPERATIONS_MANAGER to approve disposition", () => {
      expect(() =>
        assertTransitionRoleAuthorization(
          "AWAITING_DISPOSITION_APPROVAL",
          "APPROVED_FOR_PROCESSING",
          opsManagerUser
        )
      ).not.toThrow();
    });

    it("allows RECEIVING_OPERATOR to confirm physical dock arrival to RECEIVED", () => {
      expect(() =>
        assertTransitionRoleAuthorization(
          "DELIVERED_AWAITING_PHYSICAL_RECEIPT",
          "RECEIVED",
          receivingUser
        )
      ).not.toThrow();
    });

    it("prohibits RECEIVING_OPERATOR from transitioning to INSPECTION_IN_PROGRESS", () => {
      expect(() =>
        assertTransitionRoleAuthorization(
          "RECEIVED",
          "INSPECTION_IN_PROGRESS",
          receivingUser
        )
      ).toThrow(ForbiddenError);
    });
  });
});
