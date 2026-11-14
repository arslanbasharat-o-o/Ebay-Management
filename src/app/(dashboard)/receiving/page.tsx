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

export default function ReceivingQueuePage() {
  const router = useRouter();
  const [queue, setQueue] = React.useState<any[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [manualBarcode, setManualBarcode] = React.useState("");

  const fetchQueue = async () => {
    try {
      setLoading(true);
      const res = await fetch("/api/receiving");
      if (res.ok) {
        const json = await res.json();
        setQueue(json.data || []);
      }
    } catch (e) {
      console.error("Failed to load receiving queue:", e);
    } finally {
      setLoading(false);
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
      <div className="flex flex-col gap-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Warehouse Physical Receiving Dock</h1>
          <p className="text-sm text-muted-foreground">
            Record returned packages and move received items to quarantine. Carrier status does not confirm physical receipt.
          </p>
        </div>

        {/* Scan Banner */}
        <Card className="border-primary/40 bg-primary/5">
          <CardContent className="p-4 flex flex-col md:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-full bg-primary/10 text-primary">
                <Barcode className="h-6 w-6" />
              </div>
              <div>
                <div className="font-semibold text-sm">Scan or look up a package</div>
                <div className="text-xs text-muted-foreground">
                  Scan a shipping label or RMA barcode, or enter the tracking number.
                </div>
              </div>
            </div>

            <form onSubmit={handleManualSearch} className="flex gap-2 w-full md:w-auto">
              <Input
                placeholder="Or type barcode / tracking..."
                value={manualBarcode}
                onChange={(e) => setManualBarcode(e.target.value)}
                className="w-full md:w-64"
              />
              <Button type="submit" size="sm">
                Lookup
              </Button>
            </form>
          </CardContent>
        </Card>

        {/* Inbound Parcels Queue */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle className="text-base flex items-center gap-2">
              <Truck className="h-4 w-4" />
              Inbound Packages Queue ({queue.length})
            </CardTitle>
            <Button variant="ghost" size="sm" onClick={fetchQueue}>
              <RefreshCw className="h-4 w-4" />
            </Button>
          </CardHeader>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>RMA Number</TableHead>
                <TableHead>eBay Account</TableHead>
                <TableHead>Carrier / Tracking</TableHead>
                <TableHead>Expected Items</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-center py-8 text-muted-foreground">
                    Loading receiving queue...
                  </TableCell>
                </TableRow>
              ) : queue.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-center py-8 text-muted-foreground">
                    <CheckCircle className="h-6 w-6 mx-auto mb-2 text-emerald-500" />
                    No packages pending physical receipt. Receiving queue is clear.
                  </TableCell>
                </TableRow>
              ) : (
                queue.map((rma) => (
                  <TableRow key={rma.id} className="hover:bg-muted/50">
                    <TableCell className="font-semibold font-mono text-primary">{rma.rmaNumber}</TableCell>
                    <TableCell>{rma.ebayAccount?.accountName}</TableCell>
                    <TableCell>
                      <div className="text-xs font-semibold">{rma.carrier}</div>
                      <div className="text-xs font-mono text-muted-foreground">{rma.trackingNumber || "—"}</div>
                    </TableCell>
                    <TableCell>{rma.lineItems?.length || 1} line item(s)</TableCell>
                    <TableCell>
                      <RmaStatusBadge status={rma.status} />
                    </TableCell>
                    <TableCell className="text-right">
                      <Link href={`/receiving/${rma.id}`}>
                        <Button size="sm" className="gap-1">
                          Receive
                          <ArrowRight className="h-3 w-3" />
                        </Button>
                      </Link>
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
