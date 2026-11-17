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
  TableStateRow,
} from "@/components/ui/table";
import { useBarcodeScanner } from "@/lib/scanner/barcode-scanner";
import { Barcode, Truck, ArrowRight, CheckCircle } from "lucide-react";
import { useUserPermission, useUserRole } from "@/components/layout/RoleContext";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { getResourceLoadError, type ResourceLoadState } from "@/lib/ui/resource-state";
import { TableSkeletonRows } from "@/components/ui/skeleton";

function formatItemCount(count: number | undefined, noun = "item") {
  const quantity = count || 1;
  return `${quantity} ${noun}${quantity === 1 ? "" : "s"}`;
}

export default function ReceivingQueuePage() {
  const router = useRouter();
  const role = useUserRole();
  const canConfirmReceiving = useUserPermission(PERMISSIONS.RECEIVING_CONFIRM);
  const [queue, setQueue] = React.useState<any[]>([]);
  const [loadState, setLoadState] = React.useState<ResourceLoadState>({ status: "loading" });
  const loading = loadState.status === "loading";
  const loadError = getResourceLoadError(loadState);
  const [manualBarcode, setManualBarcode] = React.useState("");
  const [searchMessage, setSearchMessage] = React.useState<string | null>(null);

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
        } else {
          setSearchMessage(`${classified.cleanedValue} isn't in the check-in queue. Type the number to search manually.`);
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
      setSearchMessage(null);
      router.push(`/receiving/${match.id}`);
      return;
    }
    setSearchMessage(
      query
        ? `No return in the check-in queue matches "${manualBarcode.trim()}". It may already be checked in.`
        : "Enter a return or tracking number."
    );
  };

  return (
    <AppShell>
      <div className="mx-auto flex w-full max-w-[1680px] flex-col gap-6">
        <div>
          <h1 className="type-page-title">Check in returns</h1>
        </div>

        {/* Scan Banner */}
        <Card className="border-primary/20 bg-primary/[0.03]">
          <CardContent className="flex flex-col items-stretch justify-between gap-4 p-4 sm:flex-row sm:items-center">
            <div className="flex items-center gap-3">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-border bg-background text-primary">
                <Barcode aria-hidden="true" className="size-5" />
              </div>
              <div>
                <p className="text-sm font-medium">Find a return</p>
                <p className="text-xs text-muted-foreground">Scan a barcode or type the return number.</p>
              </div>
            </div>

            <form onSubmit={handleManualSearch} className="flex w-full flex-col gap-2 sm:w-auto">
              <div className="flex w-full gap-2">
                <Input
                  aria-label="Find a return by number or tracking number"
                  placeholder="Return or tracking number"
                  value={manualBarcode}
                  onChange={(e) => {
                    setManualBarcode(e.target.value);
                    setSearchMessage(null);
                  }}
                  className="w-full sm:w-64"
                />
                <Button type="submit" className="shrink-0 px-4">
                  Find return
                </Button>
              </div>
              {searchMessage && (
                <p role="status" className="text-xs text-destructive">{searchMessage}</p>
              )}
            </form>
          </CardContent>
        </Card>

        {/* Inbound Parcels Queue */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Truck className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              Returns to check in ({queue.length})
            </CardTitle>
          </CardHeader>
          <Table caption="Returns to check in" className="min-w-[52rem]">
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
                <TableSkeletonRows columns={6} label="Loading returns to check in" />
              ) : loadError ? (
                <TableStateRow colSpan={6}>
                  <div className="flex flex-col items-center gap-3">
                    <span role="alert" className="text-sm text-destructive">{loadError}</span>
                    <Button variant="outline" size="sm" onClick={fetchQueue}>Try again</Button>
                  </div>
                </TableStateRow>
              ) : queue.length === 0 ? (
                <TableStateRow colSpan={6} className="text-sm text-muted-foreground">
                  <CheckCircle aria-hidden="true" className="mx-auto mb-2 h-5 w-5 text-success" />
                  No returns are waiting to be checked in. Scan an incoming tracking number or return label to receive a parcel.
                </TableStateRow>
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
                  <TableRow key={rma.id}>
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
                        <div className={`mt-1 text-xs ${legacyReopenable ? "text-warning" : "text-destructive"}`}>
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
        </Card>
      </div>
    </AppShell>
  );
}
