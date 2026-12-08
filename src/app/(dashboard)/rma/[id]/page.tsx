"use client";

import { workflowFetch } from "@/lib/ui/use-workflow-alerts";

import * as React from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { AppShell } from "@/components/layout/AppShell";
import { RmaStatusBadge } from "@/components/rma/RmaStatusBadge";
import { RmaTimeline } from "@/components/rma/RmaTimeline";
import { PageBackLink } from "@/components/ui/page-back-link";
import { PageErrorState } from "@/components/ui/page-error-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { SearchableSelect } from "@/components/ui/searchable-select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from "@/components/ui/table";
import {
  PackageCheck,
  FileText,
  AlertTriangle,
  Archive,
  CircleDollarSign,
  Clock,
  ShieldCheck,
  Pencil,
  Printer,
  Trash2,
  Eye,
  Tag,
  Camera,
  Check,
} from "lucide-react";
import {
  CheckinImageRequestBanner,
  RequestCheckinImagesDialog,
} from "@/components/rma/RequestCheckinImagesDialog";
import { canRequestNewCheckinImages } from "@/lib/receiving/checkin-image-request";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { printReturnParcelSlip } from "@/lib/ui/print-label";
import { DocumentPreviewModal, type DocumentPreviewFile } from "@/components/ui/document-preview-modal";
import { FilePreviewCard } from "@/components/ui/file-preview-card";
import { useHasFullAccessRole, useUserAuthorization, useUserPermission } from "@/components/layout/RoleContext";
import { PERMISSIONS, type Permission } from "@/lib/rbac/roles";
import { hasAnyPermission } from "@/lib/rbac/permissions";
import { canDeleteUnreceivedReturn, canTransitionRmaStatus, type RmaStatus } from "@/lib/rma/states";
import { getResourceLoadError, type ResourceLoadState } from "@/lib/ui/resource-state";
import { RmaDetailSkeleton } from "@/components/ui/skeleton";
import {
  isReceivingClosureEvent,
  PHYSICAL_RECEIPT_SOURCE_STATUSES,
} from "@/lib/receiving/states";
import { CarrierTrackingProgressBar } from "@/components/rma/CarrierTrackingProgressBar";
import { formatCurrency, formatTimestamp } from "@/lib/utils";

type EditableCarrier = "" | "USPS" | "UPS" | "FEDEX" | "DHL" | "OTHER";
type EditablePriority = "LOW" | "NORMAL" | "HIGH" | "URGENT";

interface RmaEditForm {
  orderId: string;
  returnRequestId: string;
  ebayAccountId: string;
  buyerUsername: string;
  buyerName: string;
  buyerEmail: string;
  carrier: EditableCarrier;
  trackingNumber: string;
  priority: EditablePriority;
  intakePath: "WAREHOUSE" | "SUPPLIER";
  supplierName: string;
  reasonCategory: string;
  buyerComments: string;
  internalNotes: string;
  itemTitle: string;
  itemSku: string;
  itemQuantity: string;
  itemPrice: string;
}

const EMPTY_RMA_EDIT_FORM: RmaEditForm = {
  orderId: "",
  returnRequestId: "",
  ebayAccountId: "",
  buyerUsername: "",
  buyerName: "",
  buyerEmail: "",
  carrier: "",
  trackingNumber: "",
  priority: "NORMAL",
  intakePath: "WAREHOUSE",
  supplierName: "",
  reasonCategory: "",
  buyerComments: "",
  internalNotes: "",
  itemTitle: "",
  itemSku: "",
  itemQuantity: "1",
  itemPrice: "",
};

const RMA_PROGRESS_ACTIONS: Partial<
  Record<RmaStatus, Array<{ toStatus: RmaStatus; label: string; reason: string; permissions: Permission[] }>>
> = {
  AWAITING_SHIPMENT: [
    {
      toStatus: "IN_TRANSIT",
      label: "Mark package in transit",
      reason: "Buyer return package is in transit.",
      permissions: [PERMISSIONS.RMA_TRANSITION, PERMISSIONS.RECEIVING_VIEW],
    },
  ],
};

