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
  AlertCircle,
  AlertTriangle,
  Clock,
  ShieldCheck,
} from "lucide-react";
import { format } from "date-fns";
import { useUserRole } from "@/components/layout/RoleContext";
import { hasPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS, ROLES, type Role } from "@/lib/rbac/roles";
import { canTransitionRmaStatus, type RmaStatus } from "@/lib/rma/states";
import { getResourceLoadError, type ResourceLoadState } from "@/lib/ui/resource-state";
import { PageSkeleton } from "@/components/ui/skeleton";
import {
  isReceivingClosureEvent,
  PHYSICAL_RECEIPT_SOURCE_STATUSES,
} from "@/lib/receiving/states";

const RMA_PROGRESS_ACTIONS: Partial<
  Record<RmaStatus, Array<{ toStatus: RmaStatus; label: string; reason: string; allowedRoles: Role[] }>>
> = {
  DRAFT: [
    {
      toStatus: "ACCEPTED",
      label: "Accept return request",
      reason: "Return request reviewed and accepted.",
      allowedRoles: [ROLES.SUPER_ADMIN, ROLES.OPERATIONS_MANAGER, ROLES.EBAY_ACCOUNT_OPERATOR],
    },
  ],
  ACCEPTED: [
    {
      toStatus: "AWAITING_SHIPMENT",
      label: "Mark waiting for shipment",
      reason: "Return is waiting for shipment.",
      allowedRoles: [ROLES.SUPER_ADMIN, ROLES.OPERATIONS_MANAGER, ROLES.EBAY_ACCOUNT_OPERATOR],
    },
    {
      toStatus: "IN_TRANSIT",
      label: "Mark package in transit",
      reason: "Buyer return package is in transit.",
      allowedRoles: [ROLES.SUPER_ADMIN, ROLES.OPERATIONS_MANAGER, ROLES.EBAY_ACCOUNT_OPERATOR, ROLES.RECEIVING_OPERATOR],
    },
  ],
  AWAITING_SHIPMENT: [
    {
      toStatus: "IN_TRANSIT",
      label: "Mark package in transit",
      reason: "Buyer return package is in transit.",
      allowedRoles: [ROLES.SUPER_ADMIN, ROLES.OPERATIONS_MANAGER, ROLES.EBAY_ACCOUNT_OPERATOR, ROLES.RECEIVING_OPERATOR],
    },
    {
      toStatus: "DELIVERED_AWAITING_PHYSICAL_RECEIPT",
      label: "Carrier reports delivered",
      reason: "Carrier reports delivery; physical check-in is pending.",
      allowedRoles: [ROLES.SUPER_ADMIN, ROLES.OPERATIONS_MANAGER, ROLES.EBAY_ACCOUNT_OPERATOR, ROLES.RECEIVING_OPERATOR],
    },
  ],
  IN_TRANSIT: [
    {
      toStatus: "DELIVERED_AWAITING_PHYSICAL_RECEIPT",
      label: "Carrier reports delivered",
      reason: "Carrier reports delivery; physical check-in is pending.",
      allowedRoles: [ROLES.SUPER_ADMIN, ROLES.OPERATIONS_MANAGER, ROLES.EBAY_ACCOUNT_OPERATOR, ROLES.RECEIVING_OPERATOR],
    },
  ],
  PROCESSING: [
    {
      toStatus: "COMPLETED",
      label: "Complete return",
      reason: "Approved next steps have been completed.",
      allowedRoles: [ROLES.SUPER_ADMIN, ROLES.OPERATIONS_MANAGER, ROLES.INVENTORY_CONTROLLER],
    },
  ],
};

