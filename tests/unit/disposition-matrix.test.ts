import { describe, it, expect } from "vitest";
import {
  normalizeChannel,
  validateChannelMetadata,
  DISPOSITION_CHANNEL_CONFIG,
  ConservationOfQuantityViolationError,
  NoReceivedStockError,
  InvalidDispositionQuantityError,
  InvalidDispositionChannelError,
  MissingChannelMetadataError,
  SerializedDispositionMismatchError,
  type DispositionItemInput,
} from "@/lib/disposition/engine";
import {
  assertInspectorCannotApprove,
  assertScrapApprovalAuthorized,
  SoDViolationError,
} from "@/lib/rbac/sod";
import { ForbiddenError, resolvePermissions, type UserSessionContext } from "@/lib/rbac/permissions";
import { PERMISSIONS, ROLES } from "@/lib/rbac/roles";

describe("F28–F32: Split Disposition Matrix, Quantity Conservation & SoD Unit Tests", () => {
  // Test Personas
  const inspectorUser: UserSessionContext = {
    userId: "u-inspector-001",
    role: ROLES.WAREHOUSE_STAFF,
    email: "inspector@txparts.internal",
    assignedAccountIds: [],
    assignedLocationIds: ["loc-insp-a"],
  };

  const opsManagerUser: UserSessionContext = {
    userId: "u-ops-mgr-002",
    role: ROLES.MANAGER,
    email: "ops.manager@txparts.internal",
    assignedAccountIds: [],
    assignedLocationIds: [],
  };

  const superAdminUser: UserSessionContext = {
    userId: "u-super-admin-003",
    role: ROLES.ADMIN,
    email: "admin@txparts.internal",
    assignedAccountIds: [],
    assignedLocationIds: [],
  };

  const inventoryControllerUser: UserSessionContext = {
    userId: "u-inv-ctrl-004",
    role: ROLES.MANAGER,
    email: "inventory@txparts.internal",
    assignedAccountIds: [],
    assignedLocationIds: [],
    permissions: resolvePermissions(ROLES.MANAGER, [
      { permission: PERMISSIONS.CAN_APPROVE_SCRAP, effect: "REVOKE" },
    ]),
  };

  const ebayOperatorUser: UserSessionContext = {
    userId: "u-ebay-op-005",
    role: ROLES.EBAY_STAFF,
    email: "ebay.op@txparts.internal",
    assignedAccountIds: ["acct-ebay-01"],
    assignedLocationIds: [],
  };

  describe("1. Channel Mapping & Normalization Invariants (F28, F32)", () => {
    it("normalizes channels correctly, including VENDOR_RETURN alias", () => {
      expect(normalizeChannel("RESTOCK")).toBe("RESTOCK");
      expect(normalizeChannel("RELIST")).toBe("RELIST");
      expect(normalizeChannel("RETURN_TO_VENDOR")).toBe("RETURN_TO_VENDOR");
      expect(normalizeChannel("VENDOR_RETURN")).toBe("RETURN_TO_VENDOR");
      expect(normalizeChannel("vendor_return")).toBe("RETURN_TO_VENDOR");
      expect(normalizeChannel("REPAIR")).toBe("REPAIR");
      expect(normalizeChannel("SCRAP")).toBe("SCRAP");
      expect(normalizeChannel("HOLD")).toBe("HOLD");
    });

    it("throws InvalidDispositionChannelError on unsupported channel names", () => {
      expect(() => normalizeChannel("AUCTION")).toThrow(InvalidDispositionChannelError);
      expect(() => normalizeChannel("DISCARD")).toThrow(InvalidDispositionChannelError);
      expect(() => normalizeChannel("")).toThrow(InvalidDispositionChannelError);
    });

    it("maps each of the 6 channels to its authoritative target state and movement type", () => {
      expect(DISPOSITION_CHANNEL_CONFIG.RESTOCK.targetState).toBe("AVAILABLE");
      expect(DISPOSITION_CHANNEL_CONFIG.RESTOCK.movementType).toBe("RESTOCK_AVAILABLE");

      // Double-selling prevention: Relist MUST map to RESERVED_FOR_LISTING
      expect(DISPOSITION_CHANNEL_CONFIG.RELIST.targetState).toBe("RESERVED_FOR_LISTING");
      expect(DISPOSITION_CHANNEL_CONFIG.RELIST.movementType).toBe("RELIST_RESERVED");

      expect(DISPOSITION_CHANNEL_CONFIG.RETURN_TO_VENDOR.targetState).toBe("VENDOR_RETURN_PENDING");
      expect(DISPOSITION_CHANNEL_CONFIG.RETURN_TO_VENDOR.movementType).toBe("RTV_TRANSFER");

      expect(DISPOSITION_CHANNEL_CONFIG.REPAIR.targetState).toBe("REPAIR_HOLD");
      expect(DISPOSITION_CHANNEL_CONFIG.REPAIR.movementType).toBe("REPAIR_TRANSFER");

      expect(DISPOSITION_CHANNEL_CONFIG.SCRAP.targetState).toBe("SCRAP_PENDING");
      expect(DISPOSITION_CHANNEL_CONFIG.SCRAP.movementType).toBe("SCRAP_TRANSFER");

      expect(DISPOSITION_CHANNEL_CONFIG.HOLD.targetState).toBe("QUARANTINE");
      expect(DISPOSITION_CHANNEL_CONFIG.HOLD.movementType).toBe("HOLD_TRANSFER");
    });
  });

  describe("2. Channel-Specific Metadata Validation", () => {
    it("validates RESTOCK requires conditionGrade", () => {
      const valid: DispositionItemInput = {
        rmaLineItemId: "line-1",
        channel: "RESTOCK",
        quantity: 1,
        targetLocationId: "loc-bin-a1",
        conditionGrade: "GRADE_A",
      };
      expect(() => validateChannelMetadata("RESTOCK", valid)).not.toThrow();

      const invalid: DispositionItemInput = {
        rmaLineItemId: "line-1",
        channel: "RESTOCK",
        quantity: 1,
        targetLocationId: "loc-bin-a1",
      };
      expect(() => validateChannelMetadata("RESTOCK", invalid)).toThrow(MissingChannelMetadataError);
    });

    it("validates RELIST requires relistEbayAccountId", () => {
      const valid: DispositionItemInput = {
        rmaLineItemId: "line-1",
        channel: "RELIST",
        quantity: 2,
        targetLocationId: "loc-bin-a1",
        relistEbayAccountId: "acct-ebay-02",
        relistNewItemId: "112233445566",
      };
      expect(() => validateChannelMetadata("RELIST", valid)).not.toThrow();

      const invalid: DispositionItemInput = {
        rmaLineItemId: "line-1",
        channel: "RELIST",
        quantity: 2,
        targetLocationId: "loc-bin-a1",
      };
      expect(() => validateChannelMetadata("RELIST", invalid)).toThrow(MissingChannelMetadataError);
    });

    it("validates RETURN_TO_VENDOR requires vendorId and vendorRmaNumber", () => {
      const valid: DispositionItemInput = {
        rmaLineItemId: "line-1",
        channel: "RETURN_TO_VENDOR",
        quantity: 1,
        targetLocationId: "loc-vnd-ret",
        vendorId: "vnd-001",
        vendorRmaNumber: "VRMA-9876",
      };
      expect(() => validateChannelMetadata("RETURN_TO_VENDOR", valid)).not.toThrow();

      const missingVendor: DispositionItemInput = {
        rmaLineItemId: "line-1",
        channel: "RETURN_TO_VENDOR",
        quantity: 1,
        targetLocationId: "loc-vnd-ret",
        vendorRmaNumber: "VRMA-9876",
      };
      expect(() => validateChannelMetadata("RETURN_TO_VENDOR", missingVendor)).toThrow(MissingChannelMetadataError);

      const missingRmaNum: DispositionItemInput = {
        rmaLineItemId: "line-1",
        channel: "RETURN_TO_VENDOR",
        quantity: 1,
        targetLocationId: "loc-vnd-ret",
        vendorId: "vnd-001",
      };
      expect(() => validateChannelMetadata("RETURN_TO_VENDOR", missingRmaNum)).toThrow(MissingChannelMetadataError);
    });

    it("validates REPAIR requires repairWorkOrderId and repairTechnicianId", () => {
      const valid: DispositionItemInput = {
        rmaLineItemId: "line-1",
        channel: "REPAIR",
        quantity: 1,
        targetLocationId: "loc-rpr-bench",
        repairWorkOrderId: "WO-2026-001",
        repairTechnicianId: "tech-007",
      };
      expect(() => validateChannelMetadata("REPAIR", valid)).not.toThrow();

      const missingWO: DispositionItemInput = {
        rmaLineItemId: "line-1",
        channel: "REPAIR",
        quantity: 1,
        targetLocationId: "loc-rpr-bench",
        repairTechnicianId: "tech-007",
      };
      expect(() => validateChannelMetadata("REPAIR", missingWO)).toThrow(MissingChannelMetadataError);
    });

    it("validates SCRAP requires scrapReason", () => {
      const valid: DispositionItemInput = {
        rmaLineItemId: "line-1",
        channel: "SCRAP",
        quantity: 1,
        targetLocationId: "loc-scrap-cage",
        scrapReason: "Catastrophic PCB fracture beyond repair",
      };
      expect(() => validateChannelMetadata("SCRAP", valid)).not.toThrow();

      const missingReason: DispositionItemInput = {
        rmaLineItemId: "line-1",
        channel: "SCRAP",
        quantity: 1,
        targetLocationId: "loc-scrap-cage",
      };
      expect(() => validateChannelMetadata("SCRAP", missingReason)).toThrow(MissingChannelMetadataError);
    });

    it("validates HOLD requires holdReason", () => {
      const valid: DispositionItemInput = {
        rmaLineItemId: "line-1",
        channel: "HOLD",
        quantity: 1,
        targetLocationId: "loc-rcv-dock",
        holdReason: "Awaiting serial validation confirmation from buyer",
      };
      expect(() => validateChannelMetadata("HOLD", valid)).not.toThrow();

      const missingReason: DispositionItemInput = {
        rmaLineItemId: "line-1",
        channel: "HOLD",
        quantity: 1,
        targetLocationId: "loc-rcv-dock",
      };
      expect(() => validateChannelMetadata("HOLD", missingReason)).toThrow(MissingChannelMetadataError);
    });
  });

  describe("3. Conservation of Quantity Invariant (F29: sum(Q_disp) <= Q_received)", () => {
    function simulateQuantityConservationCheck(
      receivedQuantity: number,
      existingDisposedTotal: number,
      newRequestedItems: Array<{ quantity: number }>
    ) {
      if (receivedQuantity <= 0) {
        throw new NoReceivedStockError("line-test", "SKU-TEST");
      }

      for (const item of newRequestedItems) {
        if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
          throw new InvalidDispositionQuantityError(`Quantity must be positive integer. Received: ${item.quantity}`);
        }
      }

      const deltaRequested = newRequestedItems.reduce((acc, i) => acc + i.quantity, 0);
      const totalDisposed = existingDisposedTotal + deltaRequested;

      if (totalDisposed > receivedQuantity) {
        throw new ConservationOfQuantityViolationError({
          lineItemId: "line-test",
          sku: "SKU-TEST",
          receivedQuantity,
          alreadyDisposedQuantity: existingDisposedTotal,
          requestedQuantity: deltaRequested,
          excessQuantity: totalDisposed - receivedQuantity,
        });
      }

      return {
        isConserved: true,
        remainingEligible: receivedQuantity - totalDisposed,
      };
    }

    it("passes when exact received quantity is allocated across multi-channel split", () => {
      // 10 received: 4 restock, 2 relist, 1 vendor return, 1 repair, 1 scrap, 1 hold = 10
      const split = [
        { quantity: 4 },
        { quantity: 2 },
        { quantity: 1 },
        { quantity: 1 },
        { quantity: 1 },
        { quantity: 1 },
      ];
      const result = simulateQuantityConservationCheck(10, 0, split);
      expect(result.isConserved).toBe(true);
      expect(result.remainingEligible).toBe(0);
    });

    it("passes on partial split leaving remaining eligible quantity for future allocation", () => {
      // 10 received: 3 restock, 2 repair = 5 total (5 remaining eligible)
      const split = [{ quantity: 3 }, { quantity: 2 }];
      const result = simulateQuantityConservationCheck(10, 0, split);
      expect(result.isConserved).toBe(true);
      expect(result.remainingEligible).toBe(5);
    });

    it("throws ConservationOfQuantityViolationError when requested total exceeds received by 1 unit", () => {
      // 5 received, 0 already disposed, requested 6 (3 restock, 3 scrap)
      const split = [{ quantity: 3 }, { quantity: 3 }];
      expect(() => simulateQuantityConservationCheck(5, 0, split)).toThrow(ConservationOfQuantityViolationError);
    });

    it("throws ConservationOfQuantityViolationError across sequential multi-step allocations", () => {
      // 5 received, 4 already disposed previously, new request attempts 2 units (4 + 2 = 6 > 5)
      const split = [{ quantity: 2 }];
      expect(() => simulateQuantityConservationCheck(5, 4, split)).toThrow(ConservationOfQuantityViolationError);
    });

    it("passes sequential multi-step allocation when within received bound", () => {
      // 5 received, 3 already disposed, new request takes remaining 2
      const split = [{ quantity: 2 }];
      const result = simulateQuantityConservationCheck(5, 3, split);
      expect(result.isConserved).toBe(true);
      expect(result.remainingEligible).toBe(0);
    });

    it("throws NoReceivedStockError when receivedQuantity is zero", () => {
      expect(() => simulateQuantityConservationCheck(0, 0, [{ quantity: 1 }])).toThrow(NoReceivedStockError);
    });

    it("throws InvalidDispositionQuantityError on zero or negative requested quantities", () => {
      expect(() => simulateQuantityConservationCheck(5, 0, [{ quantity: 0 }])).toThrow(InvalidDispositionQuantityError);
      expect(() => simulateQuantityConservationCheck(5, 0, [{ quantity: -1 }])).toThrow(InvalidDispositionQuantityError);
      expect(() => simulateQuantityConservationCheck(5, 0, [{ quantity: 2.5 }])).toThrow(InvalidDispositionQuantityError);
    });
  });

  describe("4. Separation of Duties (F30: Inspector Self-Approval Prohibition)", () => {
    it("throws SoDViolationError (HTTP 409) when inspector who inspected the item attempts to approve", () => {
      expect(() =>
        assertInspectorCannotApprove({
          inspectorId: inspectorUser.userId,
          approverId: inspectorUser.userId,
          rmaNumber: "RMA-2026-000101",
        })
      ).toThrow(SoDViolationError);
    });

    it("throws SoDViolationError (HTTP 409) regardless of ID whitespace or letter casing", () => {
      expect(() =>
        assertInspectorCannotApprove({
          inspectorId: "  u-inspector-001  ",
          approverId: "U-INSPECTOR-001",
          rmaNumber: "RMA-2026-000101",
        })
      ).toThrow(SoDViolationError);
    });

    it("permits distinct authorized Operations Manager or Super Admin to approve", () => {
      expect(() =>
        assertInspectorCannotApprove({
          inspectorId: inspectorUser.userId,
          approverId: opsManagerUser.userId,
          rmaNumber: "RMA-2026-000101",
        })
      ).not.toThrow();

      expect(() =>
        assertInspectorCannotApprove({
          inspectorId: inspectorUser.userId,
          approverId: superAdminUser.userId,
          rmaNumber: "RMA-2026-000101",
        })
      ).not.toThrow();
    });
  });

  describe("5. Separation of Duties (F31: Dedicated Authorized Approver for Scrap)", () => {
    it("allows Operations Manager and Super Admin to approve scrap write-offs", () => {
      expect(() =>
        assertScrapApprovalAuthorized({
          approver: opsManagerUser,
          hasScrapDisposition: true,
          scrapQuantity: 3,
        })
      ).not.toThrow();

      expect(() =>
        assertScrapApprovalAuthorized({
          approver: superAdminUser,
          hasScrapDisposition: true,
          scrapQuantity: 10,
        })
      ).not.toThrow();
    });

    it("throws ForbiddenError (HTTP 403) when unauthorized roles attempt to approve scrap", () => {
      expect(() =>
        assertScrapApprovalAuthorized({
          approver: inspectorUser,
          hasScrapDisposition: true,
          scrapQuantity: 1,
        })
      ).toThrow(ForbiddenError);

      expect(() =>
        assertScrapApprovalAuthorized({
          approver: inventoryControllerUser,
          hasScrapDisposition: true,
          scrapQuantity: 1,
        })
      ).toThrow(ForbiddenError);

      expect(() =>
        assertScrapApprovalAuthorized({
          approver: ebayOperatorUser,
          hasScrapDisposition: true,
          scrapQuantity: 1,
        })
      ).toThrow(ForbiddenError);
    });

    it("does not require scrap manager approval when no scrap channel items exist", () => {
      expect(() =>
        assertScrapApprovalAuthorized({
          approver: inspectorUser,
          hasScrapDisposition: false,
          scrapQuantity: 0,
        })
      ).not.toThrow();
    });

    it("rejects negative scrap write-offs even if attempted by Super Admin", () => {
      expect(() =>
        assertScrapApprovalAuthorized({
          approver: superAdminUser,
          hasScrapDisposition: true,
          scrapQuantity: -5,
        })
      ).toThrow(ForbiddenError);
    });
  });
});
