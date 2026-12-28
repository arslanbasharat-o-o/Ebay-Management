"use client";

import { workflowFetch } from "@/lib/ui/use-workflow-alerts";
import type { ItemIdMarkingSummary } from "@/lib/rma/decision-summary";

import * as React from "react";
import { canDeleteUnreceivedReturn } from "@/lib/rma/states";
import Link from "next/link";
import { AppShell } from "@/components/layout/AppShell";
import { useHasFullAccessRole, useUserPermission } from "@/components/layout/RoleContext";
import { RmaStatusBadge } from "@/components/rma/RmaStatusBadge";
import { ReturnLabelSearchDialog } from "@/components/rma/ReturnLabelSearchDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { SearchableSelect } from "@/components/ui/searchable-select";
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
  TableStateRow,
} from "@/components/ui/table";
import { Plus, Search, AlertTriangle, PackageCheck, Building2, Trash2, Printer, FileText, Tag, X, Check, Upload } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { DocumentPreviewModal, type DocumentPreviewFile } from "@/components/ui/document-preview-modal";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { formatTimestamp } from "@/lib/utils";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { getResourceLoadError, type ResourceLoadState } from "@/lib/ui/resource-state";
import { useStickyState } from "@/lib/ui/use-sticky-state";
import { TableSkeletonRows } from "@/components/ui/skeleton";
import { printReturnParcelSlip } from "@/lib/ui/print-label";
import {
  ColumnVisibilityMenu,
  TablePagination,
  useTableColumns,
  type TableColumnDef,
} from "@/components/ui/table-controls";

const RMA_COLUMNS: readonly TableColumnDef[] = [
  { id: "order", label: "eBay order", required: true },
  { id: "account", label: "eBay account" },
  { id: "destination", label: "Destination" },
  { id: "returnId", label: "eBay return ID", defaultVisible: false },
  { id: "buyer", label: "Buyer" },
  { id: "status", label: "Status" },
  { id: "decision", label: "Decision" },
  { id: "items", label: "Items" },
  { id: "tracking", label: "Tracking" },
  { id: "createdAt", label: "Date created", defaultVisible: false },
  { id: "actions", label: "Actions", required: true },
];

const DESTINATION_VALUES = new Set(["ALL", "WAREHOUSE", "SUPPLIER", "DISPOSED"]);
const DECISION_VALUES = new Set([
  "ALL",
  "RELIST",
  "RETURN_TO_VENDOR",
  "SCRAP",
  "UNDECIDED",
]);
const TRACKING_STATUS_OPTIONS = [
  { value: "ALL", label: "All tracking" },
  { value: "LABEL_CREATED", label: "Label created" },
  { value: "ACCEPTED", label: "Carrier received" },
  { value: "IN_TRANSIT", label: "In transit" },
  { value: "OUT_FOR_DELIVERY", label: "Out for delivery" },
  { value: "DELIVERED", label: "Delivered" },
  { value: "EXCEPTION", label: "Exception" },
  { value: "NONE", label: "No tracking scans" },
] as const;
const TRACKING_VALUES = new Set<string>(TRACKING_STATUS_OPTIONS.map((opt) => opt.value));
const STATUS_FILTER_OPTIONS = [
  { value: "ALL", label: "All statuses" },
  { value: "ACCEPTED", label: "Accepted" },
  { value: "IN_TRANSIT", label: "On the way" },
  { value: "DELIVERED_AWAITING_PHYSICAL_RECEIPT", label: "Ready to check in" },
  { value: "RECEIVED", label: "Checked in" },
  { value: "INSPECTION_IN_PROGRESS", label: "Being checked" },
  { value: "REQUIRE_NEW_CHECKIN_IMAGES", label: "Require New Check-in Images" },
  { value: "AWAITING_DISPOSITION_APPROVAL", label: "Decision needed" },
  { value: "AWAITING_SUPPLIER_APPROVAL", label: "Waiting for admin approval" },
  { value: "COMPLETED", label: "Completed" },
  { value: "CANCELLED", label: "Canceled" },
] as const;
const STATUS_VALUES = new Set<string>(STATUS_FILTER_OPTIONS.map((opt) => opt.value));
const DECISION_FILTER_OPTIONS = [
  { value: "ALL", label: "All decisions" },
  { value: "RELIST", label: "Relist on eBay" },
  { value: "RETURN_TO_VENDOR", label: "Return to supplier" },
  { value: "SCRAP", label: "Scrap" },
  { value: "UNDECIDED", label: "No decision yet" },
] as const;

