"use client";

import * as React from "react";
import Link from "next/link";
import { AppShell } from "@/components/layout/AppShell";
import { useUserRole } from "@/components/layout/RoleContext";
import { RmaStatusBadge } from "@/components/rma/RmaStatusBadge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from "@/components/ui/table";
import { Plus, Search, RotateCcw, AlertTriangle } from "lucide-react";
import { format } from "date-fns";
import { hasPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { getResourceLoadError, type ResourceLoadState } from "@/lib/ui/resource-state";

function formatItemCount(count: number | undefined, noun = "item") {
  const quantity = count || 1;
  return `${quantity} ${noun}${quantity === 1 ? "" : "s"}`;
}

export default function RmaListPage() {
  const role = useUserRole();
  const canCreateRma = role ? hasPermission(role, PERMISSIONS.RMA_CREATE) : false;
  const [rmas, setRmas] = React.useState<any[]>([]);
  const [loadState, setLoadState] = React.useState<ResourceLoadState>({ status: "loading" });
  const loading = loadState.status === "loading";
  const loadError = getResourceLoadError(loadState);
  const [search, setSearch] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState("ALL");
  const requestId = React.useRef(0);

  const fetchRmas = React.useCallback(async () => {
    const currentRequestId = ++requestId.current;
    try {
      setLoadState({ status: "loading" });
      const params = new URLSearchParams();
      if (search) params.set("q", search);
      if (statusFilter !== "ALL") params.set("status", statusFilter);

      const res = await fetch(`/api/rma?${params.toString()}`);
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || "We couldn't load the returns. Please try again.");
      if (currentRequestId !== requestId.current) return;
      setRmas(Array.isArray(json?.data) ? json.data : []);
      setLoadState({ status: "ready" });
    } catch (e) {
      if (currentRequestId !== requestId.current) return;
      console.error("Failed to load RMAs:", e);
      setLoadState({
        status: "unavailable",
        message: e instanceof Error ? e.message : "We couldn't load the returns. Please try again.",
      });
    }
  }, [search, statusFilter]);

  React.useEffect(() => {
    const timer = setTimeout(fetchRmas, 250);
    return () => {
      clearTimeout(timer);
      requestId.current += 1;
    };
  }, [fetchRmas]);

  return (
    <AppShell>
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-6">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <h1 className="text-3xl font-medium tracking-tight">Returns</h1>
          </div>
          {canCreateRma && (
            <Button asChild className="gap-2">
              <Link href="/rma/new">
                <Plus className="h-4 w-4" />
                New return
              </Link>
            </Button>
          )}
        </div>

        {/* Filters and Search Bar */}
        <Card>
          <CardContent className="p-4 flex flex-col md:flex-row gap-4 items-center justify-between">
            <div className="relative w-full md:w-96">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                aria-label="Search returns"
                placeholder="Return number, eBay request, order, or tracking number"
                className="pl-9"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <div className="flex items-center gap-2 w-full md:w-auto">
              <select
                className="h-9 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                <option value="ALL">All statuses</option>
                <option value="ACCEPTED">Accepted</option>
                <option value="IN_TRANSIT">In transit</option>
                <option value="DELIVERED_AWAITING_PHYSICAL_RECEIPT">Ready to check in</option>
                <option value="RECEIVED">Received</option>
                <option value="INSPECTION_IN_PROGRESS">Being checked</option>
                <option value="COMPLETED">Complete</option>
                <option value="CANCELLED">Canceled</option>
              </select>
              <Button variant="outline" size="sm" onClick={fetchRmas} aria-label="Refresh returns">
                <RotateCcw className="h-4 w-4" />
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* RMA Data Table */}
        <Card>
          <Table caption="Return records" className="min-w-[58rem] [&_th]:whitespace-nowrap [&_td]:whitespace-nowrap">
            <TableHeader>
              <TableRow>
                <TableHead>Return number</TableHead>
                <TableHead>eBay account</TableHead>
                <TableHead>Request / order number</TableHead>
                <TableHead>Buyer eBay name</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Items</TableHead>
                <TableHead>Delivery company / tracking</TableHead>
                <TableHead>Date created</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                    <TableCell colSpan={8} className="py-8 text-center text-sm text-muted-foreground">
                    Loading returns…
                  </TableCell>
                </TableRow>
              ) : loadError ? (
                <TableRow>
                  <TableCell colSpan={8} className="py-8 text-center">
                    <div className="flex flex-col items-center gap-3">
                      <span role="alert" className="text-sm text-destructive">{loadError}</span>
                      <Button variant="outline" size="sm" onClick={fetchRmas}>Try again</Button>
                    </div>
                  </TableCell>
                </TableRow>
              ) : rmas.length === 0 ? (
                <TableRow>
                    <TableCell colSpan={8} className="py-8 text-center text-sm text-muted-foreground">
                    No returns match these filters.
                  </TableCell>
                </TableRow>
              ) : (
                rmas.map((rma) => (
                  <TableRow key={rma.id} className="hover:bg-muted/50 cursor-pointer">
                    <TableCell className="font-medium text-primary">
                      <Link href={`/rma/${rma.id}`} className="hover:underline flex items-center gap-1">
                        {rma.rmaNumber}
                        {rma.duplicateWarningFlag && (
                          <span title="This tracking number is already linked to an active return.">
                            <AlertTriangle className="h-3.5 w-3.5 text-amber-500" />
                          </span>
                        )}
                      </Link>
                    </TableCell>
                    <TableCell>{rma.ebayAccount?.accountName || "Unknown"}</TableCell>
                    <TableCell>
                      <div className="font-mono text-xs">{rma.returnRequestId}</div>
                      <div className="text-xs text-muted-foreground">{rma.orderId}</div>
                    </TableCell>
                    <TableCell>{rma.buyerUsername}</TableCell>
                    <TableCell>
                      <RmaStatusBadge status={rma.status} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{formatItemCount(rma.lineItems?.length)}</TableCell>
                    <TableCell>
                      <div className="font-mono text-xs">{rma.carrier || "—"}</div>
                      <div className="text-xs text-muted-foreground truncate max-w-[120px]">
                        {rma.trackingNumber || "—"}
                      </div>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {format(new Date(rma.createdAt), "yyyy-MM-dd")}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </Card>
      </div>
    </AppShell>
  );
}
