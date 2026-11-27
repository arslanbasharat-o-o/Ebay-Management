import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  createRma,
  DuplicateTrackingWarningError,
  RmaValidationError,
  type CreateRmaInput,
} from "@/lib/rma/intake";
import { ROLES } from "@/lib/rbac/roles";
import { ForbiddenError, type UserSessionContext } from "@/lib/rbac/permissions";
import * as sequences from "@/lib/db/sequences";
import { ebayAccounts, inventoryListings, inventoryProducts } from "@/lib/db/schema";

vi.mock("@/lib/notifications/service", () => ({ publishWorkflowNotification: vi.fn(async () => 0) }));

vi.mock("@/lib/audit/logger", () => ({
  recordAuditLog: vi.fn().mockResolvedValue(undefined),
}));

function createMockTx(options?: {
  accountRows?: any[];
  duplicateTrackingRows?: any[];
  duplicateReturnRows?: any[];
  catalogRows?: any[];
  listingRows?: { productId: string; itemId: string | null }[];
  insertedRma?: any;
}) {
  const insertedValues: any[] = [];
  return {
    select: vi.fn().mockReturnValue({
      from: vi.fn().mockImplementation((table: unknown) => ({
        where: vi.fn().mockImplementation(() => {
          const rows =
            table === ebayAccounts ? options?.accountRows ?? [{ id: "11111111-1111-1111-1111-111111111111" }]
              : table === inventoryListings ? options?.listingRows ?? []
                : table === inventoryProducts ? options?.catalogRows ?? []
                  : options?.duplicateTrackingRows ?? [];
          const promise: any = Promise.resolve(rows);
          promise.for = vi.fn().mockResolvedValue(rows);
          promise.limit = vi
            .fn()
            .mockImplementation((limit: number) =>
              Promise.resolve(limit === 1 ? options?.duplicateReturnRows ?? [] : options?.duplicateTrackingRows ?? [])
            );
          return promise;
        }),
      })),
    }),
    insert: vi.fn().mockImplementation(() => ({
      values: vi.fn().mockImplementation((values: any) => {
        insertedValues.push(values);
        return {
          returning: vi.fn().mockResolvedValue(
            Array.isArray(values)
              ? values
              : [
                  options?.insertedRma ?? {
                    id: "rma-uuid-1",
                    rmaNumber: "RMA-2026-000001",
                    ebayAccountId: "11111111-1111-1111-1111-111111111111",
                    status: "DRAFT",
                    duplicateWarningFlag: false,
                  },
                ]
          ),
        };
      }),
    })),
    _insertedValues: insertedValues,
  } as any;
}

