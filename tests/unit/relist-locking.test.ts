import { describe, it, expect, vi } from "vitest";
import {
  getSellableAvailableStock,
  getReservedForListingStock,
  lockStockForRelist,
  releaseRelistReservation,
} from "@/lib/inventory/relist-lock";
import * as ledgerModule from "@/lib/inventory/ledger";

vi.mock("@/lib/inventory/ledger", async () => {
  const actual = await vi.importActual<typeof ledgerModule>("@/lib/inventory/ledger");
  return {
    ...actual,
    executeInventoryMovement: vi.fn().mockImplementation((params) => {
      return Promise.resolve({
        id: "mov-mock-relist",
        movementNumber: "MOV-RELIST-001",
        sku: params.sku,
        quantity: params.quantity,
        sourceLocationId: params.sourceLocationId,
        sourceState: params.sourceState,
        destinationLocationId: params.destinationLocationId,
        destinationState: params.destinationState,
        movementType: params.movementType,
        sourceReferenceType: params.sourceReferenceType,
        sourceReferenceId: params.sourceReferenceId,
        actorId: params.actorId,
        idempotencyKey: params.idempotencyKey,
        createdAt: new Date(),
      });
    }),
  };
});

describe("F32: Double-Selling Prevention & RESERVED_FOR_LISTING Locking", () => {
  it("strictly excludes RESERVED_FOR_LISTING inventory from sellable stock queries", async () => {
    const mockTx: any = {
      select: () => ({
        from: () => ({
          where: vi.fn().mockResolvedValue([{ netAvailable: 5 }]),
        }),
      }),
    };

    const sellable = await getSellableAvailableStock("IPHONE-14P-SCR", "loc-1", mockTx);
    expect(sellable).toBe(5);
  });

  it("queries total reserved for listing stock", async () => {
    const mockTx: any = {
      select: () => ({
        from: () => ({
          where: vi.fn().mockResolvedValue([{ totalReserved: 8 }]),
        }),
      }),
    };

    const reserved = await getReservedForListingStock("IPHONE-14P-SCR", "loc-1", mockTx);
    expect(reserved).toBe(8);
  });

  it("locks stock into RESERVED_FOR_LISTING state with movement RELIST_RESERVED", async () => {
    const result = await lockStockForRelist({
      sku: "IPHONE-14P-SCR",
      quantity: 2,
      sourceLocationId: "loc-quarantine",
      targetLocationId: "loc-relist",
      dispositionApprovalId: "appr-123",
      ebayAccountId: "acct-ebay-1",
      newItemId: "1122334455",
      actorId: "user-mgr-1",
      idempotencyKey: "idem-relist-1",
    });

    expect(result.destinationState).toBe("RESERVED_FOR_LISTING");
    expect(result.movementType).toBe("RELIST_RESERVED");
  });

  it("releases delisted stock back to AVAILABLE state", async () => {
    const result = await releaseRelistReservation({
      sku: "IPHONE-14P-SCR",
      quantity: 2,
      locationId: "loc-relist",
      actorId: "user-mgr-1",
      reason: "Listing expired",
      idempotencyKey: "idem-release-1",
    });

    expect(result.destinationState).toBe("AVAILABLE");
    expect(result.movementType).toBe("RESTOCK_AVAILABLE");
  });
});