function formatItemCount(count: number | undefined, noun = "item") {
  const quantity = count || 1;
  return `${quantity} ${noun}${quantity === 1 ? "" : "s"}`;
}

function renderItemIdMarkingTag(marking?: ItemIdMarkingSummary) {
  if (!marking) return null;
  if (marking.status === "MARKED") {
    return (
      <span
        title="Item ID marked"
        className="inline-flex shrink-0 items-center gap-0.5 rounded bg-success/10 px-1.5 py-0.5 text-[11px] font-medium text-success"
      >
        <Check className="size-3 shrink-0" aria-hidden="true" />
        Marked
      </span>
    );
  }

  const label =
    marking.markedCount > 0
      ? `${marking.markedCount}/${marking.totalCount} marked`
      : marking.totalCount > 1
        ? `0/${marking.totalCount} marked`
        : "Needs ID marking";

  return (
    <span
      title="Item ID needs marking"
      className="inline-flex shrink-0 items-center rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground tabular-nums"
    >
      {label}
    </span>
  );
}

export default function RmaListPage() {
  const isAdmin = useHasFullAccessRole();
  const canCreateRma = useUserPermission(PERMISSIONS.RMA_CREATE);
  const canViewAccounts = useUserPermission(PERMISSIONS.EBAY_ACCOUNT_VIEW);
  const [rmas, setRmas] = React.useState<any[]>([]);
  const [accounts, setAccounts] = React.useState<{ id: string; accountName: string; accountCode: string }[]>([]);
  const [accountsLoaded, setAccountsLoaded] = React.useState(false);
  const [loadState, setLoadState] = React.useState<ResourceLoadState>({ status: "loading" });
  const loading = loadState.status === "loading";
  const loadError = getResourceLoadError(loadState);
  const [search, setSearch] = useStickyState("rma.search", "");
  const [statusFilter, setStatusFilter] = useStickyState("rma.statusFilter", "ALL");
  const [accountFilter, setAccountFilter] = useStickyState("rma.accountFilter", "ALL");
  const [destinationFilter, setDestinationFilter] = useStickyState("rma.destinationFilter", "ALL");
  const [trackingFilter, setTrackingFilter] = useStickyState("rma.trackingFilter", "ALL");
  const [decisionFilter, setDecisionFilter] = useStickyState("rma.decisionFilter", "ALL");
  const [page, setPage] = React.useState(1);
  const [pagination, setPagination] = React.useState({ page: 1, limit: 25, total: 0, totalPages: 1 });
  const [showTypeModal, setShowTypeModal] = React.useState(false);
  const [labelDialogOpen, setLabelDialogOpen] = React.useState(false);
  const [labelIdentifiers, setLabelIdentifiers] = React.useState<string[]>([]);
  const [previewFile, setPreviewFile] = React.useState<DocumentPreviewFile | null>(null);
  const [deleteRma, setDeleteRma] = React.useState<any | null>(null);
  const [deletingRma, setDeletingRma] = React.useState(false);
  const [deleteError, setDeleteError] = React.useState<string | null>(null);
  const requestId = React.useRef(0);
  const {
    columns: rmaColumns,
    isVisible,
    toggleColumn,
    resetColumns,
    visibleCount,
    hiddenCount,
    isCustomized,
  } = useTableColumns("rma.columns.v1", RMA_COLUMNS);

  const effectiveStatus = STATUS_VALUES.has(statusFilter) ? statusFilter : "ALL";
  const effectiveDestination = DESTINATION_VALUES.has(destinationFilter) ? destinationFilter : "ALL";
  const effectiveTracking = TRACKING_VALUES.has(trackingFilter) ? trackingFilter : "ALL";
  const effectiveDecision = DECISION_VALUES.has(decisionFilter) ? decisionFilter : "ALL";
  const effectiveAccount =
    !canViewAccounts || (accountsLoaded && accountFilter !== "ALL" && !accounts.some((acc) => acc.id === accountFilter))
      ? "ALL"
      : accountFilter;

  React.useEffect(() => {
    if (statusFilter !== effectiveStatus) setStatusFilter(effectiveStatus);
    if (destinationFilter !== effectiveDestination) setDestinationFilter(effectiveDestination);
    if (trackingFilter !== effectiveTracking) setTrackingFilter(effectiveTracking);
    if (decisionFilter !== effectiveDecision) setDecisionFilter(effectiveDecision);
    if (accountsLoaded && accountFilter !== effectiveAccount) setAccountFilter("ALL");
  }, [
    statusFilter,
    effectiveStatus,
    destinationFilter,
    effectiveDestination,
    trackingFilter,
    effectiveTracking,
    decisionFilter,
    effectiveDecision,
    accountsLoaded,
    accountFilter,
    effectiveAccount,
    setStatusFilter,
    setDestinationFilter,
    setTrackingFilter,
    setDecisionFilter,
    setAccountFilter,
  ]);

  const hasActiveFilters =
    labelIdentifiers.length > 0 ||
    Boolean(search.trim()) ||
    effectiveStatus !== "ALL" ||
    effectiveAccount !== "ALL" ||
    effectiveDestination !== "ALL" ||
    effectiveTracking !== "ALL" ||
    effectiveDecision !== "ALL";

  const clearAllFilters = () => {
    setLabelIdentifiers([]);
    setSearch("");
    setStatusFilter("ALL");
    setAccountFilter("ALL");
    setDestinationFilter("ALL");
    setTrackingFilter("ALL");
    setDecisionFilter("ALL");
    setPage(1);
  };

  const handleDeleteRma = async () => {
    if (!deleteRma?.id) return;
    try {
      setDeletingRma(true);
      setDeleteError(null);
      const res = await workflowFetch(`/api/rma/${deleteRma.id}`, { method: "DELETE" });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || "Failed to delete return.");
      setDeleteRma(null);
      await fetchRmas();
    } catch (err: unknown) {
      setDeleteError(err instanceof Error ? err.message : "Failed to delete return.");
    } finally {
      setDeletingRma(false);
    }
  };

  React.useEffect(() => {
    if (!canViewAccounts) {
      setAccounts([]);
      setAccountsLoaded(true);
      return;
    }
    workflowFetch("/api/accounts")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const active = (data?.accounts || []).filter((a: any) => a.isActive);
        setAccounts(active);
      })
      .catch(() => {})
      .finally(() => setAccountsLoaded(true));
  }, [canViewAccounts]);

  const fetchRmas = React.useCallback(async () => {
    const currentRequestId = ++requestId.current;
    try {
      setLoadState({ status: "loading" });
      const params = new URLSearchParams();
      params.set("page", String(page));
      params.set("limit", "25");
      if (search.trim()) params.set("q", search.trim());
      if (labelIdentifiers.length) params.set("labelIds", labelIdentifiers.join(","));
      if (effectiveStatus !== "ALL") params.set("status", effectiveStatus);
      if (effectiveAccount !== "ALL") params.set("accountId", effectiveAccount);
      if (effectiveDestination !== "ALL") params.set("destination", effectiveDestination);
      if (effectiveTracking !== "ALL") params.set("trackingStatus", effectiveTracking);
      if (effectiveDecision !== "ALL") params.set("decision", effectiveDecision);

      const res = await workflowFetch(`/api/rma?${params.toString()}`);
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || "Couldn't load the returns. Try again.");
      if (currentRequestId !== requestId.current) return;
      setRmas(Array.isArray(json?.data) ? json.data : []);
      if (json?.pagination) {
        setPagination({
          page: Number(json.pagination.page || page),
          limit: Number(json.pagination.limit || 25),
          total: Number(json.pagination.total || 0),
          totalPages: Math.max(1, Number(json.pagination.totalPages || 1)),
        });
      }
      setLoadState({ status: "ready" });
    } catch (e) {
      if (currentRequestId !== requestId.current) return;
      console.error("Failed to load RMAs:", e);
      setLoadState({
        status: "unavailable",
        message: e instanceof Error ? e.message : "Couldn't load the returns. Try again.",
      });
    }
  }, [page, search, labelIdentifiers, effectiveStatus, effectiveAccount, effectiveDestination, effectiveTracking, effectiveDecision]);

  React.useEffect(() => {
    const timer = setTimeout(fetchRmas, 250);
    return () => {
      clearTimeout(timer);
      requestId.current += 1;
    };
  }, [fetchRmas]);

  return (
    <AppShell>
      <div className="mx-auto flex w-full max-w-[1680px] flex-col gap-6">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <h1 className="type-page-title">Returns</h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" onClick={() => setLabelDialogOpen(true)}>
              <Upload aria-hidden="true" />
              Upload label
            </Button>
            {canCreateRma && (
              <Button onClick={() => setShowTypeModal(true)}>
                <Plus aria-hidden="true" />
                New return
              </Button>
            )}
          </div>
        </div>

        {/* Filters and Search Bar */}
        <Card>
          <CardContent className="p-4 flex flex-col gap-3">
            {labelIdentifiers.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border px-3 py-2">
                <Tag className="size-4 text-muted-foreground" aria-hidden="true" />
                <span className="text-sm font-medium">Label search</span>
                <span className="min-w-0 break-all font-mono text-xs text-muted-foreground">{labelIdentifiers.join(" · ")}</span>
                <Button type="button" size="sm" variant="ghost" onClick={() => setLabelDialogOpen(true)}>Edit</Button>
                <Button type="button" size="icon" variant="ghost" aria-label="Clear label search" onClick={() => { setLabelIdentifiers([]); setPage(1); }}>
                  <X aria-hidden="true" />
                </Button>
              </div>
            )}
            <div className="flex flex-col lg:flex-row gap-3 lg:items-center lg:justify-between">
              <div className="relative w-full lg:max-w-sm">
                <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" aria-hidden="true" />
                <Input
                  aria-label="Search returns"
                  placeholder="Search order, return ID, item ID, buyer, or tracking"
                  className="pl-9"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    if (labelIdentifiers.length) setLabelIdentifiers([]);
                    setPage(1);
                  }}
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:flex lg:flex-wrap gap-2.5 w-full lg:w-auto lg:justify-end">
                {canViewAccounts && accounts.length > 0 && (
                  <div className="w-full lg:w-48">
                    <SearchableSelect
                      aria-label="Filter returns by eBay account"
                      value={effectiveAccount}
                      onChange={(val) => {
                        setAccountFilter(val);
                        setPage(1);
                      }}
                      placeholder="Filter by account"
                      searchPlaceholder="Search accounts..."
                      options={[
                        { value: "ALL", label: "All eBay accounts" },
                        ...accounts.map((acc) => ({
                          value: acc.id,
                          label: acc.accountName,
                          subLabel: acc.accountCode,
                        })),
                      ]}
                    />
                  </div>
                )}
                <div className="w-full lg:w-44">
                  <SearchableSelect
                    aria-label="Filter returns by destination"
                    value={effectiveDestination}
                    onChange={(val) => {
                      setDestinationFilter(val);
                      setPage(1);
                    }}
                    placeholder="Filter by destination"
                    searchPlaceholder="Search destination..."
                    options={[
                      { value: "ALL", label: "All destinations" },
                      { value: "WAREHOUSE", label: "Warehouse" },
                      { value: "SUPPLIER", label: "Supplier" },
                      { value: "DISPOSED", label: "Disposed" },
                    ]}
                  />
                </div>
                <div className="w-full lg:w-52">
                  <SearchableSelect
                    aria-label="Filter returns by status"
                    value={effectiveStatus}
                    onChange={(val) => {
                      setStatusFilter(val);
                      setPage(1);
                    }}
                    placeholder="Filter by status"
                    searchPlaceholder="Search status..."
                    options={[...STATUS_FILTER_OPTIONS]}
                  />
                </div>
                <div className="w-full lg:w-44">
                  <SearchableSelect
                    aria-label="Filter returns by tracking"
                    value={effectiveTracking}
                    onChange={(val) => {
                      setTrackingFilter(val);
                      setPage(1);
                    }}
                    placeholder="Filter by tracking"
                    searchPlaceholder="Search tracking..."
                    options={[...TRACKING_STATUS_OPTIONS]}
                  />
                </div>
                <div className="w-full lg:w-48">
                  <SearchableSelect
                    aria-label="Filter returns by decision"
                    value={effectiveDecision}
                    onChange={(val) => {
                      setDecisionFilter(val);
                      setPage(1);
                    }}
                    placeholder="Filter by decision"
                    searchPlaceholder="Search decisions..."
                    options={[...DECISION_FILTER_OPTIONS]}
                  />
                </div>
                {hasActiveFilters && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={clearAllFilters}
                    className="h-9 gap-1.5 text-muted-foreground hover:text-foreground justify-center"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                    Clear filters
                  </Button>
                )}
                <ColumnVisibilityMenu
                  columns={rmaColumns}
                  isVisible={isVisible}
                  onToggle={toggleColumn}
                  onReset={resetColumns}
                  hiddenCount={hiddenCount}
                  isCustomized={isCustomized}
                  className="h-9 justify-center"
                />
              </div>
            </div>
          </CardContent>
        </Card>

        {/* RMA Data Table */}
        <Card>
          <Table caption="Returns">
            <TableHeader>
              <TableRow>
                <TableHead>eBay order</TableHead>
                {isVisible("account") && <TableHead>eBay account</TableHead>}
                {isVisible("destination") && <TableHead>Destination</TableHead>}
                {isVisible("returnId") && <TableHead>eBay return ID</TableHead>}
                {isVisible("buyer") && <TableHead>Buyer</TableHead>}
                {isVisible("status") && <TableHead>Status</TableHead>}
                {isVisible("decision") && <TableHead>Decision</TableHead>}
                {isVisible("items") && <TableHead className="text-right">Items</TableHead>}
                {isVisible("tracking") && <TableHead>Tracking</TableHead>}
                {isVisible("createdAt") && <TableHead>Date created</TableHead>}
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableSkeletonRows columns={visibleCount} label="Loading returns" />
              ) : loadError ? (
                <TableStateRow colSpan={visibleCount}>
                  <div className="flex flex-col items-center gap-3">
                    <span role="alert" className="text-sm text-destructive">{loadError}</span>
                    <Button variant="outline" size="sm" onClick={fetchRmas}>Try again</Button>
                  </div>
                </TableStateRow>
              ) : rmas.length === 0 ? (
                <TableStateRow colSpan={visibleCount} className="text-sm text-muted-foreground">
                  {hasActiveFilters ? (
                    <div className="flex flex-col items-center gap-2 py-2">
                      <span>No returns match these filters.</span>
                      <Button variant="outline" size="sm" onClick={clearAllFilters}>
                        Clear filters
                      </Button>
                    </div>
                  ) : (
                    "No returns created yet."
                  )}
                </TableStateRow>
              ) : (
                rmas.map((rma) => (
                  <TableRow key={rma.id}>
                    <TableCell className="font-medium whitespace-nowrap">
                      {rma.isArchived && <Badge variant="secondary" className="mr-2">Archived</Badge>}
                      <Link href={`/rma/${rma.id}`} className="hover:underline inline-flex items-center gap-1.5 font-semibold text-foreground hover:text-primary whitespace-nowrap">
                        <span>{rma.orderId ? `Order #${rma.orderId}` : "Return"}</span>
                        {rma.duplicateWarningFlag && (
                          <span title="This tracking number is already linked to an active return.">
                            <AlertTriangle className="h-3.5 w-3.5 text-warning shrink-0" aria-hidden="true" />
                          </span>
                        )}
                      </Link>
                    </TableCell>
                    {isVisible("account") && (
                      <TableCell className="whitespace-nowrap">{rma.ebayAccount?.accountName || "Unknown"}</TableCell>
                    )}
                    {isVisible("destination") && (
                      <TableCell className="whitespace-nowrap">
                        <Badge variant={rma.intakePath === "WAREHOUSE" ? "default" : "secondary"}>
                          {rma.intakePath === "SUPPLIER"
                            ? "Supplier"
                            : rma.intakePath === "DISPOSED"
                            ? "Disposed"
                            : "Warehouse"}
                        </Badge>
                      </TableCell>
                    )}
                    {isVisible("returnId") && (
                      <TableCell className="whitespace-nowrap">
                        <span className="font-mono text-xs text-muted-foreground whitespace-nowrap">{rma.returnRequestId || "—"}</span>
                      </TableCell>
                    )}
                    {isVisible("buyer") && (
                      <TableCell className="max-w-[11rem] truncate" title={rma.buyerUsername || undefined}>
                        {rma.buyerUsername}
                      </TableCell>
                    )}
                    {isVisible("status") && (
                      <TableCell className="whitespace-nowrap">
                        <RmaStatusBadge status={rma.status} />
                      </TableCell>
                    )}
                    {isVisible("decision") && (
                      <TableCell className="whitespace-nowrap">
                        {rma.decisionSummary?.primaryLabel ? (
                          <div className="min-w-0">
                            <span className="inline-flex items-center gap-1.5 whitespace-nowrap font-medium text-foreground">
                              <span
                                aria-hidden="true"
                                className={`size-1.5 shrink-0 rounded-full ${
                                  rma.decisionSummary.status === "APPROVED" ? "bg-success" : "bg-warning"
                                }`}
                              />
                              <span>{rma.decisionSummary.primaryLabel}</span>
                              {!rma.decisionSummary.secondaryText &&
                                renderItemIdMarkingTag(rma.decisionSummary.itemIdMarking)}
                            </span>
                            {rma.decisionSummary.secondaryText && (
                              <div className="flex items-center gap-1.5 pl-3">
                                <span
                                  title={rma.decisionSummary.secondaryText}
                                  className="font-mono text-xs text-muted-foreground truncate max-w-[11rem]"
                                >
                                  {rma.decisionSummary.secondaryText}
                                </span>
                                {renderItemIdMarkingTag(rma.decisionSummary.itemIdMarking)}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                    )}
                    {isVisible("items") && (
                      <TableCell className="text-right tabular-nums whitespace-nowrap">{formatItemCount(rma.lineItems?.length)}</TableCell>
                    )}
                    {isVisible("tracking") && (
                      <TableCell className="whitespace-nowrap">
                        <div className="font-mono text-xs font-semibold text-foreground">{rma.carrier || "—"}</div>
                        <div
                          title={rma.trackingNumber || undefined}
                          className="text-xs text-muted-foreground truncate max-w-[10.5rem] font-mono"
                        >
                          {rma.trackingNumber || "—"}
                        </div>
                      </TableCell>
                    )}
                    {isVisible("createdAt") && (
                      <TableCell className="text-xs text-muted-foreground whitespace-nowrap tabular-nums">
                        {formatTimestamp(rma.createdAt, "yyyy-MM-dd")}
                      </TableCell>
                    )}
                    <TableCell className="text-right whitespace-nowrap">
                      <div className="flex items-center justify-end gap-1.5">
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button
                              variant="outline"
                              size="icon"
                              className="size-7 text-muted-foreground hover:text-foreground"
                              title="Print options"
                              aria-label={`Print options for order ${rma.orderId || rma.rmaNumber}`}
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
                                printReturnParcelSlip({
                                  rmaNumber: rma.rmaNumber,
                                  orderId: rma.orderId,
                                  accountName: rma.ebayAccount?.accountName,
                                  buyerUsername: rma.buyerUsername,
                                  carrier: rma.carrier,
                                  trackingNumber: rma.trackingNumber,
                                  intakePath: rma.intakePath,
                                  createdAt: rma.createdAt,
                                  items: rma.lineItems?.map((li: any) => ({
                                    sku: li.sku,
                                    title: li.title,
                                    quantity: li.expectedQuantity || 1,
                                  })),
                                });
                              }}
                              className="gap-2 cursor-pointer"
                            >
                              <FileText className="size-4 text-muted-foreground" />
                              <span>Return slip (Receipt)</span>
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              disabled={!rma.labelAttachmentId && !rma.labelAttachment}
                              onClick={() => {
                                const fileUrl =
                                  rma.labelAttachment?.viewUrl ||
                                  (rma.labelAttachmentId ? `/api/storage/attachment/${rma.labelAttachmentId}` : "");
                                if (!fileUrl) return;
                                setPreviewFile({
                                  url: fileUrl,
                                  fileName: rma.labelAttachment?.fileName || `${rma.rmaNumber || "return"}-shipping-label.pdf`,
                                  mimeType: rma.labelAttachment?.mimeType || "application/pdf",
                                  fileSizeBytes: rma.labelAttachment?.fileSizeBytes,
                                  category: "RETURN_LABEL",
                                  title: `Return shipping label · Order #${rma.orderId || rma.rmaNumber}`,
                                });
                              }}
                              className="gap-2 cursor-pointer"
                            >
                              <Tag className="size-4 text-muted-foreground" />
                              <div className="flex flex-col text-left">
                                <span>Shipping label (Provided)</span>
                                {!rma.labelAttachmentId && !rma.labelAttachment && (
                                  <span className="text-[10px] text-muted-foreground">No label attached</span>
                                )}
                              </div>
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>

                        {isAdmin && canDeleteUnreceivedReturn(rma) && (
                          <Button
                            variant="outline"
                            size="icon"
                            className="size-7 text-muted-foreground hover:bg-destructive/10 hover:text-destructive hover:border-destructive/30"
                            title="Delete return"
                            aria-label={`Delete return for order ${rma.orderId || rma.rmaNumber}`}
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              setDeleteRma(rma);
                              setDeleteError(null);
                            }}
                          >
                            <Trash2 className="size-3.5" aria-hidden="true" />
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
          <TablePagination
            page={pagination.page}
            totalPages={pagination.totalPages}
            total={pagination.total}
            pageSize={pagination.limit}
            noun="returns"
            onPageChange={setPage}
            loading={loading || Boolean(loadError)}
          />
        </Card>
      </div>

      {labelDialogOpen && (
        <ReturnLabelSearchDialog
          initialIdentifiers={labelIdentifiers}
          onClose={() => setLabelDialogOpen(false)}
          onSearch={(identifiers) => {
            clearAllFilters();
            setLabelIdentifiers(identifiers);
            setLabelDialogOpen(false);
          }}
        />
      )}
      <Dialog open={showTypeModal} onOpenChange={setShowTypeModal}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-2xl p-0 gap-0 overflow-y-auto">
          <DialogHeader className="p-6 pb-2">
            <DialogTitle>Select return destination</DialogTitle>
          </DialogHeader>

          <div className="p-6">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <Link
                href="/rma/new?type=warehouse"
                onClick={() => setShowTypeModal(false)}
                className="group flex items-center gap-3.5 rounded-xl border border-border bg-card p-4 text-left transition-all hover:border-primary/50 hover:bg-primary/5 hover:shadow-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
                  <PackageCheck className="h-5 w-5" aria-hidden="true" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold text-foreground">Warehouse</div>
                </div>
              </Link>

              <Link
                href="/rma/new?type=supplier"
                onClick={() => setShowTypeModal(false)}
                className="group flex items-center gap-3.5 rounded-xl border border-border bg-card p-4 text-left transition-all hover:border-primary/50 hover:bg-primary/5 hover:shadow-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
                  <Building2 className="h-5 w-5" aria-hidden="true" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold text-foreground">Supplier</div>
                </div>
              </Link>

              <Link
                href="/rma/new?type=disposed"
                onClick={() => setShowTypeModal(false)}
                className="group flex items-center gap-3.5 rounded-xl border border-border bg-card p-4 text-left transition-all hover:border-primary/50 hover:bg-primary/5 hover:shadow-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
                  <Trash2 className="h-5 w-5" aria-hidden="true" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold text-foreground">Disposed</div>
                </div>
              </Link>
            </div>
          </div>

          <DialogFooter className="shrink-0 border-t bg-muted/10 p-4">
            <Button
              type="button"
              variant="outline"
              onClick={() => setShowTypeModal(false)}
            >
              Cancel
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Return Confirmation Dialog */}
      <Dialog open={!!deleteRma} onOpenChange={(open) => { if (!open) setDeleteRma(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete return</DialogTitle>
            <DialogDescription>
              Are you sure you want to permanently delete return Order #{deleteRma?.orderId || deleteRma?.rmaNumber}? This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          {deleteError && (
            <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
              {deleteError}
            </p>
          )}
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => setDeleteRma(null)} disabled={deletingRma}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={handleDeleteRma}
              isPending={deletingRma}
              loadingText="Deleting…"
            >
              Delete return
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <DocumentPreviewModal
        file={previewFile}
        isOpen={!!previewFile}
        onClose={() => setPreviewFile(null)}
      />
    </AppShell>
  );
}