export default function RmaDetailPage() {
  const params = useParams();
  const id = params?.id as string;
  const router = useRouter();
  const isAdmin = useHasFullAccessRole();
  const authorization = useUserAuthorization();
  const canConfirmReceiving = useUserPermission(PERMISSIONS.RECEIVING_CONFIRM);
  const canViewNextSteps = useUserPermission(PERMISSIONS.DISPOSITION_VIEW);
  const canProcessReturn = useUserPermission(PERMISSIONS.RMA_PROCESS);
  const canUpdateRma = useUserPermission(PERMISSIONS.RMA_UPDATE);
  const canViewAccounts = useUserPermission(PERMISSIONS.EBAY_ACCOUNT_VIEW);

  const [rma, setRma] = React.useState<any>(null);
  const [loadState, setLoadState] = React.useState<ResourceLoadState>({ status: "loading" });
  const loading = loadState.status === "loading";
  const loadError = getResourceLoadError(loadState);
  const [transitioningToStatus, setTransitioningToStatus] = React.useState<RmaStatus | null>(null);
  const [transitionError, setTransitionError] = React.useState<string | null>(null);
  const [editOpen, setEditOpen] = React.useState(false);
  const [editForm, setEditForm] = React.useState<RmaEditForm>(EMPTY_RMA_EDIT_FORM);
  const [savingEdit, setSavingEdit] = React.useState(false);
  const [editError, setEditError] = React.useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const [deleteError, setDeleteError] = React.useState<string | null>(null);
  const [archiveOpen, setArchiveOpen] = React.useState(false);
  const [archiveConfirmation, setArchiveConfirmation] = React.useState("");
  const [archiveReason, setArchiveReason] = React.useState("");
  const [archiving, setArchiving] = React.useState(false);
  const [archiveError, setArchiveError] = React.useState<string | null>(null);
  const [previewFile, setPreviewFile] = React.useState<DocumentPreviewFile | null>(null);
  const [availableAccounts, setAvailableAccounts] = React.useState<Array<{ id: string; accountName: string; accountCode: string }>>([]);
  const [refreshingTracking, setRefreshingTracking] = React.useState(false);
  const [trackingRefreshMessage, setTrackingRefreshMessage] = React.useState<string | null>(null);
  const [requestImagesOpen, setRequestImagesOpen] = React.useState(false);
  const requestId = React.useRef(0);
  const autoCompletionAttempted = React.useRef(new Set<string>());

  const handleRefreshTracking = async () => {
    if (!id || refreshingTracking) return;
    setRefreshingTracking(true);
    setTrackingRefreshMessage(null);
    try {
      const res = await workflowFetch(`/api/rma/${id}/track`, { method: "POST" });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || "Failed to refresh carrier tracking.");
      await fetchRma().catch(() => null);
      setTrackingRefreshMessage("Tracking refreshed.");
      setTimeout(() => setTrackingRefreshMessage(null), 4000);
    } catch (err) {
      const updated = await fetchRma().catch(() => null);
      if (!updated?.trackingRegistrationError) {
        setTrackingRefreshMessage(err instanceof Error ? err.message : "Failed to refresh tracking.");
      }
    } finally {
      setRefreshingTracking(false);
    }
  };

  React.useEffect(() => {
    if (!canViewAccounts) return;
    workflowFetch("/api/accounts")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (Array.isArray(data?.accounts)) {
          setAvailableAccounts(data.accounts.filter((a: any) => a.isActive));
        }
      })
      .catch(() => {});
  }, [canViewAccounts]);

  const fetchRma = React.useCallback(async () => {
    const currentRequestId = ++requestId.current;
    try {
      setLoadState({ status: "loading" });
      const res = await workflowFetch(`/api/rma/${id}`);
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || "Couldn't load this return. Reload the page and try again.");
      if (!json?.data?.id) throw new Error("Couldn't find this return. Reload the page and try again.");
      if (currentRequestId !== requestId.current) return null;
      setRma(json.data);
      setLoadState({ status: "ready" });
      return json.data;
    } catch (e) {
      if (currentRequestId !== requestId.current) return null;
      console.error("Failed to load RMA details:", e);
      setLoadState({
        status: "unavailable",
        message: e instanceof Error ? e.message : "Couldn't load this return. Reload the page and try again.",
      });
      return null;
    }
  }, [id]);

  React.useEffect(() => {
    if (id) fetchRma();
    return () => {
      requestId.current += 1;
    };
  }, [id, fetchRma]);

  React.useEffect(() => {
    if (!id || !rma?.trackingNumber) return;
    const refreshTrackingSnapshot = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const response = await workflowFetch(`/api/rma/${id}/track`);
        if (!response.ok) return;
        const json = await response.json();
        if (!json?.data) return;
        setRma((current: any) => current?.id === id && current.trackingNumber === json.data.trackingNumber
          ? { ...current, ...json.data }
          : current);
      } catch {
        // Keep the last loaded carrier details until the next refresh.
      }
    };
    const interval = window.setInterval(() => { void refreshTrackingSnapshot(); }, 60_000);
    document.addEventListener("visibilitychange", refreshTrackingSnapshot);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refreshTrackingSnapshot);
    };
  }, [id, rma?.trackingNumber]);

  const handleRmaStatusTransition = React.useCallback(async (toStatus: RmaStatus, reason: string) => {
    try {
      setTransitioningToStatus(toStatus);
      setTransitionError(null);
      const res = await workflowFetch(`/api/rma/${id}/status`, {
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
  }, [fetchRma, id]);

  React.useEffect(() => {
    if (!canProcessReturn || rma?.status !== "PROCESSING" || autoCompletionAttempted.current.has(id)) return;
    const lineItems = Array.isArray(rma.lineItems) ? rma.lineItems : [];
    const allReceivedItemsDisposed = lineItems.length > 0 && lineItems.every((line: any) =>
      (Number(line.restockedQuantity) || 0) +
      (Number(line.relistedQuantity) || 0) +
      (Number(line.returnedQuantity) || 0) +
      (Number(line.repairedQuantity) || 0) +
      (Number(line.scrappedQuantity) || 0) +
      (Number(line.holdQuantity) || 0) >= (Number(line.receivedQuantity) || 0)
    );
    if (!allReceivedItemsDisposed) return;

    autoCompletionAttempted.current.add(id);
    void handleRmaStatusTransition("COMPLETED", "Approved processing decisions were already completed.");
  }, [canProcessReturn, handleRmaStatusTransition, id, rma]);

  const openEditDialog = () => {
    const firstLine = rma?.lineItems?.[0];
    setEditForm({
      orderId: rma?.orderId ?? "",
      returnRequestId: rma?.returnRequestId ?? "",
      ebayAccountId: rma?.ebayAccountId ?? "",
      buyerUsername: rma?.buyerUsername ?? "",
      buyerName: rma?.buyerName ?? "",
      buyerEmail: rma?.buyerEmail ?? "",
      carrier: rma?.carrier ?? "",
      trackingNumber: rma?.trackingNumber ?? "",
      priority: rma?.priority ?? "NORMAL",
      intakePath: rma?.intakePath ?? "WAREHOUSE",
      supplierName: rma?.supplierName ?? "",
      reasonCategory: rma?.reasonCategory ?? "",
      buyerComments: rma?.buyerComments ?? "",
      internalNotes: rma?.internalNotes ?? "",
      itemTitle: firstLine?.title ?? "",
      itemSku: firstLine?.sku ?? "",
      itemQuantity: String(firstLine?.expectedQuantity ?? 1),
      itemPrice: firstLine?.itemPriceCents != null ? (firstLine.itemPriceCents / 100).toFixed(2) : "",
    });
    setEditError(null);
    setEditOpen(true);
  };

  const handleDeleteRma = async () => {
    if (!rma?.id) return;
    try {
      setDeleting(true);
      setDeleteError(null);
      const res = await workflowFetch(`/api/rma/${rma.id}`, { method: "DELETE" });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || "Failed to delete this return.");
      setDeleteOpen(false);
      router.push("/rma");
      router.refresh();
    } catch (err: unknown) {
      setDeleteError(err instanceof Error ? err.message : "Failed to delete this return.");
    } finally {
      setDeleting(false);
    }
  };

  const handleSaveRma = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!rma?.id) return;

    try {
      setSavingEdit(true);
      setEditError(null);
      const firstLine = rma?.lineItems?.[0];
      const response = await workflowFetch(`/api/rma/${rma.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: editForm.orderId.trim() || undefined,
          returnRequestId: editForm.returnRequestId.trim() || undefined,
          ebayAccountId: editForm.ebayAccountId || undefined,
          buyerUsername: editForm.buyerUsername.trim() || undefined,
          buyerName: editForm.buyerName.trim() || null,
          buyerEmail: editForm.buyerEmail.trim() || null,
          carrier: editForm.carrier || null,
          trackingNumber: editForm.trackingNumber.trim() || null,
          priority: editForm.priority,
          intakePath: editForm.intakePath,
          supplierName: editForm.supplierName.trim() || null,
          reasonCategory: editForm.reasonCategory.trim(),
          buyerComments: editForm.buyerComments.trim() || null,
          internalNotes: editForm.internalNotes.trim() || null,
          lineItems: firstLine ? [{
            id: firstLine.id,
            title: editForm.itemTitle.trim() || firstLine.title,
            sku: editForm.itemSku.trim() || firstLine.sku,
            expectedQuantity: parseInt(editForm.itemQuantity, 10) || 1,
            itemPriceCents: editForm.itemPrice ? Math.round(parseFloat(editForm.itemPrice) * 100) : null,
          }] : undefined,
        }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(result?.error || "Couldn't save this return. Try again.");
      }

      setEditOpen(false);
      await fetchRma();
    } catch (error) {
      setEditError(error instanceof Error ? error.message : "Couldn't save this return. Try again.");
    } finally {
      setSavingEdit(false);
    }
  };

  const handleArchiveRma = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const requiredConfirmation = rma?.orderId || rma?.rmaNumber;
    if (!rma?.id || !requiredConfirmation || archiveConfirmation.trim() !== requiredConfirmation || archiveReason.trim().length < 5) return;

    try {
      setArchiving(true);
      setArchiveError(null);
      const response = await workflowFetch(`/api/rma/${rma.id}/archive`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          confirmationNumber: archiveConfirmation.trim(),
          reason: archiveReason.trim(),
        }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.error || "Couldn't archive this return. Try again.");

      setArchiveOpen(false);
      router.push("/rma");
      router.refresh();
    } catch (error) {
      setArchiveError(error instanceof Error ? error.message : "Couldn't archive this return. Try again.");
    } finally {
      setArchiving(false);
    }
  };

  if (loading) {
    return (
      <AppShell>
        <RmaDetailSkeleton />
      </AppShell>
    );
  }

  if (loadError || !rma) {
    return (
      <AppShell>
        <PageErrorState
          className="my-6"
          title="Return unavailable"
          description={loadError || "Couldn't load this return."}
          actions={
            <>
              <Button onClick={fetchRma}>Try again</Button>
              <PageBackLink href="/rma" label="Back to returns" className="mt-0 w-full justify-center sm:w-auto" />
            </>
          }
        />
      </AppShell>
    );
  }

  const hasOutstandingUnits = (rma.lineItems || []).some(
    (line: any) => (line.receivedQuantity ?? 0) < line.expectedQuantity
  );
  const receivingClosed = (rma.statusHistory || []).some(isReceivingClosureEvent);
  const canRequestCheckinImages = Boolean(
    authorization &&
      hasAnyPermission(authorization, [
        PERMISSIONS.DISPOSITION_PROPOSE,
        PERMISSIONS.DISPOSITION_APPROVE,
        PERMISSIONS.RMA_TRANSITION,
      ]) &&
      canRequestNewCheckinImages(rma)
  );
  const isReceivable =
    rma.intakePath === "WAREHOUSE" &&
    (PHYSICAL_RECEIPT_SOURCE_STATUSES.includes(rma.status) ||
      (rma.status === "RECEIVED" && hasOutstandingUnits && !receivingClosed));
  const progressActions = (RMA_PROGRESS_ACTIONS[rma.status as RmaStatus] ?? []).filter(
    ({ toStatus, permissions }) =>
      authorization &&
      hasAnyPermission(authorization, permissions) &&
      canTransitionRmaStatus(rma.status as RmaStatus, toStatus)
  );

  return (
    <AppShell>
      <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6 pb-12">
        {/* Top Header / Actions */}
        <div className="flex flex-col gap-3">
          <PageBackLink href="/rma" label="Back to returns" />
          <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
            <div className="min-w-0">
              <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
                <h1 className="type-page-title break-all">Order #{rma.orderId || "Return"}</h1>
                <RmaStatusBadge status={rma.status} />
                {rma.duplicateWarningFlag && (
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-warning">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    Duplicate tracking flagged
                  </span>
                )}
              </div>
              <p className="mt-1 text-sm tabular-nums text-muted-foreground">
                Created {formatTimestamp(rma.createdAt, "MMM d, yyyy · HH:mm")}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {(() => {
                const primaryLabel = (rma.attachments || []).find(
                  (att: any) => att.category === "RETURN_LABEL" || att.category === "CARRIER_LABEL"
                );
                return (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="outline" className="gap-2">
                        <Printer className="h-4 w-4" aria-hidden="true" />
                        Print
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-56">
                      <DropdownMenuItem
                        onClick={() =>
                          printReturnParcelSlip({
                            rmaNumber: rma.rmaNumber,
                            orderId: rma.orderId,
                            accountName: rma.ebayAccount?.accountName,
                            buyerUsername: rma.buyerUsername,
                            buyerName: rma.buyerName,
                            carrier: rma.carrier,
                            trackingNumber: rma.trackingNumber,
                            intakePath: rma.intakePath,
                            createdAt: rma.createdAt,
                            items: rma.lineItems?.map((li: any) => ({
                              sku: li.sku,
                              title: li.title,
                              quantity: li.expectedQuantity || 1,
                            })),
                          })
                        }
                        className="gap-2 cursor-pointer"
                      >
                        <FileText className="size-4 text-muted-foreground" />
                        <span>Return slip (Receipt)</span>
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        disabled={!primaryLabel}
                        onClick={() => {
                          if (!primaryLabel) return;
                          setPreviewFile({
                            url: `/api/storage/attachment/${primaryLabel.id}`,
                            fileName: primaryLabel.fileName || "Return-Shipping-Label.pdf",
                            mimeType: primaryLabel.mimeType || "application/pdf",
                            fileSizeBytes: primaryLabel.fileSizeBytes,
                            category: primaryLabel.category,
                            title: `Return shipping label · Order #${rma.orderId || rma.rmaNumber}`,
                          });
                        }}
                        className="gap-2 cursor-pointer"
                      >
                        <Tag className="size-4 text-muted-foreground" />
                        <div className="flex flex-col text-left">
                          <span>Shipping label (Provided)</span>
                          {!primaryLabel && (
                            <span className="text-[10px] text-muted-foreground">No label attached</span>
                          )}
                        </div>
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                );
              })()}
              {isAdmin && !rma.isArchived && (rma.status === "COMPLETED" || rma.status === "CANCELLED") && (
                <Button
                  variant="outline"
                  className="gap-2"
                  onClick={() => {
                    setArchiveConfirmation("");
                    setArchiveReason("");
                    setArchiveError(null);
                    setArchiveOpen(true);
                  }}
                >
                  <Archive className="h-4 w-4" aria-hidden="true" />
                  Archive return
                </Button>
              )}
              {canUpdateRma && (
                <Button variant="outline" className="gap-2" onClick={openEditDialog}>
                  <Pencil className="h-4 w-4" aria-hidden="true" />
                  Edit return
                </Button>
              )}
              {isAdmin && canDeleteUnreceivedReturn(rma) && (
                <Button
                  variant="outline"
                  className="gap-2 text-destructive hover:bg-destructive/10 hover:text-destructive border-destructive/30"
                  onClick={() => {
                    setDeleteError(null);
                    setDeleteOpen(true);
                  }}
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                  Delete return
                </Button>
              )}
              {rma.intakePath === "SUPPLIER" && (
                <Button asChild variant="outline" className="gap-2">
                  <Link href="/refunds">
                    <CircleDollarSign className="h-4 w-4" aria-hidden="true" />
                    Supplier refunds
                  </Link>
                </Button>
              )}
              {canViewNextSteps && (["REQUIRE_NEW_CHECKIN_IMAGES", "AWAITING_DISPOSITION_APPROVAL", "APPROVED_FOR_PROCESSING", "PROCESSING"].includes(rma.status) || (rma.dispositionApprovals?.length ?? 0) > 0) && (
                <Button asChild variant={rma.status === "COMPLETED" ? "outline" : "default"}>
                  <Link href={`/disposition/${rma.id}`}>View processing decision</Link>
                </Button>
              )}
              {canRequestCheckinImages && (
                <Button
                  type="button"
                  variant="outline"
                  className="gap-2"
                  onClick={() => setRequestImagesOpen(true)}
                >
                  <Camera className="h-4 w-4" aria-hidden="true" />
                  Request new images
                </Button>
              )}
              {rma.status === "REQUIRE_NEW_CHECKIN_IMAGES" && canConfirmReceiving && (
                <Button asChild className="gap-2">
                  <Link href={`/receiving/${rma.id}`}>
                    <Camera className="h-4 w-4" aria-hidden="true" />
                    Upload new photos
                  </Link>
                </Button>
              )}
              {isReceivable && canConfirmReceiving && (
                <Button asChild className="gap-2">
                  <Link href={`/receiving/${rma.id}`}>
                    <PackageCheck className="h-4 w-4" aria-hidden="true" />
                    {rma.status === "RECEIVED" ? "Continue check-in" : "Check in package"}
                  </Link>
                </Button>
              )}
            </div>
          </div>
        </div>

        {rma.status === "REQUIRE_NEW_CHECKIN_IMAGES" && (
          <CheckinImageRequestBanner
            rmaId={rma.id}
            statusHistory={rma.statusHistory}
            canUploadPhotos={canConfirmReceiving}
          />
        )}

        {progressActions.length > 0 && (
          <Card className="border border-border/80">
            <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
              <div className="space-y-0.5">
                <CardTitle className="text-base font-semibold">Return progress</CardTitle>
                {transitionError && <p role="alert" className="text-xs text-destructive">{transitionError}</p>}
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2.5">
                {progressActions.map((action) => (
                  <Button
                    key={action.toStatus}
                    variant="default"
                    onClick={() => handleRmaStatusTransition(action.toStatus, action.reason)}
                    disabled={transitioningToStatus !== null}
                    isPending={transitioningToStatus === action.toStatus}
                    loadingText="Saving…"
                  >
                    {action.label}
                  </Button>
                ))}
              </div>
            </CardContent>
          </Card>
        )}

        {/* Overview Grid */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {/* Column 1 & 2: Return Details & Line Items */}
          <div className="md:col-span-2 space-y-6">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between gap-3">
                <CardTitle>Return details</CardTitle>
                {canUpdateRma && (
                  <Button variant="ghost" size="sm" className="gap-1.5" onClick={openEditDialog}>
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    Edit
                  </Button>
                )}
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
                {(rma.buyerName || rma.buyerEmail) && (
                  <div className="min-w-0">
                    <span className="text-xs text-muted-foreground block">Buyer contact</span>
                    <span className="block break-words font-medium">{rma.buyerName || "—"}</span>
                    {rma.buyerEmail && <span className="block break-all text-muted-foreground">{rma.buyerEmail}</span>}
                  </div>
                )}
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
                {rma.intakePath === "SUPPLIER" && (
                  <>
                    <div className="min-w-0">
                      <span className="text-xs text-muted-foreground block">Return destination</span>
                      <span className="font-medium">Supplier</span>
                    </div>
                    <div className="min-w-0">
                      <span className="text-xs text-muted-foreground block">Supplier</span>
                      <span className="break-words">{rma.supplierName || "—"}</span>
                    </div>
                    <div className="min-w-0">
                      <span className="text-xs text-muted-foreground block">Supplier decision</span>
                      <span className="break-words">{rma.supplierDecision || "—"}</span>
                    </div>
                  </>
                )}
                {rma.intakePath === "DISPOSED" && (
                  <div className="min-w-0">
                    <span className="text-xs text-muted-foreground block">Return destination</span>
                    <span className="font-medium">Already disposed</span>
                  </div>
                )}
                {rma.intakePath === "WAREHOUSE" && rma.decisionSummary?.primaryLabel && (
                  <div className="min-w-0 sm:col-span-2 lg:col-span-3">
                    <span className="text-xs text-muted-foreground block">Processing decision</span>
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      <Badge variant={rma.decisionSummary.status === "APPROVED" ? "secondary" : "outline"}>
                        {rma.decisionSummary.primaryLabel}
                      </Badge>
                      {rma.decisionSummary.secondaryText && (
                        <span className="font-mono text-xs text-muted-foreground">
                          {rma.decisionSummary.secondaryText}
                        </span>
                      )}
                      {rma.decisionSummary.itemIdMarking?.status === "MARKED" && (
                        <Badge variant="secondary" className="gap-1 text-success">
                          <Check className="size-3 shrink-0" aria-hidden="true" />
                          Item ID marked
                        </Badge>
                      )}
                      {rma.decisionSummary.itemIdMarking?.status === "PENDING" && (
                        <Badge variant="outline">
                          Needs ID marking
                          {rma.decisionSummary.itemIdMarking.totalCount > 1
                            ? ` (${rma.decisionSummary.itemIdMarking.markedCount}/${rma.decisionSummary.itemIdMarking.totalCount})`
                            : ""}
                        </Badge>
                      )}
                    </div>
                  </div>
                )}
                {rma.intakePath !== "WAREHOUSE" && rma.pathNotes && (
                  <div className="min-w-0 sm:col-span-2 lg:col-span-3">
                    <span className="text-xs text-muted-foreground block">Destination notes</span>
                    <span className="whitespace-pre-wrap break-words">{rma.pathNotes}</span>
                  </div>
                )}
                <div className="min-w-0">
                  <span className="text-xs text-muted-foreground block">Priority</span>
                  <span className="font-medium">{formatDisplayPriority(rma.priority)}</span>
                </div>
                {rma.internalNotes && (
                  <div className="min-w-0 sm:col-span-2 lg:col-span-3">
                    <span className="text-xs text-muted-foreground block">Internal notes</span>
                    <span className="whitespace-pre-wrap break-words">{rma.internalNotes}</span>
                  </div>
                )}
              </CardContent>
            </Card>

            {rma.trackingNumber && (
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle>Carrier tracking</CardTitle>
                </CardHeader>
                <CardContent>
                  <CarrierTrackingProgressBar
                    carrier={rma.carrier}
                    trackingNumber={rma.trackingNumber}
                    trackingStatus={rma.trackingStatus}
                    trackingStatusDetail={rma.trackingStatusDetail}
                    trackingEventAt={rma.trackingEventAt}
                    trackingUpdatedAt={rma.trackingUpdatedAt}
                    events={rma.trackingEvents ?? []}
                    onRefresh={handleRefreshTracking}
                    isRefreshing={refreshingTracking}
                    refreshMessage={trackingRefreshMessage}
                    errorMessage={rma.trackingRegistrationError}
                  />
                </CardContent>
              </Card>
            )}

            {/* Line Items Table */}
            <Card>
              <CardHeader>
                <CardTitle>Expected items ({rma.lineItems?.length || 0})</CardTitle>
              </CardHeader>
              <Table caption="Items in this return" className="min-w-[48rem]">
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-12 text-right">#</TableHead>
                    <TableHead>Item ID</TableHead>
                    <TableHead>eBay item number</TableHead>
                <TableHead>Item name</TableHead>
                    <TableHead className="text-right">Unit price (USD)</TableHead>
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
                      <TableCell className="text-right tabular-nums">{line.itemPriceCents == null ? "—" : formatCurrency(line.itemPriceCents / 100)}</TableCell>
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
              <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0 pb-3">
                <CardTitle className="flex items-center gap-2">
                  <FileText className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                  Labels and files
                </CardTitle>
                <div className="flex items-center gap-2">
                  {canRequestCheckinImages && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8 gap-1.5 text-xs"
                      onClick={() => setRequestImagesOpen(true)}
                    >
                      <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                      Request new images
                    </Button>
                  )}
                  {rma.attachments && rma.attachments.length > 0 && (
                    <Badge variant="secondary" className="font-mono text-xs">
                      {rma.attachments.length} {rma.attachments.length === 1 ? "file" : "files"}
                    </Badge>
                  )}
                </div>
              </CardHeader>
              <CardContent className="space-y-6">
                {!rma.attachments || rma.attachments.length === 0 ? (
                  <p className="text-sm text-muted-foreground py-4 text-center">
                    No labels or files added to this return.
                  </p>
                ) : (() => {
                  const labelAttachments = rma.attachments.filter(
                    (att: any) => att.category === "RETURN_LABEL" || att.category === "CARRIER_LABEL"
                  );
                  const photoAttachments = rma.attachments.filter(
                    (att: any) => att.category === "RECEIVING_PHOTO" || att.category === "DEFECT_PHOTO"
                  );
                  const otherAttachments = rma.attachments.filter(
                    (att: any) =>
                      att.category !== "RETURN_LABEL" &&
                      att.category !== "CARRIER_LABEL" &&
                      att.category !== "RECEIVING_PHOTO" &&
                      att.category !== "DEFECT_PHOTO"
                  );
                  const hasBothLabelsAndPhotos = labelAttachments.length > 0 && photoAttachments.length > 0;

                  return (
                    <div className="space-y-6">
                      {hasBothLabelsAndPhotos ? (
                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
                          {/* Left Column: Shipping & Return Labels */}
                          <div className="space-y-3">
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                                Shipping & return labels
                              </span>
                              <Badge variant="secondary" className="text-xs font-mono">
                                {labelAttachments.length}
                              </Badge>
                            </div>
                            <div className="space-y-3">
                              {labelAttachments.map((att: any) => (
                                <FilePreviewCard
                                  key={att.id}
                                  variant="label"
                                  className="w-full"
                                  file={{
                                    url: att.viewUrl || `/api/storage/attachment/${att.id}`,
                                    fileName: att.fileName,
                                    mimeType: att.mimeType,
                                    fileSizeBytes: att.fileSizeBytes,
                                    category: att.category,
                                  }}
                                  onPreview={() =>
                                    setPreviewFile({
                                      url: att.viewUrl || `/api/storage/attachment/${att.id}`,
                                      fileName: att.fileName,
                                      mimeType: att.mimeType,
                                      fileSizeBytes: att.fileSizeBytes,
                                      category: att.category,
                                    })
                                  }
                                />
                              ))}
                            </div>
                          </div>

                          {/* Right Column: Package and Item Photos */}
                          <div className="space-y-3">
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                                Package and item photos
                              </span>
                              <Badge variant="secondary" className="text-xs font-mono">
                                {photoAttachments.length}
                              </Badge>
                            </div>
                            <div className="grid grid-cols-2 gap-3.5">
                              {photoAttachments.map((att: any) => (
                                <div
                                  key={att.id}
                                  onClick={() =>
                                    setPreviewFile({
                                      url: att.viewUrl || `/api/storage/attachment/${att.id}`,
                                      fileName: att.fileName,
                                      mimeType: att.mimeType,
                                      fileSizeBytes: att.fileSizeBytes,
                                      category: att.category,
                                    })
                                  }
                                  className="group relative aspect-[4/3] overflow-hidden rounded-xl border border-border/80 bg-muted/20 shadow-sm cursor-pointer transition-all hover:border-primary/60 hover:shadow-md focus:outline-none focus:ring-2 focus:ring-primary"
                                  role="button"
                                  tabIndex={0}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter" || e.key === " ") {
                                      e.preventDefault();
                                      setPreviewFile({
                                        url: att.viewUrl || `/api/storage/attachment/${att.id}`,
                                        fileName: att.fileName,
                                        mimeType: att.mimeType,
                                        fileSizeBytes: att.fileSizeBytes,
                                        category: att.category,
                                      });
                                    }
                                  }}
                                  aria-label={`Preview ${att.fileName}`}
                                >
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img
                                    src={att.viewUrl || `/api/storage/attachment/${att.id}`}
                                    alt={att.fileName}
                                    loading="lazy"
                                    className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                                  />
                                  <div className="absolute top-2 left-2">
                                    <span className="inline-flex items-center rounded-md bg-black/75 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur-sm">
                                      {att.category === "RECEIVING_PHOTO" ? "Check-in photo" : "Defect photo"}
                                    </span>
                                  </div>
                                  <div className="absolute inset-0 flex items-center justify-center bg-black/25 opacity-0 backdrop-blur-[0.5px] transition-opacity group-hover:opacity-100">
                                    <span className="inline-flex items-center gap-1.5 rounded-full bg-black/80 px-3 py-1 text-xs font-medium text-white shadow-md">
                                      <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                                      Enlarge
                                    </span>
                                  </div>
                                  <div className="absolute inset-x-0 bottom-0 flex flex-col justify-end bg-gradient-to-t from-black/85 via-black/40 to-transparent p-2.5 text-white">
                                    <span className="truncate text-xs font-medium text-white">{att.fileName}</span>
                                    <span className="text-[10px] text-zinc-300">
                                      {att.fileSizeBytes ? `${(att.fileSizeBytes / 1024).toFixed(0)} KB` : ""}
                                    </span>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>
                      ) : (
                        <>
                          {/* Standalone Shipping Labels */}
                          {labelAttachments.length > 0 && (
                            <div className="space-y-3">
                              <div className="flex items-center justify-between">
                                <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                                  Shipping & return labels
                                </span>
                                <Badge variant="secondary" className="text-xs font-mono">
                                  {labelAttachments.length}
                                </Badge>
                              </div>
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                {labelAttachments.map((att: any) => (
                                  <FilePreviewCard
                                    key={att.id}
                                    variant="label"
                                    className="w-full"
                                    file={{
                                      url: att.viewUrl || `/api/storage/attachment/${att.id}`,
                                      fileName: att.fileName,
                                      mimeType: att.mimeType,
                                      fileSizeBytes: att.fileSizeBytes,
                                      category: att.category,
                                    }}
                                    onPreview={() =>
                                      setPreviewFile({
                                        url: att.viewUrl || `/api/storage/attachment/${att.id}`,
                                        fileName: att.fileName,
                                        mimeType: att.mimeType,
                                        fileSizeBytes: att.fileSizeBytes,
                                        category: att.category,
                                      })
                                    }
                                  />
                                ))}
                              </div>
                            </div>
                          )}

                          {/* Standalone Package Photos Gallery */}
                          {photoAttachments.length > 0 && (
                            <div className="space-y-3">
                              <div className="flex items-center justify-between">
                                <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                                  Package and item photos
                                </span>
                                <Badge variant="secondary" className="text-xs font-mono">
                                  {photoAttachments.length}
                                </Badge>
                              </div>
                              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3.5">
                                {photoAttachments.map((att: any) => (
                                  <div
                                    key={att.id}
                                    onClick={() =>
                                      setPreviewFile({
                                        url: att.viewUrl || `/api/storage/attachment/${att.id}`,
                                        fileName: att.fileName,
                                        mimeType: att.mimeType,
                                        fileSizeBytes: att.fileSizeBytes,
                                        category: att.category,
                                      })
                                    }
                                    className="group relative aspect-[4/3] overflow-hidden rounded-xl border border-border/80 bg-muted/20 shadow-sm cursor-pointer transition-all hover:border-primary/60 hover:shadow-md focus:outline-none focus:ring-2 focus:ring-primary"
                                    role="button"
                                    tabIndex={0}
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter" || e.key === " ") {
                                        e.preventDefault();
                                        setPreviewFile({
                                          url: att.viewUrl || `/api/storage/attachment/${att.id}`,
                                          fileName: att.fileName,
                                          mimeType: att.mimeType,
                                          fileSizeBytes: att.fileSizeBytes,
                                          category: att.category,
                                        });
                                      }
                                    }}
                                    aria-label={`Preview ${att.fileName}`}
                                  >
                                    {/* eslint-disable-next-line @next/next/no-img-element */}
                                    <img
                                      src={att.viewUrl || `/api/storage/attachment/${att.id}`}
                                      alt={att.fileName}
                                      loading="lazy"
                                      className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                                    />
                                    <div className="absolute top-2 left-2">
                                      <span className="inline-flex items-center rounded-md bg-black/75 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur-sm">
                                        {att.category === "RECEIVING_PHOTO" ? "Check-in photo" : "Defect photo"}
                                      </span>
                                    </div>
                                    <div className="absolute inset-0 flex items-center justify-center bg-black/25 opacity-0 backdrop-blur-[0.5px] transition-opacity group-hover:opacity-100">
                                      <span className="inline-flex items-center gap-1.5 rounded-full bg-black/80 px-3 py-1 text-xs font-medium text-white shadow-md">
                                        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                                        Enlarge
                                      </span>
                                    </div>
                                    <div className="absolute inset-x-0 bottom-0 flex flex-col justify-end bg-gradient-to-t from-black/85 via-black/40 to-transparent p-2.5 text-white">
                                      <span className="truncate text-xs font-medium text-white">{att.fileName}</span>
                                      <span className="text-[10px] text-zinc-300">
                                        {att.fileSizeBytes ? `${(att.fileSizeBytes / 1024).toFixed(0)} KB` : ""}
                                      </span>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}
                        </>
                      )}

                      {/* Additional Miscellaneous Files */}
                      {otherAttachments.length > 0 && (
                        <div className="space-y-3 pt-3 border-t border-border">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                              Additional files
                            </span>
                            <Badge variant="secondary" className="text-xs font-mono">
                              {otherAttachments.length}
                            </Badge>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            {otherAttachments.map((att: any) => (
                              <FilePreviewCard
                                key={att.id}
                                className="w-full"
                                file={{
                                  url: att.viewUrl || `/api/storage/attachment/${att.id}`,
                                  fileName: att.fileName,
                                  mimeType: att.mimeType,
                                  fileSizeBytes: att.fileSizeBytes,
                                  category: att.category,
                                }}
                                onPreview={() =>
                                  setPreviewFile({
                                    url: att.viewUrl || `/api/storage/attachment/${att.id}`,
                                    fileName: att.fileName,
                                    mimeType: att.mimeType,
                                    fileSizeBytes: att.fileSizeBytes,
                                    category: att.category,
                                  })
                                }
                              />
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()}
              </CardContent>
            </Card>
          </div>

          {/* Column 3: Status History & Timeline */}
          <div className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Clock className="h-4 w-4" aria-hidden="true" />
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
                    <ShieldCheck className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                    Check-ins
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  {rma.receivingSessions.map((sess: any) => (
                    <div key={sess.id} className="space-y-2 rounded-lg border border-border bg-muted/20 p-4 text-sm">
                      <div className="flex items-center justify-end gap-3 font-medium">
                        <span className="text-xs font-normal tabular-nums text-muted-foreground">
                          {formatTimestamp(sess.createdAt, "MMM d, HH:mm")}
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

      <Dialog
        open={editOpen}
        onOpenChange={(open) => {
          if (!savingEdit) setEditOpen(open);
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl" aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle>Edit return details</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSaveRma} className="space-y-5">
            {editError && (
              <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
                {editError}
              </p>
            )}

            {/* Section 1: Order & Account Information */}
            <div className="space-y-3">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Order &amp; Account</h4>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1.5 text-sm font-medium">
                  eBay Order number
                  <Input
                    required
                    value={editForm.orderId}
                    onChange={(e) => setEditForm((f) => ({ ...f, orderId: e.target.value }))}
                  />
                </label>
                <label className="space-y-1.5 text-sm font-medium">
                  eBay Return ID
                  <Input
                    required
                    value={editForm.returnRequestId}
                    onChange={(e) => setEditForm((f) => ({ ...f, returnRequestId: e.target.value }))}
                  />
                </label>
                <div className="space-y-1.5 text-sm font-medium">
                  <span>eBay account</span>
                  <SearchableSelect
                    value={editForm.ebayAccountId}
                    onChange={(val) => setEditForm((f) => ({ ...f, ebayAccountId: val }))}
                    placeholder="Select eBay account"
                    searchPlaceholder="Search account..."
                    options={availableAccounts.map((a) => ({
                      value: a.id,
                      label: `${a.accountName} (${a.accountCode})`,
                    }))}
                  />
                </div>
                <label className="space-y-1.5 text-sm font-medium">
                  Buyer eBay username
                  <Input
                    required
                    value={editForm.buyerUsername}
                    onChange={(e) => setEditForm((f) => ({ ...f, buyerUsername: e.target.value }))}
                  />
                </label>
                <label className="space-y-1.5 text-sm font-medium">
                  Buyer name
                  <Input
                    value={editForm.buyerName}
                    onChange={(e) => setEditForm((f) => ({ ...f, buyerName: e.target.value }))}
                  />
                </label>
                <label className="space-y-1.5 text-sm font-medium">
                  Buyer email
                  <Input
                    type="email"
                    value={editForm.buyerEmail}
                    onChange={(e) => setEditForm((f) => ({ ...f, buyerEmail: e.target.value }))}
                  />
                </label>
              </div>
            </div>

            {/* Section 2: Delivery & Destination */}
            <div className="space-y-3 pt-2 border-t border-border/60">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Delivery</h4>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5 text-sm font-medium">
                  <span>Destination</span>
                  <SearchableSelect
                    value={editForm.intakePath}
                    onChange={(val) => setEditForm((f) => ({ ...f, intakePath: val as "WAREHOUSE" | "SUPPLIER" }))}
                    options={[
                      { value: "WAREHOUSE", label: "Warehouse" },
                      { value: "SUPPLIER", label: "Supplier" },
                    ]}
                  />
                </div>
                {editForm.intakePath === "SUPPLIER" && (
                  <label className="space-y-1.5 text-sm font-medium">
                    Supplier name
                    <Input
                      value={editForm.supplierName}
                      onChange={(e) => setEditForm((f) => ({ ...f, supplierName: e.target.value }))}
                    />
                  </label>
                )}
                <div className="space-y-1.5 text-sm font-medium">
                  <span>Delivery company</span>
                  <SearchableSelect
                    value={editForm.carrier}
                    onChange={(val) => setEditForm((f) => ({ ...f, carrier: val as EditableCarrier }))}
                    options={[
                      { value: "", label: "Not set" },
                      { value: "USPS", label: "USPS" },
                      { value: "UPS", label: "UPS" },
                      { value: "FEDEX", label: "FedEx" },
                      { value: "DHL", label: "DHL" },
                      { value: "OTHER", label: "Other" },
                    ]}
                  />
                </div>
                <label className="space-y-1.5 text-sm font-medium">
                  Tracking number
                  <Input
                    value={editForm.trackingNumber}
                    onChange={(e) => setEditForm((f) => ({ ...f, trackingNumber: e.target.value }))}
                  />
                </label>
                <div className="space-y-1.5 text-sm font-medium">
                  <span>Priority</span>
                  <SearchableSelect
                    value={editForm.priority}
                    onChange={(val) => setEditForm((f) => ({ ...f, priority: val as EditablePriority }))}
                    options={[
                      { value: "LOW", label: "Low" },
                      { value: "NORMAL", label: "Normal" },
                      { value: "HIGH", label: "High" },
                      { value: "URGENT", label: "Urgent" },
                    ]}
                  />
                </div>
                <label className="space-y-1.5 text-sm font-medium sm:col-span-2">
                  Return reason
                  <Input
                    value={editForm.reasonCategory}
                    onChange={(e) => setEditForm((f) => ({ ...f, reasonCategory: e.target.value }))}
                  />
                </label>
              </div>
            </div>

            {/* Section 3: Item Information */}
            <div className="space-y-3 pt-2 border-t border-border/60">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Product Information</h4>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1.5 text-sm font-medium sm:col-span-2">
                  Item title
                  <Input
                    value={editForm.itemTitle}
                    onChange={(e) => setEditForm((f) => ({ ...f, itemTitle: e.target.value }))}
                  />
                </label>
                <label className="space-y-1.5 text-sm font-medium">
                  SKU
                  <Input
                    disabled={(rma.lineItems?.[0]?.receivedQuantity ?? 0) > 0}
                    value={editForm.itemSku}
                    onChange={(e) => setEditForm((f) => ({ ...f, itemSku: e.target.value }))}
                  />
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1.5 text-sm font-medium">
                    Quantity
                    <Input
                      type="number"
                      min="1"
                      disabled={(rma.lineItems?.[0]?.receivedQuantity ?? 0) > 0}
                    value={editForm.itemQuantity}
                      onChange={(e) => setEditForm((f) => ({ ...f, itemQuantity: e.target.value }))}
                    />
                  </label>
                  <label className="space-y-1.5 text-sm font-medium">
                    Price ($)
                    <Input
                      type="number"
                      step="0.01"
                      min="0"
                      value={editForm.itemPrice}
                      onChange={(e) => setEditForm((f) => ({ ...f, itemPrice: e.target.value }))}
                    />
                  </label>
                </div>
              </div>
            </div>

            {/* Section 4: Notes */}
            <div className="space-y-3 pt-2 border-t border-border/60">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Notes</h4>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1.5 text-sm font-medium">
                  Customer comments
                  <Textarea
                    value={editForm.buyerComments}
                    onChange={(e) => setEditForm((f) => ({ ...f, buyerComments: e.target.value }))}
                    rows={3}
                  />
                </label>
                <label className="space-y-1.5 text-sm font-medium">
                  Internal notes
                  <Textarea
                    value={editForm.internalNotes}
                    onChange={(e) => setEditForm((f) => ({ ...f, internalNotes: e.target.value }))}
                    rows={3}
                  />
                </label>
              </div>
            </div>

            <DialogFooter className="gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setEditOpen(false)} disabled={savingEdit}>
                Cancel
              </Button>
              <Button type="submit" isPending={savingEdit} loadingText="Saving…">
                Save changes
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete Return Confirmation Dialog */}
      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete return</DialogTitle>
            <DialogDescription>
              Are you sure you want to permanently delete return Order #{rma.orderId || rma.rmaNumber}? All items, inspection notes, receiving records, and timeline history will be permanently removed. This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          {deleteError && (
            <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
              {deleteError}
            </p>
          )}
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => setDeleteOpen(false)} disabled={deleting}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={handleDeleteRma}
              isPending={deleting}
              loadingText="Deleting…"
            >
              Delete return
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={archiveOpen}
        onOpenChange={(open) => {
          if (!archiving) setArchiveOpen(open);
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Archive completed return?</DialogTitle>
            <DialogDescription>
              This hides the return from normal work lists. Any linked relisting stock moves to Removed through the inventory ledger, and the audit history stays available.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleArchiveRma} className="space-y-4">
            {archiveError && (
              <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
                {archiveError}
              </p>
            )}
            <label className="block space-y-1.5 text-sm font-medium">
              Type <span className="font-mono">{rma.orderId || rma.rmaNumber}</span> to confirm
              <Input
                aria-label="Type order number to confirm"
                value={archiveConfirmation}
                onChange={(event) => setArchiveConfirmation(event.target.value)}
                autoComplete="off"
              />
            </label>
            <label className="block space-y-1.5 text-sm font-medium">
              Cleanup reason
              <Textarea
                aria-label="Cleanup reason"
                value={archiveReason}
                onChange={(event) => setArchiveReason(event.target.value)}
                rows={3}
                maxLength={500}
              />
            </label>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setArchiveOpen(false)} disabled={archiving}>
                Cancel
              </Button>
              <Button
                type="submit"
                variant="destructive"
                isPending={archiving}
                loadingText="Archiving…"
                disabled={archiveConfirmation.trim() !== (rma.orderId || rma.rmaNumber) || archiveReason.trim().length < 5}
              >
                Archive return and remove reserved stock
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <RequestCheckinImagesDialog
        open={requestImagesOpen}
        onOpenChange={setRequestImagesOpen}
        rmaId={rma.id}
        orderLabel={rma.orderId ? `Order #${rma.orderId}` : rma.rmaNumber}
        onRequested={fetchRma}
      />

      <DocumentPreviewModal
        file={previewFile}
        isOpen={!!previewFile}
        onClose={() => setPreviewFile(null)}
      />
    </AppShell>
  );
}

function formatDisplayPriority(priority?: string | null) {
  switch (priority) {
    case "LOW": return "Low";
    case "HIGH": return "High";
    case "URGENT": return "Urgent";
    default: return "Normal";
  }
}
