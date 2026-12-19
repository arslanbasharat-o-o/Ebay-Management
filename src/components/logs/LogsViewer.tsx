"use client";

import { workflowFetch } from "@/lib/ui/use-workflow-alerts";

import * as React from "react";
import { Download, Eye, Filter, RefreshCw, Search, Shield, Trash2, X } from "lucide-react";
import { useHasFullAccessRole } from "@/components/layout/RoleContext";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { TableSkeletonRows } from "@/components/ui/skeleton";
import { formatDisplayValue } from "@/lib/ui/display-labels";
import { useDebounce } from "@/lib/ui/use-debounce";

interface AuditLog {
  id: string;
  actorId: string;
  actorEmail: string;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string;
  oldValues: Record<string, unknown> | null;
  newValues: Record<string, unknown> | null;
  diff: Record<string, { old: unknown; new: unknown }> | null;
  metadata: Record<string, unknown> | null;
  requestIp: string;
  userAgent: string;
  createdAt: string;
}

const CATEGORIES = [
  { value: "ALL", label: "All categories" },
  { value: "AUTH", label: "Sign-in & authentication" },
  { value: "RMA", label: "Returns" },
  { value: "INVENTORY", label: "Inventory" },
  { value: "PAGE", label: "Page views" },
  { value: "SHIPPING", label: "Shipping" },
  { value: "LOCATION", label: "Work areas" },
  { value: "USER", label: "Users & accounts" },
  { value: "REPORT", label: "Reports" },
];

