import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  getCanonicalBalanceKey,
  assertValidSerializedTransition,
  assertValidInventoryMovementTransition,
  assertValidInventoryMovementReference,
  executeInventoryMovement,
  getInventoryBalance,
  getAggregatedSkuBalance,
  reconcileInventoryBalances,
  getSerializedUnit,
  listInventoryMovements,
  InsufficientStockError,
  InvalidMovementQuantityError,
  MissingLocationOrStateError,
  IdenticalSourceDestinationError,
  DuplicateSerializedUnitError,
  InvalidIdempotencyKeyError,
  InvalidSkuError,
  SerializedCountMismatchError,
  SerializedUnitNotFoundError,
  SerializedSkuMismatchError,
  SerializedLocationMismatchError,
  SerializedStateMismatchError,
  InvalidSerializedTransitionError,
  InvalidInventoryMovementTransitionError,
  IdempotencyKeyReuseError,
  LedgerError,
} from "@/lib/inventory/ledger";
import * as auditLogger from "@/lib/audit/logger";
import { INVENTORY_MOVEMENT_TRANSITIONS } from "@/lib/inventory/states";

vi.mock("@/lib/audit/logger", () => ({
  recordAuditLog: vi.fn().mockResolvedValue(undefined),
}));

describe("F15-F17: Authoritative Inventory Ledger Unit Tests", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("Deterministic Canonical Balance Key Ordering", () => {
    it("generates consistent canonical uppercase keys", () => {
      const key1 = getCanonicalBalanceKey("ip14p-oled", "loc-bin-a1", "available");
      expect(key1).toBe("IP14P-OLED:::loc-bin-a1:::AVAILABLE");

      const key2 = getCanonicalBalanceKey(" IP14P-OLED ", " LOC-BIN-A1 ", " Available ");
      expect(key2).toBe("IP14P-OLED:::loc-bin-a1:::AVAILABLE");
    });

    it("orders lock keys canonically to eliminate deadlock wait cycles", () => {
      const locDock = "loc-dock";
      const locBin = "loc-bin-a1";
      const sku = "IP14P-OLED";

      const keyDock = getCanonicalBalanceKey(sku, locDock, "QUARANTINE");
      const keyBin = getCanonicalBalanceKey(sku, locBin, "AVAILABLE");

      const pair1 = [keyDock, keyBin].sort((a, b) => a.localeCompare(b));
      const pair2 = [keyBin, keyDock].sort((a, b) => a.localeCompare(b));

      expect(pair1).toEqual(pair2);
    });
  });

  describe("Serialized Unit State Transition Matrix", () => {
    it("keeps every movement transition valid for serialized units", () => {
      for (const transitions of Object.values(INVENTORY_MOVEMENT_TRANSITIONS)) {
        for (const { from, to } of transitions) {
          if (from !== null) {
            expect(() => assertValidSerializedTransition(from, to)).not.toThrow();
          }
        }
      }
    });

    it("permits valid transitions from QUARANTINE to downstream states", () => {
      expect(() => assertValidSerializedTransition("QUARANTINE", "AVAILABLE")).not.toThrow();
      expect(() => assertValidSerializedTransition("QUARANTINE", "RESERVED_FOR_LISTING")).not.toThrow();
      expect(() => assertValidSerializedTransition("QUARANTINE", "REPAIR_HOLD")).not.toThrow();
      expect(() => assertValidSerializedTransition("QUARANTINE", "VENDOR_RETURN_PENDING")).not.toThrow();
      expect(() => assertValidSerializedTransition("QUARANTINE", "SCRAP_PENDING")).not.toThrow();
      expect(() => assertValidSerializedTransition("QUARANTINE", "QUARANTINE")).not.toThrow();
    });

    it("permits valid outbound transitions from AVAILABLE to RESERVED_FOR_SHIPMENT to SHIPPED", () => {
      expect(() => assertValidSerializedTransition("AVAILABLE", "RESERVED_FOR_SHIPMENT")).not.toThrow();
      expect(() => assertValidSerializedTransition("RESERVED_FOR_SHIPMENT", "SHIPPED")).not.toThrow();
      expect(() => assertValidSerializedTransition("RESERVED_FOR_SHIPMENT", "AVAILABLE")).not.toThrow(); // Cancel shipment
    });

    it("permits initial intake transition (null or undefined -> QUARANTINE)", () => {
      expect(() => assertValidSerializedTransition(null, "QUARANTINE")).not.toThrow();
      expect(() => assertValidSerializedTransition(undefined, "QUARANTINE")).not.toThrow();
    });

    it("strictly blocks illegal transitions and throws InvalidSerializedTransitionError", () => {
      // Shipped items cannot jump to available
      expect(() => assertValidSerializedTransition("SHIPPED", "AVAILABLE")).toThrow(
        InvalidSerializedTransitionError
      );
      // Scrapped items cannot be restocked
      expect(() => assertValidSerializedTransition("SCRAPPED", "AVAILABLE")).toThrow(
        InvalidSerializedTransitionError
      );
      // Initial intake directly into AVAILABLE stock is strictly prohibited (quarantine bypass)
      expect(() => assertValidSerializedTransition(null, "AVAILABLE")).toThrow(
        InvalidSerializedTransitionError
      );
      // Quarantine directly to shipped without inspection/order
      expect(() => assertValidSerializedTransition("QUARANTINE", "SHIPPED")).toThrow(
        InvalidSerializedTransitionError
      );
    });
  });

  describe("Inventory Movement State Transition Matrix", () => {
    it("allows only transitions assigned to the movement type", () => {
      expect(() =>
        assertValidInventoryMovementTransition(
          "RECEIVING_INTO_QUARANTINE",
          null,
          "QUARANTINE"
        )
      ).not.toThrow();
      expect(() =>
        assertValidInventoryMovementTransition(
          "SHIPMENT_RESERVATION",
          "AVAILABLE",
          "RESERVED_FOR_SHIPMENT"
        )
      ).not.toThrow();
      expect(() =>
        assertValidInventoryMovementTransition(
          "RESTOCK_AVAILABLE",
          "AVAILABLE",
          "AVAILABLE"
        )
      ).toThrow(InvalidInventoryMovementTransitionError);
      expect(() =>
        assertValidInventoryMovementTransition(
          "SHIPMENT_RESERVATION",
          "QUARANTINE",
          "RESERVED_FOR_SHIPMENT"
        )
      ).toThrow(InvalidInventoryMovementTransitionError);
      expect(() =>
        assertValidInventoryMovementTransition(
          "SCRAP_TRANSFER",
          "SCRAP_PENDING",
          "SCRAPPED"
        )
      ).not.toThrow();
      expect(() =>
        assertValidInventoryMovementReference("SHIPMENT_DISPATCH", "DISPOSITION")
      ).toThrow("Couldn't update stock. Try again.");
    });
  });

  describe("Error Classes & Validation Guards", () => {
    it("instantiates InsufficientStockError with typed details", () => {
      const err = new InsufficientStockError({
        sku: "TEST-SKU",
        locationId: "loc-1",
        state: "AVAILABLE",
        availableQuantity: 2,
        requestedQuantity: 5,
      });

      expect(err).toBeInstanceOf(LedgerError);
      expect(err.statusCode).toBe(422);
      expect(err.code).toBe("INSUFFICIENT_STOCK");
      expect(err.details.availableQuantity).toBe(2);
      expect(err.details.requestedQuantity).toBe(5);
      expect(err.message).toContain("There isn't enough stock for TEST-SKU.");
    });

    it("rejects non-positive quantities", async () => {
      const mockTx = {} as any;
      await expect(
        executeInventoryMovement(
          {
            sku: "TEST-SKU",
            quantity: 0,
            destinationLocationId: "loc-1",
            destinationState: "QUARANTINE",
            movementType: "RECEIVING_INTO_QUARANTINE",
            sourceReferenceType: "RMA_RECEIVING",
            sourceReferenceId: "REC-1",
            actorId: "user-1",
            reason: "Intake",
            idempotencyKey: "KEY-0",
          },
          mockTx
        )
      ).rejects.toThrow(InvalidMovementQuantityError);
    });

    it("rejects mismatched serialized unit counts", async () => {
      const mockTx = {
        select: vi.fn().mockReturnValue({
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              limit: vi.fn().mockResolvedValue([]),
            }),
          }),
        }),
      } as any;

      await expect(
        executeInventoryMovement(
          {
            sku: "TEST-SKU",
            quantity: 2,
            destinationLocationId: "loc-1",
            destinationState: "QUARANTINE",
            movementType: "RECEIVING_INTO_QUARANTINE",
            sourceReferenceType: "RMA_RECEIVING",
            sourceReferenceId: "REC-1",
            actorId: "user-1",
            reason: "Intake",
            idempotencyKey: "KEY-MISMATCH",
            serializedUnitIds: ["unit-1"], // only 1 unit provided for qty 2
          },
          mockTx
        )
      ).rejects.toThrow(SerializedCountMismatchError);
    });

    it("rejects identical source and destination", async () => {
      const mockTx = {
        select: vi.fn().mockReturnValue({
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              limit: vi.fn().mockResolvedValue([]),
            }),
          }),
        }),
      } as any;

      await expect(
        executeInventoryMovement(
          {
            sku: "TEST-SKU",
            quantity: 1,
            sourceLocationId: "loc-1",
            sourceState: "AVAILABLE",
            destinationLocationId: "loc-1",
            destinationState: "AVAILABLE",
            movementType: "CYCLE_COUNT_ADJUSTMENT",
            sourceReferenceType: "CYCLE_COUNT_ADJUSTMENT",
            sourceReferenceId: "CC-1",
            actorId: "user-1",
            reason: "No-op",
            idempotencyKey: "KEY-IDENTICAL",
          },
          mockTx
        )
      ).rejects.toThrow(IdenticalSourceDestinationError);
    });

    it("rejects movements missing both source and destination", async () => {
      const mockTx = {
        select: vi.fn().mockReturnValue({
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              limit: vi.fn().mockResolvedValue([]),
            }),
          }),
        }),
      } as any;

      await expect(
        executeInventoryMovement(
          {
            sku: "TEST-SKU",
            quantity: 1,
            movementType: "CYCLE_COUNT_ADJUSTMENT",
            sourceReferenceType: "CYCLE_COUNT_ADJUSTMENT",
            sourceReferenceId: "CC-1",
            actorId: "user-1",
            reason: "No location",
            idempotencyKey: "KEY-NOLOC",
          },
          mockTx
        )
      ).rejects.toThrow(MissingLocationOrStateError);
    });
  });

  describe("executeInventoryMovement Transaction Execution", () => {
    it("returns existing movement immediately when idempotency key is found", async () => {
      const existingRecord = {
        id: "mov-123",
        movementNumber: "MOV-20261113-EXIST",
        sku: "TEST-SKU",
        quantity: 5,
        sourceLocationId: "loc-1",
        sourceState: "AVAILABLE",
        destinationLocationId: "loc-2",
        destinationState: "AVAILABLE",
        movementType: "CYCLE_COUNT_ADJUSTMENT",
        sourceReferenceType: "CYCLE_COUNT_ADJUSTMENT",
        sourceReferenceId: "CC-1",
        actorId: "user-1",
        approvalReference: null,
        reason: "Duplicate test",
        idempotencyKey: "IDEM-DUPLICATE-KEY",
        notes: null,
        createdAt: new Date(),
      };

      const mockTx = {
        select: vi.fn()
          .mockReturnValueOnce({
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                limit: vi.fn().mockResolvedValue([existingRecord]),
              }),
            }),
          })
          .mockReturnValueOnce({
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockResolvedValue([]),
            }),
          }),
      } as any;

      const result = await executeInventoryMovement(
        {
          sku: " TEST-SKU ",
          quantity: 5,
          sourceLocationId: " LOC-1 ",
          sourceState: " available ",
          destinationLocationId: " LOC-2 ",
          destinationState: " available ",
          movementType: "CYCLE_COUNT_ADJUSTMENT",
          sourceReferenceType: "CYCLE_COUNT_ADJUSTMENT",
          sourceReferenceId: " CC-1 ",
          actorId: " user-1 ",
          reason: " Duplicate test ",
          idempotencyKey: " IDEM-DUPLICATE-KEY ",
          notes: "   ",
        },
        mockTx
      );

      expect(result).toEqual(existingRecord);
      expect(auditLogger.recordAuditLog).not.toHaveBeenCalled();
    });

    it("rejects an idempotency key reused for a different movement", async () => {
      const existingRecord = {
        id: "mov-123",
        movementNumber: "MOV-20261113-EXIST",
        sku: "TEST-SKU",
        quantity: 5,
        sourceLocationId: "loc-1",
        sourceState: "AVAILABLE",
        destinationLocationId: "loc-2",
        destinationState: "AVAILABLE",
        movementType: "CYCLE_COUNT_ADJUSTMENT",
        sourceReferenceType: "CYCLE_COUNT_ADJUSTMENT",
        sourceReferenceId: "CC-1",
        actorId: "user-1",
        approvalReference: null,
        reason: "Original movement",
        idempotencyKey: "IDEM-REUSED-KEY",
        notes: null,
        createdAt: new Date(),
      };
      const mockTx = {
        select: vi.fn()
          .mockReturnValueOnce({
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                limit: vi.fn().mockResolvedValue([existingRecord]),
              }),
            }),
          })
          .mockReturnValueOnce({
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockResolvedValue([]),
            }),
          }),
      } as any;

      await expect(
        executeInventoryMovement(
          {
            sku: "TEST-SKU",
            quantity: 5,
            sourceLocationId: "loc-1",
            sourceState: "AVAILABLE",
            destinationLocationId: "loc-2",
            destinationState: "AVAILABLE",
            movementType: "CYCLE_COUNT_ADJUSTMENT",
            sourceReferenceType: "CYCLE_COUNT_ADJUSTMENT",
            sourceReferenceId: "CC-1",
            actorId: "user-1",
            reason: "Different movement",
            idempotencyKey: "IDEM-REUSED-KEY",
          },
          mockTx
        )
      ).rejects.toThrow(IdempotencyKeyReuseError);
    });

    it("rejects a bulk stock transition before touching balances", async () => {
      const mockTx = {} as any;

      await expect(
        executeInventoryMovement(
          {
            sku: "TEST-SKU",
            quantity: 1,
            sourceLocationId: "loc-1",
            sourceState: "QUARANTINE",
            destinationLocationId: "loc-2",
            destinationState: "RESERVED_FOR_SHIPMENT",
            movementType: "SHIPMENT_RESERVATION",
            sourceReferenceType: "SHIPMENT",
            sourceReferenceId: "SHIP-1",
            actorId: "user-1",
            reason: "Invalid source state",
            idempotencyKey: "KEY-INVALID-BULK-TRANSITION",
          },
          mockTx
        )
      ).rejects.toThrow(InvalidInventoryMovementTransitionError);
    });

    it("executes valid inbound movement and records audit log", async () => {
      const createdRecord = {
        id: "mov-new-1",
        movementNumber: "MOV-20261113-ABC",
        sku: "IP14P-OLED",
        quantity: 10,
        sourceLocationId: null,
        sourceState: null,
        destinationLocationId: "loc-dock",
        destinationState: "QUARANTINE",
        movementType: "RECEIVING_INTO_QUARANTINE",
        sourceReferenceType: "RMA_RECEIVING",
        sourceReferenceId: "REC-001",
        actorId: "user-receiver",
        approvalReference: null,
        reason: "Initial physical intake",
        idempotencyKey: "IDEM-INTAKE-1",
        notes: null,
        createdAt: new Date(),
      };

      const mockTx = {
        select: vi.fn()
          // 1. Idempotency check -> empty
          .mockReturnValueOnce({
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                limit: vi.fn().mockResolvedValue([]),
              }),
            }),
          })
          // 2. Lock destination balance
          .mockReturnValueOnce({
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                for: vi.fn().mockResolvedValue([
                  {
                    id: "bal-1",
                    sku: "IP14P-OLED",
                    locationId: "loc-dock",
                    state: "QUARANTINE",
                    quantityOnHand: 0,
                  },
                ]),
              }),
            }),
          }),
        insert: vi.fn()
          // 1. Upsert balance
          .mockReturnValueOnce({
            values: vi.fn().mockReturnValue({
              onConflictDoNothing: vi.fn().mockResolvedValue(undefined),
            }),
          })
          // 2. Insert movement
          .mockReturnValueOnce({
            values: vi.fn().mockReturnValue({
              returning: vi.fn().mockResolvedValue([createdRecord]),
            }),
          }),
        update: vi.fn().mockReturnValue({
          set: vi.fn().mockReturnValue({
            where: vi.fn().mockResolvedValue(undefined),
          }),
        }),
      } as any;

      const result = await executeInventoryMovement(
        {
          sku: "IP14P-OLED",
          quantity: 10,
          destinationLocationId: "loc-dock",
          destinationState: "QUARANTINE",
          movementType: "RECEIVING_INTO_QUARANTINE",
          sourceReferenceType: "RMA_RECEIVING",
          sourceReferenceId: "REC-001",
          actorId: "user-receiver",
          reason: "Initial physical intake",
          idempotencyKey: "IDEM-INTAKE-1",
        },
        mockTx
      );

      expect(result.id).toBe("mov-new-1");
      expect(mockTx.update).toHaveBeenCalledTimes(1);
      expect(auditLogger.recordAuditLog).toHaveBeenCalledTimes(1);
    });

    it("throws InsufficientStockError when source quantity is lower than requested", async () => {
      const mockTx = {
        select: vi.fn()
          // 1. Idempotency check
          .mockReturnValueOnce({
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                limit: vi.fn().mockResolvedValue([]),
              }),
            }),
          })
          // 2. Lock destination balance
          .mockReturnValueOnce({
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                for: vi.fn().mockResolvedValue([
                  {
                    id: "bal-dest",
                    sku: "IP14P-OLED",
                    locationId: "loc-bin",
                    state: "AVAILABLE",
                    quantityOnHand: 0,
                  },
                ]),
              }),
            }),
          })
          // 3. Lock source balance
          .mockReturnValueOnce({
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                for: vi.fn().mockResolvedValue([
                  {
                    id: "bal-src",
                    sku: "IP14P-OLED",
                    locationId: "loc-dock",
                    state: "QUARANTINE",
                    quantityOnHand: 2, // only 2 available
                  },
                ]),
              }),
            }),
          }),
        insert: vi.fn().mockReturnValue({
          values: vi.fn().mockReturnValue({
            onConflictDoNothing: vi.fn().mockResolvedValue(undefined),
          }),
        }),
      } as any;

      await expect(
        executeInventoryMovement(
          {
            sku: "IP14P-OLED",
            quantity: 5, // request 5
            sourceLocationId: "loc-dock",
            sourceState: "QUARANTINE",
            destinationLocationId: "loc-bin",
            destinationState: "AVAILABLE",
            movementType: "RESTOCK_AVAILABLE",
            sourceReferenceType: "DISPOSITION",
            sourceReferenceId: "DISP-1",
            actorId: "user-1",
            reason: "Restock",
            idempotencyKey: "KEY-INSUFFICIENT",
          },
          mockTx
        )
      ).rejects.toThrow(InsufficientStockError);
    });
  });

  describe("Balance Queries & Reconciliation", () => {
    it("getInventoryBalance returns 0 if row not found", async () => {
      const mockTx = {
        select: vi.fn().mockReturnValue({
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              limit: vi.fn().mockResolvedValue([]),
            }),
          }),
        }),
      } as any;

      const bal = await getInventoryBalance("SKU-NONE", "loc-1", "AVAILABLE", mockTx);
      expect(bal).toBe(0);
    });

    it("getAggregatedSkuBalance summarizes totals across locations and states", async () => {
      const mockTx = {
        select: vi.fn().mockReturnValue({
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockResolvedValue([
              { locationId: "loc-1", state: "AVAILABLE", quantityOnHand: 15 },
              { locationId: "loc-1", state: "QUARANTINE", quantityOnHand: 5 },
              { locationId: "loc-2", state: "AVAILABLE", quantityOnHand: 20 },
              { locationId: "loc-2", state: "RESERVED_FOR_SHIPMENT", quantityOnHand: 3 },
            ]),
          }),
        }),
      } as any;

      const summary = await getAggregatedSkuBalance("IP14P-OLED", mockTx);
      expect(summary.totalOnHand).toBe(43);
      expect(summary.available).toBe(35);
      expect(summary.quarantine).toBe(5);
      expect(summary.reservedForShipment).toBe(3);
      expect(summary.byLocation["loc-1"]?.total).toBe(20);
      expect(summary.byLocation["loc-2"]?.total).toBe(23);
    });

    it("reconcileInventoryBalances computes consistent report", async () => {
      const mockTx = {
        select: vi.fn()
          // 1. Materialized total = 100
          .mockReturnValueOnce({
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockResolvedValue([{ total: 100 }]),
            }),
          })
          // 2. Inbound total = 120
          .mockReturnValueOnce({
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockResolvedValue([{ total: 120 }]),
            }),
          })
          // 3. Outbound total = 20
          .mockReturnValueOnce({
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockResolvedValue([{ total: 20 }]),
            }),
          })
          // 4. Internal transfers = 5
          .mockReturnValueOnce({
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockResolvedValue([{ count: 5 }]),
            }),
          }),
      } as any;

      const report = await reconcileInventoryBalances("IP14P-OLED", mockTx);
      expect(report.isConsistent).toBe(true);
      expect(report.discrepancy).toBe(0);
      expect(report.materializedTotal).toBe(100);
      expect(report.ledgerCalculatedTotal).toBe(100);
    });
  });

  describe("Ledger Source/Destination Normalization & Edge Cases", () => {
    it("rejects identical source and destination even with whitespace and casing differences", async () => {
      const mockTx = {
        select: vi.fn().mockReturnValue({
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              limit: vi.fn().mockResolvedValue([]),
            }),
          }),
        }),
      } as any;

      await expect(
        executeInventoryMovement(
          {
            sku: "  ip14p-oled  ",
            quantity: 1,
            sourceLocationId: "  loc-bin-a1  ",
            sourceState: "  available  ",
            destinationLocationId: "LOC-BIN-A1",
            destinationState: "AVAILABLE",
            movementType: "CYCLE_COUNT_ADJUSTMENT",
            sourceReferenceType: "CYCLE_COUNT_ADJUSTMENT",
            sourceReferenceId: "CC-1",
            actorId: "user-1",
            reason: "Whitespace & Casing Bypass Attempt",
            idempotencyKey: "KEY-NORM-1",
          },
          mockTx
        )
      ).rejects.toThrow(IdenticalSourceDestinationError);
    });

    it("permits intra-location state transitions (e.g. Dock Quarantine -> Dock Available)", async () => {
      const createdRecord = {
        id: "mov-intra-1",
        movementNumber: "MOV-20261113-INTRA",
        sku: "IP14P-OLED",
        quantity: 5,
        sourceLocationId: "loc-dock",
        sourceState: "QUARANTINE",
        destinationLocationId: "loc-dock",
        destinationState: "AVAILABLE",
        movementType: "RESTOCK_AVAILABLE",
        sourceReferenceType: "DISPOSITION",
        sourceReferenceId: "DISP-1",
        actorId: "user-1",
        approvalReference: null,
        reason: "Dock quarantine to dock available",
        idempotencyKey: "KEY-INTRA-1",
        notes: null,
        createdAt: new Date(),
      };

      const mockTx = {
        select: vi.fn()
          // Idempotency check -> none
          .mockReturnValueOnce({
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                limit: vi.fn().mockResolvedValue([]),
              }),
            }),
          })
          // Lock destination (AVAILABLE)
          .mockReturnValueOnce({
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                for: vi.fn().mockResolvedValue([
                  {
                    id: "bal-dest",
                    sku: "IP14P-OLED",
                    locationId: "loc-dock",
                    state: "AVAILABLE",
                    quantityOnHand: 0,
                  },
                ]),
              }),
            }),
          })
          // Lock source (QUARANTINE)
          .mockReturnValueOnce({
            from: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                for: vi.fn().mockResolvedValue([
                  {
                    id: "bal-src",
                    sku: "IP14P-OLED",
                    locationId: "loc-dock",
                    state: "QUARANTINE",
                    quantityOnHand: 10,
                  },
                ]),
              }),
            }),
          }),
        insert: vi.fn()
          // Upsert available balance
          .mockReturnValueOnce({
            values: vi.fn().mockReturnValue({
              onConflictDoNothing: vi.fn().mockResolvedValue(undefined),
            }),
          })
          // Upsert quarantine balance
          .mockReturnValueOnce({
            values: vi.fn().mockReturnValue({
              onConflictDoNothing: vi.fn().mockResolvedValue(undefined),
            }),
          })
          // Insert movement
          .mockReturnValueOnce({
            values: vi.fn().mockReturnValue({
              returning: vi.fn().mockResolvedValue([createdRecord]),
            }),
          }),
        update: vi.fn().mockReturnValue({
          set: vi.fn().mockReturnValue({
            where: vi.fn().mockResolvedValue(undefined),
          }),
        }),
      } as any;

      const res = await executeInventoryMovement(
        {
          sku: "  ip14p-oled  ",
          quantity: 5,
          sourceLocationId: "  loc-dock  ",
          sourceState: "  quarantine  ",
          destinationLocationId: "LOC-DOCK",
          destinationState: "AVAILABLE",
          movementType: "RESTOCK_AVAILABLE",
          sourceReferenceType: "DISPOSITION",
          sourceReferenceId: "DISP-1",
          actorId: "user-1",
          reason: "Intra-location transition",
          idempotencyKey: "KEY-INTRA-1",
        },
        mockTx
      );

      expect(res.id).toBe("mov-intra-1");
      expect(mockTx.update).toHaveBeenCalledTimes(2);
    });

    it("rejects blank or whitespace idempotency key", async () => {
      const mockTx = {} as any;
      await expect(
        executeInventoryMovement(
          {
            sku: "TEST-SKU",
            quantity: 1,
            destinationLocationId: "loc-1",
            destinationState: "AVAILABLE",
            movementType: "RESTOCK_AVAILABLE",
            sourceReferenceType: "DISPOSITION",
            sourceReferenceId: "DISP-1",
            actorId: "user-1",
            reason: "Blank key test",
            idempotencyKey: "   ",
          },
          mockTx
        )
      ).rejects.toThrow(InvalidIdempotencyKeyError);
    });

    it("rejects blank or whitespace SKU", async () => {
      const mockTx = {} as any;
      await expect(
        executeInventoryMovement(
          {
            sku: "   ",
            quantity: 1,
            destinationLocationId: "loc-1",
            destinationState: "AVAILABLE",
            movementType: "RESTOCK_AVAILABLE",
            sourceReferenceType: "DISPOSITION",
            sourceReferenceId: "DISP-1",
            actorId: "user-1",
            reason: "Blank SKU test",
            idempotencyKey: "KEY-VALID",
          },
          mockTx
        )
      ).rejects.toThrow(InvalidSkuError);
    });

    it("rejects duplicate serialized unit IDs", async () => {
      const mockTx = {} as any;
      await expect(
        executeInventoryMovement(
          {
            sku: "TEST-SKU",
            quantity: 2,
            destinationLocationId: "loc-1",
            destinationState: "QUARANTINE",
            movementType: "RECEIVING_INTO_QUARANTINE",
            sourceReferenceType: "RMA_RECEIVING",
            sourceReferenceId: "REC-1",
            actorId: "user-1",
            reason: "Duplicate serial IDs test",
            idempotencyKey: "KEY-DUP-UNITS",
            serializedUnitIds: ["unit-A", "unit-A"],
          },
          mockTx
        )
      ).rejects.toThrow(DuplicateSerializedUnitError);
    });

    it("rejects partial source specifications (location without state, or state without location)", async () => {
      const mockTx = {} as any;
      await expect(
        executeInventoryMovement(
          {
            sku: "TEST-SKU",
            quantity: 1,
            sourceLocationId: "loc-1",
            destinationLocationId: "loc-2",
            destinationState: "AVAILABLE",
            movementType: "RESTOCK_AVAILABLE",
            sourceReferenceType: "DISPOSITION",
            sourceReferenceId: "DISP-1",
            actorId: "user-1",
            reason: "Missing source state",
            idempotencyKey: "KEY-PARTIAL-1",
          },
          mockTx
        )
      ).rejects.toThrow(MissingLocationOrStateError);

      await expect(
        executeInventoryMovement(
          {
            sku: "TEST-SKU",
            quantity: 1,
            destinationLocationId: "loc-2",
            movementType: "RECEIVING_INTO_QUARANTINE",
            sourceReferenceType: "RMA_RECEIVING",
            sourceReferenceId: "REC-1",
            actorId: "user-1",
            reason: "Missing destination state",
            idempotencyKey: "KEY-PARTIAL-2",
          },
          mockTx
        )
      ).rejects.toThrow(MissingLocationOrStateError);
    });

    it("query methods normalize unnormalized arguments", async () => {
      const mockTx = {
        select: vi.fn().mockReturnValue({
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              limit: vi.fn().mockResolvedValue([{ quantityOnHand: 42 }]),
            }),
          }),
        }),
      } as any;

      const bal = await getInventoryBalance("  ip14p-oled  ", "  LOC-BIN-1  ", "  available  ", mockTx);
      expect(bal).toBe(42);
    });
  });
});
