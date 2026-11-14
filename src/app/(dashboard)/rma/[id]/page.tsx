"use client";

import * as React from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { AppShell } from "@/components/layout/AppShell";
import { RmaStatusBadge } from "@/components/rma/RmaStatusBadge";
import { RmaTimeline } from "@/components/rma/RmaTimeline";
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
import {
  ArrowLeft,
  PackageCheck,
  FileText,
  ExternalLink,
  AlertTriangle,
  Clock,
  ShieldCheck,
} from "lucide-react";
import { format } from "date-fns";
import { useUserRole } from "@/components/layout/RoleContext";
import { hasPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { getResourceLoadError, type ResourceLoadState } from "@/lib/ui/resource-state";
import {
  isReceivingClosureEvent,
  PHYSICAL_RECEIPT_SOURCE_STATUSES,
} from "@/lib/receiving/states";

export default function RmaDetailPage() {
  const params = useParams();
  const id = params?.id as string;
  const router = useRouter();
  const role = useUserRole();
  const canConfirmReceiving = role ? hasPermission(role, PERMISSIONS.RECEIVING_CONFIRM) : false;

  const [rma, setRma] = React.useState<any>(null);
  const [loadState, setLoadState] = React.useState<ResourceLoadState>({ status: "loading" });
  const loading = loadState.status === "loading";
  const loadError = getResourceLoadError(loadState);
  const [closureReason, setClosureReason] = React.useState("");
  const [closureError, setClosureError] = React.useState<string | null>(null);
  const [closingReceiving, setClosingReceiving] = React.useState(false);
  const requestId = React.useRef(0);

  const fetchRma = React.useCallback(async () => {
    const currentRequestId = ++requestId.current;
    try {
      setLoadState({ status: "loading" });
      const res = await fetch(`/api/rma/${id}`);
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || "We couldn't load this return. Refresh the page and try again.");
      if (!json?.data?.id) throw new Error("We couldn't find this return. Refresh the page and try again.");
      if (currentRequestId !== requestId.current) return;
      setRma(json.data);
      setLoadState({ status: "ready" });
    } catch (e) {
      if (currentRequestId !== requestId.current) return;
      console.error("Failed to load RMA details:", e);
      setLoadState({
        status: "unavailable",
        message: e instanceof Error ? e.message : "We couldn't load this return. Refresh the page and try again.",
      });
    }
  }, [id]);

  React.useEffect(() => {
    if (id) fetchRma();
    return () => {
      requestId.current += 1;
    };
  }, [id, fetchRma]);

  if (loading) {
    return (
      <AppShell>
        <div className="p-8 text-center text-sm text-muted-foreground">Loading return…</div>
      </AppShell>
    );
  }

  if (loadError || !rma) {
    return (
      <AppShell>
        <div className="mx-auto flex max-w-xl flex-col items-center gap-4 p-8 text-center">
          <p role="alert" className="text-sm text-destructive">
            {loadError || "We couldn't load this return."}
          </p>
          <div className="flex gap-2">
            <Button variant="outline" onClick={fetchRma}>Try again</Button>
            <Button variant="ghost" onClick={() => router.push("/rma")}>Back to returns</Button>
          </div>
        </div>
      </AppShell>
    );
  }

  const hasOutstandingUnits = (rma.lineItems || []).some(
    (line: any) => (line.receivedQuantity ?? 0) < line.expectedQuantity
  );
  const receivingClosed = (rma.statusHistory || []).some(isReceivingClosureEvent);
  const isReceivable =
    PHYSICAL_RECEIPT_SOURCE_STATUSES.includes(rma.status) ||
    (rma.status === "RECEIVED" && hasOutstandingUnits && !receivingClosed);

  const handleCloseReceiving = async () => {
    if (hasOutstandingUnits && !closureReason.trim()) {
      setClosureError("Add a reason for closing intake with items still expected.");
      return;
    }
    try {
      setClosingReceiving(true);
      setClosureError(null);
      const res = await fetch("/api/receiving/close", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rmaId: rma.id, reason: closureReason.trim() || undefined }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "We couldn't finish receiving. Please try again.");
      await fetchRma();
    } catch (error) {
      setClosureError(error instanceof Error ? error.message : "We couldn't finish receiving. Please try again.");
    } finally {
      setClosingReceiving(false);
    }
  };

  return (
    <AppShell>
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 pb-12">
        {/* Top Header / Actions */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Button variant="outline" size="icon" onClick={() => router.back()}>
              <ArrowLeft className="h-4 w-4" />
            </Button>
            <div className="min-w-0">
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                <h1 className="break-all font-mono text-2xl font-medium tracking-tight sm:text-3xl">{rma.rmaNumber}</h1>
                <RmaStatusBadge status={rma.status} />
                {rma.duplicateWarningFlag && (
                  <span className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/30 bg-amber-500/5 px-2 py-1 text-xs text-amber-800 dark:text-amber-200">
                    <AlertTriangle className="h-3 w-3" />
                    Duplicate tracking flagged
                  </span>
                )}
              </div>
              <p className="mt-1 text-sm tabular-nums text-muted-foreground">
                Created {format(new Date(rma.createdAt), "MMM d, yyyy · HH:mm")}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {isReceivable && canConfirmReceiving && (
              <Button asChild className="gap-2">
                <Link href={`/receiving/${rma.id}`}>
                  <PackageCheck className="h-4 w-4" />
                  {rma.status === "RECEIVED" ? "Continue receiving" : "Receive package"}
                </Link>
              </Button>
            )}
          </div>
        </div>

        {canConfirmReceiving && rma.status === "RECEIVED" && !receivingClosed && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base font-medium">Finish receiving</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-sm text-muted-foreground">
                {hasOutstandingUnits
                  ? "Expected units remain. Add a reason to finalize the shortage and send the return to inspection."
                  : "All expected items are recorded. Finish receiving when no more packages are expected."}
              </p>
              <Input
                aria-label="Receiving closure reason"
                value={closureReason}
                onChange={(event) => setClosureReason(event.target.value)}
                maxLength={1000}
              />
              {closureError && <p role="alert" className="text-sm text-destructive">{closureError}</p>}
              <div className="flex justify-end">
                <Button onClick={handleCloseReceiving} disabled={closingReceiving}>
                  {closingReceiving ? "Closing receiving…" : "Finish receiving and start inspection"}
                </Button>
              </div>
            </CardContent>
          </Card>
        )}

        {/* Overview Grid */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {/* Column 1 & 2: Return Details & Line Items */}
          <div className="md:col-span-2 space-y-6">
            <Card>
              <CardHeader>
                <CardTitle className="text-base font-medium">Return details</CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-2 md:grid-cols-3 gap-4 text-sm">
                <div>
                  <span className="text-xs text-muted-foreground block">eBay seller account</span>
                  <span className="font-medium">{rma.ebayAccount?.accountName || "—"}</span>
                </div>
                <div>
                  <span className="text-xs text-muted-foreground block">Return request ID</span>
                  <span className="font-mono font-medium">{rma.returnRequestId}</span>
                </div>
                <div>
                  <span className="text-xs text-muted-foreground block">Order ID</span>
                  <span className="font-mono">{rma.orderId}</span>
                </div>
                <div>
                  <span className="text-xs text-muted-foreground block">Buyer's username</span>
                  <span className="font-medium">{rma.buyerUsername}</span>
                </div>
                <div>
                  <span className="text-xs text-muted-foreground block">Carrier and tracking</span>
                  <span className="font-mono">
                    {rma.carrier || "—"}: {rma.trackingNumber || "—"}
                  </span>
                </div>
                <div>
                  <span className="text-xs text-muted-foreground block">Return reason</span>
                  <span>{rma.reasonCategory}</span>
                </div>
              </CardContent>
            </Card>

            {/* Line Items Table */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base font-medium">Expected items ({rma.lineItems?.length || 0})</CardTitle>
              </CardHeader>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-12">#</TableHead>
                    <TableHead>SKU</TableHead>
                    <TableHead>eBay item ID</TableHead>
                    <TableHead>Title</TableHead>
                    <TableHead className="text-center">Expected</TableHead>
                    <TableHead className="text-center">Received</TableHead>
                    <TableHead>Serial tracking</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rma.lineItems?.map((line: any) => (
                    <TableRow key={line.id}>
                      <TableCell className="font-mono text-xs">{line.lineNumber}</TableCell>
                      <TableCell className="font-mono text-sm font-medium">{line.sku}</TableCell>
                      <TableCell className="font-mono text-sm">{line.itemId || "—"}</TableCell>
                      <TableCell className="text-sm">{line.title}</TableCell>
                      <TableCell className="text-center font-semibold">{line.expectedQuantity}</TableCell>
                      <TableCell className="text-center">
                        <span
                          className={`font-medium tabular-nums ${
                            (line.receivedQuantity ?? 0) >= line.expectedQuantity
                              ? "text-emerald-600"
                              : (line.receivedQuantity ?? 0) > 0
                              ? "text-amber-600"
                              : "text-muted-foreground"
                          }`}
                        >
                          {line.receivedQuantity ?? 0}
                        </span>
                      </TableCell>
                      <TableCell>
                        {line.isSerialized ? (
                          <span className="rounded-md border border-blue-200 bg-blue-50 px-2 py-1 text-xs text-blue-800 dark:border-blue-900 dark:bg-blue-950/50 dark:text-blue-200">
                            Tracked
                          </span>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>

            {/* Inbound Shipping Labels & Document Attachments */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base font-medium">
                  <FileText className="h-4 w-4" />
                  Labels and attachments
                </CardTitle>
              </CardHeader>
              <CardContent>
                {!rma.attachments || rma.attachments.length === 0 ? (
                  <div className="text-sm text-muted-foreground py-4 text-center">
                    No shipping labels have been added to this return.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {rma.attachments.map((att: any) => (
                      <div
                        key={att.id}
                        className="p-3 border rounded-md flex items-center justify-between bg-muted/20"
                      >
                        <div className="flex items-center gap-2">
                          <FileText className="h-5 w-5 text-primary" />
                          <div>
                            <div className="text-sm font-medium">{att.fileName}</div>
                            <div className="text-xs tabular-nums text-muted-foreground">
                              {att.category} · {(att.fileSizeBytes / 1024).toFixed(0)} KB
                            </div>
                          </div>
                        </div>
                        {att.viewUrl ? (
                          <a
                            href={att.viewUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 text-sm text-primary hover:underline"
                          >
                            <span>View or download file</span>
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        ) : (
                          <span className="text-xs text-muted-foreground">Private storage key</span>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Column 3: Status History & Timeline */}
          <div className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base font-medium">
                  <Clock className="h-4 w-4" />
                  Status history
                </CardTitle>
              </CardHeader>
              <CardContent>
                <RmaTimeline history={rma.statusHistory || []} />
              </CardContent>
            </Card>

            {/* Receiving Sessions Summary */}
            {rma.receivingSessions && rma.receivingSessions.length > 0 && (
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-base font-medium">
                    <ShieldCheck className="h-4 w-4 text-muted-foreground" />
                    Receiving sessions
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  {rma.receivingSessions.map((sess: any) => (
                    <div key={sess.id} className="space-y-2 rounded-lg border border-border bg-muted/20 p-4 text-sm">
                      <div className="flex items-center justify-between gap-3 font-medium">
                        <span>Dock Intake: {sess.receivingLocation?.code || "Dock"}</span>
                        <span className="text-xs font-normal tabular-nums text-muted-foreground">
                          {format(new Date(sess.createdAt), "MMM d, HH:mm")}
                        </span>
                      </div>
                      <div>
                        Condition: <span className="font-medium text-foreground">{sess.packageCondition}</span> · {sess.packageCount} packages
                      </div>
                      <div>
                        Received by: <span className="font-medium text-foreground">{sess.receivedByUser?.name || "Dock operator"}</span>
                      </div>
                      {sess.receivingNotes && <div className="text-muted-foreground">{sess.receivingNotes}</div>}
                    </div>
                  ))}
                </CardContent>
              </Card>
            )}
          </div>
        </div>
      </div>
    </AppShell>
  );
}
