"use client";

import { useWorkflowAlerts, workflowFetch } from "@/lib/ui/use-workflow-alerts";

import * as React from "react";
import Link from "next/link";
import { AppShell } from "@/components/layout/AppShell";
import { getResourceLoadError, type ResourceLoadState } from "@/lib/ui/resource-state";
import { useStickyState } from "@/lib/ui/use-sticky-state";
import { TableSkeletonRows } from "@/components/ui/skeleton";
import { formatDisplayValue } from "@/lib/ui/display-labels";
import { useUserPermission, useUserAuthorization } from "@/components/layout/RoleContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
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
  ArrowLeft,
  AlertTriangle,
  Box,
  Printer,
  X,
  Gift,
  FileText,
  Tag,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { toast } from "sonner";
import {
  ShippingAddressFields,
  EMPTY_SHIPPING_ADDRESS,
  buildShippingAddressPayload,
  type ShippingAddressFormValues,
} from "@/components/shipping/ShippingAddressFields";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DocumentPreviewModal, type DocumentPreviewFile } from "@/components/ui/document-preview-modal";
import { printShippingParcelSlip } from "@/lib/ui/print-label";
import { FileUploadDropzone } from "@/components/ui/file-upload-dropzone";
import { PackingDocumentsButton } from "@/components/shipping/PackingDocumentsButton";
import { resolveLabelMimeType } from "@/lib/storage/mime";
import { validateCarrierTrackingNumber } from "@/lib/tracking/validation";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { getShippingPendingAction, SHIPPING_ACTION_LABELS } from "@/lib/workflow/actions";
import { PendingActionDot } from "@/components/ui/pending-action-dot";
import {
  ColumnVisibilityMenu,
  TablePagination,
  useTableColumns,
  type TableColumnDef,
} from "@/components/ui/table-controls";

const SHIPPING_PAGE_SIZE = 25;

