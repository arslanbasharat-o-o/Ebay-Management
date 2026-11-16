"use client";

import * as React from "react";
import { Download, RefreshCw, Search, Shield, X, Eye } from "lucide-react";
import { cn } from "@/lib/utils";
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
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
  { value: "RMA", label: "Returns & RMAs" },
  { value: "INVENTORY", label: "Inventory" },
  { value: "SHIPPING", label: "Shipping" },
  { value: "LOCATION", label: "Work areas" },
  { value: "USER", label: "Users & accounts" },
];

export function LogsViewer() {
  const [logs, setLogs] = React.useState<AuditLog[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [search, setSearch] = React.useState("");
  const [category, setCategory] = React.useState("ALL");
  const [page, setPage] = React.useState(1);
  const [totalPages, setTotalPages] = React.useState(1);
  const [totalLogs, setTotalLogs] = React.useState(0);
  const [selectedLog, setSelectedLog] = React.useState<AuditLog | null>(null);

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

      const res = await fetch(`/api/logs?${params.toString()}`);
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
  }, [page, debouncedSearch, category]);

  React.useEffect(() => {
    fetchLogs();
  }, [fetchLogs]);

  const handleExportCsv = () => {
    const params = new URLSearchParams({ format: "csv" });
    if (debouncedSearch.trim()) params.set("search", debouncedSearch.trim());
    if (category && category !== "ALL") params.set("category", category);
    window.location.href = `/api/logs?${params.toString()}`;
  };

  const formatAction = (action: string) => {
    switch (action) {
      case "USER_LOGIN":
        return <span className="font-semibold text-success">Login</span>;
      case "USER_LOGOUT":
        return <span className="font-semibold text-muted-foreground">Logout</span>;
      case "CREATE_RMA":
        return <span className="font-semibold text-primary">Create return</span>;
      case "UPDATE_RMA":
        return <span className="font-semibold text-info">Update return</span>;
      case "RECEIVE_ITEM":
      case "PHYSICAL_RECEIVE":
        return <span className="font-semibold text-info">Receive item</span>;
      case "COMPLETE_INSPECTION":
        return <span className="font-semibold text-success">Inspection complete</span>;
      case "APPROVE_DISPOSITION":
        return <span className="font-semibold text-success">Disposition approved</span>;
      case "DISPATCH_SHIPMENT":
        return <span className="font-semibold text-success">Shipped</span>;
      case "CREATE_LOCATION":
        return <span className="font-semibold text-primary">Create work area</span>;
      case "UPDATE_LOCATION":
        return <span className="font-semibold text-info">Update work area</span>;
      case "CREATE_ACCOUNT":
        return <span className="font-semibold text-primary">Create account</span>;
      case "UPDATE_ACCOUNT":
        return <span className="font-semibold text-info">Update account</span>;
      default:
        return <span className="font-medium text-foreground">{formatDisplayValue(action)}</span>;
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

  return (
    <div className="space-y-4">
      {/* Controls & Filter Panel */}
      <Card>
        <CardContent className="p-4 space-y-3">
          <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
            {/* Search Input */}
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" aria-hidden="true" />
              <Input
                type="text"
                placeholder="Search by user, action, ID, or IP..."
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

            {/* Category Selector */}
            <div className="flex items-center gap-2">
              <select
                value={category}
                onChange={(e) => {
                  setCategory(e.target.value);
                  setPage(1);
                }}
                className="type-ui-copy flex h-11 min-h-[44px] rounded-lg border border-input bg-card px-3 py-2 text-sm text-foreground shadow-2xs hover:border-foreground/40 focus:outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20"
                aria-label="Filter by category"
              >
                {CATEGORIES.map((cat) => (
                  <option key={cat.value} value={cat.value}>
                    {cat.label}
                  </option>
                ))}
              </select>

              {/* Refresh Button */}
              <Button
                type="button"
                variant="outline"
                size="icon"
                onClick={fetchLogs}
                disabled={loading}
                title="Refresh logs"
                aria-label="Refresh logs"
              >
                <RefreshCw className={cn("size-4", loading && "animate-spin")} />
              </Button>

              {/* Export Button */}
              <Button
                type="button"
                variant="outline"
                onClick={handleExportCsv}
                disabled={loading || totalLogs === 0}
                className="gap-2"
              >
                <Download className="size-4" />
                <span className="hidden md:inline">Export CSV</span>
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Logs Table Card */}
      <Card>
        <CardHeader className="border-b border-border/60 px-5 py-3.5 flex flex-row items-center justify-between">
          <CardTitle className="flex items-center gap-2 text-foreground text-base">
            <Shield className="size-4 text-primary" aria-hidden="true" />
            <span>Recorded logs</span>
          </CardTitle>
          <span className="text-xs text-muted-foreground tabular-nums font-mono">
            {totalLogs} {totalLogs === 1 ? "entry" : "entries"}
          </span>
        </CardHeader>
        <CardContent className="p-0">
          {error ? (
            <div className="p-8 text-center text-sm text-destructive" role="alert">
              {error}
            </div>
          ) : loading && logs.length === 0 ? (
            <div className="p-12 text-center text-sm text-muted-foreground">
              Loading activity logs...
            </div>
          ) : logs.length === 0 ? (
            <div className="p-12 text-center">
              <p className="text-sm font-medium text-muted-foreground">No activity logs recorded.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table caption="Activity and audit logs">
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-[180px]">Timestamp</TableHead>
                    <TableHead>User</TableHead>
                    <TableHead>Action</TableHead>
                    <TableHead>Category</TableHead>
                    <TableHead>Target ID</TableHead>
                    <TableHead className="hidden lg:table-cell">IP address</TableHead>
                    <TableHead className="w-[60px] text-right">Details</TableHead>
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
                          <span className="text-sm font-medium text-foreground">{log.actorEmail}</span>
                          <span className="text-xs text-muted-foreground font-mono">{log.actorRole}</span>
                        </div>
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        {formatAction(log.action)}
                      </TableCell>
                      <TableCell>
                        <span className="text-xs font-mono font-medium text-muted-foreground">
                          {log.entityType}
                        </span>
                      </TableCell>
                      <TableCell className="font-mono text-xs max-w-[140px] truncate" title={log.entityId}>
                        {log.entityId}
                      </TableCell>
                      <TableCell className="hidden lg:table-cell font-mono text-xs text-muted-foreground">
                        {log.requestIp}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => setSelectedLog(log)}
                          title="View details"
                          aria-label={`View details for log ${log.id}`}
                        >
                          <Eye className="size-4" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="border-t border-border/60 px-5 py-3 flex items-center justify-between">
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
            </DialogHeader>

            <div className="space-y-4 text-sm">
              <div className="grid grid-cols-2 gap-4 rounded-lg border border-border/60 bg-muted/20 p-3 font-mono text-xs">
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
                  <span className="text-foreground">{selectedLog.requestIp}</span>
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
    </div>
  );
}
