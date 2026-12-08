import { describe, expect, it } from "vitest";
import { summarizeRmaDecision } from "@/lib/rma/decision-summary";

describe("summarizeRmaDecision", () => {
  it("summarizes a completed RELIST disposition with item IDs", () => {
    const summary = summarizeRmaDecision({
      status: "COMPLETED",
      intakePath: "WAREHOUSE",
      dispositionApprovals: [
        {
          status: "APPROVED",
          approvedAt: "2026-11-30T13:43:08.000Z",
          items: [
            {
              dispositionChannel: "RELIST",
              quantity: 1,
              relistNewItemId: "257879046924",
              relistEbayAccount: { accountName: "sissa-enterprise" },
            },
            {
              dispositionChannel: "RELIST",
              quantity: 1,
              relistNewItemId: "257879046924",
              relistEbayAccount: { accountName: "sissa-enterprise" },
            },
          ],
        },
      ],
    });

    expect(summary.status).toBe("APPROVED");
    expect(summary.primaryLabel).toBe("Relist on eBay");
    expect(summary.secondaryText).toBe("ID: 257879046924");
    expect(summary.channels).toEqual(["RELIST"]);
    expect(summary.totalQuantity).toBe(2);
    expect(summary.details).toEqual([
      {
        channel: "RELIST",
        label: "Relist on eBay",
        quantity: 2,
        itemIds: ["257879046924"],
        accountNames: ["sissa-enterprise"],
        vendorNames: [],
        vendorRmaNumbers: [],
      },
    ]);
  });

  it("summarizes mixed split dispositions with per-channel quantities", () => {
    const summary = summarizeRmaDecision({
      status: "COMPLETED",
      intakePath: "WAREHOUSE",
      dispositionApprovals: [
        {
          status: "APPROVED",
          items: [
            { dispositionChannel: "RELIST", quantity: 2, relistNewItemId: "900134371015" },
            { dispositionChannel: "SCRAP", quantity: 1 },
          ],
        },
      ],
    });

    expect(summary.status).toBe("APPROVED");
    expect(summary.primaryLabel).toBe("Relist on eBay (2), Scrap (1)");
    expect(summary.secondaryText).toBe("ID: 900134371015");
    expect(summary.channels).toEqual(["RELIST", "SCRAP"]);
    expect(summary.totalQuantity).toBe(3);
  });

  it("summarizes supplier and disposed returns accurately", () => {
    const supplierSummary = summarizeRmaDecision({
      status: "COMPLETED",
      intakePath: "SUPPLIER",
      supplierDecision: "Refund issued",
      supplierName: "AutoZone Pro",
    });
    expect(supplierSummary).toMatchObject({
      status: "APPROVED",
      primaryLabel: "Refund issued",
      secondaryText: "AutoZone Pro",
      channels: ["RETURN_TO_VENDOR"],
    });

    const disposedSummary = summarizeRmaDecision({
      status: "COMPLETED",
      intakePath: "DISPOSED",
    });
    expect(disposedSummary).toMatchObject({
      status: "APPROVED",
      primaryLabel: "Already disposed",
      channels: ["SCRAP"],
    });
  });

  it("returns NONE when a warehouse return has no decision yet", () => {
    const summary = summarizeRmaDecision({
      status: "ACCEPTED",
      intakePath: "WAREHOUSE",
      dispositionApprovals: [],
    });
    expect(summary).toMatchObject({
      status: "NONE",
      primaryLabel: null,
      secondaryText: null,
      channels: [],
    });
  });

  it("hides intake placeholder text for pending supplier returns and shows Return to supplier when completed", () => {
    const pendingPlaceholder = summarizeRmaDecision({
      status: "AWAITING_SUPPLIER_APPROVAL",
      intakePath: "SUPPLIER",
      supplierDecision: "Pending supplier inspection",
      supplierName: "MIKE @ GRPART",
    });
    expect(pendingPlaceholder).toMatchObject({
      status: "PENDING",
      primaryLabel: null,
      secondaryText: null,
      channels: ["RETURN_TO_VENDOR"],
    });

    const completedSupplier = summarizeRmaDecision({
      status: "COMPLETED",
      intakePath: "SUPPLIER",
      supplierDecision: "Pending supplier inspection",
      supplierName: "MIKE @ GRPART",
    });
    expect(completedSupplier).toMatchObject({
      status: "APPROVED",
      primaryLabel: "Return to supplier",
      secondaryText: "MIKE @ GRPART",
      channels: ["RETURN_TO_VENDOR"],
    });
  });

  it("computes itemIdMarking status for approved RELIST items when matched against inventory listings", () => {
    const marked = summarizeRmaDecision({
      status: "COMPLETED",
      intakePath: "WAREHOUSE",
      lineItems: [{ id: "line-1", inventoryProductId: "prod-1", sku: "SKU-1" }],
      listings: [
        {
          inventoryProductId: "prod-1",
          sku: "SKU-1",
          ebayAccountId: "acct-1",
          ebayItemId: "257879046924",
          itemIdMarkingPending: false,
          itemIdMarkedAt: "2026-12-08T10:00:00.000Z",
        },
      ],
      dispositionApprovals: [
        {
          status: "APPROVED",
          items: [
            {
              rmaLineItemId: "line-1",
              dispositionChannel: "RELIST",
              quantity: 1,
              relistEbayAccountId: "acct-1",
              relistNewItemId: "257879046924",
            },
          ],
        },
      ],
    });
    expect(marked.itemIdMarking).toEqual({
      status: "MARKED",
      markedCount: 1,
      totalCount: 1,
      markedItemIds: ["257879046924"],
      pendingItemIds: [],
    });

    const partial = summarizeRmaDecision({
      status: "COMPLETED",
      intakePath: "WAREHOUSE",
      lineItems: [
        { id: "line-1", inventoryProductId: "prod-1", sku: "SKU-1" },
        { id: "line-2", inventoryProductId: "prod-2", sku: "SKU-2" },
      ],
      listings: [
        {
          inventoryProductId: "prod-1",
          ebayAccountId: "acct-1",
          ebayItemId: "111",
          itemIdMarkingPending: false,
          itemIdMarkedAt: "2026-12-08T10:00:00.000Z",
        },
        {
          inventoryProductId: "prod-2",
          ebayAccountId: "acct-1",
          ebayItemId: "222",
          itemIdMarkingPending: true,
          itemIdMarkedAt: null,
        },
      ],
      dispositionApprovals: [
        {
          status: "APPROVED",
          items: [
            {
              rmaLineItemId: "line-1",
              dispositionChannel: "RELIST",
              quantity: 1,
              relistEbayAccountId: "acct-1",
              relistNewItemId: "111",
            },
            {
              rmaLineItemId: "line-2",
              dispositionChannel: "RELIST",
              quantity: 1,
              relistEbayAccountId: "acct-1",
              relistNewItemId: "222",
            },
          ],
        },
      ],
    });
    expect(partial.itemIdMarking).toEqual({
      status: "PENDING",
      markedCount: 1,
      totalCount: 2,
      markedItemIds: ["111"],
      pendingItemIds: ["222"],
    });

    const superseded = summarizeRmaDecision({
      status: "COMPLETED",
      intakePath: "WAREHOUSE",
      lineItems: [{ id: "line-1", inventoryProductId: "prod-1", sku: "SKU-1" }],
      listings: [
        {
          inventoryProductId: "prod-1",
          ebayAccountId: "acct-1",
          ebayItemId: "999999999",
          itemIdMarkingPending: true,
          itemIdMarkedAt: null,
        },
      ],
      dispositionApprovals: [
        {
          status: "APPROVED",
          items: [
            {
              rmaLineItemId: "line-1",
              dispositionChannel: "RELIST",
              quantity: 1,
              relistEbayAccountId: "acct-1",
              relistNewItemId: "257879046924",
            },
          ],
        },
      ],
    });
    expect(superseded.itemIdMarking).toBeNull();
  });
});
