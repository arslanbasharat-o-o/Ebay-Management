export type DecisionChannel =
  | "RELIST"
  | "RETURN_TO_VENDOR"
  | "RESTOCK"
  | "REPAIR"
  | "SCRAP"
  | "HOLD";

export const DECISION_CHANNEL_LABELS: Record<DecisionChannel, string> = {
  RELIST: "Relist on eBay",
  RETURN_TO_VENDOR: "Return to supplier",
  RESTOCK: "Restock",
  REPAIR: "Repair",
  SCRAP: "Scrap",
  HOLD: "Hold",
};

export interface DecisionBreakdown {
  channel: DecisionChannel;
  label: string;
  quantity: number;
  itemIds: string[];
  accountNames: string[];
  vendorNames: string[];
  vendorRmaNumbers: string[];
}

export interface ItemIdMarkingSummary {
  status: "MARKED" | "PENDING";
  markedCount: number;
  totalCount: number;
  markedItemIds: string[];
  pendingItemIds: string[];
}

export interface ListingMarkingRecord {
  inventoryProductId?: string | null;
  sku?: string | null;
  ebayAccountId?: string | null;
  ebayItemId?: string | null;
  itemIdMarkingPending?: boolean | null;
  itemIdMarkedAt?: string | Date | null;
}

export interface RmaDecisionSummary {
  status: "APPROVED" | "PENDING" | "CANCELLED" | "NONE";
  primaryLabel: string | null;
  secondaryText: string | null;
  channels: DecisionChannel[];
  details: DecisionBreakdown[];
  totalQuantity: number;
  itemIdMarking?: ItemIdMarkingSummary | null;
}

interface DispositionItemLike {
  rmaLineItemId?: string | null;
  dispositionChannel?: string | null;
  quantity?: number | null;
  relistEbayAccountId?: string | null;
  relistNewItemId?: string | null;
  vendorRmaNumber?: string | null;
  relistEbayAccount?: { accountName?: string | null } | null;
  vendor?: { vendorName?: string | null } | null;
  rmaLineItem?: {
    id?: string | null;
    inventoryProductId?: string | null;
    sku?: string | null;
  } | null;
}

interface DispositionApprovalLike {
  status?: string | null;
  createdAt?: string | Date | null;
  approvedAt?: string | Date | null;
  items?: DispositionItemLike[] | null;
}

export interface DecisionSummaryInput {
  status?: string | null;
  intakePath?: string | null;
  supplierName?: string | null;
  supplierDecision?: string | null;
  lineItems?: Array<{
    id?: string | null;
    inventoryProductId?: string | null;
    sku?: string | null;
  }> | null;
  listings?: ListingMarkingRecord[] | null;
  dispositionApprovals?: DispositionApprovalLike[] | null;
}

function summarizeRelistItemIdMarking(
  approvedApprovals: DispositionApprovalLike[],
  lineItems: DecisionSummaryInput["lineItems"],
  listings: DecisionSummaryInput["listings"]
): ItemIdMarkingSummary | null {
  if (approvedApprovals.length === 0 || !Array.isArray(listings) || listings.length === 0) {
    return null;
  }

  const lineMap = new Map<string, { inventoryProductId?: string | null; sku?: string | null }>();
  for (const line of lineItems ?? []) {
    if (line.id) {
      lineMap.set(line.id, {
        inventoryProductId: line.inventoryProductId,
        sku: line.sku,
      });
    }
  }

  const markedItemIds: string[] = [];
  const pendingItemIds: string[] = [];
  const seenTargets = new Set<string>();

  for (const approval of approvedApprovals) {
    for (const item of approval.items ?? []) {
      if (item.dispositionChannel !== "RELIST") continue;
      const itemId = item.relistNewItemId?.trim();
      if (!itemId) continue;

      const line = item.rmaLineItem ?? (item.rmaLineItemId ? lineMap.get(item.rmaLineItemId) : undefined);
      const productId = line?.inventoryProductId ?? null;
      const sku = line?.sku ?? null;
      const accountId = item.relistEbayAccountId ?? null;
      if (!productId && !sku) continue;

      const targetKey = `${productId ?? sku}:${accountId ?? ""}:${itemId}`;
      if (seenTargets.has(targetKey)) continue;
      seenTargets.add(targetKey);

      const matchedListing = listings.find((listing) => {
        const productMatch = productId
          ? listing.inventoryProductId === productId
          : Boolean(sku && listing.sku === sku);
        if (!productMatch) return false;
        if (accountId && listing.ebayAccountId !== accountId) return false;
        return listing.ebayItemId?.trim() === itemId;
      });
      if (!matchedListing) continue;

      if (!matchedListing.itemIdMarkingPending && matchedListing.itemIdMarkedAt != null) {
        addUnique(markedItemIds, itemId);
      } else if (matchedListing.itemIdMarkingPending) {
        addUnique(pendingItemIds, itemId);
      }
    }
  }

  if (markedItemIds.length === 0 && pendingItemIds.length === 0) {
    return null;
  }

  return {
    status: pendingItemIds.length === 0 ? "MARKED" : "PENDING",
    markedCount: markedItemIds.length,
    totalCount: markedItemIds.length + pendingItemIds.length,
    markedItemIds,
    pendingItemIds,
  };
}

