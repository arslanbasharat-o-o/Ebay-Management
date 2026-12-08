"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowLeft, Camera, CheckCircle2, Eye, Package, Search, Tag, AlertTriangle } from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";
import { useUserPermission } from "@/components/layout/RoleContext";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DocumentPreviewModal, type DocumentPreviewFile } from "@/components/ui/document-preview-modal";
import { Input } from "@/components/ui/input";
import { TableSkeletonRows } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TableStateRow,
} from "@/components/ui/table";
import { getPendingIdMarkingEntries } from "@/lib/inventory/status";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { getResourceLoadError, type ResourceLoadState } from "@/lib/ui/resource-state";
import { workflowFetch } from "@/lib/ui/use-workflow-alerts";
import { useStickyState } from "@/lib/ui/use-sticky-state";

type StockLocation = {
  locationId: string;
  code: string;
  name: string;
  locationType: string;
  state: string;
  quantity: number;
};

type InventoryListing = {
  id: string;
  ebayAccountId: string;
  accountName: string;
  accountCode: string;
  ebayItemId: string | null;
  listedPriceCents: number | null;
  isActive: boolean;
  itemIdMarkingPending: boolean;
  itemIdMarkedAt: string | Date | null;
};

type CheckinFallbackPhoto = {
  id: string;
  url: string;
  fileName: string;
  mimeType?: string | null;
  fileSizeBytes?: number | null;
  category?: string | null;
};

type InventoryItem = {
  sku: string;
  productId: string | null;
  name: string;
  description: string | null;
  imageUrl: string | null;
  imageMimeType?: string | null;
  imageFileName?: string | null;
  imageSizeBytes?: number | null;
  checkinPhotos?: CheckinFallbackPhoto[];
  onHand: number;
  allocated: number;
  available: number;
  locations: StockLocation[];
  listings: InventoryListing[];
  pendingItemIds?: { id: string; ebayItemId: string | null }[];
};