const ACTIONS = [
  { value: "ALL", label: "All actions" },
  { value: "USER_LOGIN", label: "Login" },
  { value: "USER_LOGOUT", label: "Logout" },
  { value: "RMA_CREATE", label: "Create return" },
  { value: "RMA_UPDATED", label: "Update return" },
  { value: "PHYSICAL_RECEIVING_CONFIRMED", label: "Check in item" },
  { value: "INSPECTION_SUBMITTED", label: "Item check complete" },
  { value: "INSPECTION_LOCATION_ASSIGNED", label: "Assign item check area" },
  { value: "DISPOSITION_PROPOSAL_CREATED", label: "Submit processing proposal" },
  { value: "DISPOSITION_APPROVED", label: "Finalize processing decision" },
  { value: "DISPOSITION_REJECTED", label: "Reject processing decision" },
  { value: "RMA_STATUS_TRANSITION", label: "Return status changed" },
  { value: "RMA_PAGE_VIEWED", label: "Opened return" },
  { value: "SHIPMENT_PAGE_VIEWED", label: "Opened shipment" },
  { value: "PROCESSING_PAGE_VIEWED", label: "Opened processing decision" },
  { value: "INVENTORY_PAGE_VIEWED", label: "Opened inventory" },
  { value: "INSPECTION_PAGE_VIEWED", label: "Opened item check" },
  { value: "RECEIVING_PAGE_VIEWED", label: "Opened check-in" },
  { value: "PAGE_VIEWED", label: "Opened page" },
  { value: "INVENTORY_ITEM_CREATED", label: "Created inventory item" },
  { value: "INVENTORY_ITEM_UPDATED", label: "Updated inventory item" },
  { value: "INVENTORY_ITEM_DELETED", label: "Deleted inventory item" },
  { value: "INVENTORY_IMAGE_UPDATED", label: "Updated inventory image" },
  { value: "INVENTORY_LISTING_CREATED", label: "Added eBay listing" },
  { value: "INVENTORY_LISTING_UPDATED", label: "Updated eBay listing" },
  { value: "INVENTORY_LISTING_DELETED", label: "Removed eBay listing" },
  { value: "INVENTORY_ITEM_ID_MARKED", label: "Marked eBay item ID on item" },
  { value: "INVENTORY_MOVEMENT_RESTOCK_AVAILABLE", label: "Restock items" },
  { value: "INVENTORY_MOVEMENT_RELIST_RESERVED", label: "Set aside items to list" },
  { value: "INVENTORY_MOVEMENT_RTV_TRANSFER", label: "Send items to supplier" },
  { value: "INVENTORY_MOVEMENT_REPAIR_TRANSFER", label: "Send items for repair" },
  { value: "INVENTORY_MOVEMENT_SCRAP_TRANSFER", label: "Dispose of items" },
  { value: "INVENTORY_MOVEMENT_HOLD_TRANSFER", label: "Set aside items" },
  { value: "INVENTORY_MOVEMENT_MANUAL_RECEIPT", label: "Receive stock" },
  { value: "INVENTORY_MOVEMENT_CYCLE_COUNT_ADJUSTMENT", label: "Adjust stock count" },
  { value: "INVENTORY_MOVEMENT_RECEIVING_INTO_QUARANTINE", label: "Check in return to hold" },
  { value: "INVENTORY_MOVEMENT_QUARANTINE_TO_INSPECTION", label: "Move return to item check" },
  { value: "INVENTORY_MOVEMENT_SHIPMENT_RESERVATION", label: "Reserve shipment stock" },
  { value: "INVENTORY_MOVEMENT_SHIPMENT_PICK", label: "Pick shipment stock" },
  { value: "INVENTORY_MOVEMENT_SHIPMENT_DISPATCH", label: "Dispatch shipment stock" },
  { value: "INVENTORY_MOVEMENT_SHIPMENT_CANCEL_RELEASE", label: "Release canceled shipment stock" },
  { value: "SHIPMENT_DISPATCHED", label: "Dispatch shipment" },
  { value: "SHIPMENT_ITEMS_PICKED", label: "Pick shipment items" },
  { value: "SHIPMENT_PACKED", label: "Pack shipment" },
  { value: "SHIPMENT_LABEL_REQUESTED", label: "Request shipping label" },
  { value: "SHIPMENT_LABEL_CREATED", label: "Shipping label created" },
  { value: "SHIPMENT_LABEL_CHANGED", label: "Shipping label changed" },
  { value: "SHIPMENT_LABEL_REMOVED", label: "Shipping label removed" },
  { value: "SHIPMENT_TRACKING_UPDATED", label: "Tracking number updated" },
  { value: "SHIPMENT_CANCELLED", label: "Cancel shipment" },
  { value: "SHIPMENT_CREATED", label: "Create shipment" },
  { value: "SHIPMENT_ORDER_CREATED", label: "Create shipment order" },
  { value: "INBOUND_STOCK_SHIPMENT_CREATED", label: "Create incoming stock shipment" },
  { value: "INBOUND_STOCK_CHECKED_IN", label: "Check in incoming stock" },
  { value: "INBOUND_STOCK_CANCELLED", label: "Cancel incoming stock shipment" },
  { value: "LOCATION_UPDATED", label: "Update work area" },
  { value: "CREATE_LOCATION", label: "Create work area" },
  { value: "USER_CREATED", label: "User created" },
  { value: "USER_UPDATED", label: "User updated" },
];

