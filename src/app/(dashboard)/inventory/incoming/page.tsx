"use client";

import { useWorkflowAlerts, workflowFetch } from "@/lib/ui/use-workflow-alerts";

import * as React from "react";
import { PendingActionDot } from "@/components/ui/pending-action-dot";
import Link from "next/link";
import { AppShell } from "@/components/layout/AppShell";
import { useUserPermission } from "@/components/layout/RoleContext";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { SearchableSelect } from "@/components/ui/searchable-select";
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
import { Textarea } from "@/components/ui/textarea";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { getResourceLoadError, type ResourceLoadState } from "@/lib/ui/resource-state";
import { useStickyState } from "@/lib/ui/use-sticky-state";
import { formatTimestamp } from "@/lib/utils";
import { ArrowLeft, ArrowRight, PackagePlus, Plus, Search, Truck, X } from "lucide-react";
import {
  ColumnVisibilityMenu,
  TablePagination,
  useClientPagination,
  useTableColumns,
  type TableColumnDef,
} from "@/components/ui/table-controls";

const INCOMING_COLUMNS: readonly TableColumnDef[] = [
  { id: "shipment", label: "Shipment", required: true },
  { id: "supplier", label: "Supplier / Reference" },
  { id: "items", label: "Items" },
  { id: "tracking", label: "Carrier & tracking" },
  { id: "status", label: "Status" },
  { id: "createdAt", label: "Created" },
  { id: "action", label: "Action", required: true },
];

type InboundShipmentStatus = "PENDING" | "PARTIALLY_RECEIVED" | "RECEIVED" | "CANCELLED";

interface InboundShipmentLine {
  id: string;
  sku: string;
  title: string;
  expectedQuantity: number;
  receivedQuantity: number;
  unitCostCents: number | null;
}

interface InboundShipmentRow {
  id: string;
  shipmentNumber: string;
  supplierName: string;
  referenceNumber: string | null;
  carrier: string | null;
  trackingNumber: string | null;
  expectedDate: string | null;
  status: InboundShipmentStatus;
  createdAt: string;
  createdByUser?: { name: string | null; email: string | null } | null;
  items: InboundShipmentLine[];
}

interface CatalogOption {
  sku: string;
  name: string;
  unitCostCents: number | null;
}

interface CreateLineDraft {
  sku: string;
  title: string;
  expectedQuantity: number;
  unitCost: string;
}

const STATUS_BADGE: Record<
  InboundShipmentStatus,
  { label: string; variant: "warning" | "info" | "success" | "outline" }
> = {
  PENDING: { label: "Waiting for check-in", variant: "warning" },
  PARTIALLY_RECEIVED: { label: "Partially checked in", variant: "info" },
  RECEIVED: { label: "Checked in", variant: "success" },
  CANCELLED: { label: "Canceled", variant: "outline" },
};