export default function MarkItemIdsPage() {
  const canMarkItemId = useUserPermission(PERMISSIONS.INVENTORY_MARK_ITEM_ID);
  const [items, setItems] = React.useState<InventoryItem[]>([]);
  const [loadState, setLoadState] = React.useState<ResourceLoadState>({ status: "loading" });
  const [search, setSearch] = useStickyState<string>("inventory.markIds.search", "");
  const [markingListingId, setMarkingListingId] = React.useState<string | null>(null);
  const [pageMessage, setPageMessage] = React.useState<{ type: "success" | "error"; text: string } | null>(null);
  const [previewGallery, setPreviewGallery] = React.useState<{
    files: DocumentPreviewFile[];
    index: number;
  } | null>(null);

  const loadPendingItems = React.useCallback(async () => {
    try {
      setLoadState((current) => (current.status === "ready" ? current : { status: "loading" }));
      const response = await workflowFetch("/api/inventory", { cache: "no-store" });
      const json = await response.json().catch(() => null);
      if (!response.ok) throw new Error(json?.error || "Couldn't load items needing marking.");
      const allItems = Array.isArray(json?.data) ? (json.data as InventoryItem[]) : [];
      setItems(allItems.filter((item) => getPendingIdMarkingEntries(item).length > 0));
      setLoadState({ status: "ready" });
    } catch (error) {
      setLoadState({
        status: "unavailable",
        message: error instanceof Error ? error.message : "Couldn't load items needing marking.",
      });
    }
  }, []);

  React.useEffect(() => {
    void loadPendingItems();
  }, [loadPendingItems]);

  const handleConfirmMarked = async (
    item: InventoryItem,
    listingId: string,
    ebayItemId: string
  ) => {
    if (!canMarkItemId || !item.productId || markingListingId) return;
    setMarkingListingId(listingId);
    setPageMessage(null);
    try {
      const response = await workflowFetch(
        `/api/inventory/items/${item.productId}/listings/${listingId}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            markItemIdComplete: true,
            expectedEbayItemId: ebayItemId,
          }),
        }
      );
      const json = await response.json().catch(() => null);
      if (!response.ok) throw new Error(json?.error || "Couldn't update the item ID status.");

      const remainingOnItem = getPendingIdMarkingEntries(item).filter(
        (entry) => entry.id !== listingId
      );
      setPageMessage({
        type: "success",
        text:
          remainingOnItem.length === 0
            ? `Confirmed item ID ${ebayItemId}. ${item.sku} moved back to inventory.`
            : `Confirmed item ID ${ebayItemId}.`,
      });
      window.dispatchEvent(new Event("sidebar:alerts-updated"));
      await loadPendingItems();
    } catch (error) {
      setPageMessage({
        type: "error",
        text: error instanceof Error ? error.message : "Couldn't update the item ID status.",
      });
    } finally {
      setMarkingListingId(null);
    }
  };

  const query = search.trim().toLowerCase();
  const filteredItems = items.filter((item) => {
    if (!query) return true;
    const entries = getPendingIdMarkingEntries(item);
    return (
      item.name.toLowerCase().includes(query) ||
      item.sku.toLowerCase().includes(query) ||
      entries.some((entry) =>
        [entry.ebayItemId, entry.accountName, entry.accountCode]
          .filter(Boolean)
          .some((val) => val!.toLowerCase().includes(query))
      )
    );
  });

  const loading = loadState.status === "loading";
  const loadError = getResourceLoadError(loadState);

  return (
    <AppShell>
      <div className="mx-auto flex w-full max-w-[1680px] flex-col gap-6">
        <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div className="space-y-2">
            <Link
              href="/inventory"
              className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft className="size-4" aria-hidden="true" />
              Back to inventory
            </Link>
            <h1 className="type-page-title">Mark item IDs</h1>
          </div>
        </header>

        <Card>
          <CardContent className="flex flex-col items-center justify-between gap-4 p-4 sm:flex-row">
            <div className="relative w-full sm:max-w-md">
              <Search aria-hidden="true" className="absolute left-3 top-3 size-4 text-muted-foreground" />
              <Input
                aria-label="Search items needing ID marking"
                placeholder="Item, SKU, eBay account, or item ID"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                className="pl-9"
              />
            </div>
          </CardContent>
        </Card>

        {pageMessage && (
          <p
            role={pageMessage.type === "error" ? "alert" : "status"}
            className={`flex items-center gap-2 rounded-lg border px-4 py-3 text-sm ${
              pageMessage.type === "error"
                ? "border-destructive/30 bg-destructive/5 text-destructive"
                : "border-border bg-muted/40 text-foreground"
            }`}
          >
            {pageMessage.type === "error" ? (
              <AlertTriangle aria-hidden="true" className="size-4 shrink-0" />
            ) : (
              <CheckCircle2 aria-hidden="true" className="size-4 shrink-0 text-success" />
            )}
            {pageMessage.text}
          </p>
        )}

        <Card>
          <CardHeader className="py-4">
            <CardTitle>Items to mark ({filteredItems.length})</CardTitle>
          </CardHeader>
          <Table caption="Items waiting for physical eBay item ID marking">
            <TableHeader>
              <TableRow>
                <TableHead>Item</TableHead>
                <TableHead className="w-[11rem] text-right">Stock</TableHead>
                <TableHead className="w-[15rem]">Location</TableHead>
                <TableHead>New eBay item ID to mark</TableHead>
                <TableHead className="w-[12rem] text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableSkeletonRows columns={5} label="Loading items needing ID marking" />
              ) : loadError ? (
                <TableStateRow colSpan={5}>
                  <div className="flex flex-col items-center gap-3">
                    <span role="alert" className="text-sm text-destructive">
                      {loadError}
                    </span>
                    <Button variant="outline" size="sm" onClick={() => void loadPendingItems()}>
                      Try again
                    </Button>
                  </div>
                </TableStateRow>
              ) : filteredItems.length === 0 ? (
                <TableStateRow colSpan={5} className="text-muted-foreground">
                  <div className="flex flex-col items-center gap-2 py-4">
                    <Tag aria-hidden="true" className="size-6 opacity-50" />
                    <p>
                      {items.length > 0
                        ? "No items match your search."
                        : "No items need eBay item ID marking."}
                    </p>
                  </div>
                </TableStateRow>
              ) : (
                filteredItems.map((item) => {
                  const entries = getPendingIdMarkingEntries(item);
                  const activeLocations = Array.from(
                    item.locations
                      .filter(
                        (loc) =>
                          loc.quantity > 0 &&
                          loc.state !== "SHIPPED" &&
                          loc.state !== "SCRAPPED" &&
                          loc.state !== "REMOVED"
                      )
                      .reduce((byName, loc) => {
                        byName.set(loc.name, (byName.get(loc.name) ?? 0) + loc.quantity);
                        return byName;
                      }, new Map<string, number>())
                      .entries()
                  ).map(([name, quantity]) => ({ name, quantity }));
                  const checkinPhotos = !item.imageUrl ? (item.checkinPhotos ?? []) : [];
                  const primaryFallback = checkinPhotos[0] ?? null;
                  const thumbnailUrl = item.imageUrl || primaryFallback?.url || null;
                  const previewFiles: DocumentPreviewFile[] = item.imageUrl
                    ? [
                        {
                          url: item.imageUrl,
                          fileName: item.imageFileName || `${item.name} (${item.sku})`,
                          mimeType: item.imageMimeType ?? undefined,
                          fileSizeBytes: item.imageSizeBytes ?? undefined,
                          category: "INVENTORY_ITEM",
                        },
                      ]
                    : checkinPhotos.map((photo) => ({
                        url: photo.url,
                        fileName: photo.fileName || `${item.name} (${item.sku})`,
                        mimeType: photo.mimeType ?? undefined,
                        fileSizeBytes: photo.fileSizeBytes ?? undefined,
                        category: photo.category ?? "RECEIVING_PHOTO",
                      }));
                  const openItemPreview = () => {
                    if (previewFiles.length > 0) {
                      setPreviewGallery({ files: previewFiles, index: 0 });
                    }
                  };

                  return (
                    <TableRow key={item.sku}>
                      <TableCell>
                        <div className="flex items-center gap-3">
                          <div className="relative flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted">
                            {thumbnailUrl ? (
                              <button
                                type="button"
                                onClick={openItemPreview}
                                aria-label={
                                  item.imageUrl
                                    ? `Inspect photo for ${item.name}`
                                    : `Inspect check-in photo for ${item.name}`
                                }
                                title={item.imageUrl ? undefined : "Check-in photo"}
                                className="group relative size-full cursor-zoom-in"
                              >
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={thumbnailUrl}
                                  alt={item.imageUrl ? item.name : `Check-in photo for ${item.name}`}
                                  width={40}
                                  height={40}
                                  loading="lazy"
                                  decoding="async"
                                  className="size-full object-cover transition-transform group-hover:scale-110"
                                />
                                <div className="absolute inset-0 flex items-center justify-center bg-black/30 opacity-0 transition-opacity group-hover:opacity-100">
                                  <Eye className="size-3.5 text-white" aria-hidden="true" />
                                </div>
                              </button>
                            ) : (
                              <Package aria-hidden="true" className="size-4 text-muted-foreground" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <p className="truncate font-medium text-foreground" title={item.name}>
                              {item.name}
                            </p>
                            <p className="mt-0.5 truncate font-mono text-xs text-muted-foreground">
                              {item.sku}
                            </p>
                            {primaryFallback && (
                              <button
                                type="button"
                                onClick={openItemPreview}
                                className="mt-0.5 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                              >
                                <Camera className="size-3 shrink-0" aria-hidden="true" />
                                Check-in photo{checkinPhotos.length > 1 ? `s (${checkinPhotos.length})` : ""}
                              </button>
                            )}
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-sm">
                        <p className="font-medium">{item.available} available</p>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          of {item.onHand} on hand
                        </p>
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        {activeLocations.length > 0
                          ? activeLocations
                              .map((loc) => `${loc.name} (${loc.quantity})`)
                              .join(", ")
                          : "—"}
                      </TableCell>
                      <TableCell>
                        <ul className="space-y-2">
                          {entries.map((entry) => (
                            <li key={entry.id} className="flex flex-wrap items-center gap-2 text-sm">
                              {entry.accountName && (
                                <span className="font-medium text-foreground">
                                  {entry.accountName}
                                </span>
                              )}
                              <Badge variant="warning" className="font-mono">
                                {entry.ebayItemId}
                              </Badge>
                            </li>
                          ))}
                        </ul>
                      </TableCell>
                      <TableCell className="text-right">
                        {canMarkItemId && item.productId ? (
                          <div className="flex flex-col items-end gap-1.5">
                            {entries.map((entry) => (
                              <Button
                                key={entry.id}
                                type="button"
                                size="sm"
                                onClick={() =>
                                  void handleConfirmMarked(item, entry.id, entry.ebayItemId)
                                }
                                isPending={markingListingId === entry.id}
                                disabled={
                                  markingListingId !== null && markingListingId !== entry.id
                                }
                              >
                                Confirm marked
                              </Button>
                            ))}
                          </div>
                        ) : (
                          <Badge variant="outline">Pending marking</Badge>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </Card>
      </div>

      <DocumentPreviewModal
        file={previewGallery ? (previewGallery.files[previewGallery.index] ?? null) : null}
        isOpen={Boolean(previewGallery)}
        onClose={() => setPreviewGallery(null)}
        positionLabel={
          previewGallery && previewGallery.files.length > 1
            ? `${previewGallery.index + 1} / ${previewGallery.files.length}`
            : undefined
        }
        onPrevious={
          previewGallery && previewGallery.index > 0
            ? () =>
                setPreviewGallery((current) =>
                  current ? { ...current, index: current.index - 1 } : null
                )
            : undefined
        }
        onNext={
          previewGallery && previewGallery.index < previewGallery.files.length - 1
            ? () =>
                setPreviewGallery((current) =>
                  current ? { ...current, index: current.index + 1 } : null
                )
            : undefined
        }
      />
    </AppShell>
  );
}