const SHIPPING_COLUMNS: readonly TableColumnDef[] = [
  { id: "order", label: "eBay order / recipient", required: true },
  { id: "details", label: "Shipment details" },
  { id: "items", label: "Items" },
  { id: "status", label: "Status" },
  { id: "tracking", label: "Delivery company and tracking" },
  { id: "createdAt", label: "Date created" },
  { id: "action", label: "Action", required: true },
];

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
  const authorization = useUserAuthorization();
  const { counts: pendingCounts } = useWorkflowAlerts();
  const canCreateShipment = useUserPermission(PERMISSIONS.SHIPPING_CREATE_ORDER);
  const canPack = useUserPermission(PERMISSIONS.SHIPPING_PACK);
  const canViewAccounts = useUserPermission(PERMISSIONS.EBAY_ACCOUNT_VIEW);
  const canViewAllAccounts = useUserPermission(PERMISSIONS.RMA_VIEW_ALL_ACCOUNTS);
  const requiresAccount = canViewAccounts && !canViewAllAccounts;
  const [shipments, setShipments] = React.useState<any[]>([]);
  const [loadState, setLoadState] = React.useState<ResourceLoadState>({ status: "loading" });
  const loading = loadState.status === "loading";
  const loadError = getResourceLoadError(loadState);
  const [search, setSearch] = useStickyState("shipping.search", "");
  const [statusFilter, setStatusFilter] = useStickyState<string>("shipping.statusFilter.v2", "OPEN");
  const hasActiveFilters =
    Boolean(search.trim()) || !["OPEN", "ALL"].includes(statusFilter);
  const [showCreateModal, setShowCreateModal] = React.useState(false);

  // Form states for Create Shipment Modal
  const [customerName, setCustomerName] = React.useState("");
  const [customerPhone, setCustomerPhone] = React.useState("");
  const [externalOrderId, setExternalOrderId] = React.useState("");
  const [ebayAccountId, setEbayAccountId] = React.useState("");
  const [regularCarrier, setRegularCarrier] = React.useState("");
  const [regularTrackingNumber, setRegularTrackingNumber] = React.useState("");
  const [regularAddress, setRegularAddress] = React.useState<ShippingAddressFormValues>(EMPTY_SHIPPING_ADDRESS);
  const [accounts, setAccounts] = React.useState<EbayAccountOption[]>([]);
  const [accountListState, setAccountListState] = React.useState<ResourceLoadState>({ status: "loading" });
  const accountListAvailable = accountListState.status === "ready";
  const accountsUnavailable = accountListState.status === "unavailable" || accountListState.status === "restricted";
  const [lines, setLines] = React.useState<ShipmentLine[]>([emptyLine]);
  const [inventory, setInventory] = React.useState<InventoryOption[]>([]);
  const [inventoryState, setInventoryState] = React.useState<ResourceLoadState>({ status: "loading" });
  const inventoryError = getResourceLoadError(inventoryState);
  const [labelAttachment, setLabelAttachment] = React.useState<{
    fileName: string;
    fileKey: string;
    mimeType: string;
    fileSizeBytes: number;
    previewUrl?: string;
    viewUrl?: string;
  } | null>(null);
  const [uploadingLabel, setUploadingLabel] = React.useState(false);
  const [previewFile, setPreviewFile] = React.useState<DocumentPreviewFile | null>(null);
  const [creating, setCreating] = React.useState(false);
  const [createError, setCreateError] = React.useState<string | null>(null);
  const [createModalMode, setCreateModalMode] = React.useState<"select" | "regular" | "gift">("select");

  // Form states for Gift Shipment Modal
  const [giftCustomerName, setGiftCustomerName] = React.useState("");
  const [giftEbayOrderId, setGiftEbayOrderId] = React.useState("");
  const [giftEbayAccountId, setGiftEbayAccountId] = React.useState("");
  const [giftCustomerPhone, setGiftCustomerPhone] = React.useState("");
  const [giftAddress, setGiftAddress] = React.useState<ShippingAddressFormValues>(EMPTY_SHIPPING_ADDRESS);
  const [giftCarrier, setGiftCarrier] = React.useState<string>("");
  const [giftTrackingNumber, setGiftTrackingNumber] = React.useState("");
  const [giftNotes, setGiftNotes] = React.useState("");
  const [giftLabelAttachment, setGiftLabelAttachment] = React.useState<{
    fileName: string;
    fileKey: string;
    mimeType: string;
    fileSizeBytes: number;
    previewUrl?: string;
    viewUrl?: string;
  } | null>(null);
  const [uploadingGiftLabel, setUploadingGiftLabel] = React.useState(false);
  const [page, setPage] = React.useState(1);
  const [totalShipments, setTotalShipments] = React.useState(0);
  const requestId = React.useRef(0);
  const {
    columns: shippingColumns,
    isVisible,
    toggleColumn,
    resetColumns,
    visibleCount,
    hiddenCount,
    isCustomized,
  } = useTableColumns("shipping.columns.v1", SHIPPING_COLUMNS);

  const fetchShipments = React.useCallback(async () => {
    const currentRequestId = ++requestId.current;
    try {
      setLoadState({ status: "loading" });
      const params = new URLSearchParams();
      params.set("limit", String(SHIPPING_PAGE_SIZE));
      params.set("offset", String((page - 1) * SHIPPING_PAGE_SIZE));
      if (statusFilter !== "ALL") params.set("status", statusFilter);
      if (search.trim()) params.set("search", search.trim());

      const res = await workflowFetch(`/api/shipping?${params.toString()}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Couldn't load shipments. Try again.");
      if (currentRequestId !== requestId.current) return;
      const rows = Array.isArray(json.data) ? json.data : [];
      setShipments(rows);
      setTotalShipments(Number(json.total ?? rows.length));
      setLoadState({ status: "ready" });
    } catch (e) {
      if (currentRequestId !== requestId.current) return;
      console.error("Failed to load shipments:", e);
      setLoadState({
        status: "unavailable",
        message: e instanceof Error ? e.message : "Couldn't load shipments. Try again.",
      });
    }
  }, [statusFilter, search, page]);

  React.useEffect(() => {
    fetchShipments();
    return () => {
      requestId.current += 1;
    };
  }, [fetchShipments]);

  React.useEffect(() => {
    if (!canViewAccounts) {
      setAccountListState({ status: "restricted" });
      return;
    }
    let mounted = true;

    void workflowFetch("/api/accounts")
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
  }, [canViewAccounts]);

  const fetchInventory = React.useCallback(async () => {
    try {
      setInventoryState({ status: "loading" });
      const response = await workflowFetch("/api/inventory");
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

  const handleLabelUpload = async (file: File) => {
    if (!file) return;

    try {
      setUploadingLabel(true);
      setCreateError(null);

      const mimeType = resolveLabelMimeType(file.name, file.type);

      const presignRes = await workflowFetch("/api/storage/presign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fileName: file.name,
          mimeType,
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
      const { uploadUrl, fileKey, uploadHeaders } = presignData.data;

      const uploadRes = await workflowFetch(uploadUrl, {
        method: "PUT",
        headers: uploadHeaders || { "Content-Type": mimeType },
        body: file,
      });

      if (!uploadRes.ok) {
        throw new Error(`Couldn't upload the label file (storage returned ${uploadRes.status}). Try again.`);
      }

      const previewUrl = URL.createObjectURL(file);
      setLabelAttachment({
        fileName: file.name,
        fileKey,
        mimeType,
        fileSizeBytes: file.size,
        previewUrl,
        viewUrl: previewUrl,
      });
      toast.success("Shipping label attached.");
    } catch (err: any) {
      const msg = err.message || "Failed to upload label.";
      setCreateError(msg);
      toast.error(msg);
    } finally {
      setUploadingLabel(false);
    }
  };

  const handleCreateShipment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creating || inventoryState.status !== "ready") return;
    setCreateError(null);

    const hasLabel = Boolean(labelAttachment);
    const trimmedTracking = regularTrackingNumber.trim();

    if (hasLabel && !trimmedTracking) {
      const msg = "Enter a tracking number when attaching a shipping label.";
      setCreateError(msg);
      toast.error(msg);
      return;
    }

    if ((hasLabel || trimmedTracking) && !regularCarrier) {
      const msg = "Select a delivery company.";
      setCreateError(msg);
      toast.error(msg);
      return;
    }

    let validatedTracking: string | undefined;
    if (trimmedTracking) {
      try {
        validatedTracking = validateCarrierTrackingNumber(trimmedTracking, regularCarrier || undefined);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Enter a valid tracking number.";
        setCreateError(msg);
        toast.error(msg);
        return;
      }
    }

    // Validate line items
    if (lines.length === 0 || lines.some((l) => !l.sku || l.quantity < 1)) {
      const msg = "Select an item and enter a quantity for each line.";
      setCreateError(msg);
      toast.error(msg);
      return;
    }

    setCreating(true);

    try {
      const resolvedCustomerName = customerName.trim() || (externalOrderId.trim() ? `Order ${externalOrderId.trim()}` : "Shipment");
      const res = await workflowFetch("/api/shipping", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ebayAccountId: ebayAccountId || undefined,
          externalOrderId: externalOrderId.trim() || undefined,
          customerName: resolvedCustomerName,
          shippingAddress: buildShippingAddressPayload(regularAddress, {
            name: resolvedCustomerName,
            phone: customerPhone,
          }),
          carrier: regularCarrier || undefined,
          trackingNumber: validatedTracking,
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
      setCreateModalMode("select");
      setCustomerName("");
      setCustomerPhone("");
      setExternalOrderId("");
      setEbayAccountId("");
      setRegularCarrier("");
      setRegularTrackingNumber("");
      setRegularAddress(EMPTY_SHIPPING_ADDRESS);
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

  const handleGiftLabelUpload = async (file: File) => {
    if (!file) return;

    try {
      setUploadingGiftLabel(true);
      setCreateError(null);

      const mimeType = resolveLabelMimeType(file.name, file.type);

      const presignRes = await workflowFetch("/api/storage/presign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fileName: file.name,
          mimeType,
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
      const { uploadUrl, fileKey, uploadHeaders } = presignData.data;

      const uploadRes = await workflowFetch(uploadUrl, {
        method: "PUT",
        headers: uploadHeaders || { "Content-Type": mimeType },
        body: file,
      });

      if (!uploadRes.ok) {
        throw new Error(`Couldn't upload the label file (storage returned ${uploadRes.status}). Try again.`);
      }

      const previewUrl = URL.createObjectURL(file);
      setGiftLabelAttachment({
        fileName: file.name,
        fileKey,
        mimeType,
        fileSizeBytes: file.size,
        previewUrl,
        viewUrl: previewUrl,
      });
      toast.success("Shipping label attached.");
    } catch (err: any) {
      const msg = err.message || "Failed to upload label.";
      setCreateError(msg);
      toast.error(msg);
    } finally {
      setUploadingGiftLabel(false);
    }
  };

  const handleCreateGiftShipment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creating) return;
    setCreateError(null);

    if (!giftEbayAccountId) {
      const msg = "Select an eBay account.";
      setCreateError(msg);
      toast.error(msg);
      return;
    }

    if (!giftEbayOrderId.trim()) {
      const msg = "Enter an eBay order number.";
      setCreateError(msg);
      toast.error(msg);
      return;
    }

    if (!giftCarrier) {
      const msg = "Select a delivery company.";
      setCreateError(msg);
      toast.error(msg);
      return;
    }

    let validatedGiftTracking: string;
    try {
      validatedGiftTracking = validateCarrierTrackingNumber(giftTrackingNumber, giftCarrier);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Enter a valid tracking number.";
      setCreateError(msg);
      toast.error(msg);
      return;
    }

    if (!giftLabelAttachment) {
      const msg = "Attach the shipping label provided by the eBay team.";
      setCreateError(msg);
      toast.error(msg);
      return;
    }

    setCreating(true);

    try {
      const res = await workflowFetch("/api/shipping", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          purpose: "GIFT",
          ebayAccountId: giftEbayAccountId,
          externalOrderId: giftEbayOrderId.trim(),
          customerName: giftCustomerName.trim() || undefined,
          shippingAddress: buildShippingAddressPayload(giftAddress, {
            name: giftCustomerName,
            phone: giftCustomerPhone,
          }),
          carrier: giftCarrier,
          trackingNumber: validatedGiftTracking,
          labelAttachment: giftLabelAttachment || undefined,
          notes: giftNotes.trim() || undefined,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Couldn't create the gift shipment. Try again.");
      }

      toast.success("Gift shipment order created.");
      setShowCreateModal(false);
      setCreateModalMode("select");
      setGiftCustomerName("");
      setGiftEbayOrderId("");
      setGiftEbayAccountId("");
      setGiftCustomerPhone("");
      setGiftAddress(EMPTY_SHIPPING_ADDRESS);
      setGiftCarrier("");
      setGiftTrackingNumber("");
      setGiftNotes("");
      setGiftLabelAttachment(null);
      fetchShipments();
    } catch (err: any) {
      const msg = err.message || "Couldn't create the gift shipment. Try again.";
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
          <span className="inline-flex items-center text-xs font-medium text-muted-foreground whitespace-nowrap">
            Waiting
          </span>
        );
      case "PICKING":
        return <Badge variant="info">Gathering</Badge>;
      case "PARTIALLY_PICKED":
        return <Badge variant="info">Gathering</Badge>;
      case "AWAITING_LABEL":
        return <Badge variant="warning">Needs label</Badge>;
      case "PACKED":
        return <Badge variant="info">Packed</Badge>;
      case "DISPATCHED":
        return <Badge variant="secondary">Shipped</Badge>;
      case "DELIVERED":
        return <Badge variant="success">Delivered</Badge>;
      case "CANCELLED":
        return <Badge variant="destructive">Canceled</Badge>;
      default:
        return (
          <span className="inline-flex items-center text-xs font-medium text-foreground whitespace-nowrap">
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
          <div className="flex flex-wrap gap-2">
            {canPack && <PackingDocumentsButton status={statusFilter} search={search} />}
            {canCreateShipment && (
              <Button
                size="sm"
                onClick={() => {
                  setCreateModalMode("select");
                  setCreateError(null);
                  setShowCreateModal(true);
                }}
              >
                <Plus className="h-4 w-4 mr-1" aria-hidden="true" />
                New shipment
              </Button>
            )}
          </div>
        </div>

        {/* Filters & Search */}
        <Card>
          <CardContent className="p-4 flex flex-col md:flex-row items-center justify-between gap-4">
            <div className="relative w-full lg:w-80">
              <Search aria-hidden="true" className="absolute left-3 top-3 size-4 text-muted-foreground" />
              <Input
                aria-label="Search shipments"
                placeholder="Search by eBay order, shipment, customer, or tracking"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                className="pl-9"
              />
            </div>
            <div className="inline-flex w-full flex-wrap items-center gap-1 rounded-lg border bg-card p-1 lg:w-auto" aria-label="Filter shipments">
              {[
                { label: "Open", val: "OPEN" },
                { label: "Needs label", val: "AWAITING_LABEL" },
                { label: "Packed", val: "PACKED" },
                { label: "Shipped", val: "DISPATCHED" },
                { label: "Delivered", val: "DELIVERED" },
                { label: "Canceled", val: "CANCELLED" },
                { label: "All", val: "ALL" },
              ].map((tab) => (
                <Button
                  key={tab.val}
                  variant={statusFilter === tab.val ? "secondary" : "ghost"}
                  size="sm"
                  onClick={() => {
                    setStatusFilter(tab.val);
                    setPage(1);
                  }}
                  aria-pressed={statusFilter === tab.val}
                  className={statusFilter === tab.val ? "font-semibold" : "text-muted-foreground"}
                >
                  {tab.label}
                  <PendingActionDot count={tab.val === "ALL" ? pendingCounts["/shipping"] : tab.val === "OPEN"
                    ? (pendingCounts["/shipping"] ?? 0) - (pendingCounts["shipping:PACKED"] ?? 0) : pendingCounts[`shipping:${tab.val}`]} />
                </Button>
              ))}
            </div>
          </CardContent>
        </Card>

        {/* Shipments Table */}
        <Card>
          <CardHeader className="py-4">
            <CardTitle className="flex flex-wrap items-center justify-between gap-2">
              <span>Shipments ({totalShipments})</span>
              <ColumnVisibilityMenu
                columns={shippingColumns}
                isVisible={isVisible}
                onToggle={toggleColumn}
                onReset={resetColumns}
                hiddenCount={hiddenCount}
                isCustomized={isCustomized}
              />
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
                  {hasActiveFilters
                    ? "No shipments match these filters."
                    : statusFilter === "OPEN"
                    ? "No open shipments."
                    : "No shipments created yet."}
                </h2>
              </div>
              {hasActiveFilters ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setSearch("");
                    setStatusFilter("OPEN");
                    setPage(1);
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
          <>
          <Table caption="Shipments">
            <TableHeader>
              <TableRow>
                <TableHead>eBay order / recipient</TableHead>
                {isVisible("details") && <TableHead>Shipment details</TableHead>}
                {isVisible("items") && <TableHead>Items</TableHead>}
                {isVisible("status") && <TableHead>Status</TableHead>}
                {isVisible("tracking") && <TableHead>Delivery company and tracking</TableHead>}
                {isVisible("createdAt") && <TableHead>Date created</TableHead>}
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableSkeletonRows columns={visibleCount} label="Loading shipments" />
              ) : (
                shipments.map((shp) => {
                  const totalReq = shp.items?.reduce((acc: number, i: any) => acc + i.requestedQuantity, 0) || 0;
                  const totalPick = shp.items?.reduce((acc: number, i: any) => acc + i.pickedQuantity, 0) || 0;

                  return (
                    <TableRow key={shp.id}>
                      <TableCell className="font-medium">
                        <Link href={`/shipping/${shp.id}`} className="hover:underline flex items-center gap-1.5 font-semibold text-foreground hover:text-primary">
                          <PendingActionDot count={authorization && getShippingPendingAction(shp, authorization) ? 1 : 0} />
                          <Package className="h-4 w-4 text-primary shrink-0" aria-hidden="true" />
                          {shp.externalOrderId ? `Order #${shp.externalOrderId}` : shp.customerName || "Shipment"}
                        </Link>
                      </TableCell>
                      {isVisible("details") && (
                        <TableCell>
                          <div className="flex flex-col items-start gap-1">
                            {shp.customerName && shp.externalOrderId && (
                              <div className="font-medium text-sm text-foreground">
                                {shp.customerName}
                              </div>
                            )}
                            {shp.purpose === "GIFT" ? (
                              <Badge variant="secondary">
                                Gift
                              </Badge>
                            ) : shp.purpose === "SUPPLIER_RETURN" ? (
                              <Badge variant="outline">
                                Supplier return
                              </Badge>
                            ) : (
                              <span className="text-xs text-muted-foreground">Regular shipment</span>
                            )}
                          </div>
                        </TableCell>
                      )}
                      {isVisible("items") && (
                        <TableCell>
                          {shp.purpose === "GIFT" ? (
                            <div className="text-xs font-medium text-foreground">
                              Gift package
                            </div>
                          ) : (
                            <>
                              <div className="text-xs font-medium">
                                {shp.items?.length || 0} items • {totalPick}/{totalReq} gathered
                              </div>
                              <div className="text-xs text-muted-foreground truncate max-w-[200px]">
                                {shp.items?.map((i: any) => `${i.sku} (${i.pickedQuantity}/${i.requestedQuantity})`).join(", ")}
                              </div>
                            </>
                          )}
                        </TableCell>
                      )}
                      {isVisible("status") && (
                        <TableCell>{getStatusBadge(shp.status)}</TableCell>
                      )}
                      {isVisible("tracking") && (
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
                            <span className="text-xs text-muted-foreground">No delivery company</span>
                          )}
                          {shp.trackingRegistrationError && !["UNKNOWN", "DELIVERED"].includes(shp.trackingStatus || "") ? (
                            <div className="mt-1 text-xs font-medium text-destructive truncate max-w-[220px]" title={shp.trackingRegistrationError}>
                              {shp.trackingRegistrationError}
                            </div>
                          ) : shp.trackingStatus && shp.trackingStatus !== "UNKNOWN" ? (
                            <div className="mt-1 text-xs text-muted-foreground truncate max-w-[220px]" title={shp.trackingStatusDetail || undefined}>
                              17TRACK: <span className="font-medium text-foreground">{formatDisplayValue(shp.trackingStatus)}</span>
                            </div>
                          ) : null}
                          {shp.dimensions && shp.packageWeight && (
                            <div className="mt-1 text-xs text-muted-foreground tabular-nums">
                              {shp.dimensions.length}×{shp.dimensions.width}×{shp.dimensions.height} {shp.dimensions.unit || "in"} · {shp.packageWeight} {shp.packageWeightUnit || "lbs"}
                            </div>
                          )}
                        </TableCell>
                      )}
                      {isVisible("createdAt") && (
                        <TableCell className="text-xs tabular-nums text-muted-foreground">
                          {new Date(shp.createdAt).toLocaleDateString()}
                        </TableCell>
                      )}
                      <TableCell className="text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button
                                variant="outline"
                                size="icon"
                                className="size-8 text-muted-foreground hover:text-foreground"
                                title="Print options"
                                aria-label={`Print options for order ${shp.externalOrderId || "outbound"}`}
                                onClick={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                }}
                              >
                                <Printer className="size-3.5" aria-hidden="true" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="w-56" onClick={(e) => e.stopPropagation()}>
                              <DropdownMenuItem
                                onClick={() => {
                                  printShippingParcelSlip({
                                    orderId: shp.externalOrderId || "N/A",
                                    carrier: shp.carrier,
                                    trackingNumber: shp.trackingNumber,
                                    createdAt: shp.createdAt,
                                    weightGrams: shp.packageWeightGrams,
                                    items: shp.items?.map((it: any) => ({
                                      sku: it.sku,
                                      title: it.title,
                                      quantity: it.requestedQuantity,
                                    })),
                                  });
                                }}
                                className="gap-2 cursor-pointer"
                              >
                                <FileText className="size-4 text-muted-foreground" />
                                <span>Parcel slip (Receipt)</span>
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                disabled={!shp.shippingLabelAttachment?.viewUrl && !shp.shippingLabelAttachmentId}
                                onClick={() => {
                                  const url =
                                    shp.shippingLabelAttachment?.viewUrl ||
                                    (shp.shippingLabelAttachmentId
                                      ? `/api/storage/attachment/${shp.shippingLabelAttachmentId}`
                                      : "");
                                  if (!url) return;
                                  setPreviewFile({
                                    url,
                                    fileName: shp.shippingLabelAttachment?.fileName || "Shipping-Label.pdf",
                                    mimeType: shp.shippingLabelAttachment?.mimeType || "application/pdf",
                                    fileSizeBytes: shp.shippingLabelAttachment?.fileSizeBytes,
                                    category: "CARRIER_LABEL",
                                    title: `Shipping label · Order #${shp.externalOrderId || "outbound"}`,
                                  });
                                }}
                                className="gap-2 cursor-pointer"
                              >
                                <Tag className="size-4 text-muted-foreground" />
                                <div className="flex flex-col text-left">
                                  <span>Shipping label (Provided)</span>
                                  {!shp.shippingLabelAttachment?.viewUrl && !shp.shippingLabelAttachmentId && (
                                    <span className="text-[10px] text-muted-foreground">No label attached</span>
                                  )}
                                </div>
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>

                          <Button asChild size="sm" variant={["DISPATCHED", "DELIVERED"].includes(shp.status) ? "outline" : "default"}>
                            <Link href={`/shipping/${shp.id}`}>
                              {authorization && getShippingPendingAction(shp, authorization)
                                ? SHIPPING_ACTION_LABELS[getShippingPendingAction(shp, authorization)!] : "View shipment"}
                            </Link>
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
          <TablePagination
            page={page}
            totalPages={Math.max(1, Math.ceil(totalShipments / SHIPPING_PAGE_SIZE))}
            total={totalShipments}
            pageSize={SHIPPING_PAGE_SIZE}
            noun="shipments"
            onPageChange={setPage}
            loading={loading || Boolean(loadError)}
          />
          </>
          )}
        </Card>

        {/* Modal: Create Shipment Order */}
        <Dialog
          open={showCreateModal}
          onOpenChange={(open) => {
            if (!creating) {
              setShowCreateModal(open);
              if (!open) {
                setCreateModalMode("select");
                setCreateError(null);
              }
            }
          }}
        >
          <DialogContent className="flex max-h-[calc(100dvh-1.5rem)] w-[calc(100vw-1rem)] flex-col gap-0 overflow-hidden p-0 sm:w-[96vw] sm:max-w-4xl lg:max-w-5xl sm:p-0">
            {createModalMode === "select" ? (
              <>
                <DialogHeader className="shrink-0 border-b border-border px-6 py-4 pr-14">
                  <DialogTitle className="flex items-center gap-2">
                    <Package className="h-5 w-5 text-primary" aria-hidden="true" />
                    New shipment
                  </DialogTitle>
                </DialogHeader>
                <div className="p-6">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <button
                      type="button"
                      onClick={() => {
                        setCreateError(null);
                        setCreateModalMode("regular");
                      }}
                      className="group flex items-center gap-4 rounded-xl border border-border bg-card p-5 text-left transition-all hover:border-primary/50 hover:bg-accent/40 hover:shadow-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    >
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
                        <Package className="h-6 w-6" aria-hidden="true" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-base font-semibold text-foreground">Regular shipment</div>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setCreateError(null);
                        setCreateModalMode("gift");
                      }}
                      className="group flex items-center gap-4 rounded-xl border border-border bg-card p-5 text-left transition-all hover:border-primary/50 hover:bg-primary/5 hover:shadow-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    >
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
                        <Gift className="h-6 w-6" aria-hidden="true" />
                      </div>
                      <div className="min-w-0 flex-1 flex items-center gap-2">
                        <span className="text-base font-semibold text-foreground">Gift shipment</span>
                        <Badge variant="secondary" className="text-[10px]">
                          Gift
                        </Badge>
                      </div>
                    </button>
                  </div>
                </div>
                <DialogFooter className="shrink-0 gap-2 border-t bg-muted/10 p-4">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setShowCreateModal(false)}
                  >
                    Cancel
                  </Button>
                </DialogFooter>
              </>
            ) : createModalMode === "gift" ? (
              <form onSubmit={handleCreateGiftShipment} className="flex min-h-0 flex-1 flex-col">
                <DialogHeader className="shrink-0 border-b border-border px-6 py-3.5 pr-14 flex flex-row items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-8 px-2 text-xs"
                      onClick={() => setCreateModalMode("select")}
                      disabled={creating}
                    >
                      <ArrowLeft className="h-3.5 w-3.5 mr-1" aria-hidden="true" />
                      Shipment types
                    </Button>
                    <DialogTitle className="flex items-center gap-2 text-base font-semibold">
                      <Gift className="h-4 w-4 text-primary" aria-hidden="true" />
                      Gift shipment
                    </DialogTitle>
                  </div>
                </DialogHeader>

                <div className="min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain px-6 py-5">
                  {createError && (
                    <div role="alert" className="flex items-center gap-2 rounded-md bg-destructive/10 p-3 text-sm text-destructive">
                      <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>{createError}</span>
                    </div>
                  )}

                  {/* 2-Column Responsive Layout */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    {/* Column 1: eBay Order & Customer */}
                    <div className="space-y-4">
                      <div className="border-b border-border pb-1.5">
                        <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                          Order and customer
                        </span>
                      </div>

                      {accountListAvailable && (
                        <div>
                          <label htmlFor="giftEbayAccount" className="mb-1 block text-sm font-medium">
                            eBay account *
                          </label>
                          <SearchableSelect
                            id="giftEbayAccount"
                            name="giftEbayAccount"
                            aria-label="eBay account"
                            value={giftEbayAccountId}
                            onChange={(val) => setGiftEbayAccountId(val)}
                            placeholder="Select eBay account"
                            options={[
                              { value: "", label: "Select an eBay account" },
                              ...accounts.map((account) => ({
                                value: account.id,
                                label: account.accountName,
                                subLabel: account.accountCode,
                              })),
                            ]}
                            required
                          />
                          {accounts.length === 0 && (
                            <p className="mt-1 text-xs text-muted-foreground">No active eBay accounts are available.</p>
                          )}
                        </div>
                      )}
                      {accountsUnavailable && (
                        <p role="alert" className="text-sm text-destructive">
                          Couldn&apos;t load eBay accounts. Reload the page before creating this gift shipment.
                        </p>
                      )}

                      <div>
                        <label htmlFor="giftEbayOrderId" className="mb-1 block text-sm font-medium">
                          eBay order number *
                        </label>
                        <Input
                          id="giftEbayOrderId"
                          placeholder="eBay order number"
                          value={giftEbayOrderId}
                          onChange={(e) => setGiftEbayOrderId(e.target.value)}
                          required
                        />
                      </div>

                      <div>
                        <label htmlFor="giftCustomerName" className="mb-1 block text-sm font-medium">
                          Customer name (optional)
                        </label>
                        <Input
                          id="giftCustomerName"
                          placeholder="Recipient full name (optional)"
                          value={giftCustomerName}
                          onChange={(e) => setGiftCustomerName(e.target.value)}
                        />
                      </div>

                      <div>
                        <label htmlFor="giftCustomerPhone" className="mb-1 block text-sm font-medium">
                          Customer phone number (optional)
                        </label>
                        <Input
                          id="giftCustomerPhone"
                          placeholder="Phone number"
                          value={giftCustomerPhone}
                          onChange={(e) => setGiftCustomerPhone(e.target.value)}
                        />
                      </div>
                    </div>

                    {/* Column 2: Customer Address */}
                    <div className="space-y-4">
                      <div className="border-b border-border pb-1.5">
                        <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                          Customer address (optional)
                        </span>
                      </div>

                      <ShippingAddressFields
                        idPrefix="gift"
                        value={giftAddress}
                        onChange={setGiftAddress}
                      />
                    </div>
                  </div>

                  {/* Section 2: Delivery Details & Shipping Label */}
                  <div className="space-y-4 rounded-xl border border-border bg-muted/20 p-4">
                    <div className="border-b border-border/60 pb-1.5">
                      <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                        Shipping label and tracking details
                      </span>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="space-y-3">
                        <div>
                          <label htmlFor="giftCarrier" className="mb-1 block text-sm font-medium">
                            Delivery company *
                          </label>
                          <Select value={giftCarrier} onValueChange={(val) => setGiftCarrier(val)} required>
                            <SelectTrigger id="giftCarrier">
                              <SelectValue placeholder="Choose delivery company" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="USPS">USPS</SelectItem>
                              <SelectItem value="UPS">UPS</SelectItem>
                              <SelectItem value="FEDEX">FedEx</SelectItem>
                              <SelectItem value="DHL">DHL</SelectItem>
                              <SelectItem value="OTHER">Other</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>

                        <div>
                          <label htmlFor="giftTrackingNumber" className="mb-1 block text-sm font-medium">
                            Tracking number *
                          </label>
                          <Input
                            id="giftTrackingNumber"
                            placeholder="Enter tracking number from eBay label"
                            value={giftTrackingNumber}
                            onChange={(e) => setGiftTrackingNumber(e.target.value)}
                            required
                            className="font-mono"
                          />
                        </div>

                        <div>
                          <label htmlFor="giftNotes" className="mb-1 block text-sm font-medium">
                            Shipping notes (optional)
                          </label>
                          <Input
                            id="giftNotes"
                            placeholder="Shipping notes"
                            value={giftNotes}
                            onChange={(e) => setGiftNotes(e.target.value)}
                          />
                        </div>
                      </div>

                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="text-sm font-medium">
                            Shipping label *
                          </label>
                          <span className="text-[11px] font-semibold text-primary">
                            Provided by eBay team (Mandatory)
                          </span>
                        </div>
                        <FileUploadDropzone
                          title="Attach shipping label *"
                          hint="Provided by eBay team (Mandatory) · PDF, PNG, JPEG, or WebP up to 10 MB"
                          uploading={uploadingGiftLabel}
                          uploadingText="Uploading label…"
                          file={
                            giftLabelAttachment
                              ? {
                                  url: giftLabelAttachment.previewUrl || "",
                                  fileName: giftLabelAttachment.fileName,
                                  mimeType: giftLabelAttachment.mimeType,
                                  fileSizeBytes: giftLabelAttachment.fileSizeBytes,
                                  category: "CARRIER_LABEL",
                                }
                              : null
                          }
                          onFileSelect={handleGiftLabelUpload}
                          onPreview={() => {
                            if (giftLabelAttachment) {
                              setPreviewFile({
                                url: giftLabelAttachment.previewUrl || "",
                                fileName: giftLabelAttachment.fileName,
                                mimeType: giftLabelAttachment.mimeType,
                                fileSizeBytes: giftLabelAttachment.fileSizeBytes,
                                category: "CARRIER_LABEL",
                              });
                            }
                          }}
                          onRemove={() => setGiftLabelAttachment(null)}
                        />
                      </div>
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
                    loadingText="Creating gift shipment…"
                    disabled={!giftEbayAccountId || !giftEbayOrderId.trim() || !giftCarrier || !giftTrackingNumber.trim() || !giftLabelAttachment || uploadingGiftLabel}
                  >
                    <Gift className="mr-1.5 h-4 w-4" aria-hidden="true" />
                    Create shipment
                  </Button>
                </DialogFooter>
              </form>
            ) : (
              <form onSubmit={handleCreateShipment} className="flex min-h-0 flex-1 flex-col">
                <DialogHeader className="shrink-0 border-b border-border px-6 py-3.5 pr-14 flex flex-row items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-8 px-2 text-xs"
                      onClick={() => setCreateModalMode("select")}
                      disabled={creating}
                    >
                      <ArrowLeft className="h-3.5 w-3.5 mr-1" aria-hidden="true" />
                      Shipment types
                    </Button>
                    <DialogTitle className="flex items-center gap-2 text-base font-semibold">
                      <Package className="h-4 w-4 text-primary" aria-hidden="true" />
                      Regular shipment
                    </DialogTitle>
                  </div>
                </DialogHeader>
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
                          placeholder="eBay order number"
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
                          placeholder="Order number or buyer name"
                          value={customerName}
                          onChange={(e) => setCustomerName(e.target.value)}
                        />
                      </div>

                      <div>
                        <label htmlFor="regularCustomerPhone" className="mb-1 block text-sm font-medium">
                          Customer phone number (optional)
                        </label>
                        <Input
                          id="regularCustomerPhone"
                          placeholder="Phone number"
                          value={customerPhone}
                          onChange={(e) => setCustomerPhone(e.target.value)}
                        />
                      </div>
                    </div>

                    {/* Column 2: Customer Address */}
                    <div className="space-y-4">
                      <div className="border-b border-border pb-1.5">
                        <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                          Customer address (optional)
                        </span>
                      </div>

                      <ShippingAddressFields
                        idPrefix="regular"
                        value={regularAddress}
                        onChange={setRegularAddress}
                      />
                    </div>
                  </div>

                  {/* Tracking & Shipping Label Section */}
                  <div className="space-y-4 rounded-xl border border-border bg-muted/20 p-4">
                    <div className="border-b border-border/60 pb-1.5">
                      <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                        Tracking details &amp; shipping label
                      </span>
                    </div>

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div>
                        <label htmlFor="regularCarrier" className="mb-1 block text-sm font-medium">
                          {labelAttachment || regularTrackingNumber.trim() ? (
                            "Delivery company *"
                          ) : (
                            <>
                              Delivery company <span className="font-normal text-muted-foreground">(optional)</span>
                            </>
                          )}
                        </label>
                        <Select
                          value={regularCarrier}
                          onValueChange={(val) => setRegularCarrier(val)}
                          required={Boolean(labelAttachment || regularTrackingNumber.trim())}
                        >
                          <SelectTrigger id="regularCarrier">
                            <SelectValue placeholder="Choose delivery company" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="USPS">USPS</SelectItem>
                            <SelectItem value="UPS">UPS</SelectItem>
                            <SelectItem value="FEDEX">FedEx</SelectItem>
                            <SelectItem value="DHL">DHL</SelectItem>
                            <SelectItem value="OTHER">Other</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>

                      <div>
                        <label htmlFor="regularTrackingNumber" className="mb-1 block text-sm font-medium">
                          {labelAttachment ? (
                            "Tracking number *"
                          ) : (
                            <>
                              Tracking number <span className="font-normal text-muted-foreground">(optional)</span>
                            </>
                          )}
                        </label>
                        <Input
                          id="regularTrackingNumber"
                          placeholder={labelAttachment ? "Enter tracking number" : "Optional tracking number"}
                          value={regularTrackingNumber}
                          onChange={(e) => setRegularTrackingNumber(e.target.value)}
                          required={Boolean(labelAttachment)}
                          className="font-mono"
                        />
                      </div>
                    </div>

                    <FileUploadDropzone
                      title="Attach shipping label (optional)"
                      hint="Drag and drop or browse · PDF, PNG, JPEG, or WebP up to 10 MB"
                      uploading={uploadingLabel}
                      uploadingText="Uploading label…"
                      file={
                        labelAttachment
                          ? {
                              url: labelAttachment.previewUrl || labelAttachment.viewUrl || "",
                              fileName: labelAttachment.fileName,
                              mimeType: labelAttachment.mimeType,
                              fileSizeBytes: labelAttachment.fileSizeBytes,
                              category: "CARRIER_LABEL",
                            }
                          : null
                      }
                      onFileSelect={handleLabelUpload}
                      onPreview={() => {
                        if (labelAttachment) {
                          setPreviewFile({
                            url: labelAttachment.previewUrl || labelAttachment.viewUrl || "",
                            fileName: labelAttachment.fileName,
                            mimeType: labelAttachment.mimeType,
                            fileSizeBytes: labelAttachment.fileSizeBytes,
                            category: "CARRIER_LABEL",
                          });
                        }
                      }}
                      onRemove={() => setLabelAttachment(null)}
                    />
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
            )}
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