export default function IncomingStockPage() {
  const { counts: pendingCounts } = useWorkflowAlerts();
  const canCreateShipmentOrder = useUserPermission(PERMISSIONS.SHIPPING_CREATE_ORDER);
  const canAdjustInventory = useUserPermission(PERMISSIONS.INVENTORY_ADJUST);
  const canConfirmReceiving = useUserPermission(PERMISSIONS.RECEIVING_CONFIRM);
  const canManagePrices = useUserPermission(PERMISSIONS.INVENTORY_PRICE_MANAGE);
  const canCreate = canCreateShipmentOrder || canAdjustInventory;
  const canCheckIn = canConfirmReceiving || canAdjustInventory;
  const [shipments, setShipments] = React.useState<InboundShipmentRow[]>([]);
  const [catalog, setCatalog] = React.useState<CatalogOption[]>([]);
  const [loadState, setLoadState] = React.useState<ResourceLoadState>({ status: "loading" });
  const [statusFilter, setStatusFilter] = useStickyState<string>("inventory.incoming.status", "OPEN");
  const [search, setSearch] = useStickyState<string>("inventory.incoming.search", "");
  const [createOpen, setCreateOpen] = React.useState(false);
  const [supplierName, setSupplierName] = React.useState("");
  const [referenceNumber, setReferenceNumber] = React.useState("");
  const [carrier, setCarrier] = React.useState("");
  const [trackingNumber, setTrackingNumber] = React.useState("");
  const [expectedDate, setExpectedDate] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [lines, setLines] = React.useState<CreateLineDraft[]>([]);
  const [selectedSku, setSelectedSku] = React.useState("");
  const [customSku, setCustomSku] = React.useState("");
  const [customTitle, setCustomTitle] = React.useState("");
  const [creating, setCreating] = React.useState(false);
  const [createError, setCreateError] = React.useState<string | null>(null);
  const requestId = React.useRef(0);
  const {
    columns: incomingColumns,
    isVisible,
    toggleColumn,
    resetColumns,
    visibleCount,
    hiddenCount,
    isCustomized,
  } = useTableColumns("inventory.incoming.columns.v1", INCOMING_COLUMNS);
  const {
    page,
    setPage,
    pageSize,
    total,
    totalPages,
    pageItems,
  } = useClientPagination(shipments, `${statusFilter}|${search}`, 25);

  const fetchShipments = React.useCallback(async () => {
    const reqId = ++requestId.current;
    try {
      setLoadState({ status: "loading" });
      const params = new URLSearchParams();
      if (statusFilter !== "ALL") params.set("status", statusFilter);
      if (search.trim()) params.set("search", search.trim());
      const res = await workflowFetch(`/api/inventory/incoming?${params.toString()}`, { cache: "no-store" });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || "Couldn't load incoming shipments.");
      if (reqId !== requestId.current) return;
      setShipments(Array.isArray(json?.data) ? json.data : []);
      setLoadState({ status: "ready" });
    } catch (error) {
      if (reqId !== requestId.current) return;
      setLoadState({
        status: "unavailable",
        message: error instanceof Error ? error.message : "Couldn't load incoming shipments.",
      });
    }
  }, [statusFilter, search]);

  React.useEffect(() => {
    void fetchShipments();
    return () => {
      requestId.current += 1;
    };
  }, [fetchShipments]);

  React.useEffect(() => {
    if (!createOpen || catalog.length > 0) return;
    workflowFetch("/api/inventory")
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (!Array.isArray(json?.data)) return;
        setCatalog(
          json.data.map((item: { sku: string; name: string; unitCostCents?: number | null }) => ({
            sku: item.sku,
            name: item.name,
            unitCostCents: item.unitCostCents ?? null,
          }))
        );
      })
      .catch(() => {});
  }, [createOpen, catalog.length]);

  const addCatalogItem = (sku: string) => {
    const found = catalog.find((entry) => entry.sku === sku);
    if (!found) return;
    setLines((current) =>
      current.some((line) => line.sku === found.sku)
        ? current
        : [
            ...current,
            {
              sku: found.sku,
              title: found.name,
              expectedQuantity: 1,
              unitCost:
                canManagePrices && found.unitCostCents != null
                  ? (found.unitCostCents / 100).toFixed(2)
                  : "",
            },
          ]
    );
    setSelectedSku("");
  };

  const addCustomItem = () => {
    const sku = customSku.trim().toUpperCase();
    const title = customTitle.trim();
    if (!sku || !title) {
      setCreateError("Enter both SKU and item name for a new item.");
      return;
    }
    setCreateError(null);
    setLines((current) =>
      current.some((line) => line.sku === sku)
        ? current
        : [...current, { sku, title, expectedQuantity: 1, unitCost: "" }]
    );
    setCustomSku("");
    setCustomTitle("");
  };

  const resetCreateForm = () => {
    setSupplierName("");
    setReferenceNumber("");
    setCarrier("");
    setTrackingNumber("");
    setExpectedDate("");
    setNotes("");
    setLines([]);
    setSelectedSku("");
    setCustomSku("");
    setCustomTitle("");
    setCreateError(null);
  };

  const handleCreate = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (creating) return;
    setCreateError(null);
    if (!supplierName.trim()) {
      setCreateError("Enter the supplier or source name.");
      return;
    }
    if (!carrier) {
      setCreateError("Select a delivery company.");
      return;
    }
    if (!trackingNumber.trim()) {
      setCreateError("Enter a tracking number.");
      return;
    }
    if (lines.length === 0) {
      setCreateError("Add at least one item.");
      return;
    }
    for (const line of lines) {
      if (!Number.isInteger(line.expectedQuantity) || line.expectedQuantity < 1) {
        setCreateError(`Enter a valid quantity for ${line.sku}.`);
        return;
      }
    }

    setCreating(true);
    try {
      const res = await workflowFetch("/api/inventory/incoming", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          supplierName: supplierName.trim(),
          referenceNumber: referenceNumber.trim() || null,
          carrier: carrier || null,
          trackingNumber: trackingNumber.trim() || null,
          expectedDate: expectedDate || null,
          notes: notes.trim() || null,
          items: lines.map((line) => ({
            sku: line.sku,
            title: line.title,
            expectedQuantity: line.expectedQuantity,
            unitCostCents:
              canManagePrices && line.unitCost.trim()
                ? Math.round(Number(line.unitCost) * 100)
                : null,
          })),
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || "Couldn't create incoming shipment.");
      setCreateOpen(false);
      resetCreateForm();
      window.dispatchEvent(new Event("sidebar:alerts-updated"));
      await fetchShipments();
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : "Couldn't create incoming shipment.");
    } finally {
      setCreating(false);
    }
  };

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
            <h1 className="type-page-title">Incoming stock</h1>
          </div>
          {canCreate && (
            <Button onClick={() => { resetCreateForm(); setCreateOpen(true); }} className="gap-2">
              <Plus className="size-4" aria-hidden="true" />
              New incoming shipment
            </Button>
          )}
        </header>

        <Card>
          <CardContent className="flex flex-col items-center justify-between gap-4 p-4 md:flex-row">
            <div className="relative w-full lg:w-80">
              <Search aria-hidden="true" className="absolute left-3 top-3 size-4 text-muted-foreground" />
              <Input
                aria-label="Search incoming shipments"
                placeholder="Shipment #, supplier, PO, or tracking"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                className="pl-9"
              />
            </div>
            <div className="inline-flex w-full flex-wrap items-center gap-1 rounded-lg border bg-card p-1 lg:w-auto" aria-label="Filter incoming shipments">
              {[
                { label: "Pending check-in", value: "OPEN" },
                { label: "All", value: "ALL" },
                { label: "Checked in", value: "RECEIVED" },
                { label: "Canceled", value: "CANCELLED" },
              ].map((tab) => (
                <Button
                  key={tab.value}
                  size="sm"
                  variant={statusFilter === tab.value ? "secondary" : "ghost"}
                  onClick={() => setStatusFilter(tab.value)}
                  className={statusFilter === tab.value ? "font-semibold" : "text-muted-foreground"}
                >
                  {tab.label}
                  <PendingActionDot count={tab.value === "OPEN" ? pendingCounts["/inventory/incoming"] : 0} />
                </Button>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="py-4">
            <CardTitle className="flex flex-wrap items-center justify-between gap-2">
              <span>Incoming shipments ({shipments.length})</span>
              <ColumnVisibilityMenu
                columns={incomingColumns}
                isVisible={isVisible}
                onToggle={toggleColumn}
                onReset={resetColumns}
                hiddenCount={hiddenCount}
                isCustomized={isCustomized}
              />
            </CardTitle>
          </CardHeader>
          <Table caption="Incoming stock shipments">
            <TableHeader>
              <TableRow>
                <TableHead>Shipment</TableHead>
                {isVisible("supplier") && <TableHead>Supplier / Reference</TableHead>}
                {isVisible("items") && <TableHead>Items</TableHead>}
                {isVisible("tracking") && <TableHead>Carrier &amp; tracking</TableHead>}
                {isVisible("status") && <TableHead>Status</TableHead>}
                {isVisible("createdAt") && <TableHead>Created</TableHead>}
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableSkeletonRows columns={visibleCount} label="Loading incoming shipments" />
              ) : loadError ? (
                <TableStateRow colSpan={visibleCount}>
                  <div className="flex flex-col items-center gap-3">
                    <span role="alert" className="text-sm text-destructive">{loadError}</span>
                    <Button variant="outline" size="sm" onClick={fetchShipments}>Try again</Button>
                  </div>
                </TableStateRow>
              ) : shipments.length === 0 ? (
                <TableStateRow colSpan={visibleCount} className="text-muted-foreground">
                  <Truck aria-hidden="true" className="mx-auto mb-2 size-6 opacity-50" />
                  {statusFilter === "OPEN" ? "No incoming shipments waiting for check-in." : "No incoming shipments recorded."}
                </TableStateRow>
              ) : (
                pageItems.map((shipment) => {
                  const totalExpected = shipment.items.reduce((sum, item) => sum + item.expectedQuantity, 0);
                  const totalReceived = shipment.items.reduce((sum, item) => sum + item.receivedQuantity, 0);
                  const badge = STATUS_BADGE[shipment.status];
                  const isOpen = shipment.status === "PENDING" || shipment.status === "PARTIALLY_RECEIVED";
                  return (
                    <TableRow key={shipment.id}>
                      <TableCell className="font-mono text-sm font-semibold">
                        <Link href={`/inventory/incoming/${shipment.id}`} className="inline-flex items-center gap-2 hover:underline">
                          <PendingActionDot count={isOpen && canCheckIn && (pendingCounts["/inventory/incoming"] ?? 0) > 0 ? 1 : 0} />
                          {shipment.shipmentNumber}
                        </Link>
                      </TableCell>
                      {isVisible("supplier") && (
                        <TableCell>
                          <p className="font-medium text-foreground">{shipment.supplierName}</p>
                          {shipment.referenceNumber && (
                            <p className="text-xs font-mono text-muted-foreground">{shipment.referenceNumber}</p>
                          )}
                        </TableCell>
                      )}
                      {isVisible("items") && (
                        <TableCell className="tabular-nums text-sm">
                          <span>{shipment.items.length} SKU{shipment.items.length === 1 ? "" : "s"}</span>
                          <span className="block text-xs text-muted-foreground">
                            {totalReceived} / {totalExpected} units
                          </span>
                        </TableCell>
                      )}
                      {isVisible("tracking") && (
                        <TableCell className="text-xs">
                          {shipment.carrier || shipment.trackingNumber ? (
                            <span>
                              {shipment.carrier ? <span className="font-semibold">{shipment.carrier}: </span> : null}
                              <span className="font-mono">{shipment.trackingNumber || "—"}</span>
                            </span>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </TableCell>
                      )}
                      {isVisible("status") && (
                        <TableCell>
                          <Badge variant={badge.variant}>{badge.label}</Badge>
                        </TableCell>
                      )}
                      {isVisible("createdAt") && (
                        <TableCell className="text-xs tabular-nums text-muted-foreground">
                          {formatTimestamp(shipment.createdAt, "MMM d, yyyy")}
                        </TableCell>
                      )}
                      <TableCell className="text-right">
                        <Button asChild size="sm" variant={isOpen && canCheckIn ? "default" : "outline"}>
                          <Link href={`/inventory/incoming/${shipment.id}`}>
                            {isOpen && canCheckIn ? "Check in" : "View"}
                            <ArrowRight className="ml-1 size-3.5" aria-hidden="true" />
                          </Link>
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
          <TablePagination
            page={page}
            totalPages={totalPages}
            total={total}
            pageSize={pageSize}
            noun="shipments"
            onPageChange={setPage}
            loading={loading || Boolean(loadError)}
          />
        </Card>
      </div>

      <Dialog open={createOpen} onOpenChange={(open) => { if (!creating) setCreateOpen(open); }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <PackagePlus className="size-5 text-primary" aria-hidden="true" />
              New incoming shipment
            </DialogTitle>
          </DialogHeader>
          <form onSubmit={handleCreate} className="space-y-4">
            {createError && (
              <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
                {createError}
              </p>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1.5 text-sm font-medium">
                Supplier / source *
                <Input
                  value={supplierName}
                  onChange={(event) => setSupplierName(event.target.value)}
                  required
                  maxLength={200}
                />
              </label>
              <label className="grid gap-1.5 text-sm font-medium">
                PO / invoice reference
                <Input
                  value={referenceNumber}
                  onChange={(event) => setReferenceNumber(event.target.value)}
                  maxLength={120}
                />
              </label>
              <div className="grid gap-1.5">
                <label htmlFor="incoming-carrier" className="text-sm font-medium">Carrier *</label>
                <SearchableSelect
                  id="incoming-carrier"
                  aria-label="Carrier"
                  value={carrier}
                  onChange={setCarrier}
                  required
                  placeholder="Select delivery company"
                  options={[
                    { value: "USPS", label: "USPS" },
                    { value: "UPS", label: "UPS" },
                    { value: "FEDEX", label: "FedEx" },
                    { value: "DHL", label: "DHL" },
                    { value: "OTHER", label: "Other" },
                  ]}
                />
              </div>
              <label className="grid gap-1.5 text-sm font-medium">
                Tracking number *
                <Input
                  value={trackingNumber}
                  onChange={(event) => setTrackingNumber(event.target.value)}
                  required
                  maxLength={120}
                />
              </label>
              <label className="grid gap-1.5 text-sm font-medium">
                Expected date
                <Input
                  type="date"
                  value={expectedDate}
                  onChange={(event) => setExpectedDate(event.target.value)}
                />
              </label>
            </div>

            <div className="space-y-2">
              <span className="block text-sm font-medium">Items ({lines.length})</span>
              {lines.length > 0 && (
                <div className="divide-y rounded-lg border">
                  {lines.map((line) => (
                    <div key={line.sku} className="flex flex-wrap items-center justify-between gap-3 p-3">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-foreground">{line.title}</p>
                        <p className="text-xs font-mono text-muted-foreground">{line.sku}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <Input
                          type="number"
                          min={1}
                          aria-label={`Expected quantity for ${line.sku}`}
                          value={line.expectedQuantity}
                          onChange={(event) => {
                            const qty = Math.max(1, Number(event.target.value) || 1);
                            setLines((current) =>
                              current.map((entry) =>
                                entry.sku === line.sku ? { ...entry, expectedQuantity: qty } : entry
                              )
                            );
                          }}
                          className="h-8 w-20 text-right tabular-nums"
                        />
                        {canManagePrices && (
                          <Input
                            type="number"
                            min={0}
                            step="0.01"
                            placeholder="Cost $"
                            aria-label={`Unit cost for ${line.sku}`}
                            value={line.unitCost}
                            onChange={(event) =>
                              setLines((current) =>
                                current.map((entry) =>
                                  entry.sku === line.sku ? { ...entry, unitCost: event.target.value } : entry
                                )
                              )
                            }
                            className="h-8 w-24 text-right tabular-nums"
                          />
                        )}
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => setLines((current) => current.filter((entry) => entry.sku !== line.sku))}
                          aria-label={`Remove ${line.sku}`}
                        >
                          <X className="size-4" aria-hidden="true" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <SearchableSelect
                aria-label="Add existing catalog item"
                value={selectedSku}
                onChange={addCatalogItem}
                placeholder="Select item from inventory..."
                searchPlaceholder="Search item name or SKU..."
                options={catalog
                  .filter((item) => !lines.some((line) => line.sku === item.sku))
                  .map((item) => ({
                    value: item.sku,
                    label: item.name,
                    subLabel: item.sku,
                  }))}
              />

              <div className="grid gap-2 rounded-lg border bg-muted/20 p-3 sm:grid-cols-[1fr_1.5fr_auto]">
                <Input
                  placeholder="New SKU"
                  value={customSku}
                  onChange={(event) => setCustomSku(event.target.value)}
                  maxLength={120}
                />
                <Input
                  placeholder="New item name"
                  value={customTitle}
                  onChange={(event) => setCustomTitle(event.target.value)}
                  maxLength={200}
                />
                <Button type="button" variant="outline" size="sm" onClick={addCustomItem}>
                  Add new SKU
                </Button>
              </div>
            </div>

            <label className="grid gap-1.5 text-sm font-medium">
              Notes
              <Textarea
                rows={2}
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                maxLength={2000}
              />
            </label>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)} disabled={creating}>
                Cancel
              </Button>
              <Button type="submit" disabled={creating || lines.length === 0} isPending={creating} loadingText="Creating…">
                Create incoming shipment
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
