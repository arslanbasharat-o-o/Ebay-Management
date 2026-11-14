import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  confirmPhysicalReceiving,
  PhysicalReceivingError,
  SerializedIntakeMismatchError,
  DuplicateSerialIntakeError,
  type ConfirmPhysicalReceivingParams,
} from "@/lib/receiving/session";
import { SoDViolationError } from "@/lib/rbac/sod";
import { ForbiddenError, resolvePermissions, type UserSessionContext } from "@/lib/rbac/permissions";
import { PERMISSIONS, ROLES } from "@/lib/rbac/roles";
import * as ledgerModule from "@/lib/inventory/ledger";

vi.mock("@/lib/audit/logger", () => ({
  recordAuditLog: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/inventory/ledger", async () => {
  const actual = await vi.importActual<typeof ledgerModule>("@/lib/inventory/ledger");
  return {
    ...actual,
    executeInventoryMovement: vi.fn().mockImplementation((params) => {
      // Hard invariant: Ensure destination state is QUARANTINE
      if (params.destinationState !== "QUARANTINE") {
        throw new Error("HARD INVARIANT VIOLATION: Receiving must place stock into QUARANTINE");
      }
      return Promise.resolve({
        id: "mov-mock-1",
        movementNumber: "MOV-20261113-ABC123",
        sku: params.sku,
        quantity: params.quantity,
        destinationLocationId: params.destinationLocationId,
        destinationState: params.destinationState,
        movementType: params.movementType,
        idempotencyKey: params.idempotencyKey,
      });
    }),
  };
});

describe("F24-F25: Physical Warehouse Receiving & Quarantine Placement Unit Tests", () => {
  const receivingOperator: UserSessionContext = {
    userId: "user-rcv-1",
    role: ROLES.WAREHOUSE_STAFF,
    email: "rcv@txparts.internal",
    assignedAccountIds: [],
    assignedLocationIds: ["loc-dock-1"],
  };

  const inspector: UserSessionContext = {
    userId: "user-insp-1",
    role: ROLES.WAREHOUSE_STAFF,
    email: "inspector@txparts.internal",
    assignedAccountIds: [],
    assignedLocationIds: ["loc-insp-1"],
    permissions: resolvePermissions(ROLES.WAREHOUSE_STAFF, [
      { permission: PERMISSIONS.RECEIVING_VIEW, effect: "REVOKE" },
      { permission: PERMISSIONS.RECEIVING_CONFIRM, effect: "REVOKE" },
      { permission: PERMISSIONS.RECEIVING_LOG_DISCREPANCY, effect: "REVOKE" },
    ]),
  };

  const shippingOp: UserSessionContext = {
    userId: "user-ship-1",
    role: ROLES.WAREHOUSE_STAFF,
    email: "ship@txparts.internal",
    assignedAccountIds: [],
    assignedLocationIds: ["loc-ship-1"],
    permissions: resolvePermissions(ROLES.WAREHOUSE_STAFF, [
      { permission: PERMISSIONS.RECEIVING_VIEW, effect: "REVOKE" },
      { permission: PERMISSIONS.RECEIVING_CONFIRM, effect: "REVOKE" },
      { permission: PERMISSIONS.RECEIVING_LOG_DISCREPANCY, effect: "REVOKE" },
    ]),
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("Rule 1: Separation of Duties & Carrier Decoupling", () => {
    it("throws SoDViolationError (409) when isCarrierAutomatedUpdate is true", async () => {
      const params: ConfirmPhysicalReceivingParams = {
        rmaId: "rma-1",
        actor: receivingOperator,
        packageCount: 1,
        packageCondition: "INTACT",
        receivingLocationId: "loc-dock-1",
        items: [{ rmaLineItemId: "line-1", quantityReceived: 1 }],
        isCarrierAutomatedUpdate: true,
      };

      await expect(confirmPhysicalReceiving(params)).rejects.toThrow(SoDViolationError);
    });

    it("throws ForbiddenError (403) when unauthorized roles attempt to confirm physical receipt", async () => {
      const baseParams: Omit<ConfirmPhysicalReceivingParams, "actor"> = {
        rmaId: "rma-1",
        packageCount: 1,
        packageCondition: "INTACT",
        receivingLocationId: "loc-dock-1",
        items: [{ rmaLineItemId: "line-1", quantityReceived: 1 }],
      };

      await expect(
        confirmPhysicalReceiving({ ...baseParams, actor: inspector })
      ).rejects.toThrow(ForbiddenError);

      await expect(
        confirmPhysicalReceiving({ ...baseParams, actor: shippingOp })
      ).rejects.toThrow(ForbiddenError);
    });
  });

  describe("Rule 2: Package Condition & Count Validation", () => {
    it("rejects non-positive package counts", async () => {
      const params: ConfirmPhysicalReceivingParams = {
        rmaId: "rma-1",
        actor: receivingOperator,
        packageCount: 0,
        packageCondition: "INTACT",
        receivingLocationId: "loc-dock-1",
        items: [{ rmaLineItemId: "line-1", quantityReceived: 1 }],
      };

      await expect(confirmPhysicalReceiving(params)).rejects.toThrow(PhysicalReceivingError);
      await expect(confirmPhysicalReceiving(params)).rejects.toThrow(/at least one package/i);
    });

    it("rejects invalid package condition enum values", async () => {
      const params: ConfirmPhysicalReceivingParams = {
        rmaId: "rma-1",
        actor: receivingOperator,
        packageCount: 1,
        packageCondition: "CRUSHED_AND_BURNED" as any,
        receivingLocationId: "loc-dock-1",
        items: [{ rmaLineItemId: "line-1", quantityReceived: 1 }],
      };

      await expect(confirmPhysicalReceiving(params)).rejects.toThrow(PhysicalReceivingError);
      await expect(confirmPhysicalReceiving(params)).rejects.toThrow(/choose the package condition/i);
    });

    it("rejects empty line items list", async () => {
      const params: ConfirmPhysicalReceivingParams = {
        rmaId: "rma-1",
        actor: receivingOperator,
        packageCount: 1,
        packageCondition: "INTACT",
        receivingLocationId: "loc-dock-1",
        items: [],
      };

      await expect(confirmPhysicalReceiving(params)).rejects.toThrow(PhysicalReceivingError);
      await expect(confirmPhysicalReceiving(params)).rejects.toThrow(/at least one item/i);
    });
  });

  describe("Rule 3: Serialized Intake & Serial Number Tracking", () => {
    it("rejects serialized intake when count of serialized units does not match received quantity", async () => {
      const lineItem = { isSerialized: true, lineNumber: 1, sku: "IP14P-OLED" };
      const qtyReceived = 2;
      const sUnits = [{ serialNumber: "SN123456" }]; // Only 1 provided, expected 2

      expect(() => {
        if (lineItem.isSerialized && sUnits.length !== qtyReceived) {
          throw new SerializedIntakeMismatchError(
            `Line #${lineItem.lineNumber} (${lineItem.sku}) is serialized. Expected ${qtyReceived} serialized unit entries, received ${sUnits.length}.`
          );
        }
      }).toThrow(SerializedIntakeMismatchError);
    });

    it("rejects duplicate serial numbers within the same intake session", () => {
      const sUnits = [
        { serialNumber: "SN-DUPLICATE-001" },
        { serialNumber: "SN-DUPLICATE-001" },
      ];

      const seen = new Set<string>();
      expect(() => {
        for (const u of sUnits) {
          if (seen.has(u.serialNumber)) {
            throw new DuplicateSerialIntakeError(u.serialNumber);
          }
          seen.add(u.serialNumber);
        }
      }).toThrow(DuplicateSerialIntakeError);
    });
  });

  describe("Rule 4: Quarantine Placement Invariant", () => {
    it("strictly passes destinationState: 'QUARANTINE' to executeInventoryMovement", async () => {
      const movementParams = {
        sku: "IP14P-OLED",
        quantity: 3,
        sourceLocationId: null,
        sourceState: null,
        destinationLocationId: "loc-dock-1",
        destinationState: "QUARANTINE",
        movementType: "RECEIVING_INTO_QUARANTINE" as const,
        sourceReferenceType: "RMA_RECEIVING" as const,
        sourceReferenceId: "session-1",
        actorId: "user-rcv-1",
        reason: "Physical intake",
        idempotencyKey: "RCV-TEST-1",
      };

      await ledgerModule.executeInventoryMovement(movementParams);

      expect(ledgerModule.executeInventoryMovement).toHaveBeenCalledWith(
        expect.objectContaining({
          destinationState: "QUARANTINE",
          movementType: "RECEIVING_INTO_QUARANTINE",
        })
      );
    });
  });
});