export function LogsViewer({ embedded = false }: { embedded?: boolean }) {
  const Heading = embedded ? "h2" : "h1";
  const filterId = React.useId();
  const [logs, setLogs] = React.useState<AuditLog[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [search, setSearch] = React.useState("");
  const [category, setCategory] = React.useState("ALL");
  const [actionFilter, setActionFilter] = React.useState("ALL");
  const [page, setPage] = React.useState(1);
  const [totalPages, setTotalPages] = React.useState(1);
  const [totalLogs, setTotalLogs] = React.useState(0);
  const [selectedLog, setSelectedLog] = React.useState<AuditLog | null>(null);

  const isAdmin = useHasFullAccessRole();
  const [clearOpen, setClearOpen] = React.useState(false);
  const [clearing, setClearing] = React.useState(false);
  const [clearError, setClearError] = React.useState<string | null>(null);

  const handleClearLogs = async () => {
    try {
      setClearing(true);
      setClearError(null);
      const res = await workflowFetch("/api/logs", { method: "DELETE" });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || "Failed to clear activity logs.");
      setClearOpen(false);
      setLogs([]);
      setTotalLogs(0);
      setTotalPages(1);
    } catch (err: unknown) {
      setClearError(err instanceof Error ? err.message : "Failed to clear activity logs.");
    } finally {
      setClearing(false);
    }
  };

  const debouncedSearch = useDebounce(search, 300);

  const fetchLogs = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        page: page.toString(),
        limit: "50",
      });
      if (debouncedSearch.trim()) params.set("search", debouncedSearch.trim());
      if (category && category !== "ALL") params.set("category", category);
      if (actionFilter && actionFilter !== "ALL") params.set("action", actionFilter);

      const res = await workflowFetch(`/api/logs?${params.toString()}`);
      if (res.status === 403) {
        throw new Error("You don’t have permission to view activity logs.");
      }
      if (!res.ok) {
        throw new Error("Failed to load activity logs.");
      }
      const data = await res.json();
      setLogs(data.logs || []);
      setTotalPages(data.totalPages || 1);
      setTotalLogs(data.total || 0);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Error fetching activity logs");
    } finally {
      setLoading(false);
    }
  }, [page, debouncedSearch, category, actionFilter]);

  React.useEffect(() => {
    fetchLogs();
  }, [fetchLogs]);

  const handleResetFilters = () => {
    setSearch("");
    setCategory("ALL");
    setActionFilter("ALL");
    setPage(1);
  };

  const handleExportCsv = () => {
    const params = new URLSearchParams({ format: "csv" });
    if (debouncedSearch.trim()) params.set("search", debouncedSearch.trim());
    if (category && category !== "ALL") params.set("category", category);
    if (actionFilter && actionFilter !== "ALL") params.set("action", actionFilter);
    window.location.href = `/api/logs?${params.toString()}`;
  };

  const formatAction = (log: AuditLog) => {
    switch (log.action) {
      case "USER_LOGIN":
        return <span className="font-medium text-success">Login</span>;
      case "USER_LOGOUT":
        return <span className="font-medium text-muted-foreground">Logout</span>;
      case "CREATE_RMA":
      case "RMA_CREATE":
        return <span className="font-medium text-primary">Return created</span>;
      case "UPDATE_RMA":
      case "RMA_UPDATED":
        return <span className="font-medium text-info">Return updated</span>;
      case "RECEIVE_ITEM":
      case "PHYSICAL_RECEIVING_CONFIRMED":
      case "PHYSICAL_RECEIVE":
        return <span className="font-medium text-info">Item received</span>;
      case "COMPLETE_INSPECTION":
      case "INSPECTION_SUBMITTED":
        return <span className="font-medium text-success">Inspection complete</span>;
      case "APPROVE_DISPOSITION":
      case "DISPOSITION_APPROVED":
        return <span className="font-medium text-success">Processing decision finalized</span>;
      case "DISPOSITION_PROPOSAL_CREATED":
        return <span className="font-medium text-info">Decision submitted for review</span>;
      case "DISPOSITION_REJECTED":
        return <span className="font-medium text-warning">Processing decision rejected</span>;
      case "RMA_STATUS_TRANSITION":
        return log.newValues?.status === "COMPLETED"
          ? <span className="font-medium text-success">Return completed</span>
          : <span className="font-medium text-info">Return status changed</span>;
      case "RMA_PAGE_VIEWED":
        return <span className="font-medium text-info">Opened return</span>;
      case "SHIPMENT_PAGE_VIEWED":
        return <span className="font-medium text-info">Opened shipment</span>;
      case "PROCESSING_PAGE_VIEWED":
        return <span className="font-medium text-info">Opened processing decision</span>;
      case "INVENTORY_PAGE_VIEWED":
        return <span className="font-medium text-info">Opened inventory</span>;
      case "INSPECTION_PAGE_VIEWED":
        return <span className="font-medium text-info">Opened item check</span>;
      case "RECEIVING_PAGE_VIEWED":
        return <span className="font-medium text-info">Opened check-in</span>;
      case "PAGE_VIEWED":
        return <span className="font-medium text-info">Opened page</span>;
      case "INVENTORY_ITEM_CREATED":
        return <span className="font-medium text-primary">Inventory item created</span>;
      case "INVENTORY_ITEM_UPDATED":
        return <span className="font-medium text-foreground">Inventory item updated</span>;
      case "INVENTORY_IMAGE_UPDATED":
        return <span className="font-medium text-foreground">Inventory image updated</span>;
      case "INVENTORY_ITEM_ID_MARKED":
        return <span className="font-medium text-success">eBay item ID marked on item</span>;
      case "DISPATCH_SHIPMENT":
      case "SHIPMENT_DISPATCHED":
        return <span className="font-medium text-success">Shipment dispatched</span>;
      case "SHIPMENT_ITEMS_PICKED":
        return <span className="font-medium text-info">Shipment items picked</span>;
      case "SHIPMENT_PACKED":
        return <span className="font-medium text-info">Shipment packed</span>;
      case "SHIPMENT_LABEL_REQUESTED":
        return <span className="font-medium text-info">Shipping label requested</span>;
      case "CREATE_LOCATION":
        return <span className="font-medium text-primary">Work area created</span>;
      case "LOCATION_UPDATED":
      case "UPDATE_LOCATION":
        return <span className="font-medium text-foreground">Work area updated</span>;
      case "CREATE_ACCOUNT":
        return <span className="font-medium text-primary">Account created</span>;
      case "UPDATE_ACCOUNT":
      case "EBAY_ACCOUNT_UPDATED":
        return <span className="font-medium text-info">Account updated</span>;
      case "USER_CREATED":
        return <span className="font-medium text-primary">User created</span>;
      case "USER_UPDATED":
        return <span className="font-medium text-foreground">User updated</span>;
      default:
        if (log.action.startsWith("INVENTORY_MOVEMENT_")) {
          return <span className="font-medium text-info">Stock movement: {formatDisplayValue(log.action.slice("INVENTORY_MOVEMENT_".length))}</span>;
        }
        return <span className="font-medium text-foreground">{formatDisplayValue(log.action)}</span>;
    }
  };

  const formatCategory = (category: string) => {
    switch (category) {
      case "AUTH":
        return "Sign-in";
      case "WAREHOUSE_LOCATION":
      case "LOCATION":
        return "Work area";
      case "RMA":
        return "Return";
      case "INVENTORY":
      case "INVENTORY_PRODUCT":
      case "INVENTORY_LISTING":
        return "Inventory";
      case "PAGE":
        return "Page view";
      case "SHIPPING":
        return "Shipping";
      case "USER":
        return "User";
      default:
        return formatDisplayValue(category);
    }
  };

  const formatDate = (dateStr: string) => {
    try {
      const d = new Date(dateStr);
      return d.toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
        second: "2-digit",
      });
    } catch {
      return dateStr;
    }
  };

  const hasActiveFilters = Boolean(search.trim()) || category !== "ALL" || actionFilter !== "ALL";

  return (
    <div className="space-y-6">
      {/* Top Header Actions */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <Heading className={embedded ? "type-section-title" : "type-page-title"}>
          Activity logs
        </Heading>
        <div className="flex flex-wrap items-center gap-2">
          {isAdmin && (
            <Button
              type="button"
              variant="outline"
              onClick={() => { setClearError(null); setClearOpen(true); }}
              disabled={loading || totalLogs === 0}
              className="gap-2 text-destructive hover:bg-destructive/10 hover:text-destructive border-destructive/30"
            >
              <Trash2 className="size-4" />
              Clear logs
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            onClick={handleExportCsv}
            disabled={loading || totalLogs === 0}
            className="gap-2"
          >
            <Download className="size-4" />
            Export CSV
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={fetchLogs}
            disabled={loading}
            title="Refresh logs"
            aria-label="Refresh logs"
          >
            <RefreshCw className="size-4" />
          </Button>
        </div>
      </div>

      {/* Controls & Filter Panel Card */}
      <Card className="rounded-2xl border border-border/70 bg-card shadow-xs">
        <CardHeader className="rounded-t-2xl border-b border-border/60 bg-muted/20 px-5 py-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2 text-foreground">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary/10 text-primary ring-1 ring-primary/20">
                <Filter className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
              <span>Filter logs</span>
            </CardTitle>

            {hasActiveFilters && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleResetFilters}
                className="h-auto rounded-md px-2 py-0.5 text-xs font-medium text-destructive hover:bg-destructive/10"
              >
                Reset filters
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent className="p-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {/* Search Input */}
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground" htmlFor={`${filterId}-search`}>Search</label>
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" aria-hidden="true" />
                <Input
                  id={`${filterId}-search`}
                  type="text"
                  placeholder="User, action, target, or IP..."
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(1);
                  }}
                  className="pl-9 pr-9"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearch("");
                      setPage(1);
                    }}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    aria-label="Clear search"
                  >
                    <X className="size-4" />
                  </button>
                )}
              </div>
            </div>

            {/* Category Filter using SearchableSelect */}
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground" htmlFor={`${filterId}-category`}>Category</label>
              <SearchableSelect
                id={`${filterId}-category`}
                aria-label="Category"
                value={category}
                onChange={(val) => {
                  setCategory(val);
                  setPage(1);
                }}
                placeholder="All categories"
                searchPlaceholder="Search categories..."
                options={CATEGORIES}
              />
            </div>

            {/* Action Filter using SearchableSelect */}
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground" htmlFor={`${filterId}-action`}>Action</label>
              <SearchableSelect
                id={`${filterId}-action`}
                aria-label="Action"
                value={actionFilter}
                onChange={(val) => {
                  setActionFilter(val);
                  setPage(1);
                }}
                placeholder="All actions"
                searchPlaceholder="Search actions..."
                options={ACTIONS}
              />
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Logs Table Card */}
      <Card className="min-w-0 overflow-hidden">
        <CardHeader className="border-b border-border/60 bg-muted/20 px-5 py-3.5">
          <CardTitle className="flex items-center gap-2 text-foreground">
            <span>Recorded logs</span>
            <span className="font-mono text-sm font-normal text-muted-foreground">{totalLogs}</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {error ? (
            <div className="flex flex-col items-center gap-3 p-8 text-center" role="alert">
              <p className="text-sm text-destructive">{error}</p>
              <Button variant="outline" size="sm" onClick={fetchLogs}>Try again</Button>
            </div>
          ) : loading ? (
            <Table caption="Activity logs loading">
              <TableHeader>
                <TableRow>
                  <TableHead className="w-[180px]">Timestamp</TableHead>
                  <TableHead>User</TableHead>
                  <TableHead>Action</TableHead>
                  <TableHead>Category</TableHead>
                  <TableHead>Target ID</TableHead>
                  <TableHead>IP address</TableHead>
                  <TableHead className="w-[80px] text-right">Details</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableSkeletonRows columns={7} rows={6} label="Loading activity logs" />
              </TableBody>
            </Table>
          ) : logs.length === 0 ? (
            <div className="p-12 text-center text-sm text-muted-foreground">
              <p>{hasActiveFilters ? "No activity logs match your filters." : "No activity logs recorded."}</p>
            </div>
          ) : (
            <Table caption="Activity and audit logs">
              <TableHeader>
                <TableRow>
                  <TableHead className="w-[180px]">Timestamp</TableHead>
                  <TableHead>User</TableHead>
                  <TableHead>Action</TableHead>
                  <TableHead>Category</TableHead>
                  <TableHead>Target ID</TableHead>
                  <TableHead>IP address</TableHead>
                  <TableHead className="w-[80px] text-right">Details</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {logs.map((log) => (
                  <TableRow key={log.id} className="hover:bg-muted/40 transition-colors">
                    <TableCell className="font-mono text-xs text-muted-foreground whitespace-nowrap">
                      {formatDate(log.createdAt)}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col">
                        <span className="max-w-60 truncate text-sm font-medium text-foreground" title={log.actorEmail}>{log.actorEmail}</span>
                        <span className="text-xs text-muted-foreground font-mono">{log.actorRole}</span>
                      </div>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {formatAction(log)}
                    </TableCell>
                    <TableCell>
                      <span className="text-xs font-medium text-muted-foreground">
                        {formatCategory(log.entityType)}
                      </span>
                    </TableCell>
                    <TableCell className="font-mono text-xs max-w-[140px] truncate" title={log.entityId}>
                      {log.entityId}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-foreground font-medium">
                      {log.requestIp && log.requestIp !== "unknown" ? log.requestIp : "Unknown"}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setSelectedLog(log)}
                        className="gap-1.5 h-8 px-2.5 text-xs"
                        aria-label={`View details for log ${log.id}`}
                      >
                        <Eye className="size-3.5" />
                        View
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}

          {/* Pagination Footer */}
          {totalPages > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 px-5 py-3">
              <span className="text-xs text-muted-foreground">
                Page {page} of {totalPages}
              </span>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  disabled={page <= 1 || loading}
                >
                  Previous
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  disabled={page >= totalPages || loading}
                >
                  Next
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Log Details Modal */}
      {selectedLog && (
        <Dialog open={Boolean(selectedLog)} onOpenChange={() => setSelectedLog(null)}>
          <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Shield className="size-4 text-primary" aria-hidden="true" />
                <span>Log entry details</span>
              </DialogTitle>
              <DialogDescription className="sr-only">Recorded activity and associated data</DialogDescription>
            </DialogHeader>

            <div className="space-y-4 text-sm">
              <div className="grid gap-4 break-words rounded-lg border border-border/60 bg-muted/20 p-3 font-mono text-xs sm:grid-cols-2">
                <div>
                  <span className="text-muted-foreground block">Action:</span>
                  <span className="font-semibold text-foreground">{selectedLog.action}</span>
                </div>
                <div>
                  <span className="text-muted-foreground block">Timestamp:</span>
                  <span className="text-foreground">{formatDate(selectedLog.createdAt)}</span>
                </div>
                <div>
                  <span className="text-muted-foreground block">Actor:</span>
                  <span className="text-foreground">{selectedLog.actorEmail} ({selectedLog.actorRole})</span>
                </div>
                <div>
                  <span className="text-muted-foreground block">Entity:</span>
                  <span className="text-foreground">{selectedLog.entityType} ({selectedLog.entityId})</span>
                </div>
                <div>
                  <span className="text-muted-foreground block">IP Address:</span>
                  <span className="text-foreground font-semibold">
                    {selectedLog.requestIp && selectedLog.requestIp !== "unknown" ? selectedLog.requestIp : "Unknown"}
                  </span>
                </div>
                <div>
                  <span className="text-muted-foreground block">Log ID:</span>
                  <span className="text-foreground truncate block" title={selectedLog.id}>{selectedLog.id}</span>
                </div>
              </div>

              {selectedLog.userAgent && (
                <div>
                  <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider block mb-1">
                    User Agent
                  </span>
                  <p className="rounded-md border border-border/60 bg-muted/20 p-2 font-mono text-xs break-all text-muted-foreground">
                    {selectedLog.userAgent}
                  </p>
                </div>
              )}

              {selectedLog.diff && Object.keys(selectedLog.diff).length > 0 && (
                <div>
                  <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider block mb-1">
                    Changes (Diff)
                  </span>
                  <pre className="max-h-60 overflow-auto rounded-md border border-border/60 bg-muted/20 p-3 font-mono text-xs">
                    {JSON.stringify(selectedLog.diff, null, 2)}
                  </pre>
                </div>
              )}

              {selectedLog.newValues && Object.keys(selectedLog.newValues).length > 0 && (
                <div>
                  <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider block mb-1">
                    Recorded data
                  </span>
                  <pre className="max-h-80 overflow-auto rounded-md border border-border/60 bg-muted/20 p-3 font-mono text-xs">
                    {JSON.stringify(selectedLog.newValues, null, 2)}
                  </pre>
                </div>
              )}

              {selectedLog.metadata && Object.keys(selectedLog.metadata).length > 0 && (
                <div>
                  <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider block mb-1">
                    Metadata
                  </span>
                  <pre className="max-h-60 overflow-auto rounded-md border border-border/60 bg-muted/20 p-3 font-mono text-xs">
                    {JSON.stringify(selectedLog.metadata, null, 2)}
                  </pre>
                </div>
              )}
            </div>
          </DialogContent>
        </Dialog>
      )}
      {/* Clear Logs Dialog */}
      <Dialog open={clearOpen} onOpenChange={setClearOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Clear all activity logs</DialogTitle>
            <DialogDescription>
              Are you sure you want to permanently delete all {totalLogs} activity and audit log entries? This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          {clearError && (
            <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
              {clearError}
            </p>
          )}
          <div className="flex justify-end gap-2 pt-4">
            <Button type="button" variant="outline" onClick={() => setClearOpen(false)} disabled={clearing}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={handleClearLogs}
              isPending={clearing}
              loadingText="Clearing…"
            >
              Clear all logs
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
