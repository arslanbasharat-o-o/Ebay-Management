"use client";

import * as React from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { AppShell } from "@/components/layout/AppShell";
import { PageBackLink } from "@/components/ui/page-back-link";
import { PageErrorState } from "@/components/ui/page-error-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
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
  Barcode,
  Package,
  Truck,
  CheckCircle2,
  AlertTriangle,
  Box,
  Ban,
  Clock,
  Check,
  Send,
  ShieldCheck,
  Upload,
} from "lucide-react";
import { useBarcodeScanner } from "@/lib/scanner/barcode";
import { useUserPermission, useUserRole } from "@/components/layout/RoleContext";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { getResourceLoadError, type ResourceLoadState } from "@/lib/ui/resource-state";
import { formatDisplayValue } from "@/lib/ui/display-labels";
import { canPerformShipmentAction } from "@/lib/shipping/states";
import { PageSkeleton } from "@/components/ui/skeleton";

export default function ShippingWorkstationDetailPage() {
  const params = useParams();
  const id = params?.id as string;
  const router = useRouter();
  const role = useUserRole();
  const canPick = useUserPermission(PERMISSIONS.SHIPPING_PICK);
  const canPack = useUserPermission(PERMISSIONS.SHIPPING_PACK);
  const canDispatch = useUserPermission(PERMISSIONS.SHIPPING_DISPATCH);
  const canCancel = useUserPermission(PERMISSIONS.SHIPPING_CANCEL);

  const [shipment, setShipment] = React.useState<any>(null);
  const [loadState, setLoadState] = React.useState<ResourceLoadState>({ status: "loading" });
  const loading = loadState.status === "loading";
  const error = getResourceLoadError(loadState);
  const requestId = React.useRef(0);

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
  const [packingError, setPackingError] = React.useState<string | null>(null);
  const [shippingLabelAttachmentId, setShippingLabelAttachmentId] = React.useState<string | null>(null);
  const [labelUploading, setLabelUploading] = React.useState(false);
  const [labelUploadError, setLabelUploadError] = React.useState<string | null>(null);

  // Dispatch Form States
  const [carrier, setCarrier] = React.useState("USPS");
  const [trackingNumber, setTrackingNumber] = React.useState("");
  const [dispatchNotes, setDispatchNotes] = React.useState("");
  const [dispatchLoading, setDispatchLoading] = React.useState(false);
  const [dispatchError, setDispatchError] = React.useState<string | null>(null);

  // Cancellation State
  const [showCancelModal, setShowCancelModal] = React.useState(false);
  const [cancelReason, setCancelReason] = React.useState("");
  const [cancelLoading, setCancelLoading] = React.useState(false);
  const [cancelError, setCancelError] = React.useState<string | null>(null);

  const fetchShipment = React.useCallback(async () => {
    const currentRequestId = ++requestId.current;
    try {
      setLoadState({ status: "loading" });
      const res = await fetch(`/api/shipping/${id}`);
      if (!res.ok) {
        const json = await res.json();
        throw new Error(json.error || "Couldn't load this shipment. Reload the page and try again.");
      }
      const json = await res.json();
      if (currentRequestId !== requestId.current) return;
      setShipment(json.data);
      setShippingLabelAttachmentId(json.data.shippingLabelAttachmentId || null);
      if (json.data.carrier) setCarrier(json.data.carrier);
      if (json.data.trackingNumber) setTrackingNumber(json.data.trackingNumber);
      setLoadState({ status: "ready" });
    } catch (e) {
      if (currentRequestId !== requestId.current) return;
      setLoadState({
        status: "unavailable",
        message: e instanceof Error ? e.message : "Couldn't load this shipment. Reload the page and try again.",
      });
    }
  }, [id]);

  const handleCarrierLabelUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setLabelUploading(true);
    setLabelUploadError(null);
    try {
      const mimeType = file.type || "application/pdf";
      const presignRes = await fetch("/api/storage/presign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fileName: file.name,
          mimeType,
          fileSizeBytes: file.size,
          category: "CARRIER_LABEL",
          entityType: "SHIPMENT_ORDER",
          entityId: id,
        }),
      });
      const presignData = await presignRes.json();
      if (!presignRes.ok) throw new Error(presignData.error || "Couldn't prepare the label upload. Try again.");

      const uploaded = await fetch(presignData.data.uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": mimeType },
        body: file,
      });
      if (!uploaded.ok) throw new Error("Couldn't upload the shipping label. Try again.");

      const registerRes = await fetch(`/api/shipping/${id}/label`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fileName: file.name,
          fileKey: presignData.data.fileKey,
          mimeType,
          fileSizeBytes: file.size,
        }),
      });
      const registerData = await registerRes.json();
      if (!registerRes.ok) throw new Error(registerData.error || "Couldn't attach the shipping label. Try again.");

      setShippingLabelAttachmentId(registerData.data.attachmentId);
      await fetchShipment();
    } catch (uploadError: any) {
      setLabelUploadError(uploadError.message || "Couldn't upload the shipping label. Try again.");
    } finally {
      setLabelUploading(false);
      e.target.value = "";
    }
  };

  React.useEffect(() => {
    if (id) fetchShipment();
    return () => {
      requestId.current += 1;
    };
  }, [id, fetchShipment]);

  // Keep barcode input focused for hands-free warehouse scanning
  React.useEffect(() => {
    if (
      shipment &&
      canPerformShipmentAction(shipment.status, "PICK")
    ) {
      scanInputRef.current?.focus();
    }
  }, [shipment]);

  // Hands-free USB Keyboard Wedge Barcode Scanner Listener (<50ms keystrokes)
  useBarcodeScanner({
    onScan: async (scanned) => {
      const code = scanned.cleanedValue;
      if (!code || pickLoading) return;
      if (!shipment || !canPerformShipmentAction(shipment.status, "PICK")) {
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
          throw new Error(data.error || "Couldn't add this item. Check the code and try again.");
        }

        setPickMessage({
          text: `Gathered ${data.data?.sku} (${data.data?.itemPickedQuantity}/${data.data?.itemRequestedQuantity} items)`,
          type: "success",
        });
        setScannedBarcode("");
        fetchShipment();
      } catch (err: any) {
        setPickMessage({ text: err.message || "Couldn't add this item. Check the code and try again.", type: "error" });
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
        throw new Error(data.error || "Couldn't add this item. Check the code and try again.");
      }

      setPickMessage({
        text: `Gathered ${data.data?.sku} (${data.data?.itemPickedQuantity}/${data.data?.itemRequestedQuantity} items)`,
        type: "success",
      });
      setScannedBarcode("");
      fetchShipment();
    } catch (err: any) {
      setPickMessage({ text: err.message || "Couldn't add this item. Check the code and try again.", type: "error" });
    } finally {
      setPickLoading(false);
      scanInputRef.current?.focus();
    }
  };

  // Handle Packing Submit
  const handlePackingSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPackingLoading(true);
    setPackingError(null);
    try {
      const res = await fetch(`/api/shipping/${id}/pack`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          boxType,
          packageCount,
          packageWeight: parseFloat(packageWeight) || 1,
          notes: packingNotes,
          shippingLabelAttachmentId: shippingLabelAttachmentId || undefined,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Couldn't confirm packing. Try again.");
      }

      fetchShipment();
    } catch (err: any) {
      setPackingError(`Couldn't confirm packing: ${err.message}`);
    } finally {
      setPackingLoading(false);
    }
  };

  // Handle Dispatch Submit
  const handleDispatchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setDispatchLoading(true);
    setDispatchError(null);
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
        throw new Error(data.error || "Couldn't mark this shipment as shipped. Try again.");
      }

      fetchShipment();
    } catch (err: any) {
      setDispatchError(`Couldn't mark this shipment as shipped: ${err.message}`);
    } finally {
      setDispatchLoading(false);
    }
  };

  // Handle Cancel Submit
  const handleCancelSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelReason.trim()) return;

    setCancelLoading(true);
    setCancelError(null);
    try {
      const res = await fetch(`/api/shipping/${id}/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: cancelReason.trim() }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Couldn't cancel the shipment. Try again.");
      }

      setShowCancelModal(false);
      setCancelReason("");
      fetchShipment();
    } catch (err: any) {
      setCancelError(`Couldn't cancel the shipment: ${err.message}`);
    } finally {
      setCancelLoading(false);
    }
  };

  if (loading && !shipment) {
    return (
      <AppShell>
        <PageSkeleton label="Loading shipment" variant="detail" />
      </AppShell>
    );
  }

  if (!shipment) {
    return (
      <AppShell>
        <PageErrorState
          className="my-6"
          title="Shipment unavailable"
          description={error || "Couldn't load this shipment. Try again or return to shipping."}
          actions={
            <>
              <Button onClick={fetchShipment}>Try again</Button>
              <PageBackLink href="/shipping" label="Back to shipping" className="mt-0 w-full justify-center sm:w-auto" />
            </>
          }
        />
      </AppShell>
    );
  }

  const totalReq = shipment.items?.reduce((acc: number, i: any) => acc + i.requestedQuantity, 0) || 0;
  const totalPick = shipment.items?.reduce((acc: number, i: any) => acc + i.pickedQuantity, 0) || 0;
  const isFullyPicked = totalPick >= totalReq && totalReq > 0;
  const isPartiallyPicked = totalPick > 0 && !isFullyPicked;
  const isPacked = shipment.status === "PACKED" || shipment.status === "DISPATCHED";
  const isDispatched = shipment.status === "DISPATCHED";
  const shipmentCanBePicked = canPerformShipmentAction(shipment.status, "PICK");
  const shipmentCanBePacked = canPerformShipmentAction(shipment.status, "PACK");
  const shipmentCanBeDispatched = canPerformShipmentAction(shipment.status, "DISPATCH");
  const shipmentCanBeCancelled = canPerformShipmentAction(shipment.status, "CANCEL");
  const shipmentCanUploadLabel = canPerformShipmentAction(shipment.status, "UPLOAD_LABEL");
  const progressSteps = [
    { label: "Items set aside", state: "complete" as const },
    {
      label: `Gathered ${totalPick}/${totalReq}`,
      state: isFullyPicked ? "complete" as const : isPartiallyPicked ? "active" as const : "pending" as const,
    },
    {
      label: "Packing",
      state: isPacked ? "complete" as const : isFullyPicked && shipment.status !== "CANCELLED" ? "active" as const : "pending" as const,
    },
    {
      label: "Ship",
      state: isDispatched ? "complete" as const : shipment.status === "PACKED" ? "active" as const : "pending" as const,
    },
  ];

  return (
    <AppShell>
      <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6 pb-12">
        {error && (
          <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
            {error} Showing the last loaded version.
          </p>
        )}
        {/* Navigation & Header */}
        <div className="flex flex-col gap-3">
          <PageBackLink href="/shipping" label="Back to shipments" />
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                <h1 className="type-page-title break-all font-mono">{shipment.shipmentNumber}</h1>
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
                  {formatDisplayValue(shipment.status)}
                </Badge>
              </div>
              <p className="mt-1 text-sm text-muted-foreground">
                Order for <span className="font-medium text-foreground">{shipment.customerName}</span> ·{" "}
                Created {new Date(shipment.createdAt).toLocaleString()}
              </p>
            </div>
            {canCancel && shipmentCanBeCancelled && shipment.status !== "CANCELLED" && (
              <Button
                variant="outline"
                size="sm"
                className="text-destructive hover:bg-destructive/5"
                onClick={() => setShowCancelModal(true)}
              >
                <Ban className="h-4 w-4 mr-1" aria-hidden="true" />
                Cancel shipment
              </Button>
            )}
          </div>
        </div>

        <ol aria-label="Shipment steps" className="grid grid-cols-2 gap-x-4 gap-y-2 border-b sm:grid-cols-4 sm:gap-x-0">
          {progressSteps.map((step, index) => (
            <li
              key={step.label}
              aria-current={step.state === "active" ? "step" : undefined}
              className={`flex min-w-0 items-center gap-2 border-b-2 px-2 py-3 text-sm ${
                step.state === "active"
                  ? "border-primary text-foreground"
                  : step.state === "complete"
                  ? "border-transparent text-secondary-foreground"
                  : "border-transparent text-muted-foreground"
              }`}
            >
              <span
                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs ${
                  step.state === "active"
                    ? "border-primary bg-primary text-primary-foreground"
                    : step.state === "complete"
                    ? "border-border bg-muted text-foreground"
                    : "border-border bg-background text-muted-foreground"
                }`}
              >
                {step.state === "complete" ? <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5" /> : index + 1}
              </span>
              <span className="truncate">{step.label}</span>
            </li>
          ))}
        </ol>

        {/* Customer & Address Overview */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Card className="col-span-1 md:col-span-2">
            <CardHeader className="py-3">
              <CardTitle className="flex items-center gap-2">
                <Truck className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                Customer and order
              </CardTitle>
            </CardHeader>
            <CardContent className="text-sm space-y-1">
              <div className="font-medium">{shipment.customerName}</div>
              <div className="text-muted-foreground">{shipment.shippingAddress?.street1}</div>
              {shipment.shippingAddress?.street2 && (
                <div className="text-muted-foreground">{shipment.shippingAddress?.street2}</div>
              )}
              <div className="text-muted-foreground">
                {shipment.shippingAddress?.city}, {shipment.shippingAddress?.state}{" "}
                {shipment.shippingAddress?.postalCode} {shipment.shippingAddress?.country}
              </div>
              {shipment.externalOrderId && (
                <div className="pt-1 text-xs text-muted-foreground">
                  eBay order number: <span className="font-mono font-medium">{shipment.externalOrderId}</span>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="py-3">
              <CardTitle className="flex items-center gap-2">
                <Box className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                Delivery details
              </CardTitle>
            </CardHeader>
            <CardContent className="text-sm space-y-1.5">
              <div>
                <span className="block text-xs text-muted-foreground">Delivery company</span>
                <span className="font-medium">{shipment.carrier || "Not chosen"}</span>
              </div>
              <div>
                <span className="block text-xs text-muted-foreground">Tracking number</span>
                <span className="font-mono text-sm font-medium tabular-nums">
                  {shipment.trackingNumber || "Not added yet"}
                </span>
              </div>
              {shipment.dispatchedAt && (
                <div className="text-xs tabular-nums text-muted-foreground">
                  Sent on: {new Date(shipment.dispatchedAt).toLocaleString()}
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Picking */}
        {shipment.status !== "CANCELLED" && (
          <Card className="border-primary/20">
            <CardHeader className="border-b border-border bg-muted/20 py-3">
              <CardTitle className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Barcode className="h-5 w-5 text-primary" aria-hidden="true" />
                  Scan items
                </div>
                <div className="font-mono text-xs font-medium tabular-nums text-muted-foreground">
                  {totalPick} / {totalReq} items gathered
                </div>
              </CardTitle>
            </CardHeader>

            <CardContent className="p-4 space-y-4">
              {/* Hands-free Barcode Wedge Scan Input */}
              {canPick && shipmentCanBePicked && (
                <form onSubmit={handleBarcodeSubmit} className="flex gap-2">
                  <div className="relative flex-1">
                    <Barcode className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" aria-hidden="true" />
                    <Input
                      ref={scanInputRef}
                      aria-label="Scan or enter an item code or serial number"
                      value={scannedBarcode}
                      onChange={(e) => setScannedBarcode(e.target.value)}
                      disabled={!shipmentCanBePicked || pickLoading || isFullyPicked}
                      className="pl-9 font-mono"
                    />
                  </div>
                  <Button type="submit" disabled={!shipmentCanBePicked || isFullyPicked || !scannedBarcode.trim()} isPending={pickLoading}>
                    Add item
                  </Button>
                </form>
              )}

              {/* Scan Feedback Banner */}
              {pickMessage && (
                <div
                  className={`flex items-center gap-2 rounded-md p-3 text-sm ${
                    pickMessage.type === "success"
                      ? "bg-success/10 text-success"
                      : "bg-destructive/15 text-destructive"
                  }`}
                >
                  {pickMessage.type === "success" ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  )}
                  {pickMessage.text}
                </div>
              )}

              {/* Line Items Table */}
              <Table caption="Items in this shipment">
                <TableHeader>
                  <TableRow>
                    <TableHead>Item ID</TableHead>
                    <TableHead>Item type</TableHead>
                    <TableHead className="text-right">Needed</TableHead>
                    <TableHead className="text-right">Gathered</TableHead>
                    <TableHead className="text-right">Packed</TableHead>
                    <TableHead>Progress</TableHead>
                    {shipmentCanBePicked && (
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
                        <TableCell className="font-mono font-medium">{item.sku}</TableCell>
                        <TableCell className="text-sm">
                          {item.isSerialized ? (
                            <Badge variant="outline" className="border-primary/20 bg-primary/10 text-primary">
                              Serial number
                            </Badge>
                          ) : (
                            <Badge variant="outline" className="text-muted-foreground">
                              Item ID
                            </Badge>
                          )}
                        </TableCell>
                        <TableCell className="text-right font-medium tabular-nums">{item.requestedQuantity}</TableCell>
                        <TableCell className="text-right font-mono font-medium tabular-nums text-primary">
                          {item.pickedQuantity}
                        </TableCell>
                        <TableCell className="text-right font-mono tabular-nums">{item.packedQuantity}</TableCell>
                        <TableCell>
                          {isItemFull ? (
                            <Badge variant="success" className="gap-1">
                              <Check className="h-3 w-3" aria-hidden="true" /> All items gathered
                            </Badge>
                          ) : isItemPart ? (
                            <Badge variant="warning" className="gap-1">
                              <Clock className="h-3 w-3" aria-hidden="true" /> Some items gathered
                            </Badge>
                          ) : (
                            <Badge variant="outline">Not gathered yet</Badge>
                          )}
                        </TableCell>
                        {canPick && shipmentCanBePicked && (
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
                                  setPickMessage({ text: `Gathered one item: ${item.sku}`, type: "success" });
                                  fetchShipment();
                                } catch (err: any) {
                                  setPickMessage({ text: err.message, type: "error" });
                                } finally {
                                  setPickLoading(false);
                                }
                              }}
                            >
                              Gather item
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

        {/* Packing */}
        {shipment.status !== "CANCELLED" && (
          <Card className={(!isFullyPicked || !shipmentCanBePacked) && !isPacked ? "opacity-75 border-border" : ""}>
            <CardHeader className="border-b border-border bg-muted/20 py-3">
              <CardTitle className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Box className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
                  Packing details
                </div>
                {shipment.status === "PACKED" || shipment.status === "DISPATCHED" ? (
                  <Badge variant="success">Packed</Badge>
                ) : (
                  <Badge variant={isFullyPicked ? "outline" : "warning"}>
                    {isFullyPicked ? "Ready to pack" : "More items needed"}
                  </Badge>
                )}
              </CardTitle>
            </CardHeader>

            <CardContent className="p-4 space-y-4">
              {/* Block packing until every item is picked */}
              {(!isFullyPicked || !shipmentCanBePacked) && !isPacked && (
                <div className="space-y-2 rounded-md border border-warning/30 bg-warning/10 p-4 text-warning">
                  <div className="flex items-center gap-2 text-sm font-medium">
                    <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                    Gather all items before packing
                  </div>
                  <p className="text-sm">
                    {totalPick} of {totalReq} items are gathered. Gather the rest to continue.
                  </p>
                </div>
              )}

              {shipment.status === "PACKED" || shipment.status === "DISPATCHED" ? (
                <div className="space-y-2 rounded-md bg-muted/40 p-4 text-sm">
                  <div className="flex items-center gap-1.5 font-medium text-success">
                    <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                    Packing complete
                  </div>
                  <div>Packages: {shipment.packageCount || 1}</div>
                  {shipment.notes && <div className="text-muted-foreground">{shipment.notes}</div>}
                </div>
              ) : canPack ? (
                <form onSubmit={handlePackingSubmit} className="space-y-4">
                  {packingError && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{packingError}</p>}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="mb-1 block text-sm font-medium">Package type *</label>
                      <select
                        value={boxType}
                        onChange={(e) => setBoxType(e.target.value)}
                        disabled={!shipmentCanBePacked || !isFullyPicked || packingLoading}
                        className="h-10 w-full rounded-lg border border-input bg-background px-3 py-1 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <option value="Small Box">Small Box (8x6x4 in)</option>
                        <option value="Medium Box">Medium Box (12x9x6 in)</option>
                        <option value="Large Box">Large Box (16x12x8 in)</option>
                        <option value="Padded Mailer">Padded Mailer</option>
                        <option value="Custom Box">Custom Box</option>
                      </select>
                    </div>

                    <div>
                      <label className="mb-1 block text-sm font-medium">Package count *</label>
                      <Input
                        type="number"
                        min="1"
                        value={packageCount}
                        onChange={(e) => setPackageCount(parseInt(e.target.value, 10) || 0)}
                        disabled={!shipmentCanBePacked || !isFullyPicked || packingLoading}
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-sm font-medium">Package weight (lb) *</label>
                      <Input
                        type="number"
                        step="0.1"
                        min="0.1"
                        value={packageWeight}
                        onChange={(e) => setPackageWeight(e.target.value)}
                        disabled={!shipmentCanBePacked || !isFullyPicked || packingLoading}
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="packing-notes" className="mb-1 block text-sm font-medium">Packing notes</label>
                    <Input
                      id="packing-notes"
                      value={packingNotes}
                      onChange={(e) => setPackingNotes(e.target.value)}
                      disabled={!shipmentCanBePacked || !isFullyPicked || packingLoading}
                    />
                  </div>

                  <div className="space-y-2">
                    <label htmlFor="carrier-label" className="flex items-center gap-1.5 text-sm font-medium">
                      <Upload className="h-4 w-4" aria-hidden="true" />
                      Shipping label (optional)
                    </label>
                    <Input
                      id="carrier-label"
                      type="file"
                      accept="application/pdf,image/jpeg,image/png,image/webp"
                      onChange={handleCarrierLabelUpload}
                      disabled={!shipmentCanUploadLabel || !isFullyPicked || packingLoading || labelUploading || !!shippingLabelAttachmentId}
                    />
                    {labelUploading && <p className="text-sm text-muted-foreground">Uploading shipping label…</p>}
                    {shippingLabelAttachmentId && (
                      <p className="text-sm text-success">
                        Shipping label will be added when you finish packing.
                      </p>
                    )}
                    {labelUploadError && <p role="alert" className="text-sm text-destructive">{labelUploadError}</p>}
                  </div>

                  <div className="flex justify-end">
                    <Button
                      type="submit"
                      disabled={!shipmentCanBePacked || !isFullyPicked || packingLoading}
                      isPending={packingLoading}
                      loadingText="Saving package details…"
                      className={!isFullyPicked ? "cursor-not-allowed opacity-70" : ""}
                    >
                      <Check className="h-4 w-4 mr-1" aria-hidden="true" />
                      Finish packing
                    </Button>
                  </div>
                </form>
              ) : (
                <p className="text-sm text-muted-foreground">You can view these details, but you can&apos;t finish packing.</p>
              )}
            </CardContent>
          </Card>
        )}

        {/* Dispatch */}
        {shipment.status !== "CANCELLED" && (
          <Card className={!shipmentCanBeDispatched && !isDispatched ? "opacity-75" : ""}>
            <CardHeader className="border-b border-border bg-muted/20 py-3">
              <CardTitle className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Send className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
                  Shipping details
                </div>
                {shipment.status === "DISPATCHED" ? (
                  <Badge variant="success">Shipped</Badge>
                ) : (
                  <Badge variant={shipmentCanBeDispatched ? "default" : "outline"}>
                    {shipmentCanBeDispatched ? "Ready to ship" : "Pack items first"}
                  </Badge>
                )}
              </CardTitle>
            </CardHeader>

            <CardContent className="p-4 space-y-4">
              {shipment.status === "DISPATCHED" ? (
                <div className="space-y-2 rounded-md border border-success/20 bg-success/5 p-4 text-success">
                  <div className="flex items-center gap-2 text-sm font-medium">
                    <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                    Shipment sent
                  </div>
                  <div className="space-y-1 text-sm">
                    <div>
                      <span className="font-semibold">Delivery company:</span> {shipment.carrier} •{" "}
                      <span className="font-medium font-mono">Tracking:</span> {shipment.trackingNumber}
                    </div>
                    <div>
                      Items in this shipment are marked as shipped.
                    </div>
                  </div>
                </div>
              ) : canDispatch ? (
                <form onSubmit={handleDispatchSubmit} className="space-y-4">
                  {dispatchError && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{dispatchError}</p>}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block text-sm font-medium">Delivery company *</label>
                      <select
                        value={carrier}
                        onChange={(e) => setCarrier(e.target.value)}
                        disabled={!shipmentCanBeDispatched || dispatchLoading}
                        className="h-10 w-full rounded-lg border border-input bg-background px-3 py-1 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <option value="USPS">USPS</option>
                        <option value="UPS">UPS</option>
                        <option value="FEDEX">FedEx</option>
                        <option value="DHL">DHL</option>
                        <option value="OTHER">Other</option>
                      </select>
                    </div>

                    <div>
                      <label htmlFor="dispatch-tracking-number" className="mb-1 block text-sm font-medium">Tracking number *</label>
                      <Input
                        id="dispatch-tracking-number"
                        value={trackingNumber}
                        onChange={(e) => setTrackingNumber(e.target.value)}
                        disabled={!shipmentCanBeDispatched || dispatchLoading}
                        required
                        className="font-mono"
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="dispatch-notes" className="mb-1 block text-sm font-medium">Shipping notes</label>
                    <Input
                      id="dispatch-notes"
                      value={dispatchNotes}
                      onChange={(e) => setDispatchNotes(e.target.value)}
                      disabled={!shipmentCanBeDispatched || dispatchLoading}
                    />
                  </div>

                  <div className="flex justify-end">
                    <Button
                      type="submit"
                      disabled={!shipmentCanBeDispatched || dispatchLoading || !trackingNumber.trim()}
                      isPending={dispatchLoading}
                      loadingText="Saving tracking details…"
                    >
                      <Truck className="h-4 w-4 mr-1" aria-hidden="true" />
                      Mark as shipped
                    </Button>
                  </div>
                </form>
              ) : (
                <p className="text-sm text-muted-foreground">You can view these details, but you can&apos;t mark the shipment as shipped.</p>
              )}
            </CardContent>
          </Card>
        )}

        {/* Cancellation Notice if Cancelled */}
        {shipment.status === "CANCELLED" && (
          <Card className="border-destructive/30 bg-destructive/5">
            <CardContent className="p-6 space-y-2">
                <div className="flex items-center gap-2 font-medium text-destructive">
                <Ban className="h-5 w-5" aria-hidden="true" />
                  This shipment has been cancelled
              </div>
              {shipment.cancellationReason && (
                <div className="text-xs pt-1">
                  <span className="font-medium">Reason:</span> {shipment.cancellationReason}
                </div>
              )}
            </CardContent>
          </Card>
        )}

        {/* Modal: Cancel Shipment */}
        {canCancel && (
          <Dialog
            open={showCancelModal}
            onOpenChange={(open) => {
              if (!cancelLoading) setShowCancelModal(open);
            }}
          >
            <DialogContent className="sm:max-w-md border-destructive/30">
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 text-destructive">
                  <Ban className="h-5 w-5" aria-hidden="true" />
                  Cancel shipment
                </DialogTitle>
                <DialogDescription>
                  Cancelling this shipment makes its set-aside items available again.
                </DialogDescription>
              </DialogHeader>
              <form onSubmit={handleCancelSubmit}>
                <div className="space-y-4">
                  <div>
                    <label htmlFor="cancellation-reason" className="mb-1 block text-sm font-medium">Cancellation reason *</label>
                    <Input
                      id="cancellation-reason"
                      value={cancelReason}
                      onChange={(e) => setCancelReason(e.target.value)}
                      required
                    />
                  </div>
                </div>
                {cancelError && <p role="alert" className="mt-4 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{cancelError}</p>}
                <DialogFooter className="mt-4 gap-2 border-t bg-muted/10 p-4 sm:space-x-0">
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
                    isPending={cancelLoading}
                    loadingText="Making items available…"
                  >
                    Cancel shipment
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        )}
      </div>
    </AppShell>
  );
}