function addUnique(target: string[], value: string | null | undefined) {
  const clean = value?.trim();
  if (clean && !target.includes(clean)) target.push(clean);
}

export function getDecisionChannelLabel(channel: string | null | undefined): string {
  if (!channel) return "Decision";
  return DECISION_CHANNEL_LABELS[channel as DecisionChannel] ?? channel;
}

/** Summarize an RMA's final or pending processing decision across warehouse, supplier, and disposed paths. */
export function summarizeRmaDecision(rma: DecisionSummaryInput): RmaDecisionSummary {
  const approvals = [...(rma.dispositionApprovals ?? [])].sort(
    (left, right) =>
      new Date(right.approvedAt ?? right.createdAt ?? 0).getTime() -
      new Date(left.approvedAt ?? left.createdAt ?? 0).getTime()
  );

  const approvedApprovals = approvals.filter((a) => a.status === "APPROVED" && (a.items?.length ?? 0) > 0);
  const pendingApproval = approvals.find((a) => a.status === "PENDING" && (a.items?.length ?? 0) > 0);
  const targetItems =
    approvedApprovals.length > 0
      ? approvedApprovals.flatMap((a) => a.items ?? [])
      : pendingApproval?.items ?? [];

  if (targetItems.length > 0) {
    const byChannel = new Map<DecisionChannel, DecisionBreakdown>();
    let totalQuantity = 0;

    for (const item of targetItems) {
      const channel = (item.dispositionChannel ?? "HOLD") as DecisionChannel;
      const qty = Math.max(0, Number(item.quantity ?? 0));
      totalQuantity += qty;

      const existing = byChannel.get(channel) ?? {
        channel,
        label: getDecisionChannelLabel(channel),
        quantity: 0,
        itemIds: [],
        accountNames: [],
        vendorNames: [],
        vendorRmaNumbers: [],
      };
      existing.quantity += qty;
      addUnique(existing.itemIds, item.relistNewItemId);
      addUnique(existing.accountNames, item.relistEbayAccount?.accountName);
      addUnique(existing.vendorNames, item.vendor?.vendorName);
      addUnique(existing.vendorRmaNumbers, item.vendorRmaNumber);
      byChannel.set(channel, existing);
    }

    const details = Array.from(byChannel.values());
    const channels = details.map((d) => d.channel);
    const allItemIds = details.flatMap((d) => d.itemIds);
    const allVendorRmas = details.flatMap((d) => d.vendorRmaNumbers);
    const allVendorNames = details.flatMap((d) => d.vendorNames);

    const primaryLabel =
      details.length === 1
        ? details[0]!.label
        : details.map((d) => `${d.label} (${d.quantity})`).join(", ");

    const secondaryParts: string[] = [];
    if (allItemIds.length > 0) secondaryParts.push(`ID: ${allItemIds.join(", ")}`);
    if (allVendorNames.length > 0) secondaryParts.push(allVendorNames.join(", "));
    if (allVendorRmas.length > 0) secondaryParts.push(`RMA: ${allVendorRmas.join(", ")}`);

    const itemIdMarking = summarizeRelistItemIdMarking(
      approvedApprovals,
      rma.lineItems,
      rma.listings
    );

    return {
      status: approvedApprovals.length > 0 ? "APPROVED" : "PENDING",
      primaryLabel,
      secondaryText: secondaryParts.length > 0 ? secondaryParts.join(" · ") : null,
      channels,
      details,
      totalQuantity,
      itemIdMarking,
    };
  }

  if (rma.intakePath === "SUPPLIER") {
    const rawDecision = rma.supplierDecision?.trim();
    const isPlaceholderPending = !rawDecision || /^pending supplier inspection$/i.test(rawDecision);
    if (rma.status === "CANCELLED") {
      return {
        status: "CANCELLED",
        primaryLabel: null,
        secondaryText: null,
        channels: ["RETURN_TO_VENDOR"],
        details: [],
        totalQuantity: 0,
      };
    }

    const isCompleted = rma.status === "COMPLETED";
    const label = isPlaceholderPending
      ? (isCompleted ? "Return to supplier" : null)
      : rawDecision;

    return {
      status: isCompleted ? "APPROVED" : "PENDING",
      primaryLabel: label,
      secondaryText: label ? rma.supplierName?.trim() || null : null,
      channels: ["RETURN_TO_VENDOR"],
      details: [],
      totalQuantity: 0,
    };
  }

  if (rma.intakePath === "DISPOSED") {
    return {
      status: rma.status === "CANCELLED" ? "CANCELLED" : "APPROVED",
      primaryLabel: "Already disposed",
      secondaryText: null,
      channels: ["SCRAP"],
      details: [],
      totalQuantity: 0,
    };
  }

  return {
    status: rma.status === "CANCELLED" ? "CANCELLED" : "NONE",
    primaryLabel: null,
    secondaryText: null,
    channels: [],
    details: [],
    totalQuantity: 0,
  };
}
