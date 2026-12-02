"use client";

import { workflowFetch } from "@/lib/ui/use-workflow-alerts";

import * as React from "react";
import Link from "next/link";
import { AppShell } from "@/components/layout/AppShell";
import { useUserPermission } from "@/components/layout/RoleContext";
import type { ResourceLoadState } from "@/lib/ui/resource-state";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { ContentSkeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import {
  ColumnVisibilityMenu,
  TablePagination,
  useClientPagination,
  useTableColumns,
  type TableColumnDef,
} from "@/components/ui/table-controls";

const REFUNDS_COLUMNS: readonly TableColumnDef[] = [
  { id: "order", label: "eBay order", required: true },
  { id: "supplier", label: "Supplier" },
  { id: "part", label: "Part" },
  { id: "tracking", label: "Tracking" },
  { id: "decision", label: "Decision" },
  { id: "expected", label: "Expected" },
  { id: "refunded", label: "Refunded" },
  { id: "deduction", label: "Deduction" },
  { id: "reference", label: "Reference" },
  { id: "actions", label: "Actions", required: true },
];
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertTriangle,
  BadgeCheck,
  CheckCircle2,
  Clock,
  DollarSign,
  ExternalLink,
  Pencil,
  RefreshCcw,
  Search,
  Truck,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";

interface SupplierRefundItem {
  id: string;
  rmaId: string | null;
  dispositionItemId: string | null;
  ebayAccountId: string | null;
  orderId: string;
  vendorId: string | null;
  vendorName: string;
  vendorRmaNumber: string | null;
  carrier: string | null;
  trackingNumber: string | null;
  status: "PENDING" | "APPROVED_FULL" | "APPROVED_PARTIAL" | "REPLACEMENT" | "REJECTED";
  expectedRefundCents: number;
  actualRefundCents: number | null;
  deductionCents: number;
  deductionReason: string | null;
  refundReference: string | null;
  itemTitle: string | null;
  sku: string | null;
  quantity: number;
  notes: string | null;
  sentAt: string;
  decisionAt: string | null;
  refundReceivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface RefundStats {
  pendingCount: number;
  approvedCount: number;
  rejectedCount: number;
  totalRefundedCents: number;
  totalDeductionCents: number;
  totalExpectedCents: number;
}

function formatCents(cents: number | null | undefined): string {
  if (cents == null) return "—";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(cents / 100);
}

function getDecisionBadge(status: SupplierRefundItem["status"]) {
  switch (status) {
    case "PENDING":
      return (
        <Badge variant="warning">
          <Clock className="h-3 w-3" aria-hidden="true" />
          Pending
        </Badge>
      );
    case "APPROVED_FULL":
      return (
        <Badge variant="success">
          <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
          Full refund
        </Badge>
      );
    case "APPROVED_PARTIAL":
      return (
        <Badge variant="info">
          <BadgeCheck className="h-3 w-3" aria-hidden="true" />
          Partial refund
        </Badge>
      );
    case "REPLACEMENT":
      return (
        <Badge variant="secondary">
          <RefreshCcw className="h-3 w-3" aria-hidden="true" />
          Replacement
        </Badge>
      );
    case "REJECTED":
      return (
        <Badge variant="destructive">
          <XCircle className="h-3 w-3" aria-hidden="true" />
          Rejected
        </Badge>
      );
  }
}

export default function SupplierRefundsPage() {
  const canUpdate = useUserPermission(PERMISSIONS.RMA_UPDATE);

  const [refunds, setRefunds] = React.useState<SupplierRefundItem[]>([]);
  const [stats, setStats] = React.useState<RefundStats>({
    pendingCount: 0,
    approvedCount: 0,
    rejectedCount: 0,
    totalRefundedCents: 0,
    totalDeductionCents: 0,
    totalExpectedCents: 0,
  });

  const [loadState, setLoadState] = React.useState<ResourceLoadState>({ status: "loading" });
  const [search, setSearch] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState<string>("ALL");
  const {
    columns: refundColumns,
    isVisible,
    toggleColumn,
    resetColumns,
    hiddenCount,
    isCustomized,
  } = useTableColumns("refunds.columns.v1", REFUNDS_COLUMNS);
  const {
    page,
    setPage,
    pageSize,
    total,
    totalPages,
    pageItems,
  } = useClientPagination(refunds, `${search}|${statusFilter}`, 25);

  // Decision Modal State
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [selectedRefund, setSelectedRefund] = React.useState<SupplierRefundItem | null>(null);
  const [editStatus, setEditStatus] = React.useState<SupplierRefundItem["status"]>("PENDING");
  const [editActualDollars, setEditActualDollars] = React.useState("");
  const [editDeductionDollars, setEditDeductionDollars] = React.useState("");
  const [editDeductionReason, setEditDeductionReason] = React.useState("");
  const [editRefundReference, setEditRefundReference] = React.useState("");
  const [editNotes, setEditNotes] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);

  const fetchRefunds = React.useCallback(async () => {
    try {
      setLoadState({ status: "loading" });
      const params = new URLSearchParams();
      if (statusFilter && statusFilter !== "ALL") params.set("status", statusFilter);
      if (search.trim()) params.set("q", search.trim());

      const res = await workflowFetch(`/api/refunds?${params.toString()}`);
      const json = await res.json().catch(() => null);

      if (!res.ok) {
        throw new Error(json?.error || "Couldn't load supplier refunds.");
      }

      setRefunds(Array.isArray(json?.data) ? json.data : []);
      if (json?.stats) setStats(json.stats);
      setLoadState({ status: "ready" });
    } catch (error) {
      setLoadState({
        status: "unavailable",
        message: error instanceof Error ? error.message : "Couldn't load supplier refunds.",
      });
    }
  }, [search, statusFilter]);

  React.useEffect(() => {
    const timer = setTimeout(() => {
      void fetchRefunds();
    }, 200);
    return () => clearTimeout(timer);
  }, [fetchRefunds]);

  const openDecisionDialog = (item: SupplierRefundItem) => {
    setSelectedRefund(item);
    setEditStatus(item.status);
    setEditActualDollars(item.actualRefundCents != null ? (item.actualRefundCents / 100).toFixed(2) : "");
    setEditDeductionDollars(item.deductionCents > 0 ? (item.deductionCents / 100).toFixed(2) : "");
    setEditDeductionReason(item.deductionReason || "");
    setEditRefundReference(item.refundReference || "");
    setEditNotes(item.notes || "");
    setFormError(null);
    setDialogOpen(true);
  };

  const handleSaveDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRefund || saving) return;

    setSaving(true);
    setFormError(null);

    try {
      const actualCents = editActualDollars.trim()
        ? Math.round(parseFloat(editActualDollars) * 100)
        : null;
      const deductionCents = editDeductionDollars.trim()
        ? Math.round(parseFloat(editDeductionDollars) * 100)
        : 0;

      if (actualCents != null && isNaN(actualCents)) {
        throw new Error("Enter a valid dollar amount for the refund.");
      }
      if (isNaN(deductionCents)) {
        throw new Error("Enter a valid dollar amount for the deduction.");
      }

      const payload = {
        status: editStatus,
        actualRefundCents: actualCents,
        deductionCents,
        deductionReason: editDeductionReason.trim() || null,
        refundReference: editRefundReference.trim() || null,
        notes: editNotes.trim() || null,
      };

      const res = await workflowFetch(`/api/refunds/${selectedRefund.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const json = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(json?.error || "Couldn't save supplier decision.");
      }

      setDialogOpen(false);
      toast.success("Supplier decision saved.");
      await fetchRefunds();
    } catch (err: any) {
      setFormError(err.message || "Couldn't save supplier decision.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <AppShell>
      <div className="mx-auto flex w-full max-w-[1680px] flex-col gap-6">
        {/* Clean Header: No subtitles per AGENTS.md */}
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <h1 className="type-page-title">Supplier returns</h1>
          </div>
        </div>

        {/* Metric Cards: Title + Tabular Value only, no filler sentences per AGENTS.md */}
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <Card>
            <CardContent className="p-4 sm:p-5 flex items-center justify-between">
              <div>
                <p className="type-caption text-muted-foreground">Pending decisions</p>
                <p className="mt-1.5 type-metric-value tabular-nums text-foreground">{stats.pendingCount}</p>
              </div>
              <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-border/50 bg-muted/40 text-muted-foreground">
                <Clock className="size-5" aria-hidden="true" />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-4 sm:p-5 flex items-center justify-between">
              <div>
                <p className="type-caption text-muted-foreground">Total refunded</p>
                <p className="mt-1.5 type-metric-value tabular-nums text-foreground">
                  {formatCents(stats.totalRefundedCents)}
                </p>
              </div>
              <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-border/50 bg-muted/40 text-muted-foreground">
                <DollarSign className="size-5" aria-hidden="true" />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-4 sm:p-5 flex items-center justify-between">
              <div>
                <p className="type-caption text-muted-foreground">Deductions / fees</p>
                <p className="mt-1.5 type-metric-value tabular-nums text-foreground">
                  {formatCents(stats.totalDeductionCents)}
                </p>
              </div>
              <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-border/50 bg-muted/40 text-muted-foreground">
                <AlertTriangle className="size-5" aria-hidden="true" />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-4 sm:p-5 flex items-center justify-between">
              <div>
                <p className="type-caption text-muted-foreground">Rejected claims</p>
                <p className="mt-1.5 type-metric-value tabular-nums text-foreground">{stats.rejectedCount}</p>
              </div>
              <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-border/50 bg-muted/40 text-muted-foreground">
                <XCircle className="size-5" aria-hidden="true" />
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Filters and Search Bar */}
        <Card>
          <CardContent className="p-4 flex flex-col md:flex-row gap-4 items-center justify-between">
            <div className="relative w-full md:w-96">
              <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" aria-hidden="true" />
              <Input
                aria-label="Search refunds"
                placeholder="Search by eBay order, supplier, tracking, or SKU"
                className="pl-9"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <div className="flex w-full sm:w-auto items-center gap-2">
              <div className="w-full sm:w-56">
                <Select value={statusFilter} onValueChange={setStatusFilter}>
                  <SelectTrigger aria-label="Filter by decision">
                    <SelectValue placeholder="All decisions" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ALL">All decisions</SelectItem>
                    <SelectItem value="PENDING">Pending</SelectItem>
                    <SelectItem value="APPROVED_FULL">Full refund</SelectItem>
                    <SelectItem value="APPROVED_PARTIAL">Partial refund</SelectItem>
                    <SelectItem value="REPLACEMENT">Replacement</SelectItem>
                    <SelectItem value="REJECTED">Rejected</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <ColumnVisibilityMenu
                columns={refundColumns}
                isVisible={isVisible}
                onToggle={toggleColumn}
                onReset={resetColumns}
                hiddenCount={hiddenCount}
                isCustomized={isCustomized}
                className="h-9 shrink-0"
              />
            </div>
          </CardContent>
        </Card>

        {/* Refunds Table */}
        <Card>
          <CardContent className="p-0">
            {loadState.status === "loading" ? (
              <div className="p-6">
                <ContentSkeleton rows={6} />
              </div>
            ) : refunds.length === 0 ? (
              <div className="py-12 text-center text-sm text-muted-foreground">
                <p>No supplier refunds match your filters.</p>
              </div>
            ) : (
              <>
              <div className="overflow-x-auto">
                <Table caption="Supplier refunds">
                  <TableHeader>
                    <TableRow>
                      <TableHead>eBay order</TableHead>
                      {isVisible("supplier") && <TableHead>Supplier</TableHead>}
                      {isVisible("part") && <TableHead>Part</TableHead>}
                      {isVisible("tracking") && <TableHead>Tracking</TableHead>}
                      {isVisible("decision") && <TableHead>Decision</TableHead>}
                      {isVisible("expected") && <TableHead className="text-right">Expected</TableHead>}
                      {isVisible("refunded") && <TableHead className="text-right">Refunded</TableHead>}
                      {isVisible("deduction") && <TableHead className="text-right">Deduction</TableHead>}
                      {isVisible("reference") && <TableHead>Reference</TableHead>}
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {pageItems.map((item) => (
                      <TableRow key={item.id} className="hover:bg-muted/40 transition-colors">
                        <TableCell className="font-semibold whitespace-nowrap">
                          {item.rmaId ? (
                            <Link
                              href={`/rma/${item.rmaId}`}
                              className="text-primary hover:underline inline-flex items-center gap-1"
                            >
                              Order #{item.orderId}
                              <ExternalLink className="h-3 w-3 opacity-60" aria-hidden="true" />
                            </Link>
                          ) : (
                            <span>Order #{item.orderId}</span>
                          )}
                        </TableCell>
                        {isVisible("supplier") && (
                          <TableCell className="font-medium whitespace-nowrap">
                            {item.vendorName}
                          </TableCell>
                        )}
                        {isVisible("part") && (
                          <TableCell className="max-w-[260px]">
                            <div className="truncate font-medium text-foreground text-sm">
                              {item.itemTitle || "—"}
                            </div>
                            {item.sku && (
                              <div className="text-xs text-muted-foreground font-mono">
                                SKU: {item.sku} {item.quantity > 1 ? `· Qty: ${item.quantity}` : ""}
                              </div>
                            )}
                          </TableCell>
                        )}
                        {isVisible("tracking") && (
                          <TableCell className="whitespace-nowrap">
                            {item.trackingNumber ? (
                              <div className="flex items-center gap-1.5 text-xs font-mono">
                                <Truck className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                                <span>{item.trackingNumber}</span>
                              </div>
                            ) : (
                              <span className="text-xs text-muted-foreground">—</span>
                            )}
                          </TableCell>
                        )}
                        {isVisible("decision") && (
                          <TableCell className="whitespace-nowrap">
                            {getDecisionBadge(item.status)}
                          </TableCell>
                        )}
                        {isVisible("expected") && (
                          <TableCell className="text-right tabular-nums whitespace-nowrap font-medium">
                            {formatCents(item.expectedRefundCents)}
                          </TableCell>
                        )}
                        {isVisible("refunded") && (
                          <TableCell className="text-right tabular-nums whitespace-nowrap font-medium text-foreground">
                            {formatCents(item.actualRefundCents)}
                          </TableCell>
                        )}
                        {isVisible("deduction") && (
                          <TableCell className="text-right tabular-nums whitespace-nowrap">
                            {item.deductionCents > 0 ? (
                              <span className="text-foreground font-medium">
                                {formatCents(item.deductionCents)}
                              </span>
                            ) : (
                              <span className="text-muted-foreground text-xs">—</span>
                            )}
                          </TableCell>
                        )}
                        {isVisible("reference") && (
                          <TableCell className="whitespace-nowrap text-xs font-mono">
                            {item.refundReference || item.vendorRmaNumber || "—"}
                          </TableCell>
                        )}
                        <TableCell className="text-right whitespace-nowrap">
                          {canUpdate && (
                            <Button
                              variant="outline"
                              size="sm"
                              className="gap-1.5"
                              onClick={() => openDecisionDialog(item)}
                            >
                              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                              Update decision
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <TablePagination
                page={page}
                totalPages={totalPages}
                total={total}
                pageSize={pageSize}
                noun="refunds"
                onPageChange={setPage}
              />
              </>
            )}
          </CardContent>
        </Card>

        {/* Update Decision & Refund Modal */}
        <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>
                Supplier decision — Order #{selectedRefund?.orderId}
              </DialogTitle>
            </DialogHeader>

            {formError && (
              <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
                {formError}
              </div>
            )}

            {selectedRefund && (
              <form onSubmit={handleSaveDecision} className="space-y-4">
                <div>
                  <label className="text-xs font-medium text-muted-foreground block mb-1">
                    Supplier
                  </label>
                  <p className="text-sm font-semibold text-foreground">
                    {selectedRefund.vendorName}
                  </p>
                </div>

                <div>
                  <label className="text-xs font-medium text-muted-foreground block mb-1">
                    Decision status *
                  </label>
                  <Select
                    value={editStatus}
                    onValueChange={(val) => setEditStatus(val as SupplierRefundItem["status"])}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Select decision" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="PENDING">Pending (Awaiting supplier)</SelectItem>
                      <SelectItem value="APPROVED_FULL">Approved — Full refund</SelectItem>
                      <SelectItem value="APPROVED_PARTIAL">Approved — Partial refund</SelectItem>
                      <SelectItem value="REPLACEMENT">Replacement part sent</SelectItem>
                      <SelectItem value="REJECTED">Rejected / Denied</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-medium text-muted-foreground block mb-1">
                      Expected refund
                    </label>
                    <p className="text-sm font-semibold tabular-nums text-foreground pt-1.5">
                      {formatCents(selectedRefund.expectedRefundCents)}
                    </p>
                  </div>

                  <div>
                    <label className="text-xs font-medium text-muted-foreground block mb-1">
                      Actual refund ($)
                    </label>
                    <Input
                      type="number"
                      step="0.01"
                      min="0"
                      placeholder="0.00"
                      value={editActualDollars}
                      onChange={(e) => setEditActualDollars(e.target.value)}
                    />
                  </div>
                </div>

                {editStatus === "APPROVED_PARTIAL" && (
                  <div className="space-y-3 rounded-lg border border-border bg-muted/20 p-3">
                    <div>
                      <label className="text-xs font-medium text-muted-foreground block mb-1">
                        Deduction / Restocking fee ($)
                      </label>
                      <Input
                        type="number"
                        step="0.01"
                        min="0"
                        placeholder="0.00"
                        value={editDeductionDollars}
                        onChange={(e) => setEditDeductionDollars(e.target.value)}
                      />
                    </div>
                    <div>
                      <label className="text-xs font-medium text-muted-foreground block mb-1">
                        Deduction reason
                      </label>
                      <Input
                        placeholder="Deduction reason"
                        value={editDeductionReason}
                        onChange={(e) => setEditDeductionReason(e.target.value)}
                      />
                    </div>
                  </div>
                )}

                <div>
                  <label className="text-xs font-medium text-muted-foreground block mb-1">
                    Credit memo / Reference number
                  </label>
                  <Input
                    placeholder="Credit memo or payment reference"
                    value={editRefundReference}
                    onChange={(e) => setEditRefundReference(e.target.value)}
                  />
                </div>

                <div>
                  <label className="text-xs font-medium text-muted-foreground block mb-1">
                    Notes
                  </label>
                  <Textarea
                    rows={2}
                    placeholder="Communication log with supplier..."
                    value={editNotes}
                    onChange={(e) => setEditNotes(e.target.value)}
                  />
                </div>

                <DialogFooter className="pt-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setDialogOpen(false)}
                    disabled={saving}
                  >
                    Cancel
                  </Button>
                  <Button type="submit" disabled={saving}>
                    {saving ? "Saving..." : "Save decision"}
                  </Button>
                </DialogFooter>
              </form>
            )}
          </DialogContent>
        </Dialog>
      </div>
    </AppShell>
  );
}
