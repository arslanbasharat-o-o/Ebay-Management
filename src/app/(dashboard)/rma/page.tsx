"use client";

import * as React from "react";
import Link from "next/link";
import { AppShell } from "@/components/layout/AppShell";
import { useUserPermission, useUserRole } from "@/components/layout/RoleContext";
import { RmaStatusBadge } from "@/components/rma/RmaStatusBadge";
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
import { Plus, Search, AlertTriangle } from "lucide-react";
import { formatTimestamp } from "@/lib/utils";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { getResourceLoadError, type ResourceLoadState } from "@/lib/ui/resource-state";
import { useStickyState } from "@/lib/ui/use-sticky-state";
import { TableSkeletonRows } from "@/components/ui/skeleton";

function formatItemCount(count: number | undefined, noun = "item") {
  const quantity = count || 1;
  return `${quantity} ${noun}${quantity === 1 ? "" : "s"}`;
}

export default function RmaListPage() {
  const role = useUserRole();
  const canCreateRma = useUserPermission(PERMISSIONS.RMA_CREATE);
  const canViewAccounts = useUserPermission(PERMISSIONS.EBAY_ACCOUNT_VIEW);
  const [rmas, setRmas] = React.useState<any[]>([]);
  const [accounts, setAccounts] = React.useState<{ id: string; accountName: string; accountCode: string }[]>([]);
  const [loadState, setLoadState] = React.useState<ResourceLoadState>({ status: "loading" });
  const loading = loadState.status === "loading";
  const loadError = getResourceLoadError(loadState);
  const [search, setSearch] = useStickyState("rma.search", "");
  const [statusFilter, setStatusFilter] = useStickyState("rma.statusFilter", "ALL");
  const [accountFilter, setAccountFilter] = useStickyState("rma.accountFilter", "ALL");
  const requestId = React.useRef(0);

  React.useEffect(() => {
    if (!canViewAccounts) return;
    fetch("/api/accounts")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const active = (data?.accounts || []).filter((a: any) => a.isActive);
        setAccounts(active);
      })
      .catch(() => {});
  }, [canViewAccounts]);

  const fetchRmas = React.useCallback(async () => {
    const currentRequestId = ++requestId.current;
    try {
      setLoadState({ status: "loading" });
      const params = new URLSearchParams();
      if (search) params.set("q", search);
      if (statusFilter !== "ALL") params.set("status", statusFilter);
      if (accountFilter !== "ALL") params.set("accountId", accountFilter);

      const res = await fetch(`/api/rma?${params.toString()}`);
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || "Couldn't load the returns. Try again.");
      if (currentRequestId !== requestId.current) return;
      setRmas(Array.isArray(json?.data) ? json.data : []);
      setLoadState({ status: "ready" });
    } catch (e) {
      if (currentRequestId !== requestId.current) return;
      console.error("Failed to load RMAs:", e);
      setLoadState({
        status: "unavailable",
        message: e instanceof Error ? e.message : "Couldn't load the returns. Try again.",
      });
    }
  }, [search, statusFilter, accountFilter]);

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
          {canCreateRma && (
            <Button asChild className="gap-2">
              <Link href="/rma/new">
                <Plus className="h-4 w-4" aria-hidden="true" />
                New return
              </Link>
            </Button>
          )}
        </div>

        {/* Filters and Search Bar */}
        <Card>
          <CardContent className="p-4 flex flex-col md:flex-row gap-4 items-center justify-between">
            <div className="relative w-full md:w-96">
              <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" aria-hidden="true" />
              <Input
                aria-label="Search returns"
                placeholder="Return, order, eBay request, or tracking"
                className="pl-9"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <div className="flex flex-col sm:flex-row gap-3 w-full md:w-auto">
              {canViewAccounts && accounts.length > 0 && (
                <div className="w-full sm:w-56">
                  <SearchableSelect
                    aria-label="Filter returns by eBay account"
                    value={accountFilter}
                    onChange={(val) => setAccountFilter(val)}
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
              <div className="w-full sm:w-56">
                <SearchableSelect
                  aria-label="Filter returns by status"
                  value={statusFilter}
                  onChange={(val) => setStatusFilter(val)}
                  placeholder="Filter by status"
                  searchPlaceholder="Search status..."
                  options={[
                    { value: "ALL", label: "All statuses" },
                    { value: "ACCEPTED", label: "Accepted" },
                    { value: "IN_TRANSIT", label: "In transit" },
                    { value: "DELIVERED_AWAITING_PHYSICAL_RECEIPT", label: "Ready to check in" },
                    { value: "RECEIVED", label: "Checked in" },
                    { value: "INSPECTION_IN_PROGRESS", label: "Being checked" },
                    { value: "AWAITING_SUPPLIER_APPROVAL", label: "Waiting for admin approval" },
                    { value: "COMPLETED", label: "Complete" },
                    { value: "CANCELLED", label: "Canceled" },
                  ]}
                />
              </div>
            </div>
          </CardContent>
        </Card>

        {/* RMA Data Table */}
        <Card>
          <Table caption="Returns" className="min-w-[58rem]">
            <TableHeader>
              <TableRow>
                <TableHead>Return number</TableHead>
                <TableHead>eBay account</TableHead>
                <TableHead>eBay return / order number</TableHead>
                <TableHead>Buyer eBay name</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Items</TableHead>
                <TableHead>Delivery company / tracking</TableHead>
                <TableHead>Date created</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableSkeletonRows columns={8} label="Loading returns" />
              ) : loadError ? (
                <TableStateRow colSpan={8}>
                  <div className="flex flex-col items-center gap-3">
                    <span role="alert" className="text-sm text-destructive">{loadError}</span>
                    <Button variant="outline" size="sm" onClick={fetchRmas}>Try again</Button>
                  </div>
                </TableStateRow>
              ) : rmas.length === 0 ? (
                <TableStateRow colSpan={8} className="text-sm text-muted-foreground">
                  No returns match these filters. Clear filters or create a return to begin.
                </TableStateRow>
              ) : (
                rmas.map((rma) => (
                  <TableRow key={rma.id}>
                    <TableCell className="font-medium text-primary">
                      <Link href={`/rma/${rma.id}`} className="hover:underline flex items-center gap-1">
                        {rma.rmaNumber}
                        {rma.duplicateWarningFlag && (
                          <span title="This tracking number is already linked to an active return.">
                            <AlertTriangle className="h-3.5 w-3.5 text-warning" aria-hidden="true" />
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
                      {formatTimestamp(rma.createdAt, "yyyy-MM-dd")}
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