describe("F19, F21, F22: RMA Intake Engine Unit Suite", () => {
  const assignedAcct = "11111111-1111-1111-1111-111111111111";
  const unassignedAcct = "99999999-9999-9999-9999-999999999999";

  const ebayOperator: UserSessionContext = {
    userId: "u-operator-1",
    role: ROLES.EBAY_STAFF,
    email: "operator@txparts.internal",
    assignedAccountIds: [assignedAcct],
    assignedLocationIds: [],
  };

  const opsManager: UserSessionContext = {
    userId: "u-ops-1",
    role: ROLES.MANAGER,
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
        itemId: "test-item-001",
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
            itemId: "test-item-001",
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

  describe("Catalog product linking & custom items", () => {
    it("rejects an inactive or non-existent eBay account", async () => {
      const mockTx = createMockTx({ accountRows: [] });
      vi.spyOn(sequences, "getNextRmaNumber").mockResolvedValue("RMA-2026-000059");

      await expect(createRma(validPayload, opsManager, mockTx))
        .rejects.toThrow("Choose an active eBay account.");
    });

    it("rejects a catalog product that is not listed on the chosen eBay account", async () => {
      const mockTx = createMockTx({
        catalogRows: [{ id: "prod-1", sku: "ip14p-oled", name: "iPhone 14 Pro OLED" }],
        listingRows: [], // no active listing for this account
      });
      vi.spyOn(sequences, "getNextRmaNumber").mockResolvedValue("RMA-2026-000060");

      const lineItems = [{ ...validPayload.lineItems[0]!, inventoryProductId: "prod-1" }];
      await expect(createRma({ ...validPayload, lineItems }, opsManager, mockTx))
        .rejects.toThrow("Item 1: Choose an item listed on the selected eBay account or enter a custom item.");
    });

    it("links a line by matching SKU and does not create stock during intake", async () => {
      const mockTx = createMockTx({
        catalogRows: [{ id: "prod-1", sku: "ip14p-oled", name: "iPhone 14 Pro OLED" }],
      });
      vi.spyOn(sequences, "getNextRmaNumber").mockResolvedValue("RMA-2026-000060");

      await createRma(validPayload, opsManager, mockTx);

      const lineValues = mockTx._insertedValues.find((value: unknown) => Array.isArray(value))![0];
      expect(lineValues.inventoryProductId).toBe("prod-1");
      expect(lineValues.sku).toBe("IP14P-OLED");
      expect(lineValues.receivedQuantity).toBe(0);
    });

    it("rejects a SKU that differs from the selected catalog product", async () => {
      const mockTx = createMockTx({
        catalogRows: [{ id: "prod-1", sku: "DIFFERENT-SKU", name: "Catalog item" }],
        listingRows: [{ productId: "prod-1", itemId: "test-item-001" }],
      });
      vi.spyOn(sequences, "getNextRmaNumber").mockResolvedValue("RMA-2026-000060");

      const lineItems = [{ ...validPayload.lineItems[0]!, inventoryProductId: "prod-1" }];
      await expect(createRma({ ...validPayload, lineItems }, opsManager, mockTx))
        .rejects.toThrow("That SKU does not match the selected catalog item.");
    });

    it("generates a collision-safe internal SKU for a custom line with no SKU", async () => {
      const mockTx = createMockTx();
      vi.spyOn(sequences, "getNextRmaNumber").mockResolvedValue("RMA-2026-000061");

      await createRma(
        {
          ...validPayload,
          lineItems: [{ title: "Loose replacement part", expectedQuantity: 1 }],
        },
        opsManager,
        mockTx
      );

      const lineValues = mockTx._insertedValues.find((value: unknown) => Array.isArray(value))![0];
      expect(lineValues.inventoryProductId).toBeNull();
      expect(lineValues.sku).toMatch(/^CUSTOM-[0-9A-F]{12}$/);
    });
  });

  describe("Return destination (warehouse, supplier, disposed)", () => {
    it("creates warehouse returns already accepted", async () => {
      const mockTx = createMockTx();
      vi.spyOn(sequences, "getNextRmaNumber").mockResolvedValue("RMA-2026-000067");

      await createRma(validPayload, opsManager, mockTx);

      const rmaValues = mockTx._insertedValues[0];
      expect(rmaValues.intakePath).toBe("WAREHOUSE");
      expect(rmaValues.status).toBe("ACCEPTED");
    });

    it("requires a supplier and a decision for supplier returns", async () => {
      const mockTx = createMockTx();
      vi.spyOn(sequences, "getNextRmaNumber").mockResolvedValue("RMA-2026-000062");

      await expect(
        createRma({ ...validPayload, intakePath: "SUPPLIER", supplierName: "Acme Parts" }, opsManager, mockTx)
      ).rejects.toThrow("Enter the supplier and the supplier decision.");
      expect(mockTx._insertedValues).toHaveLength(0);
    });

    it("requires a note for already disposed returns", async () => {
      const mockTx = createMockTx();
      vi.spyOn(sequences, "getNextRmaNumber").mockResolvedValue("RMA-2026-000063");

      await expect(
        createRma({ ...validPayload, intakePath: "DISPOSED", pathNotes: "  " }, opsManager, mockTx)
      ).rejects.toThrow("Enter a note explaining why the return was already disposed of.");
      expect(mockTx._insertedValues).toHaveLength(0);
    });

    it("stores the supplier details for supplier returns", async () => {
      const mockTx = createMockTx();
      vi.spyOn(sequences, "getNextRmaNumber").mockResolvedValue("RMA-2026-000064");

      await createRma(
        {
          ...validPayload,
          intakePath: "SUPPLIER",
          supplierName: "Acme Parts",
          supplierDecision: "Repair",
          pathNotes: "Buyer ships directly to Acme.",
        },
        opsManager,
        mockTx
      );

      const rmaValues = mockTx._insertedValues[0];
      expect(rmaValues.intakePath).toBe("SUPPLIER");
      expect(rmaValues.supplierName).toBe("Acme Parts");
      expect(rmaValues.supplierDecision).toBe("Repair");
      expect(rmaValues.status).toBe("AWAITING_SUPPLIER_APPROVAL");
    });

    it("requires a supplier return tracking number", async () => {
      const mockTx = createMockTx();
      vi.spyOn(sequences, "getNextRmaNumber").mockResolvedValue("RMA-2026-000066");

      await expect(
        createRma(
          {
            ...validPayload,
            trackingNumber: "  ",
            intakePath: "SUPPLIER",
            supplierName: "Acme Parts",
            supplierDecision: "Repair",
          },
          opsManager,
          mockTx
        )
      ).rejects.toThrow("Enter the supplier return tracking number.");
    });

    it("creates already disposed returns with a COMPLETED status", async () => {
      const mockTx = createMockTx();
      vi.spyOn(sequences, "getNextRmaNumber").mockResolvedValue("RMA-2026-000065");

      await createRma(
        { ...validPayload, intakePath: "DISPOSED", pathNotes: "Refunded and scrapped by the buyer." },
        opsManager,
        mockTx
      );

      const rmaValues = mockTx._insertedValues[0];
      expect(rmaValues.intakePath).toBe("DISPOSED");
      expect(rmaValues.status).toBe("COMPLETED");
      expect(rmaValues.pathNotes).toBe("Refunded and scrapped by the buyer.");
    });
  });
});
