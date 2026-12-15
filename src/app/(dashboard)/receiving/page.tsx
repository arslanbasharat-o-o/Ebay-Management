"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AppShell } from "@/components/layout/AppShell";
import { RmaStatusBadge } from "@/components/rma/RmaStatusBadge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
  TableStateRow,
} from "@/components/ui/table";
import { Search, ArrowRight, CheckCircle } from "lucide-react";
import { useUserPermission } from "@/components/layout/RoleContext";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { formatDisplayValue } from "@/lib/ui/display-labels";
import { getResourceLoadError, type ResourceLoadState } from "@/lib/ui/resource-state";
import { useStickyState } from "@/lib/ui/use-sticky-state";
import { TableSkeletonRows } from "@/components/ui/skeleton";
import {
  ColumnVisibilityMenu,
  TablePagination,
  useClientPagination,
  useTableColumns,
  type TableColumnDef,
} from "@/components/ui/table-controls";

const RECEIVING_COLUMNS: readonly TableColumnDef[] = [
  { id: "order", label: "eBay order", required: true },
  { id: "account", label: "eBay account" },
  { id: "tracking", label: "Delivery company / tracking" },
  { id: "items", label: "Items" },
  { id: "status", label: "Status" },
  { id: "action", label: "Action", required: true },
];

interface QueueRow {
  id: string;
  orderId: string;
  rmaNumber: string;
  returnRequestId?: string | null;
  buyerUsername?: string | null;
  accountName: string;
  carrier?: string | null;
  trackingNumber?: string | null;
  trackingStatus?: string | null;
  itemCount: number;
  status: string;
  priority?: string;
  legacyNote?: string;
}

function formatItemCount(count: number | undefined) {
  const quantity = count || 1;
  return `${quantity} item${quantity === 1 ? "" : "s"}`;
}

