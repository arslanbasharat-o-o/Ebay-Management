"use client";

import * as React from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { AppShell } from "@/components/layout/AppShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from "@/components/ui/table";
import {
  ArrowLeft,
  Barcode,
  Package,
  Truck,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Box,
  Ban,
  Clock,
  Check,
  Send,
  ShieldCheck,
  Layers,
} from "lucide-react";
import { useBarcodeScanner } from "@/lib/scanner/barcode";

export default function ShippingWorkstationDetailPage() {
  const params = useParams();
  const id = params?.id as string;
  const router = useRouter();

  const [shipment, setShipment] = React.useState<any>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  // Barcode Wedge Picking Input State
  const [scannedBarcode, setScannedBarcode] = React.useState("");
  const [pickLoading, setPickLoading] = React.useState(false);
  const [pickMessage, setPickMessage] = React.useState<{ text: string; type: "success" | "error" } | null>(null);
  const scanInputRef = React.useRef<HTMLInputElement>(null);

  // Packing Form States
  const [boxType, setBoxType] = React.useState("Medium Box");
  const [packageCount, setPackageCount] = React.useState(1);
  const [packageWeight, setPackageWeight] = React.useState("1.5");
  const [packingNotes, setPackingNotes] = React.useState("");
  const [packingLoading, setPackingLoading] = React.useState(false);

  // Dispatch Form States
  const [carrier, setCarrier] = React.useState("USPS");
  const [trackingNumber, setTrackingNumber] = React.useState("");
  const [dispatchNotes, setDispatchNotes] = React.useState("");
  const [dispatchLoading, setDispatchLoading] = React.useState(false);

  // Cancellation State
  const [showCancelModal, setShowCancelModal] = React.useState(false);
  const [cancelReason, setCancelReason] = React.useState("");
  const [cancelLoading, setCancelLoading] = React.useState(false);

  const fetchShipment = React.useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await fetch(`/api/shipping/${id}`);
      if (!res.ok) {
        const json = await res.json();
        throw new Error(json.error || "Failed to load shipment");
      }
      const json = await res.json();
      setShipment(json.data);
      if (json.data.carrier) setCarrier(json.data.carrier);
      if (json.data.trackingNumber) setTrackingNumber(json.data.trackingNumber);
    } catch (e: any) {
      setError(e.message || "Failed to load shipment");
    } finally {
      setLoading(false);
    }
  }, [id]);

  React.useEffect(() => {
    if (id) fetchShipment();
  }, [id, fetchShipment]);

  // Keep barcode input focused for hands-free warehouse scanning
  React.useEffect(() => {
    if (
      shipment &&
      (shipment.status === "PENDING" || shipment.status === "PARTIALLY_PICKED" || shipment.status === "PICKING")
    ) {
      scanInputRef.current?.focus();
    }
  }, [shipment]);

  // Hands-free USB Keyboard Wedge Barcode Scanner Listener (<50ms keystrokes)
  useBarcodeScanner({
    onScan: async (scanned) => {
      const code = scanned.cleanedValue;
      if (!code || pickLoading) return;
      if (
        shipment?.status !== "PENDING" &&
        shipment?.status !== "PARTIALLY_PICKED" &&
        shipment?.status !== "PICKING"
      ) {
        return;
      }

      setPickLoading(true);
      setPickMessage(null);
      try {
        const res = await fetch(`/api/shipping/${id}/pick`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ barcode: code }),
        });

        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || "Barcode verification failed");
        }

        setPickMessage({
          text: `✓ Verified: ${data.data?.sku} (${data.data?.itemPickedQuantity}/${data.data?.itemRequestedQuantity} picked)`,
          type: "success",
        });
        setScannedBarcode("");
        fetchShipment();
      } catch (err: any) {
        setPickMessage({ text: err.message || "Barcode verification failed", type: "error" });
      } finally {
        setPickLoading(false);
        scanInputRef.current?.focus();
      }
    },
  });

  // Handle Barcode Scan Submit
  const handleBarcodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!scannedBarcode.trim() || pickLoading) return;

    setPickLoading(true);
    setPickMessage(null);

    try {
      const res = await fetch(`/api/shipping/${id}/pick`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ barcode: scannedBarcode.trim() }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Pick verification failed");
      }

      setPickMessage({
        text: `✓ Verified: ${data.data?.sku} (${data.data?.itemPickedQuantity}/${data.data?.itemRequestedQuantity} picked)`,
        type: "success",
      });
      setScannedBarcode("");
      fetchShipment();
    } catch (err: any) {
      setPickMessage({ text: err.message || "Barcode verification failed", type: "error" });
    } finally {
      setPickLoading(false);
      scanInputRef.current?.focus();
    }
  };

  // Handle Packing Submit
  const handlePackingSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPackingLoading(true);
    try {
      const res = await fetch(`/api/shipping/${id}/pack`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          boxType,
          packageCount,
          packageWeight: parseFloat(packageWeight) || 1,
          notes: packingNotes,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Packing confirmation failed");
      }

      fetchShipment();
    } catch (err: any) {
      alert(`Packing error: ${err.message}`);
    } finally {
      setPackingLoading(false);
    }
  };

  // Handle Dispatch Submit
  const handleDispatchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setDispatchLoading(true);
    try {
      const res = await fetch(`/api/shipping/${id}/dispatch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          carrier,
          trackingNumber: trackingNumber.trim(),
          notes: dispatchNotes,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Dispatch confirmation failed");
      }

      fetchShipment();
    } catch (err: any) {
      alert(`Dispatch error: ${err.message}`);
    } finally {
      setDispatchLoading(false);
    }
  };

  // Handle Cancel Submit
  const handleCancelSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelReason.trim()) return;

    setCancelLoading(true);
    try {
      const res = await fetch(`/api/shipping/${id}/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: cancelReason.trim() }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Cancellation failed");
      }

      setShowCancelModal(false);
      setCancelReason("");
      fetchShipment();
    } catch (err: any) {
      alert(`Cancellation error: ${err.message}`);
    } finally {
      setCancelLoading(false);
    }
  };

  if (loading) {
    return (
      <AppShell>
        <div className="flex flex-col items-center justify-center min-h-[50vh] text-muted-foreground">
          <RefreshCw className="h-8 w-8 animate-spin mb-3 text-primary" />
          <p>Loading shipment...</p>
        </div>
      </AppShell>
    );
  }

  if (error || !shipment) {
    return (
      <AppShell>
        <div className="max-w-xl mx-auto mt-12">
          <Card className="border-destructive/30">
            <CardContent className="p-6 text-center space-y-4">
              <AlertTriangle className="h-10 w-10 text-destructive mx-auto" />
              <div className="text-lg font-bold">{error || "Shipment not found"}</div>
              <Link href="/shipping">
                <Button variant="outline">
                  <ArrowLeft className="h-4 w-4 mr-2" />
                  Return to Shipping
                </Button>
              </Link>
            </CardContent>
          </Card>
        </div>
      </AppShell>
    );
  }

  const totalReq = shipment.items?.reduce((acc: number, i: any) => acc + i.requestedQuantity, 0) || 0;
  const totalPick = shipment.items?.reduce((acc: number, i: any) => acc + i.pickedQuantity, 0) || 0;
  const isFullyPicked = totalPick >= totalReq && totalReq > 0;
  const isPartiallyPicked = totalPick > 0 && !isFullyPicked;

  return (
    <AppShell>
      <div className="flex flex-col gap-6 max-w-6xl mx-auto pb-12">
        {/* Navigation & Header */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Link href="/shipping">
              <Button variant="ghost" size="sm">
                <ArrowLeft className="h-4 w-4 mr-1" />
                Back to Shipments
              </Button>
            </Link>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-2xl font-bold tracking-tight font-mono">{shipment.shipmentNumber}</h1>
                <Badge
                  variant={
                    shipment.status === "DISPATCHED"
                      ? "success"
                      : shipment.status === "CANCELLED"
                      ? "destructive"
                      : shipment.status === "PACKED"
                      ? "default"
                      : isFullyPicked
                      ? "info"
                      : isPartiallyPicked
                      ? "warning"
                      : "outline"
                  }
                >
                  {shipment.status}
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground">
                Order for <span className="font-semibold text-foreground">{shipment.customerName}</span> •{" "}
                Created {new Date(shipment.createdAt).toLocaleString()}
              </p>
            </div>
          </div>

          {shipment.status !== "DISPATCHED" && shipment.status !== "CANCELLED" && (
            <Button
              variant="outline"
              size="sm"
              className="text-destructive hover:bg-destructive/10"
              onClick={() => setShowCancelModal(true)}
            >
              <Ban className="h-4 w-4 mr-1" />
              Cancel Shipment
            </Button>
          )}
        </div>

        {/* Workflow Progress Steps */}
        <div className="grid grid-cols-4 gap-2 text-center text-xs font-semibold">
          <div className="p-2.5 rounded-lg border bg-card flex items-center justify-center gap-2 text-emerald-600 dark:text-emerald-400 border-emerald-500/30">
            <CheckCircle2 className="h-4 w-4" />
            1. Stock Reserved
          </div>
          <div
            className={`p-2.5 rounded-lg border flex items-center justify-center gap-2 ${
              isFullyPicked
                ? "bg-card text-emerald-600 dark:text-emerald-400 border-emerald-500/30"
                : isPartiallyPicked
                ? "bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/30"
                : "bg-card text-muted-foreground"
            }`}
          >
            {isFullyPicked ? <CheckCircle2 className="h-4 w-4" /> : <Layers className="h-4 w-4" />}
            2. Picking ({totalPick}/{totalReq})
          </div>
          <div
            className={`p-2.5 rounded-lg border flex items-center justify-center gap-2 ${
              shipment.status === "PACKED" || shipment.status === "DISPATCHED"
                ? "bg-card text-emerald-600 dark:text-emerald-400 border-emerald-500/30"
                : "bg-card text-muted-foreground"
            }`}
          >
            {shipment.status === "PACKED" || shipment.status === "DISPATCHED" ? (
              <CheckCircle2 className="h-4 w-4" />
            ) : (
              <Box className="h-4 w-4" />
            )}
            3. Packing
          </div>
          <div
            className={`p-2.5 rounded-lg border flex items-center justify-center gap-2 ${
              shipment.status === "DISPATCHED"
                ? "bg-card text-emerald-600 dark:text-emerald-400 border-emerald-500/30"
                : "bg-card text-muted-foreground"
            }`}
          >
            {shipment.status === "DISPATCHED" ? (
              <CheckCircle2 className="h-4 w-4" />
            ) : (
              <Truck className="h-4 w-4" />
            )}
            4. Dispatch
          </div>
        </div>

        {/* Customer & Address Overview */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Card className="col-span-2">
            <CardHeader className="py-3">
              <CardTitle className="text-sm font-semibold flex items-center gap-2">
                <Truck className="h-4 w-4 text-primary" />
                Shipping Destination & Order Info
              </CardTitle>
            </CardHeader>
            <CardContent className="text-sm space-y-1">
              <div className="font-semibold">{shipment.customerName}</div>
              <div className="text-muted-foreground">{shipment.shippingAddress?.street1}</div>
              {shipment.shippingAddress?.street2 && (
                <div className="text-muted-foreground">{shipment.shippingAddress?.street2}</div>
              )}
              <div className="text-muted-foreground">
                {shipment.shippingAddress?.city}, {shipment.shippingAddress?.state}{" "}
                {shipment.shippingAddress?.postalCode} {shipment.shippingAddress?.country}
              </div>
              {shipment.externalOrderId && (
                <div className="text-xs text-muted-foreground pt-1">
                  External Order ID: <span className="font-mono font-medium">{shipment.externalOrderId}</span>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="py-3">
              <CardTitle className="text-sm font-semibold flex items-center gap-2">
                <Box className="h-4 w-4 text-primary" />
                Carrier & Dispatch Details
              </CardTitle>
            </CardHeader>
            <CardContent className="text-sm space-y-1.5">
              <div>
                <span className="text-xs text-muted-foreground block">Carrier:</span>
                <span className="font-medium">{shipment.carrier || "Not assigned"}</span>
              </div>
              <div>
                <span className="text-xs text-muted-foreground block">Tracking Number:</span>
                <span className="font-mono text-xs font-semibold">
                  {shipment.trackingNumber || "Pending dispatch"}
                </span>
              </div>
              {shipment.dispatchedAt && (
                <div className="text-xs text-muted-foreground">
                  Dispatched at: {new Date(shipment.dispatchedAt).toLocaleString()}
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        {/* STAGE 1: BARCODE WEDGE PICKING RUNNER (F34) */}
        {shipment.status !== "CANCELLED" && (
          <Card className="border-primary/20 shadow-sm">
            <CardHeader className="py-3 bg-muted/20 border-b">
              <CardTitle className="text-base flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Barcode className="h-5 w-5 text-primary" />
                  Scan and pick items
                </div>
                <div className="text-xs font-mono font-medium">
                  Progress: {totalPick} / {totalReq} Units Verified
                </div>
              </CardTitle>
            </CardHeader>

            <CardContent className="p-4 space-y-4">
              {/* Hands-free Barcode Wedge Scan Input */}
              {shipment.status !== "PACKED" && shipment.status !== "DISPATCHED" && (
                <form onSubmit={handleBarcodeSubmit} className="flex gap-2">
                  <div className="relative flex-1">
                    <Barcode className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                    <Input
                      ref={scanInputRef}
                      placeholder="Scan SKU or Serial/IMEI barcode with USB wedge scanner..."
                      value={scannedBarcode}
                      onChange={(e) => setScannedBarcode(e.target.value)}
                      disabled={pickLoading || isFullyPicked}
                      className="pl-9 font-mono"
                    />
                  </div>
                  <Button type="submit" disabled={pickLoading || isFullyPicked || !scannedBarcode.trim()}>
                    {pickLoading ? <RefreshCw className="h-4 w-4 animate-spin" /> : "Verify Scan"}
                  </Button>
                </form>
              )}

              {/* Scan Feedback Banner */}
              {pickMessage && (
                <div
                  className={`p-3 rounded-md text-xs font-medium flex items-center gap-2 ${
                    pickMessage.type === "success"
                      ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400"
                      : "bg-destructive/15 text-destructive"
                  }`}
                >
                  {pickMessage.type === "success" ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                  )}
                  {pickMessage.text}
                </div>
              )}

              {/* Line Items Table */}
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>SKU</TableHead>
                    <TableHead>Tracking Type</TableHead>
                    <TableHead className="text-center">Requested</TableHead>
                    <TableHead className="text-center">Picked</TableHead>
                    <TableHead className="text-center">Packed</TableHead>
                    <TableHead>Pick Status</TableHead>
                    {shipment.status !== "PACKED" && shipment.status !== "DISPATCHED" && (
                      <TableHead className="text-right">Action</TableHead>
                    )}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shipment.items?.map((item: any) => {
                    const isItemFull = item.pickedQuantity >= item.requestedQuantity;
                    const isItemPart = item.pickedQuantity > 0 && !isItemFull;

                    return (
                      <TableRow key={item.id}>
                        <TableCell className="font-mono font-bold">{item.sku}</TableCell>
                        <TableCell className="text-xs">
                          {item.isSerialized ? (
                            <Badge variant="outline" className="text-purple-600 border-purple-500/30">
                              SERIAL / IMEI
                            </Badge>
                          ) : (
                            <Badge variant="outline" className="text-muted-foreground">
                              STANDARD
                            </Badge>
                          )}
                        </TableCell>
                        <TableCell className="text-center font-semibold">{item.requestedQuantity}</TableCell>
                        <TableCell className="text-center font-mono font-bold text-primary">
                          {item.pickedQuantity}
                        </TableCell>
                        <TableCell className="text-center font-mono">{item.packedQuantity}</TableCell>
                        <TableCell>
                          {isItemFull ? (
                            <Badge variant="success" className="gap-1">
                              <Check className="h-3 w-3" /> Fully Picked
                            </Badge>
                          ) : isItemPart ? (
                            <Badge variant="warning" className="gap-1">
                              <Clock className="h-3 w-3" /> Partially Picked
                            </Badge>
                          ) : (
                            <Badge variant="outline">Unpicked</Badge>
                          )}
                        </TableCell>
                        {shipment.status !== "PACKED" && shipment.status !== "DISPATCHED" && (
                          <TableCell className="text-right">
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={isItemFull || pickLoading}
                              onClick={async () => {
                                setScannedBarcode(item.sku);
                                setPickLoading(true);
                                try {
                                  const res = await fetch(`/api/shipping/${id}/pick`, {
                                    method: "POST",
                                    headers: { "Content-Type": "application/json" },
                                    body: JSON.stringify({ barcode: item.sku }),
                                  });
                                  const d = await res.json();
                                  if (!res.ok) throw new Error(d.error);
                                  setPickMessage({ text: `✓ Picked 1x ${item.sku}`, type: "success" });
                                  fetchShipment();
                                } catch (err: any) {
                                  setPickMessage({ text: err.message, type: "error" });
                                } finally {
                                  setPickLoading(false);
                                }
                              }}
                            >
                              Pick SKU
                            </Button>
                          </TableCell>
                        )}
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        )}

        {/* STAGE 2: PACKING WORKFLOW & BLOCKING GUARD (F35, F36) */}
        {shipment.status !== "CANCELLED" && (
          <Card className={!isFullyPicked && shipment.status !== "PACKED" && shipment.status !== "DISPATCHED" ? "opacity-75 border-amber-500/30" : ""}>
            <CardHeader className="py-3 bg-muted/20 border-b">
              <CardTitle className="text-base flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Box className="h-5 w-5 text-primary" />
                  Packing details
                </div>
                {shipment.status === "PACKED" || shipment.status === "DISPATCHED" ? (
                  <Badge variant="success">PACKED</Badge>
                ) : (
                  <Badge variant={isFullyPicked ? "outline" : "warning"}>
                    {isFullyPicked ? "READY TO PACK" : "PACKING BLOCKED"}
                  </Badge>
                )}
              </CardTitle>
            </CardHeader>

            <CardContent className="p-4 space-y-4">
              {/* F35 BLOCKING GUARD: Strict packing block when items missing */}
              {!isFullyPicked && shipment.status !== "PACKED" && shipment.status !== "DISPATCHED" && (
                <div className="p-4 rounded-md border border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-300 space-y-2">
                  <div className="flex items-center gap-2 font-bold text-sm">
                    <AlertTriangle className="h-4 w-4" />
                    Finish picking before packing
                  </div>
                  <p className="text-xs">
                    {totalPick} of {totalReq} items are verified. Scan the remaining items to continue.
                  </p>
                </div>
              )}

              {shipment.status === "PACKED" || shipment.status === "DISPATCHED" ? (
                <div className="p-3 bg-muted/40 rounded-md text-xs space-y-1">
                  <div className="font-semibold text-foreground flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
                    <CheckCircle2 className="h-4 w-4" />
                    Packing Completed
                  </div>
                  <div>Package Count: {shipment.packageCount || 1}</div>
                  {shipment.notes && <div className="text-muted-foreground">{shipment.notes}</div>}
                </div>
              ) : (
                <form onSubmit={handlePackingSubmit} className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="text-xs font-semibold mb-1 block">Box Type *</label>
                      <select
                        value={boxType}
                        onChange={(e) => setBoxType(e.target.value)}
                        disabled={!isFullyPicked || packingLoading}
                        className="w-full h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                      >
                        <option value="Small Box">Small Box (8x6x4 in)</option>
                        <option value="Medium Box">Medium Box (12x9x6 in)</option>
                        <option value="Large Box">Large Box (16x12x8 in)</option>
                        <option value="Padded Mailer">Padded Mailer</option>
                        <option value="Custom Box">Custom Box</option>
                      </select>
                    </div>

                    <div>
                      <label className="text-xs font-semibold mb-1 block">Package Count *</label>
                      <Input
                        type="number"
                        min="1"
                        value={packageCount}
                        onChange={(e) => setPackageCount(parseInt(e.target.value, 10) || 1)}
                        disabled={!isFullyPicked || packingLoading}
                      />
                    </div>

                    <div>
                      <label className="text-xs font-semibold mb-1 block">Package Weight (lbs) *</label>
                      <Input
                        type="number"
                        step="0.1"
                        min="0.1"
                        value={packageWeight}
                        onChange={(e) => setPackageWeight(e.target.value)}
                        disabled={!isFullyPicked || packingLoading}
                      />
                    </div>
                  </div>

                  <div>
                    <label className="text-xs font-semibold mb-1 block">Packer Notes</label>
                    <Input
                      placeholder="e.g. Extra bubble wrap used for LCD screens"
                      value={packingNotes}
                      onChange={(e) => setPackingNotes(e.target.value)}
                      disabled={!isFullyPicked || packingLoading}
                    />
                  </div>

                  <div className="flex justify-end">
                    <Button
                      type="submit"
                      disabled={!isFullyPicked || packingLoading}
                      className={!isFullyPicked ? "cursor-not-allowed opacity-50" : ""}
                    >
                      {packingLoading ? (
                        <>
                          <RefreshCw className="h-4 w-4 mr-1 animate-spin" />
                          Confirming Packing...
                        </>
                      ) : (
                        <>
                          <Check className="h-4 w-4 mr-1" />
                          Complete Packing & Advance to PACKED
                        </>
                      )}
                    </Button>
                  </div>
                </form>
              )}
            </CardContent>
          </Card>
        )}

        {/* STAGE 3: CARRIER DISPATCH CONFIRMATION (F37) */}
        {shipment.status !== "CANCELLED" && (
          <Card className={shipment.status !== "PACKED" && shipment.status !== "DISPATCHED" ? "opacity-75" : ""}>
            <CardHeader className="py-3 bg-muted/20 border-b">
              <CardTitle className="text-base flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Send className="h-5 w-5 text-primary" />
                  Dispatch details
                </div>
                {shipment.status === "DISPATCHED" ? (
                  <Badge variant="success">DISPATCHED</Badge>
                ) : (
                  <Badge variant={shipment.status === "PACKED" ? "default" : "outline"}>
                    {shipment.status === "PACKED" ? "READY FOR DISPATCH" : "AWAITING PACKING"}
                  </Badge>
                )}
              </CardTitle>
            </CardHeader>

            <CardContent className="p-4 space-y-4">
              {shipment.status === "DISPATCHED" ? (
                <div className="p-4 rounded-md border border-emerald-500/30 bg-emerald-500/10 text-emerald-900 dark:text-emerald-300 space-y-2">
                  <div className="flex items-center gap-2 font-bold text-sm">
                    <CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
                    Shipment Dispatched Successfully
                  </div>
                  <div className="text-xs space-y-1">
                    <div>
                      <span className="font-semibold">Carrier:</span> {shipment.carrier} •{" "}
                      <span className="font-semibold font-mono">Tracking:</span> {shipment.trackingNumber}
                    </div>
                    <div>
                      Stock deducted from <span className="font-mono">RESERVED_FOR_SHIPMENT</span> to{" "}
                      <span className="font-mono">SHIPPED</span>.
                    </div>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleDispatchSubmit} className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-semibold mb-1 block">Carrier *</label>
                      <select
                        value={carrier}
                        onChange={(e) => setCarrier(e.target.value)}
                        disabled={shipment.status !== "PACKED" || dispatchLoading}
                        className="w-full h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                      >
                        <option value="USPS">USPS</option>
                        <option value="UPS">UPS</option>
                        <option value="FEDEX">FEDEX</option>
                        <option value="DHL">DHL</option>
                        <option value="OTHER">OTHER</option>
                      </select>
                    </div>

                    <div>
                      <label className="text-xs font-semibold mb-1 block">Tracking Number *</label>
                      <Input
                        placeholder="e.g. 9400111899223190000000"
                        value={trackingNumber}
                        onChange={(e) => setTrackingNumber(e.target.value)}
                        disabled={shipment.status !== "PACKED" || dispatchLoading}
                        required
                        className="font-mono"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="text-xs font-semibold mb-1 block">Operator Notes</label>
                    <Input
                      placeholder="e.g. Handed to USPS carrier dock pickup"
                      value={dispatchNotes}
                      onChange={(e) => setDispatchNotes(e.target.value)}
                      disabled={shipment.status !== "PACKED" || dispatchLoading}
                    />
                  </div>

                  <div className="flex justify-end">
                    <Button
                      type="submit"
                      disabled={shipment.status !== "PACKED" || dispatchLoading || !trackingNumber.trim()}
                      className="bg-emerald-600 hover:bg-emerald-700 text-white"
                    >
                      {dispatchLoading ? (
                        <>
                          <RefreshCw className="h-4 w-4 mr-1 animate-spin" />
                          Confirming Dispatch...
                        </>
                      ) : (
                        <>
                          <Truck className="h-4 w-4 mr-1" />
                          Confirm Outbound Dispatch & Deduct Stock
                        </>
                      )}
                    </Button>
                  </div>
                </form>
              )}
            </CardContent>
          </Card>
        )}

        {/* Cancellation Notice if Cancelled */}
        {shipment.status === "CANCELLED" && (
          <Card className="border-destructive/30 bg-destructive/5">
            <CardContent className="p-6 space-y-2">
              <div className="flex items-center gap-2 font-bold text-destructive">
                <Ban className="h-5 w-5" />
                This Shipment Has Been Cancelled
              </div>
              <p className="text-xs text-muted-foreground">
                Reserved units were returned to available stock.
              </p>
              {shipment.cancellationReason && (
                <div className="text-xs pt-1">
                  <span className="font-semibold">Reason:</span> {shipment.cancellationReason}
                </div>
              )}
            </CardContent>
          </Card>
        )}

        {/* Modal: Cancel Shipment */}
        {showCancelModal && (
          <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
            <Card className="w-full max-w-md shadow-xl border-destructive/30">
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2 text-destructive">
                  <Ban className="h-5 w-5" />
                  Cancel shipment
                </CardTitle>
              </CardHeader>
              <form onSubmit={handleCancelSubmit}>
                <CardContent className="space-y-4">
                  <p className="text-xs text-muted-foreground">
                    Cancelling this shipment returns its reserved units to available stock.
                  </p>
                  <div>
                    <label className="text-xs font-semibold mb-1 block">Cancellation Reason *</label>
                    <Input
                      placeholder="e.g. Buyer cancelled eBay order before dispatch"
                      value={cancelReason}
                      onChange={(e) => setCancelReason(e.target.value)}
                      required
                    />
                  </div>
                </CardContent>
                <div className="p-4 border-t flex justify-end gap-2 bg-muted/10">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setShowCancelModal(false)}
                    disabled={cancelLoading}
                  >
                    Keep shipment
                  </Button>
                  <Button
                    type="submit"
                    variant="destructive"
                    disabled={cancelLoading || !cancelReason.trim()}
                  >
                    {cancelLoading ? "Releasing Stock..." : "Confirm Cancellation"}
                  </Button>
                </div>
              </form>
            </Card>
          </div>
        )}
      </div>
    </AppShell>
  );
}
