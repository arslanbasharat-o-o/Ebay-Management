"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AppShell } from "@/components/layout/AppShell";
import { RmaStatusBadge } from "@/components/rma/RmaStatusBadge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from "@/components/ui/table";
import { useBarcodeScanner } from "@/lib/scanner/barcode";
import { Barcode, Search, ArrowRight, RefreshCw, CheckCircle, ShieldAlert } from "lucide-react";

export default function InspectionQueuePage() {
  const router = useRouter();
  const [queue, setQueue] = React.useState<any[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [search, setSearch] = React.useState("");

  const fetchQueue = async () => {
    try {
      setLoading(true);
      const res = await fetch("/api/inspection/queue");
      if (res.ok) {
        const json = await res.json();
        setQueue(json.data || []);
      }
    } catch (e) {
      console.error("Failed to load inspection queue:", e);
    } finally {
      setLoading(false);
    }
  };

  React.useEffect(() => {
    fetchQueue();
  }, []);

  // Keyboard wedge barcode scanner integration
  useBarcodeScanner({
    onScan: (classified) => {
      if (classified.type === "RMA_NUMBER") {
        const match = queue.find(
          (r) => (r.rmaNumber || "").toUpperCase() === classified.cleanedValue.toUpperCase()
        );
        if (match) {
          router.push(`/inspection/${match.rmaId || match.id}`);
        }
      }
    },
  });

  const filtered = queue.filter((r) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      (r.rmaNumber || "").toLowerCase().includes(q) ||
      (r.trackingNumber || "").toLowerCase().includes(q) ||
      (r.ebayAccountName || r.ebayAccount?.accountName || "").toLowerCase().includes(q)
    );
  });

  return (
    <AppShell>
      <div className="flex flex-col gap-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Inspection queue</h1>
          <p className="text-sm text-muted-foreground">
            Review received items, record findings, and recommend a disposition.
          </p>
        </div>

        {/* Scan & Search Bar */}
        <Card className="border-indigo-500/30 bg-indigo-500/5">
          <CardContent className="p-4 flex flex-col md:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-full bg-indigo-500/10 text-indigo-600">
                <Barcode className="h-6 w-6" />
              </div>
              <div>
                <div className="font-semibold text-sm">Scan or search</div>
                <div className="text-xs text-muted-foreground">
                  Scan an RMA barcode or search by RMA or tracking number.
                </div>
              </div>
            </div>

            <div className="flex gap-2 w-full md:w-auto">
              <Input
                placeholder="Filter by RMA / tracking..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full md:w-64"
              />
              <Button variant="ghost" size="sm" onClick={fetchQueue}>
                <RefreshCw className="h-4 w-4" />
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* Queue Table */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center justify-between">
              <span>Pending Inspections ({filtered.length})</span>
            </CardTitle>
          </CardHeader>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>RMA Number</TableHead>
                <TableHead>eBay Account</TableHead>
                <TableHead>Line Items</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Priority</TableHead>
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-center py-8 text-muted-foreground">
                    Loading inspection queue...
                  </TableCell>
                </TableRow>
              ) : filtered.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-center py-8 text-muted-foreground">
                    <CheckCircle className="h-6 w-6 mx-auto mb-2 text-emerald-500" />
                    All received packages have been inspected. Inspection queue is clear.
                  </TableCell>
                </TableRow>
              ) : (
                filtered.map((rma) => {
                  const targetId = rma.rmaId || rma.id;
                  return (
                    <TableRow key={targetId} className="hover:bg-muted/50">
                      <TableCell className="font-semibold font-mono text-primary">
                        {rma.rmaNumber}
                      </TableCell>
                      <TableCell>{rma.ebayAccountName || rma.ebayAccount?.accountName}</TableCell>
                      <TableCell>
                        <span className="text-xs bg-muted px-2 py-0.5 rounded font-mono">
                          {rma.inspectedItemsCount ?? 0} / {rma.totalLineItems ?? rma.lineItems?.length ?? 0} inspected
                        </span>
                      </TableCell>
                      <TableCell>
                        <RmaStatusBadge status={rma.status} />
                      </TableCell>
                      <TableCell>
                        <span className="text-xs font-semibold px-2 py-0.5 rounded bg-muted">
                          {rma.priority || "NORMAL"}
                        </span>
                      </TableCell>
                      <TableCell className="text-right">
                        <Link href={`/inspection/${targetId}`}>
                          <Button size="sm" className="gap-1">
                            Inspect
                            <ArrowRight className="h-3 w-3" />
                          </Button>
                        </Link>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </Card>
      </div>
    </AppShell>
  );
}
