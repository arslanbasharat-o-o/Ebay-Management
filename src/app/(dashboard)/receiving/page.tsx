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
import { Barcode, Truck, ArrowRight, RefreshCw, CheckCircle } from "lucide-react";
import { useUserRole } from "@/components/layout/RoleContext";
import { hasPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { getResourceLoadError, type ResourceLoadState } from "@/lib/ui/resource-state";

function formatItemCount(count: number | undefined, noun = "item") {
  const quantity = count || 1;
  return `${quantity} ${noun}${quantity === 1 ? "" : "s"}`;
}

export default function ReceivingQueuePage() {
  const router = useRouter();
  const role = useUserRole();
  const canConfirmReceiving = role ? hasPermission(role, PERMISSIONS.RECEIVING_CONFIRM) : false;
  const [queue, setQueue] = React.useState<any[]>([]);
  const [loadState, setLoadState] = React.useState<ResourceLoadState>({ status: "loading" });
  const loading = loadState.status === "loading";
  const loadError = getResourceLoadError(loadState);
  const [manualBarcode, setManualBarcode] = React.useState("");

  const fetchQueue = async () => {
    try {
      setLoadState({ status: "loading" });
      const res = await fetch("/api/receiving");
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || "Couldn't load returns to check in. Try again.");
      setQueue(Array.isArray(json?.data) ? json.data : []);
      setLoadState({ status: "ready" });
    } catch (e) {
      console.error("Failed to load receiving queue:", e);
      setLoadState({
        status: "unavailable",
        message: e instanceof Error ? e.message : "Couldn't load returns to check in. Try again.",
      });
    }
  };

  React.useEffect(() => {
    fetchQueue();
  }, []);

  // Hands-free USB Keyboard Wedge Barcode Scanner integration
  useBarcodeScanner({
    onScan: (classified) => {
      if (classified.type === "RMA_NUMBER") {
        // Direct jump to receiving workstation for scanned RMA
        const match = queue.find((r) => r.rmaNumber === classified.cleanedValue);
        if (match) {
          router.push(`/receiving/${match.id}`);
        }
      }
    },
  });

  const handleManualSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const query = manualBarcode.trim().toUpperCase();
    const match = queue.find(
      (r) =>
        r.rmaNumber.toUpperCase() === query ||
        r.trackingNumber?.toUpperCase() === query ||
        r.returnRequestId?.toUpperCase() === query
    );
    if (match) {
      router.push(`/receiving/${match.id}`);
    }
  };

  return (
    <AppShell>
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-6">
        <div>
          <h1 className="text-3xl font-medium tracking-tight">Check in returns</h1>
        </div>

        {/* Scan Banner */}
        <Card className="border-primary/20 bg-primary/[0.03]">
          <CardContent className="p-4 flex flex-col md:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-md border border-border bg-background text-primary">
                <Barcode className="h-5 w-5" />
              </div>
              <div>
                <div className="text-sm font-medium">Find a return</div>
              </div>
            </div>

            <form onSubmit={handleManualSearch} className="flex gap-2 w-full md:w-auto">
              <Input
                placeholder="Return number or tracking number"
                value={manualBarcode}
                onChange={(e) => setManualBarcode(e.target.value)}
                className="w-full md:w-64"
              />
              <Button type="submit" size="sm" className="px-4">
                Find return
              </Button>
            </form>
          </CardContent>
        </Card>

        {/* Inbound Parcels Queue */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle className="text-base font-medium flex items-center gap-2">
              <Truck className="h-4 w-4 text-muted-foreground" />
              Returns to check in ({queue.length})
            </CardTitle>
            <Button variant="ghost" size="sm" onClick={fetchQueue} aria-label="Refresh check-in list">
              <RefreshCw className="h-4 w-4" />
            </Button>
          </CardHeader>
          <Table caption="Returns awaiting receiving" className="min-w-[52rem] [&_th]:whitespace-nowrap [&_td]:whitespace-nowrap">
            <TableHeader>
              <TableRow>
                <TableHead>Return number</TableHead>
                <TableHead>eBay account</TableHead>
                <TableHead>Delivery company / tracking</TableHead>
                <TableHead className="text-right">Items expected</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                    <TableCell colSpan={6} className="py-8 text-center text-sm text-muted-foreground">
                    Loading returns to check in…
                  </TableCell>
                </TableRow>
              ) : loadError ? (
                <TableRow>
                  <TableCell colSpan={6} className="py-8 text-center">
                    <div className="flex flex-col items-center gap-3">
                      <span role="alert" className="text-sm text-destructive">{loadError}</span>
                      <Button variant="outline" size="sm" onClick={fetchQueue}>Try again</Button>
                    </div>
                  </TableCell>
                </TableRow>
              ) : queue.length === 0 ? (
                <TableRow>
                    <TableCell colSpan={6} className="py-8 text-center text-sm text-muted-foreground">
                    <CheckCircle className="mx-auto mb-2 h-5 w-5 text-emerald-600" />
                    No returns are ready to check in.
                  </TableCell>
                </TableRow>
              ) : (
                queue.map((rma) => {
                  const hasOutstandingUnits = (rma.lineItems || []).some(
                    (line: any) => (line.receivedQuantity ?? 0) < line.expectedQuantity
                  );
                  const isLegacyReceiving = rma.status === "INSPECTION_IN_PROGRESS" && !rma.receivingClosed;
                  const legacyReopenable = rma.legacyRecovery?.state === "REOPENABLE";
                  const openRmaDetails = rma.receivingClosed || (rma.status === "RECEIVED" && !hasOutstandingUnits);
                  const actionHref = isLegacyReceiving
                    ? `/receiving/${rma.id}`
                    : openRmaDetails
                      ? `/rma/${rma.id}`
                      : `/receiving/${rma.id}`;
                  return (
                  <TableRow key={rma.id} className="hover:bg-muted/50">
                    <TableCell className="font-semibold font-mono text-primary">{rma.rmaNumber}</TableCell>
                    <TableCell>{rma.ebayAccount?.accountName}</TableCell>
                    <TableCell>
                      <div className="text-sm">{rma.carrier}</div>
                      <div className="font-mono text-xs tabular-nums text-muted-foreground">{rma.trackingNumber || "—"}</div>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{formatItemCount(rma.lineItems?.length)}</TableCell>
                    <TableCell>
                      <RmaStatusBadge status={rma.status} />
                      {isLegacyReceiving && (
                        <div className={`mt-1 text-xs ${legacyReopenable ? "text-amber-700 dark:text-amber-300" : "text-destructive"}`}>
                          {legacyReopenable ? "Earlier check-in needs to be closed" : "An administrator needs to review this return."}
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button asChild size="sm" className="gap-2">
                        <Link href={actionHref}>
                          {!canConfirmReceiving
                            ? "View check-in"
                            : rma.receivingClosed
                            ? "View completed check-in"
                            : isLegacyReceiving
                              ? legacyReopenable ? "Review earlier check-in" : "An administrator needs to review this return."
                              : openRmaDetails ? "View return" : "Check in return"}
                          <ArrowRight className="h-3 w-3" />
                        </Link>
                      </Button>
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