export default function RmaDetailPage() {
  const params = useParams();
  const id = params?.id as string;
  const router = useRouter();
  const role = useUserRole();
  const canConfirmReceiving = role ? hasPermission(role, PERMISSIONS.RECEIVING_CONFIRM) : false;
  const canTransitionRma = role ? hasPermission(role, PERMISSIONS.RMA_TRANSITION) : false;

  const [rma, setRma] = React.useState<any>(null);
  const [loadState, setLoadState] = React.useState<ResourceLoadState>({ status: "loading" });
  const loading = loadState.status === "loading";
  const loadError = getResourceLoadError(loadState);
  const [closureReason, setClosureReason] = React.useState("");
  const [closureError, setClosureError] = React.useState<string | null>(null);
  const [closingReceiving, setClosingReceiving] = React.useState(false);
  const [transitioningToStatus, setTransitioningToStatus] = React.useState<RmaStatus | null>(null);
  const [transitionError, setTransitionError] = React.useState<string | null>(null);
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
        <PageSkeleton label="Loading return" variant="detail" />
      </AppShell>
    );
  }

  if (loadError || !rma) {
    return (
      <AppShell>
        <Card className="mx-auto max-w-xl border-destructive/25">
          <CardContent className="flex flex-col items-center gap-4 p-6 text-center">
            <AlertCircle aria-hidden="true" className="h-8 w-8 text-destructive" />
            <div>
              <h1 className="type-state-title">Return unavailable</h1>
              <p role="alert" className="mt-1 text-sm text-muted-foreground">
                {loadError || "We couldn't load this return."}
              </p>
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              <Button variant="outline" onClick={fetchRma}>Try again</Button>
              <Button variant="ghost" onClick={() => router.push("/rma")}>Back to returns</Button>
            </div>
          </CardContent>
        </Card>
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
  const progressActions = (RMA_PROGRESS_ACTIONS[rma.status as RmaStatus] ?? []).filter(
    ({ toStatus, allowedRoles }) =>
      role &&
      allowedRoles.includes(role) &&
      canTransitionRmaStatus(rma.status as RmaStatus, toStatus)
  );

  const handleRmaStatusTransition = async (toStatus: RmaStatus, reason: string) => {
    try {
      setTransitioningToStatus(toStatus);
      setTransitionError(null);
      const res = await fetch(`/api/rma/${rma.id}/status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ toStatus, reason }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || "Couldn't update this return. Try again.");
      await fetchRma();
    } catch (error) {
      setTransitionError(error instanceof Error ? error.message : "Couldn't update this return. Try again.");
    } finally {
      setTransitioningToStatus(null);
    }
  };

  const handleCloseReceiving = async () => {
    if (hasOutstandingUnits && !closureReason.trim()) {
      setClosureError("Add a reason for finishing check-in with items still expected.");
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
      if (!res.ok) throw new Error(json.error || "Couldn't finish check-in. Try again.");
      await fetchRma();
    } catch (error) {
      setClosureError(error instanceof Error ? error.message : "Couldn't finish check-in. Try again.");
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
            <Button variant="outline" size="icon" aria-label="Back to returns" onClick={() => router.back()}>
              <ArrowLeft className="h-4 w-4" />
            </Button>
            <div className="min-w-0">
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                <h1 className="type-page-title break-all font-mono">{rma.rmaNumber}</h1>
                <RmaStatusBadge status={rma.status} />
                {rma.duplicateWarningFlag && (
                  <span className="inline-flex items-center gap-1.5 rounded-md border border-warning/30 bg-warning/10 px-2 py-1 text-xs text-warning">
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
                  {rma.status === "RECEIVED" ? "Continue check-in" : "Check in package"}
                </Link>
              </Button>
            )}
          </div>
        </div>

        {canTransitionRma && progressActions.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle>Return progress</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex flex-wrap gap-2">
                {progressActions.map((action) => (
                  <Button
                    key={action.toStatus}
                    variant={action.toStatus === "DELIVERED_AWAITING_PHYSICAL_RECEIPT" ? "outline" : "default"}
                    onClick={() => handleRmaStatusTransition(action.toStatus, action.reason)}
                    disabled={transitioningToStatus !== null}
                    loading={transitioningToStatus === action.toStatus}
                  >
                    {transitioningToStatus === action.toStatus ? "Saving…" : action.label}
                  </Button>
                ))}
              </div>
              {progressActions.some((action) => action.toStatus === "DELIVERED_AWAITING_PHYSICAL_RECEIPT") && (
                <p className="text-sm text-muted-foreground">Carrier delivery does not complete physical check-in.</p>
              )}
              {transitionError && <p role="alert" className="text-sm text-destructive">{transitionError}</p>}
            </CardContent>
          </Card>
        )}

        {canConfirmReceiving && rma.status === "RECEIVED" && !receivingClosed && (
          <Card>
            <CardHeader>
              <CardTitle>Finish check-in</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-sm text-muted-foreground">
                {hasOutstandingUnits
                  ? "Some expected items are still missing. Add a reason to finish check-in and send the return for an item check."
                  : "All expected items are here. Finish check-in when no more packages are expected."}
              </p>
              <Input
                aria-label="Reason for finishing check-in"
                value={closureReason}
                onChange={(event) => setClosureReason(event.target.value)}
                maxLength={1000}
              />
              {closureError && <p role="alert" className="text-sm text-destructive">{closureError}</p>}
              <div className="flex justify-end">
                <Button onClick={handleCloseReceiving} loading={closingReceiving} loadingText="Finishing check-in…">
                  Finish check-in and check items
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
                <CardTitle>Return details</CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-1 gap-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
                <div className="min-w-0">
                  <span className="text-xs text-muted-foreground block">eBay account</span>
                  <span className="break-words font-medium">{rma.ebayAccount?.accountName || "—"}</span>
                </div>
                <div className="min-w-0">
                  <span className="text-xs text-muted-foreground block">eBay return request number</span>
                  <span className="break-all font-mono font-medium">{rma.returnRequestId}</span>
                </div>
                <div className="min-w-0">
                  <span className="text-xs text-muted-foreground block">eBay order number</span>
                  <span className="break-all font-mono">{rma.orderId}</span>
                </div>
                <div className="min-w-0">
                  <span className="text-xs text-muted-foreground block">Buyer&apos;s eBay name</span>
                  <span className="break-words font-medium">{rma.buyerUsername}</span>
                </div>
                <div className="min-w-0">
                  <span className="text-xs text-muted-foreground block">Delivery company and tracking</span>
                  <span className="break-all font-mono">
                    {rma.carrier || "—"}: {rma.trackingNumber || "—"}
                  </span>
                </div>
                <div className="min-w-0">
                  <span className="text-xs text-muted-foreground block">Return reason</span>
                  <span>{rma.reasonCategory}</span>
                </div>
              </CardContent>
            </Card>

            {/* Line Items Table */}
            <Card>
              <CardHeader>
                <CardTitle>Expected items ({rma.lineItems?.length || 0})</CardTitle>
              </CardHeader>
              <Table caption="Items in this return" className="min-w-[42rem] [&_th]:whitespace-nowrap [&_td]:whitespace-nowrap">
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-12 text-right">#</TableHead>
                    <TableHead>Item code</TableHead>
                    <TableHead>eBay item number</TableHead>
                <TableHead>Item name</TableHead>
                    <TableHead className="text-right">Expected</TableHead>
                    <TableHead className="text-right">Checked in</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rma.lineItems?.map((line: any) => (
                    <TableRow key={line.id}>
                      <TableCell className="text-right font-mono text-xs tabular-nums">{line.lineNumber}</TableCell>
                      <TableCell className="font-mono text-sm font-medium">{line.sku}</TableCell>
                      <TableCell className="font-mono text-sm">{line.itemId || "—"}</TableCell>
                      <TableCell className="text-sm">{line.title}</TableCell>
                      <TableCell className="text-right font-semibold tabular-nums">{line.expectedQuantity}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        <span
                          className={`font-medium tabular-nums ${
                            (line.receivedQuantity ?? 0) >= line.expectedQuantity
                              ? "text-success"
                              : (line.receivedQuantity ?? 0) > 0
                              ? "text-warning"
                              : "text-muted-foreground"
                          }`}
                        >
                          {line.receivedQuantity ?? 0}
                        </span>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>

            {/* Inbound Shipping Labels & Document Attachments */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <FileText className="h-4 w-4" />
                  Labels and files
                </CardTitle>
              </CardHeader>
              <CardContent>
                {!rma.attachments || rma.attachments.length === 0 ? (
                  <div className="text-sm text-muted-foreground py-4 text-center">
                    No labels or files have been added to this return.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {rma.attachments.map((att: any) => (
                      <div
                        key={att.id}
                        className="flex flex-col items-start justify-between gap-3 rounded-md border bg-muted/20 p-3 sm:flex-row sm:items-center"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <FileText className="h-5 w-5 shrink-0 text-primary" />
                          <div className="min-w-0">
                            <div className="break-all text-sm font-medium">{att.fileName}</div>
                            <div className="text-xs tabular-nums text-muted-foreground">
                              {(att.category === "RETURN_LABEL" ? "Return label" : att.category === "CARRIER_LABEL" ? "Shipping label" : att.category === "DEFECT_PHOTO" ? "Item photo" : "Package photo")} · {(att.fileSizeBytes / 1024).toFixed(0)} KB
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
                          <span className="text-xs text-muted-foreground">File preview unavailable</span>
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
                <CardTitle className="flex items-center gap-2">
                  <Clock className="h-4 w-4" />
                  Updates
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
                  <CardTitle className="flex items-center gap-2">
                    <ShieldCheck className="h-4 w-4 text-muted-foreground" />
                    Check-ins
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  {rma.receivingSessions.map((sess: any) => (
                    <div key={sess.id} className="space-y-2 rounded-lg border border-border bg-muted/20 p-4 text-sm">
                      <div className="flex items-center justify-between gap-3 font-medium">
                        <span>Work area: {sess.receivingLocation?.code || "Work area"}</span>
                        <span className="text-xs font-normal tabular-nums text-muted-foreground">
                          {format(new Date(sess.createdAt), "MMM d, HH:mm")}
                        </span>
                      </div>
                      <div>
                        Package condition: <span className="font-medium text-foreground">{sess.packageCondition}</span> · {sess.packageCount} packages
                      </div>
                      <div>
                        Checked in by: <span className="font-medium text-foreground">{sess.receivedByUser?.name || "Staff"}</span>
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
