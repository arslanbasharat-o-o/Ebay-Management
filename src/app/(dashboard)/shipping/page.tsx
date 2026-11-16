"use client";

import * as React from "react";
import Link from "next/link";
import { AppShell } from "@/components/layout/AppShell";
import { getResourceLoadError, type ResourceLoadState } from "@/lib/ui/resource-state";
import { useStickyState } from "@/lib/ui/use-sticky-state";
import { TableSkeletonRows } from "@/components/ui/skeleton";
import { formatDisplayValue } from "@/lib/ui/display-labels";
import { useUserPermission, useUserRole } from "@/components/layout/RoleContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from "@/components/ui/table";
import {
  Package,
  Search,
  Plus,
  ArrowRight,
  Truck,
  CheckCircle2,
  Clock,
  AlertTriangle,
  XCircle,
  Box,
  X,
  Upload,
  FileText,
  Check,
} from "lucide-react";
import { toast } from "sonner";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { DocumentPreviewModal, type DocumentPreviewFile } from "@/components/ui/document-preview-modal";
import { FilePreviewCard } from "@/components/ui/file-preview-card";
import { PERMISSIONS } from "@/lib/rbac/roles";

interface EbayAccountOption {
  id: string;
  accountName: string;
  accountCode: string;
  isActive: boolean;
}

interface InventoryOption {
  sku: string;
  name: string;
  available: number;
}

type ShipmentLine = { sku: string; quantity: number };

const emptyLine: ShipmentLine = { sku: "", quantity: 1 };

