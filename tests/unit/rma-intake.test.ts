import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  createRma,
  DuplicateReturnRequestError,
  DuplicateTrackingWarningError,
  RmaValidationError,
  type CreateRmaInput,
} from "@/lib/rma/intake";
import { ROLES } from "@/lib/rbac/roles";
import { ForbiddenError, type UserSessionContext } from "@/lib/rbac/permissions";
import * as sequences from "@/lib/db/sequences";

vi.mock("@/lib/audit/logger", () => ({
  recordAuditLog: vi.fn().mockResolvedValue(undefined),
}));

function createMockTx(options?: {
  duplicateTrackingRows?: any[];
  duplicateReturnRows?: any[];
  insertedRma?: any;
}) {
  return {
    select: vi.fn().mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockImplementation(() => {
          const rows = options?.duplicateTrackingRows ?? [];
          const promise: any = Promise.resolve(rows);
          promise.limit = vi.fn().mockResolvedValue(options?.duplicateReturnRows ?? []);
          return promise;
        }),
      }),
    }),
    insert: vi.fn().mockReturnValue({
      values: vi.fn().mockReturnValue({
        returning: vi.fn().mockResolvedValue([
          options?.insertedRma ?? {
            id: "rma-uuid-1",
            rmaNumber: "RMA-2026-000001",
            ebayAccountId: "11111111-1111-1111-1111-111111111111",
            status: "DRAFT",
            duplicateWarningFlag: false,
          },
        ]),
      }),
    }),
  } as any;
}

describe("F19, F21, F22: RMA Intake Engine Unit Suite", () => {
  const assignedAcct = "11111111-1111-1111-1111-111111111111";
  const unassignedAcct = "99999999-9999-9999-9999-999999999999";

  const ebayOperator: UserSessionContext = {
    userId: "u-operator-1",
    role: ROLES.EBAY_ACCOUNT_OPERATOR,
    email: "operator@txparts.internal",
    assignedAccountIds: [assignedAcct],
    assignedLocationIds: [],
  };

  const opsManager: UserSessionContext = {
    userId: "u-ops-1",
    role: ROLES.OPERATIONS_MANAGER,
    email: "ops@txparts.internal",
    assignedAccountIds: [],
    assignedLocationIds: [],
  };

  const validPayload: CreateRmaInput = {
    ebayAccountId: assignedAcct,
    returnRequestId: "RET-2026-9001",
    orderId: "ORD-2026-88001",
    buyerUsername: "tech_buyer_tx",
    reasonCategory: "DEFECTIVE",
    carrier: "USPS",
    trackingNumber: "9400100000000000000001",
    lineItems: [
      {
        sku: "IP14P-OLED",
        title: "iPhone 14 Pro OLED Display Assembly",
        category: "LCD_ASSEMBLY",
        deviceModel: "iPhone 14 Pro",
        expectedQuantity: 2,
      },
    ],
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("Account Scoping Enforcement (F09)", () => {
    it("strictly throws ForbiddenError when eBay Operator attempts to create RMA for unassigned account", async () => {
      const payload: CreateRmaInput = {
        ...validPayload,
        ebayAccountId: unassignedAcct,
      };

      await expect(createRma(payload, ebayOperator)).rejects.toThrow(ForbiddenError);
    });

    it("allows Operations Manager to create RMA for any eBay account", async () => {
      const mockTx = createMockTx({
        insertedRma: {
          id: "rma-uuid-1",
          rmaNumber: "RMA-2026-000001",
          ebayAccountId: unassignedAcct,
          status: "DRAFT",
        },
      });

      vi.spyOn(sequences, "getNextRmaNumber").mockResolvedValue("RMA-2026-000001");

      const payload: CreateRmaInput = {
        ...validPayload,
        ebayAccountId: unassignedAcct,
      };

      const result = await createRma(payload, opsManager, mockTx);
      expect(result.rma.rmaNumber).toBe("RMA-2026-000001");
    });
  });

  describe("Input Payload Validation", () => {
    it("rejects empty line items with RmaValidationError", async () => {
      const invalidPayload: CreateRmaInput = {
        ...validPayload,
        lineItems: [],
      };

      await expect(createRma(invalidPayload, ebayOperator)).rejects.toThrow(
        RmaValidationError
      );
    });

    it("rejects non-positive expected quantity with RmaValidationError", async () => {
      const invalidPayload: CreateRmaInput = {
        ...validPayload,
        lineItems: [
          {
            sku: "IP14P-OLED",
            title: "Screen",
            category: "LCD_ASSEMBLY",
            deviceModel: "iPhone 14 Pro",
            expectedQuantity: 0,
          },
        ],
      };

      await expect(createRma(invalidPayload, ebayOperator)).rejects.toThrow(
        RmaValidationError
      );
    });

    it("rejects missing returnRequestId with RmaValidationError", async () => {
      const invalidPayload: CreateRmaInput = {
        ...validPayload,
        returnRequestId: "   ",
      };

      await expect(createRma(invalidPayload, ebayOperator)).rejects.toThrow(
        RmaValidationError
      );
    });
  });

  describe("Duplicate Tracking Warning & Supervisor Override (F22)", () => {
    it("throws DuplicateTrackingWarningError if active RMA with identical tracking exists and override is false", async () => {
      const duplicateRow = {
        rmaId: "existing-rma-1",
        rmaNumber: "RMA-2026-000050",
        status: "IN_TRANSIT",
        ebayAccountId: assignedAcct,
        returnRequestId: "RET-OLD-1",
        buyerUsername: "another_buyer",
        createdAt: new Date(),
      };

      const mockTx = createMockTx({
        duplicateTrackingRows: [duplicateRow],
      });

      await expect(createRma(validPayload, ebayOperator, mockTx)).rejects.toThrow(
        DuplicateTrackingWarningError
      );
    });

    it("permits duplicate tracking when allowDuplicateTracking=true, supervisor notes provided, and user is Operations Manager", async () => {
      const duplicateRow = {
        rmaId: "existing-rma-1",
        rmaNumber: "RMA-2026-000050",
        status: "IN_TRANSIT",
        ebayAccountId: assignedAcct,
        returnRequestId: "RET-OLD-1",
        buyerUsername: "another_buyer",
        createdAt: new Date(),
      };

      const mockTx = createMockTx({
        duplicateTrackingRows: [duplicateRow],
        insertedRma: {
          id: "rma-uuid-override",
          rmaNumber: "RMA-2026-000051",
          ebayAccountId: assignedAcct,
          status: "DRAFT",
          duplicateWarningFlag: true,
        },
      });

      vi.spyOn(sequences, "getNextRmaNumber").mockResolvedValue("RMA-2026-000051");

      const overridePayload: CreateRmaInput = {
        ...validPayload,
        allowDuplicateTracking: true,
        duplicateResolutionNotes: "Buyer combined multiple RMA returns into a single tracking package #94001; approved by Ops Mgr.",
      };

      const result = await createRma(overridePayload, opsManager, mockTx);
      expect(result.duplicateWarningTriggered).toBe(true);
      expect(result.rma.duplicateWarningFlag).toBe(true);
    });
  });
});