export default function ReceiveAndCheckQueuePage() {
  const router = useRouter();
  const canViewReceiving = useUserPermission(PERMISSIONS.RECEIVING_VIEW);
  const canConfirmReceiving = useUserPermission(PERMISSIONS.RECEIVING_CONFIRM);
  const canViewRma = useUserPermission(PERMISSIONS.RMA_VIEW);
  const [queue, setQueue] = React.useState<QueueRow[]>([]);
  const [loadState, setLoadState] = React.useState<ResourceLoadState>({ status: "loading" });
  const loading = loadState.status === "loading";
  const loadError = getResourceLoadError(loadState);
  const [search, setSearch] = useStickyState("receive-check.search", "");
  const {
    columns: receivingColumns,
    isVisible,
    toggleColumn,
    resetColumns,
    visibleCount,
    hiddenCount,
    isCustomized,
  } = useTableColumns("receiving.columns.v1", RECEIVING_COLUMNS);

  const fetchQueue = React.useCallback(async () => {
    try {
      setLoadState({ status: "loading" });
      const receivingRes = canViewReceiving ? await fetch("/api/receiving") : null;
      const receivingJson = receivingRes ? await receivingRes.json().catch(() => null) : null;
      if (receivingRes && !receivingRes.ok) {
        throw new Error(receivingJson?.error || "Couldn't load returns to receive. Try again.");
      }

      const rows: QueueRow[] = (Array.isArray(receivingJson?.data) ? receivingJson.data : []).map((rma: any) => {
        const needsReview = rma.status === "INSPECTION_IN_PROGRESS" && !rma.receivingClosed;
        return {
          id: rma.id,
          orderId: rma.orderId || "",
          rmaNumber: rma.rmaNumber,
          returnRequestId: rma.returnRequestId,
          buyerUsername: rma.buyerUsername,
          accountName: rma.ebayAccount?.accountName || "",
          carrier: rma.carrier,
          trackingNumber: rma.trackingNumber,
          trackingStatus: rma.trackingStatus,
          itemCount: rma.lineItems?.length ?? 0,
          status: rma.status,
          priority: rma.priority,
          legacyNote: needsReview
            ? rma.legacyRecovery?.state === "REOPENABLE"
              ? "Earlier check-in needs to be closed"
              : "An administrator needs to review this return."
            : undefined,
        };
      });
      setQueue(rows);
      setLoadState({ status: "ready" });
    } catch (e) {
      console.error("Failed to load receive and check queue:", e);
      setLoadState({
        status: "unavailable",
        message: e instanceof Error ? e.message : "Couldn't load returns. Try again.",
      });
    }
  }, [canViewReceiving]);

  React.useEffect(() => {
    fetchQueue();
  }, [fetchQueue]);

  const query = search.trim().toLowerCase();
  const filtered = queue.filter((row) => {
    if (!query) return true;
    return [row.orderId, row.rmaNumber, row.returnRequestId, row.buyerUsername, row.accountName, row.trackingNumber].some((value) =>
      (value || "").toLowerCase().includes(query)
    );
  });

  const {
    page,
    setPage,
    pageSize,
    total,
    totalPages,
    pageItems,
  } = useClientPagination(filtered, query, 25);

  const handleSearch = (event: React.FormEvent) => {
    event.preventDefault();
    const [firstMatch] = filtered;
    if (filtered.length === 1 && firstMatch) router.push(`/receiving/${firstMatch.id}`);
  };

  return (
    <AppShell>
      <div className="mx-auto flex w-full max-w-[1680px] flex-col gap-6">
        <h1 className="type-page-title">Receive &amp; check</h1>

        <Card>
          <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <CardTitle>Returns ({loadError ? "—" : filtered.length})</CardTitle>
            <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:justify-end">
              <form onSubmit={handleSearch} className="flex flex-1 gap-2 sm:flex-initial">
                <Input
                  aria-label="Search returns to receive or check"
                  placeholder="Search by eBay order, return ID, or tracking"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  className="w-full sm:w-80"
                />
                <Button type="submit" variant="outline" className="shrink-0 gap-2">
                  <Search className="h-4 w-4" aria-hidden="true" />
                  Find
                </Button>
              </form>
              <ColumnVisibilityMenu
                columns={receivingColumns}
                isVisible={isVisible}
                onToggle={toggleColumn}
                onReset={resetColumns}
                hiddenCount={hiddenCount}
                isCustomized={isCustomized}
                className="h-9"
              />
            </div>
          </CardHeader>
          <Table caption="Returns to receive and check">
            <TableHeader>
              <TableRow>
                <TableHead>eBay order</TableHead>
                {isVisible("account") && <TableHead>eBay account</TableHead>}
                {isVisible("tracking") && <TableHead>Delivery company / tracking</TableHead>}
                {isVisible("items") && <TableHead className="text-right">Items</TableHead>}
                {isVisible("status") && <TableHead>Status</TableHead>}
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableSkeletonRows columns={visibleCount} label="Loading returns" />
              ) : loadError ? (
                <TableStateRow colSpan={visibleCount}>
                  <div className="flex flex-col items-center gap-3">
                    <span role="alert" className="text-sm text-destructive">{loadError}</span>
                    <Button variant="outline" size="sm" onClick={fetchQueue}>Try again</Button>
                  </div>
                </TableStateRow>
              ) : filtered.length === 0 ? (
                <TableStateRow colSpan={visibleCount} className="text-sm text-muted-foreground">
                  <CheckCircle aria-hidden="true" className="mx-auto mb-2 h-5 w-5 text-success" />
                  {query ? "No returns match your search." : "No returns are waiting."}
                </TableStateRow>
              ) : (
                pageItems.map((row) => {
                  const detailHref = canViewRma ? `/rma/${row.id}` : `/receiving/${row.id}`;
                  const trackingLabel =
                    row.trackingStatus && row.trackingStatus !== "UNKNOWN"
                      ? formatDisplayValue(row.trackingStatus)
                      : null;
                  return (
                    <TableRow key={row.id}>
                      <TableCell className="font-medium whitespace-nowrap">
                        <Link
                          href={detailHref}
                          className="hover:underline inline-flex items-center gap-1.5 font-semibold text-foreground hover:text-primary whitespace-nowrap"
                        >
                          {row.orderId ? `Order #${row.orderId}` : "Return"}
                        </Link>
                      </TableCell>
                      {isVisible("account") && <TableCell>{row.accountName}</TableCell>}
                      {isVisible("tracking") && (
                        <TableCell>
                          <Link href={detailHref} className="group block">
                            <div className="text-sm text-foreground group-hover:text-primary group-hover:underline">
                              {row.carrier || "—"}
                              {trackingLabel ? ` · ${trackingLabel}` : ""}
                            </div>
                            <div className="font-mono text-xs tabular-nums text-muted-foreground">{row.trackingNumber || "—"}</div>
                          </Link>
                        </TableCell>
                      )}
                      {isVisible("items") && (
                        <TableCell className="text-right tabular-nums">
                          {formatItemCount(row.itemCount)}
                        </TableCell>
                      )}
                      {isVisible("status") && (
                        <TableCell>
                          <Link href={detailHref} className="inline-block hover:opacity-80">
                            <RmaStatusBadge status={row.status} />
                          </Link>
                          {row.priority && row.priority !== "NORMAL" && (
                            <div className="mt-1 text-xs text-muted-foreground">
                              {row.priority.replaceAll("_", " ").toLowerCase().replace(/^./, (letter) => letter.toUpperCase())}
                            </div>
                          )}
                          {row.legacyNote && (
                            <div className="mt-1 text-xs text-warning">{row.legacyNote}</div>
                          )}
                        </TableCell>
                      )}
                      <TableCell className="text-right">
                        <Button asChild size="sm" className="gap-2">
                          <Link href={`/receiving/${row.id}`}>
                            {row.status === "REQUIRE_NEW_CHECKIN_IMAGES"
                              ? canConfirmReceiving ? "Upload new photos" : "View check-in"
                              : row.legacyNote
                                ? canConfirmReceiving ? "Review check-in" : "View check-in"
                                : canConfirmReceiving ? "Check in" : "View check-in"}
                            <ArrowRight className="h-3 w-3" aria-hidden="true" />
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
            noun="returns"
            onPageChange={setPage}
            loading={loading || Boolean(loadError)}
          />
        </Card>
      </div>
    </AppShell>
  );
}