export default function ShippingListPage() {
  const role = useUserRole();
  const canCreateShipment = useUserPermission(PERMISSIONS.SHIPPING_CREATE_ORDER);
  const canViewAccounts = useUserPermission(PERMISSIONS.EBAY_ACCOUNT_VIEW);
  const canViewAllAccounts = useUserPermission(PERMISSIONS.RMA_VIEW_ALL_ACCOUNTS);
  const requiresAccount = canViewAccounts && !canViewAllAccounts;
  const [shipments, setShipments] = React.useState<any[]>([]);
  const [loadState, setLoadState] = React.useState<ResourceLoadState>({ status: "loading" });
  const loading = loadState.status === "loading";
  const loadError = getResourceLoadError(loadState);
  const [search, setSearch] = useStickyState("shipping.search", "");
  const [statusFilter, setStatusFilter] = useStickyState<string>("shipping.statusFilter", "ALL");
  const hasActiveFilters = Boolean(search.trim()) || statusFilter !== "ALL";
  const [showCreateModal, setShowCreateModal] = React.useState(false);

  // Form states for Create Shipment Modal
  const [customerName, setCustomerName] = React.useState("");
  const [externalOrderId, setExternalOrderId] = React.useState("");
  const [ebayAccountId, setEbayAccountId] = React.useState("");
  const [accounts, setAccounts] = React.useState<EbayAccountOption[]>([]);
  const [accountListState, setAccountListState] = React.useState<ResourceLoadState>({ status: "loading" });
  const accountListAvailable = accountListState.status === "ready";
  const accountsUnavailable = accountListState.status === "unavailable" || accountListState.status === "restricted";
  const [lines, setLines] = React.useState<ShipmentLine[]>([emptyLine]);
  const [inventory, setInventory] = React.useState<InventoryOption[]>([]);
  const [inventoryState, setInventoryState] = React.useState<ResourceLoadState>({ status: "loading" });
  const inventoryError = getResourceLoadError(inventoryState);
  const [carrier, setCarrier] = React.useState<string>("USPS");
  const [trackingNumber, setTrackingNumber] = React.useState("");
  const [packageCount, setPackageCount] = React.useState(1);
  const [notes, setNotes] = React.useState("");
  const [labelAttachment, setLabelAttachment] = React.useState<{
    fileName: string;
    fileKey: string;
    mimeType: string;
    fileSizeBytes: number;
    previewUrl?: string;
  } | null>(null);
  const [uploadingLabel, setUploadingLabel] = React.useState(false);
  const [previewFile, setPreviewFile] = React.useState<DocumentPreviewFile | null>(null);
  const [creating, setCreating] = React.useState(false);
  const [createError, setCreateError] = React.useState<string | null>(null);
  const requestId = React.useRef(0);

  const fetchShipments = React.useCallback(async () => {
    const currentRequestId = ++requestId.current;
    try {
      setLoadState({ status: "loading" });
      const params = new URLSearchParams();
      if (statusFilter !== "ALL") params.set("status", statusFilter);
      if (search.trim()) params.set("search", search.trim());

      const res = await fetch(`/api/shipping?${params.toString()}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Couldn't load shipments. Try again.");
      if (currentRequestId !== requestId.current) return;
      setShipments(json.data || []);
      setLoadState({ status: "ready" });
    } catch (e) {
      if (currentRequestId !== requestId.current) return;
      console.error("Failed to load shipments:", e);
      setLoadState({
        status: "unavailable",
        message: e instanceof Error ? e.message : "Couldn't load shipments. Try again.",
      });
    }
  }, [statusFilter, search]);

  React.useEffect(() => {
    fetchShipments();
    return () => {
      requestId.current += 1;
    };
  }, [fetchShipments]);

  React.useEffect(() => {
    let mounted = true;

    void fetch("/api/accounts")
      .then((response) => {
        if (response.status === 403) {
          if (mounted) setAccountListState({ status: "restricted" });
          return null;
        }
        if (!response.ok) throw new Error("Couldn't load eBay accounts. Try again.");
        return response.json();
      })
      .then((data: { accounts?: EbayAccountOption[] } | null) => {
        if (!mounted || !data) return;
        setAccounts((data.accounts || []).filter((account) => account.isActive));
          setAccountListState({ status: "ready" });
      })
      .catch(() => {
        if (mounted) setAccountListState({ status: "unavailable" });
      });

    return () => {
      mounted = false;
    };
  }, []);

  const fetchInventory = React.useCallback(async () => {
    try {
      setInventoryState({ status: "loading" });
      const response = await fetch("/api/inventory");
      const json = await response.json().catch(() => null);
      if (!response.ok) throw new Error(json?.error || "Couldn't load inventory. Try again.");
      const rows: InventoryOption[] = Array.isArray(json?.data) ? json.data : [];
      setInventory(rows.filter((item) => item.available > 0));
      setInventoryState({ status: "ready" });
    } catch (error) {
      setInventoryState({
        status: "unavailable",
        message: error instanceof Error ? error.message : "Couldn't load inventory. Try again.",
      });
    }
  }, []);

  React.useEffect(() => {
    if (showCreateModal) void fetchInventory();
  }, [fetchInventory, showCreateModal]);

  const updateLine = (index: number, patch: Partial<ShipmentLine>) => {
    setLines((current) => current.map((line, i) => (i === index ? { ...line, ...patch } : line)));
  };
  const addLine = () => setLines((current) => [...current, emptyLine]);
  const removeLine = (index: number) => {
    setLines((current) => (current.length > 1 ? current.filter((_, i) => i !== index) : current));
  };

  const handleLabelUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      setUploadingLabel(true);
      setCreateError(null);

      const presignRes = await fetch("/api/storage/presign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fileName: file.name,
          mimeType: file.type || "application/pdf",
          fileSizeBytes: file.size,
          category: "CARRIER_LABEL",
          entityType: "SHIPMENT_ORDER",
        }),
      });

      if (!presignRes.ok) {
        const err = await presignRes.json();
        throw new Error(err.error || "Couldn't prepare the label upload. Try again.");
      }

      const presignData = await presignRes.json();
      const { uploadUrl, fileKey } = presignData.data;

      const uploadRes = await fetch(uploadUrl, {
        method: "PUT",
        headers: {
          "Content-Type": file.type || "application/pdf",
        },
        body: file,
      });

      if (!uploadRes.ok) {
        throw new Error("Couldn't upload the label file. Try again.");
      }

      const previewUrl = URL.createObjectURL(file);
      setLabelAttachment({
        fileName: file.name,
        fileKey,
        mimeType: file.type || "application/pdf",
        fileSizeBytes: file.size,
        previewUrl,
      });
      toast.success("Shipping label attached.");
    } catch (err: any) {
      const msg = err.message || "Failed to upload label.";
      setCreateError(msg);
      toast.error(msg);
    } finally {
      setUploadingLabel(false);
      e.target.value = "";
    }
  };

  const handleCreateShipment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creating || inventoryState.status !== "ready") return;
    setCreateError(null);

    // Validate line items
    if (lines.length === 0 || lines.some((l) => !l.sku || l.quantity < 1)) {
      const msg = "Select an item and enter a quantity for each line.";
      setCreateError(msg);
      toast.error(msg);
      return;
    }

    setCreating(true);

    try {
      const res = await fetch("/api/shipping", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ebayAccountId: ebayAccountId || undefined,
          externalOrderId: externalOrderId.trim() || undefined,
          customerName: customerName.trim() || (externalOrderId.trim() ? `Order ${externalOrderId.trim()}` : "Shipment"),
          carrier: carrier || undefined,
          trackingNumber: trackingNumber.trim() || undefined,
          packageCount: Number(packageCount) || 1,
          notes: notes.trim() || undefined,
          labelAttachment: labelAttachment || undefined,
          items: lines.map((l) => ({
            sku: l.sku.trim(),
            quantity: Number(l.quantity),
          })),
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Couldn't create the shipment. Try again.");
      }

      toast.success("Shipment order created.");
      setShowCreateModal(false);
      setCustomerName("");
      setExternalOrderId("");
      setEbayAccountId("");
      setTrackingNumber("");
      setPackageCount(1);
      setNotes("");
      setLabelAttachment(null);
      setLines([emptyLine]);
      fetchShipments();
      fetchInventory();
    } catch (err: any) {
      const msg = err.message || "Couldn't create the shipment. Try again.";
      setCreateError(msg);
      toast.error(msg);
    } finally {
      setCreating(false);
    }
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case "PENDING":
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground whitespace-nowrap">
            <span className="size-1.5 shrink-0 rounded-full bg-muted-foreground" aria-hidden="true" />
            Waiting to be gathered
          </span>
        );
      case "PICKING":
        return <Badge variant="info">Being gathered</Badge>;
      case "PARTIALLY_PICKED":
        return <Badge variant="warning">Some items gathered</Badge>;
      case "PACKED":
        return <Badge variant="info">Packed</Badge>;
      case "DISPATCHED":
        return <Badge variant="success">Shipped</Badge>;
      case "CANCELLED":
        return <Badge variant="destructive">Canceled</Badge>;
      default:
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground whitespace-nowrap">
            <span className="size-1.5 shrink-0 rounded-full bg-muted-foreground" aria-hidden="true" />
            {formatDisplayValue(status)}
          </span>
        );
    }
  };

  return (
    <AppShell>
      <div className="mx-auto flex w-full max-w-[1680px] flex-col gap-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div>
            <h1 className="type-page-title flex items-center gap-2">
              Shipping
            </h1>
          </div>
          {canCreateShipment && (
            <Button size="sm" onClick={() => setShowCreateModal(true)}>
              <Plus className="h-4 w-4 mr-1" aria-hidden="true" />
              New shipment
            </Button>
          )}
        </div>

        {/* Filters & Search */}
        <Card>
          <CardContent className="p-4 flex flex-col md:flex-row items-center justify-between gap-4">
            <div className="relative w-full lg:w-80">
              <Search aria-hidden="true" className="absolute left-3 top-3 size-4 text-muted-foreground" />
              <Input
                aria-label="Search shipments"
                placeholder="Shipment, tracking, or customer"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-9"
              />
            </div>
            <div className="inline-flex w-full flex-wrap items-center gap-1 rounded-lg border bg-card p-1 lg:w-auto" aria-label="Filter shipments">
              {[
                { label: "All", val: "ALL" },
                { label: "Waiting", val: "PENDING" },
                { label: "Part gathered", val: "PARTIALLY_PICKED" },
                { label: "Gathering", val: "PICKING" },
                { label: "Packed", val: "PACKED" },
                { label: "Shipped", val: "DISPATCHED" },
                { label: "Canceled", val: "CANCELLED" },
              ].map((tab) => (
                <Button
                  key={tab.val}
                  variant={statusFilter === tab.val ? "secondary" : "ghost"}
                  size="sm"
                  onClick={() => setStatusFilter(tab.val)}
                  aria-pressed={statusFilter === tab.val}
                  className={statusFilter === tab.val ? "font-semibold" : "text-muted-foreground"}
                >
                  {tab.label}
                </Button>
              ))}
            </div>
          </CardContent>
        </Card>

        {/* Shipments Table */}
        <Card>
          <CardHeader className="py-4">
            <CardTitle className="flex items-center justify-between">
              <span>Shipments ({shipments.length})</span>
            </CardTitle>
          </CardHeader>
          {loadError ? (
            <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
              <p role="alert" className="text-sm text-destructive">{loadError}</p>
              <Button type="button" variant="outline" size="sm" onClick={fetchShipments}>
                Try again
              </Button>
            </CardContent>
          ) : !loading && shipments.length === 0 ? (
            <CardContent className="flex flex-col items-center gap-3 py-10 text-center sm:py-12">
              <Box aria-hidden="true" className="h-8 w-8 text-muted-foreground/50" />
              <div className="space-y-1">
                <h2 className="font-medium text-foreground">
                  {hasActiveFilters ? "No shipments match these filters. Clear filters to view all outbound parcels." : "No shipments created yet. Route inspected returns to shipping or create an outbound shipment."}
                </h2>
              </div>
              {hasActiveFilters ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setSearch("");
                    setStatusFilter("ALL");
                  }}
                >
                  Clear filters
                </Button>
              ) : canCreateShipment ? (
                <Button type="button" size="sm" onClick={() => setShowCreateModal(true)}>
                  <Plus aria-hidden="true" className="mr-1 h-4 w-4" />
                  Create shipment
                </Button>
              ) : null}
            </CardContent>
          ) : (
          <Table caption="Shipments">
            <TableHeader>
              <TableRow>
                <TableHead>Shipment number</TableHead>
                <TableHead>Order details</TableHead>
                <TableHead>Items</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Delivery company and tracking</TableHead>
                <TableHead>Date created</TableHead>
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableSkeletonRows columns={7} label="Loading shipments" />
              ) : (
                shipments.map((shp) => {
                  const totalReq = shp.items?.reduce((acc: number, i: any) => acc + i.requestedQuantity, 0) || 0;
                  const totalPick = shp.items?.reduce((acc: number, i: any) => acc + i.pickedQuantity, 0) || 0;
                  const isFullyPicked = totalPick >= totalReq;

                  return (
                    <TableRow key={shp.id}>
                      <TableCell className="font-mono font-semibold text-primary">
                        <Link href={`/shipping/${shp.id}`} className="hover:underline flex items-center gap-1.5">
                          <Package className="h-4 w-4" aria-hidden="true" />
                          {shp.shipmentNumber}
                        </Link>
                      </TableCell>
                      <TableCell>
                        <div className="font-medium text-sm">{shp.customerName || shp.externalOrderId || "Shipment"}</div>
                        {shp.externalOrderId && shp.customerName && (
                          <div className="text-xs text-muted-foreground font-mono">
                            Order: {shp.externalOrderId}
                          </div>
                        )}
                      </TableCell>
                      <TableCell>
                        <div className="text-xs font-medium">
                          {shp.items?.length || 0} items • {totalPick}/{totalReq} gathered
                        </div>
                        <div className="text-xs text-muted-foreground truncate max-w-[200px]">
                          {shp.items?.map((i: any) => `${i.sku} (${i.pickedQuantity}/${i.requestedQuantity})`).join(", ")}
                        </div>
                      </TableCell>
                      <TableCell>{getStatusBadge(shp.status)}</TableCell>
                      <TableCell>
                        {shp.carrier ? (
                          <div className="text-xs">
                            <span className="font-semibold">{shp.carrier}:</span>{" "}
                            {shp.trackingNumber ? (
                              <span className="font-mono">{shp.trackingNumber}</span>
                            ) : (
                              <span className="text-muted-foreground">No tracking number</span>
                            )}
                          </div>
                        ) : (
                          <span className="text-xs text-muted-foreground">No delivery company selected</span>
                        )}
                      </TableCell>
                      <TableCell className="text-xs tabular-nums text-muted-foreground">
                        {new Date(shp.createdAt).toLocaleDateString()}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button asChild size="sm" variant={shp.status === "DISPATCHED" ? "outline" : "default"}>
                          <Link href={`/shipping/${shp.id}`}>
                            {shp.status === "PENDING" || shp.status === "PARTIALLY_PICKED"
                              ? "Gather items"
                              : shp.status === "PICKING"
                              ? "Pack"
                              : shp.status === "PACKED"
                              ? "Mark as shipped"
                              : "View"}
                            <ArrowRight className="h-3.5 w-3.5 ml-1" aria-hidden="true" />
                          </Link>
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
          )}
        </Card>

        {/* Modal: Create Shipment Order */}
        <Dialog
          open={showCreateModal}
          onOpenChange={(open) => {
            if (!creating) setShowCreateModal(open);
          }}
        >
          <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-4xl lg:max-w-5xl w-[96vw] sm:p-0">
            <DialogHeader className="shrink-0 border-b border-border px-6 py-4 pr-14">
              <DialogTitle className="flex items-center gap-2">
                <Package className="h-5 w-5 text-primary" aria-hidden="true" />
                New shipment
              </DialogTitle>
            </DialogHeader>
            <form onSubmit={handleCreateShipment} className="flex min-h-0 flex-1 flex-col">
              <div className="min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain px-6 py-5">
                {createError && (
                  <div role="alert" className="flex items-center gap-2 rounded-md bg-destructive/10 p-3 text-sm text-destructive">
                    <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{createError}</span>
                  </div>
                )}

                {/* 2-Column Responsive Layout */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  {/* Column 1: Order & Customer Details */}
                  <div className="space-y-4">
                    <div className="border-b border-border pb-1.5">
                      <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                        Order and customer
                      </span>
                    </div>

                    {accountListAvailable && (
                      <div>
                        <label htmlFor="shipmentEbayAccount" className="mb-1 block text-sm font-medium">
                          eBay account
                        </label>
                        <SearchableSelect
                          id="shipmentEbayAccount"
                          name="shipmentEbayAccount"
                          value={ebayAccountId}
                          onChange={(val) => setEbayAccountId(val)}
                          placeholder="Select eBay account"
                          options={[
                            { value: "", label: "No eBay account selected" },
                            ...accounts.map((account) => ({
                              value: account.id,
                              label: account.accountName,
                              subLabel: account.accountCode,
                            })),
                          ]}
                          required={requiresAccount}
                        />
                        {accounts.length === 0 && (
                          <p className="mt-1 text-xs text-muted-foreground">No active eBay accounts are available.</p>
                        )}
                      </div>
                    )}
                    {accountsUnavailable && (
                      <p role="alert" className="text-sm text-destructive">
                        Couldn&apos;t load eBay accounts. Reload the page before linking an account to this shipment.
                      </p>
                    )}

                    <div>
                      <label htmlFor="externalOrderId" className="mb-1 block text-sm font-medium">
                        eBay order number
                      </label>
                      <Input
                        id="externalOrderId"
                        placeholder="e.g. 14-12345-67890"
                        value={externalOrderId}
                        onChange={(event) => setExternalOrderId(event.target.value)}
                      />
                    </div>

                    <div>
                      <label htmlFor="customer-name" className="mb-1 block text-sm font-medium">
                        Order or customer name
                      </label>
                      <Input
                        id="customer-name"
                        placeholder="e.g. Order #1234 or Buyer Name"
                        value={customerName}
                        onChange={(e) => setCustomerName(e.target.value)}
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="package-count" className="mb-1 block text-sm font-medium">Package count</label>
                        <Input
                          id="package-count"
                          type="number"
                          min="1"
                          value={packageCount}
                          onChange={(e) => setPackageCount(parseInt(e.target.value, 10) || 1)}
                        />
                      </div>
                      <div>
                        <label htmlFor="shipment-notes" className="mb-1 block text-sm font-medium">Shipping notes</label>
                        <Input
                          id="shipment-notes"
                          placeholder="Optional notes"
                          value={notes}
                          onChange={(e) => setNotes(e.target.value)}
                        />
                      </div>
                    </div>
                  </div>

                  {/* Column 2: Delivery & Shipping Label */}
                  <div className="space-y-4">
                    <div className="border-b border-border pb-1.5">
                      <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                        Shipping logistics
                      </span>
                    </div>

                    <div>
                      <label htmlFor="shipment-carrier" className="mb-1 block text-sm font-medium">
                        Delivery company
                      </label>
                      <SearchableSelect
                        id="shipment-carrier"
                        name="carrier"
                        value={carrier}
                        onChange={(val) => setCarrier(val)}
                        options={[
                          { value: "USPS", label: "USPS" },
                          { value: "UPS", label: "UPS" },
                          { value: "FEDEX", label: "FedEx" },
                          { value: "DHL", label: "DHL" },
                          { value: "OTHER", label: "Other delivery company" },
                        ]}
                      />
                    </div>

                    <div>
                      <label htmlFor="shipment-tracking" className="mb-1 block text-sm font-medium">
                        Tracking number
                      </label>
                      <Input
                        id="shipment-tracking"
                        placeholder="e.g. 9400 1000 0000 0000 0000 00"
                        value={trackingNumber}
                        onChange={(e) => setTrackingNumber(e.target.value)}
                        className="font-mono text-sm"
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-sm font-medium">
                        Shipping label (optional)
                      </label>
                      <div className="flex min-h-28 flex-col items-center justify-center rounded-lg border border-dashed border-border bg-muted/20 p-4">
                        {labelAttachment ? (
                          <div className="w-full">
                            <FilePreviewCard
                              file={{
                                url: labelAttachment.previewUrl || "",
                                fileName: labelAttachment.fileName,
                                mimeType: labelAttachment.mimeType,
                                fileSizeBytes: labelAttachment.fileSizeBytes,
                                category: "CARRIER_LABEL",
                              }}
                              onPreview={() =>
                                setPreviewFile({
                                  url: labelAttachment.previewUrl || "",
                                  fileName: labelAttachment.fileName,
                                  mimeType: labelAttachment.mimeType,
                                  fileSizeBytes: labelAttachment.fileSizeBytes,
                                  category: "CARRIER_LABEL",
                                })
                              }
                              onRemove={() => setLabelAttachment(null)}
                            />
                          </div>
                        ) : (
                          <label className="flex cursor-pointer flex-col items-center gap-1.5 py-1">
                            <Upload className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
                            <span className="text-xs font-medium">
                              {uploadingLabel ? "Uploading label…" : "Attach shipping label"}
                            </span>
                            <span className="text-[11px] text-muted-foreground">PDF, PNG, JPEG, or WebP · max 10 MB</span>
                            <input
                              type="file"
                              accept=".pdf,image/png,image/jpeg,image/webp"
                              className="hidden"
                              onChange={handleLabelUpload}
                              disabled={uploadingLabel}
                            />
                          </label>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Items to Ship Section */}
                <div className="space-y-3 rounded-xl border border-border bg-muted/20 p-4">
                  <div className="flex items-center justify-between gap-2 border-b border-border/60 pb-2">
                    <div>
                      <div className="text-sm font-semibold text-foreground">Items to ship</div>
                      <div className="text-xs text-muted-foreground">Items are reserved from available stock upon creation</div>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={addLine}
                      disabled={inventoryState.status !== "ready" || lines.length >= inventory.length || lines.some((line) => !line.sku)}
                    >
                      <Plus className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                      Add item
                    </Button>
                  </div>

                  {inventoryError && (
                    <div role="alert" className="space-y-2">
                      <p className="text-sm text-destructive">{inventoryError}</p>
                      <Button type="button" variant="outline" size="sm" onClick={fetchInventory}>
                        Try again
                      </Button>
                    </div>
                  )}

                  {inventoryState.status === "ready" && inventory.length === 0 && (
                    <p className="py-2 text-center text-sm text-muted-foreground">
                      No inventory items have stock available to ship.
                    </p>
                  )}

                  <div className="space-y-2.5">
                    {lines.map((line, index) => {
                      const option = inventory.find((item) => item.sku === line.sku);
                      const takenSkus = lines.filter((_, i) => i !== index).map((other) => other.sku);
                      return (
                        <div key={index} className="rounded-lg border border-border/70 bg-background/80 p-3 space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-semibold text-muted-foreground">Item {index + 1}</span>
                            {lines.length > 1 && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="h-6 px-2 text-xs text-destructive hover:text-destructive"
                                onClick={() => removeLine(index)}
                                aria-label={`Remove item ${index + 1}`}
                              >
                                <X className="h-3.5 w-3.5 mr-1" aria-hidden="true" />
                                Remove
                              </Button>
                            )}
                          </div>
                          <div className="grid grid-cols-12 gap-3 items-end">
                            <div className="col-span-8 sm:col-span-9">
                              <label htmlFor={`ship-item-${index}`} className="mb-1 block text-xs font-medium">Inventory item *</label>
                              <SearchableSelect
                                id={`ship-item-${index}`}
                                aria-label="Inventory item"
                                value={line.sku}
                                onChange={(val) => {
                                  const next = inventory.find((item) => item.sku === val);
                                  updateLine(index, {
                                    sku: val,
                                    quantity: next ? Math.min(Math.max(1, line.quantity), next.available) : line.quantity,
                                  });
                                }}
                                disabled={inventoryState.status !== "ready"}
                                required
                                placeholder={inventoryState.status === "loading" ? "Loading inventory…" : "Select an inventory item"}
                                searchPlaceholder="Search SKU or name..."
                                triggerClassName="h-9 text-xs"
                                options={inventory
                                  .filter((item) => item.sku === line.sku || !takenSkus.includes(item.sku))
                                  .map((item) => ({
                                    value: item.sku,
                                    label: item.name,
                                    subLabel: item.sku,
                                    description: `${item.available} in stock`,
                                  }))}
                              />
                            </div>
                            <div className="col-span-4 sm:col-span-3">
                              <label htmlFor={`ship-qty-${index}`} className="mb-1 block text-xs font-medium">Quantity *</label>
                              <div className="flex items-center gap-1.5">
                                <Input
                                  id={`ship-qty-${index}`}
                                  type="number"
                                  min="1"
                                  max={option?.available}
                                  value={line.quantity}
                                  onFocus={(e) => e.target.select()}
                                  onChange={(event) => updateLine(index, { quantity: parseInt(event.target.value, 10) || 0 })}
                                  required
                                  disabled={!line.sku}
                                  className="h-9 text-xs"
                                />
                                {option && (
                                  <span className="shrink-0 text-xs font-medium text-muted-foreground whitespace-nowrap">
                                    / {option.available}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              <DialogFooter className="shrink-0 gap-2 border-t bg-muted/10 p-4 sm:space-x-0">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setShowCreateModal(false)}
                  disabled={creating}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  isPending={creating}
                  loadingText="Creating shipment…"
                  disabled={inventoryState.status !== "ready" || inventory.length === 0 || (requiresAccount && !accountListAvailable)}
                >
                  <Package className="mr-1.5 h-4 w-4" aria-hidden="true" />
                  Create shipment
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </div>

      <DocumentPreviewModal
        file={previewFile}
        isOpen={!!previewFile}
        onClose={() => setPreviewFile(null)}
      />
    </AppShell>
  );
}
