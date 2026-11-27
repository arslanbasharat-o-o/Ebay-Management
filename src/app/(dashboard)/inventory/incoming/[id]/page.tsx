"use client";

import { workflowFetch } from "@/lib/ui/use-workflow-alerts";

import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { AppShell } from "@/components/layout/AppShell";
import { useUserPermission } from "@/components/layout/RoleContext";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { PageSkeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { getResourceLoadError, type ResourceLoadState } from "@/lib/ui/resource-state";
import { formatTimestamp } from "@/lib/utils";
import { ArrowLeft, CheckCircle2, PackageCheck, XCircle } from "lucide-react";

interface InboundItem {
  id: string;
  sku: string;
  title: string;
  expectedQuantity: number;
  receivedQuantity: number;
  discrepancyNotes: string | null;
}

interface InboundDetail {
  id: string;
  shipmentNumber: string;
  supplierName: string;
  referenceNumber: string | null;
  carrier: string | null;
  trackingNumber: string | null;
  expectedDate: string | null;
  status: "PENDING" | "PARTIALLY_RECEIVED" | "RECEIVED" | "CANCELLED";
  notes: string | null;
  receivingNotes: string | null;
  receivedAt: string | null;
  createdAt: string;
  createdByUser?: { name: string | null; email: string | null } | null;
  receivedByUser?: { name: string | null; email: string | null } | null;
  items: InboundItem[];
}

export default function IncomingStockDetailPage() {
  const params = useParams();
  const id = params?.id as string;
  const canConfirmReceiving = useUserPermission(PERMISSIONS.RECEIVING_CONFIRM);
  const canAdjustInventory = useUserPermission(PERMISSIONS.INVENTORY_ADJUST);
  const canCreateShipmentOrder = useUserPermission(PERMISSIONS.SHIPPING_CREATE_ORDER);
  const canCheckIn = canConfirmReceiving || canAdjustInventory;
  const canCancel = canCreateShipmentOrder || canAdjustInventory;

  const [shipment, setShipment] = React.useState<InboundDetail | null>(null);
  const [loadState, setLoadState] = React.useState<ResourceLoadState>({ status: "loading" });
  const [quantities, setQuantities] = React.useState<Record<string, number>>({});
  const [lineNotes, setLineNotes] = React.useState<Record<string, string>>({});
  const [receivingNotes, setReceivingNotes] = React.useState("");
  const [finishReceiving, setFinishReceiving] = React.useState(false);
  const receiptKey = React.useRef<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [canceling, setCanceling] = React.useState(false);
  const [actionMessage, setActionMessage] = React.useState<{ type: "success" | "error"; text: string } | null>(null);

  const loadShipment = React.useCallback(async () => {
    try {
      setLoadState({ status: "loading" });
      const res = await workflowFetch(`/api/inventory/incoming/${id}`, { cache: "no-store" });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.data) throw new Error(json?.error || "Couldn't load incoming shipment.");
      const data = json.data as InboundDetail;
      setShipment(data);
      const initialQuantities: Record<string, number> = {};
      const initialNotes: Record<string, string> = {};
      for (const item of data.items) {
        initialQuantities[item.id] = Math.max(0, item.expectedQuantity - item.receivedQuantity);
        initialNotes[item.id] = item.discrepancyNotes || "";
      }
      setQuantities(initialQuantities);
      setLineNotes(initialNotes);
      setLoadState({ status: "ready" });
    } catch (error) {
      setLoadState({
        status: "unavailable",
        message: error instanceof Error ? error.message : "Couldn't load incoming shipment.",
      });
    }
  }, [id]);

  React.useEffect(() => {
    if (id) void loadShipment();
  }, [id, loadShipment]);

  const handleConfirmCheckIn = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!shipment || submitting) return;
    receiptKey.current ??= crypto.randomUUID();
    setSubmitting(true);
    setActionMessage(null);
    try {
      const res = await workflowFetch(`/api/inventory/incoming/${shipment.id}/receive`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          idempotencyKey: receiptKey.current,
          receivingNotes: receivingNotes.trim() || null,
          finishReceiving,
          items: shipment.items.map((item) => ({
            itemId: item.id,
            quantityReceived: Math.max(0, Number(quantities[item.id] ?? 0) || 0),
            discrepancyNotes: lineNotes[item.id]?.trim() || null,
          })),
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || "Couldn't check in this shipment.");
      receiptKey.current = null;
      setReceivingNotes("");
      setFinishReceiving(false);
      setActionMessage({ type: "success", text: "Checked in items added to available inventory." });
      window.dispatchEvent(new Event("sidebar:alerts-updated"));
      await loadShipment();
    } catch (error) {
      setActionMessage({
        type: "error",
        text: error instanceof Error ? error.message : "Couldn't check in this shipment.",
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancel = async () => {
    if (!shipment || canceling) return;
    setCanceling(true);
    setActionMessage(null);
    try {
      const res = await workflowFetch(`/api/inventory/incoming/${shipment.id}`, { method: "DELETE" });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || "Couldn't cancel incoming shipment.");
      window.dispatchEvent(new Event("sidebar:alerts-updated"));
      await loadShipment();
    } catch (error) {
      setActionMessage({
        type: "error",
        text: error instanceof Error ? error.message : "Couldn't cancel incoming shipment.",
      });
    } finally {
      setCanceling(false);
    }
  };

  const loadError = getResourceLoadError(loadState);
  const isOpen = shipment ? shipment.status === "PENDING" || shipment.status === "PARTIALLY_RECEIVED" : false;

  return (
    <AppShell>
      <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6">
        <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div className="space-y-2">
            <Link
              href="/inventory/incoming"
              className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft className="size-4" aria-hidden="true" />
              Back to incoming stock
            </Link>
            <h1 className="type-page-title">
              {shipment ? shipment.shipmentNumber : "Incoming shipment"}
            </h1>
          </div>
          {shipment && shipment.status === "PENDING" && canCancel && (
            <Button type="button" variant="outline" onClick={handleCancel} isPending={canceling} loadingText="Canceling…">
              <XCircle className="mr-1.5 size-4" aria-hidden="true" />
              Cancel shipment
            </Button>
          )}
        </header>

        {loadState.status === "loading" && !shipment ? (
          <PageSkeleton />
        ) : loadError || !shipment ? (
          <Card>
            <CardContent className="flex flex-col items-center gap-3 p-8 text-center">
              <p role="alert" className="text-sm text-destructive">{loadError || "Shipment not found."}</p>
              <Button variant="outline" onClick={loadShipment}>Try again</Button>
            </CardContent>
          </Card>
        ) : (
          <>
            {actionMessage && (
              <div
                role={actionMessage.type === "error" ? "alert" : "status"}
                className={`flex items-center gap-2 rounded-lg border px-4 py-3 text-sm ${
                  actionMessage.type === "error"
                    ? "border-destructive/30 bg-destructive/10 text-destructive"
                    : "border-success/30 bg-success/10 text-success"
                }`}
              >
                <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
                <span>{actionMessage.text}</span>
              </div>
            )}

            <Card>
              <CardHeader>
                <CardTitle>Shipment details</CardTitle>
              </CardHeader>
              <CardContent className="grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <span className="block text-xs text-muted-foreground">Supplier / source</span>
                  <span className="font-medium text-foreground">{shipment.supplierName}</span>
                </div>
                <div>
                  <span className="block text-xs text-muted-foreground">PO / reference</span>
                  <span className="font-mono font-medium text-foreground">{shipment.referenceNumber || "—"}</span>
                </div>
                <div>
                  <span className="block text-xs text-muted-foreground">Carrier &amp; tracking</span>
                  <span className="font-mono text-foreground">
                    {shipment.carrier ? `${shipment.carrier}: ` : ""}
                    {shipment.trackingNumber || "—"}
                  </span>
                </div>
                <div>
                  <span className="block text-xs text-muted-foreground">Status</span>
                  <Badge variant={shipment.status === "RECEIVED" ? "success" : shipment.status === "CANCELLED" ? "outline" : "warning"}>
                    {shipment.status === "RECEIVED"
                      ? "Checked in"
                      : shipment.status === "PARTIALLY_RECEIVED"
                        ? "Partially checked in"
                        : shipment.status === "CANCELLED"
                          ? "Canceled"
                          : "Waiting for check-in"}
                  </Badge>
                </div>
                {shipment.createdByUser && (
                  <div>
                    <span className="block text-xs text-muted-foreground">Created by</span>
                    <span className="text-foreground">{shipment.createdByUser.name || shipment.createdByUser.email}</span>
                  </div>
                )}
                {shipment.receivedAt && (
                  <div>
                    <span className="block text-xs text-muted-foreground">Checked in at</span>
                    <span className="tabular-nums text-foreground">{formatTimestamp(shipment.receivedAt, "MMM d, yyyy · HH:mm")}</span>
                  </div>
                )}
                {shipment.notes && (
                  <div className="sm:col-span-2 lg:col-span-4">
                    <span className="block text-xs text-muted-foreground">Order notes</span>
                    <span className="whitespace-pre-wrap text-foreground">{shipment.notes}</span>
                  </div>
                )}
                {shipment.receivingNotes && (
                  <div className="sm:col-span-2 lg:col-span-4">
                    <span className="block text-xs text-muted-foreground">Check-in notes</span>
                    <span className="whitespace-pre-wrap text-foreground">{shipment.receivingNotes}</span>
                  </div>
                )}
              </CardContent>
            </Card>

            <form onSubmit={handleConfirmCheckIn}>
              <Card>
                <CardHeader>
                  <CardTitle>Items ({shipment.items.length})</CardTitle>
                </CardHeader>
                <Table caption="Incoming stock shipment items">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Item</TableHead>
                      <TableHead className="text-right">Expected</TableHead>
                      <TableHead className="text-right">Checked in</TableHead>
                      {isOpen && canCheckIn && <TableHead className="w-36 text-right">Check in now</TableHead>}
                      <TableHead>Notes</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {shipment.items.map((item) => (
                      <TableRow key={item.id}>
                        <TableCell>
                          <p className="font-medium text-foreground">{item.title}</p>
                          <p className="font-mono text-xs text-muted-foreground">{item.sku}</p>
                        </TableCell>
                        <TableCell className="text-right font-semibold tabular-nums">
                          {item.expectedQuantity}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          <span className={item.receivedQuantity >= item.expectedQuantity ? "font-medium text-success" : "text-muted-foreground"}>
                            {item.receivedQuantity}
                          </span>
                        </TableCell>
                        {isOpen && canCheckIn && (
                          <TableCell className="text-right">
                            <Input
                              type="number"
                              min={0}
                              max={100_000}
                              aria-label={`Quantity received for ${item.sku}`}
                              value={quantities[item.id] ?? 0}
                              onChange={(event) => {
                                const val = Math.max(0, Number(event.target.value) || 0);
                                setQuantities((current) => ({ ...current, [item.id]: val }));
                              }}
                              className="ml-auto h-8 w-24 text-right tabular-nums"
                            />
                          </TableCell>
                        )}
                        <TableCell>
                          {isOpen && canCheckIn ? (
                            <Input
                              aria-label={`Notes for ${item.sku}`}
                              placeholder="Discrepancy or note"
                              value={lineNotes[item.id] ?? ""}
                              onChange={(event) =>
                                setLineNotes((current) => ({ ...current, [item.id]: event.target.value }))
                              }
                              className="h-8"
                            />
                          ) : (
                            <span className="text-xs text-muted-foreground">{item.discrepancyNotes || "—"}</span>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>

                {isOpen && canCheckIn && (
                  <>
                    <CardContent className="space-y-4 border-t pt-4">
                      <label className="grid gap-1.5 text-sm font-medium">
                        Check-in notes
                        <Textarea
                          rows={2}
                          value={receivingNotes}
                          onChange={(event) => setReceivingNotes(event.target.value)}
                          placeholder="Optional dock or condition notes"
                          maxLength={2000}
                        />
                      </label>
                      <label className="flex cursor-pointer items-center gap-2 text-sm font-medium">
                        <Checkbox
                          checked={finishReceiving}
                          onChange={(event) => setFinishReceiving(event.target.checked)}
                        />
                        Finish check-in for this shipment (close even if quantities are short)
                      </label>
                    </CardContent>
                    <CardFooter className="border-t pt-4">
                      <Button type="submit" isPending={submitting} loadingText="Adding to inventory…">
                        <PackageCheck className="mr-1.5 size-4" aria-hidden="true" />
                        Check in to inventory
                      </Button>
                    </CardFooter>
                  </>
                )}
              </Card>
            </form>
          </>
        )}
      </div>
    </AppShell>
  );
}
