"use client";

import * as React from "react";
import Link from "next/link";
import { AppShell } from "@/components/layout/AppShell";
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

export default function RmaListPage() {
  const [rmas, setRmas] = React.useState<any[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [search, setSearch] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState("ALL");

  const fetchRmas = React.useCallback(async () => {
    try {
      setLoading(true);
      const params = new URLSearchParams();
      if (search) params.set("q", search);
      if (statusFilter !== "ALL") params.set("status", statusFilter);

      const res = await fetch(`/api/rma?${params.toString()}`);
      if (res.ok) {
        const json = await res.json();
        setRmas(json.data || []);
      }
    } catch (e) {
      console.error("Failed to load RMAs:", e);
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter]);

  React.useEffect(() => {
    const timer = setTimeout(fetchRmas, 250);
    return () => clearTimeout(timer);
  }, [fetchRmas]);

  return (
    <AppShell>
      <div className="flex flex-col gap-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">RMA Management</h1>
            <p className="text-sm text-muted-foreground">
              Centralized multi-account eBay return lifecycle management
            </p>
          </div>
          <Link href="/rma/new">
            <Button className="gap-2">
              <Plus className="h-4 w-4" />
              New RMA Intake
            </Button>
          </Link>
        </div>

        {/* Filters and Search Bar */}
        <Card>
          <CardContent className="p-4 flex flex-col md:flex-row gap-4 items-center justify-between">
            <div className="relative w-full md:w-96">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Search RMA #, return ID, order, tracking..."
                className="pl-9"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <div className="flex items-center gap-2 w-full md:w-auto">
              <select
                className="h-9 px-3 rounded-md border text-sm bg-background"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                <option value="ALL">All Statuses</option>
                <option value="ACCEPTED">Accepted</option>
                <option value="IN_TRANSIT">In Transit</option>
                <option value="DELIVERED_AWAITING_PHYSICAL_RECEIPT">Delivered (Pending Receipt)</option>
                <option value="RECEIVED">Received in Quarantine</option>
                <option value="INSPECTION_IN_PROGRESS">Inspection in Progress</option>
                <option value="COMPLETED">Completed</option>
                <option value="CANCELLED">Cancelled</option>
              </select>
              <Button variant="outline" size="sm" onClick={fetchRmas}>
                <RotateCcw className="h-4 w-4" />
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* RMA Data Table */}
        <Card>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>RMA Number</TableHead>
                <TableHead>eBay Account</TableHead>
                <TableHead>Return ID / Order</TableHead>
                <TableHead>Buyer</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Lines</TableHead>
                <TableHead>Carrier / Tracking</TableHead>
                <TableHead>Date Created</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={8} className="text-center py-8 text-muted-foreground">
                    Loading return records...
                  </TableCell>
                </TableRow>
              ) : rmas.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="text-center py-8 text-muted-foreground">
                    No RMA records found matching filter criteria.
                  </TableCell>
                </TableRow>
              ) : (
                rmas.map((rma) => (
                  <TableRow key={rma.id} className="hover:bg-muted/50 cursor-pointer">
                    <TableCell className="font-semibold text-primary">
                      <Link href={`/rma/${rma.id}`} className="hover:underline flex items-center gap-1">
                        {rma.rmaNumber}
                        {rma.duplicateWarningFlag && (
                          <span title="Duplicate tracking warning flagged">
                            <AlertTriangle className="h-3.5 w-3.5 text-amber-500" />
                          </span>
                        )}
                      </Link>
                    </TableCell>
                    <TableCell>{rma.ebayAccount?.accountName || "Unknown"}</TableCell>
                    <TableCell>
                      <div className="text-xs font-mono">{rma.returnRequestId}</div>
                      <div className="text-xs text-muted-foreground">{rma.orderId}</div>
                    </TableCell>
                    <TableCell>{rma.buyerUsername}</TableCell>
                    <TableCell>
                      <RmaStatusBadge status={rma.status} />
                    </TableCell>
                    <TableCell>{rma.lineItems?.length || 1} lines</TableCell>
                    <TableCell>
                      <div className="text-xs font-mono">{rma.carrier || "—"}</div>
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
