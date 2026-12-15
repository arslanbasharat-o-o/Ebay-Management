"use client";

import { workflowFetch } from "@/lib/ui/use-workflow-alerts";

import * as React from "react";
import Image from "next/image";
import { useParams, useRouter } from "next/navigation";
import { AppShell } from "@/components/layout/AppShell";
import { getResourceLoadError, type ResourceLoadState } from "@/lib/ui/resource-state";
import { formatDisplayValue } from "@/lib/ui/display-labels";
import { PageBackLink } from "@/components/ui/page-back-link";
import { PageErrorState } from "@/components/ui/page-error-state";
import { DispositionDetailSkeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  ShieldAlert,
  CheckCircle2,
  Layers,
  AlertCircle,
  ArrowLeft,
  Send,
  Plus,
  Minus,
  Check,
  Eye,
  FileText,
  Camera,
} from "lucide-react";
import { toast } from "sonner";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { cn } from "@/lib/utils";
import { DocumentPreviewModal, type DocumentPreviewFile } from "@/components/ui/document-preview-modal";
import { FilePreviewCard } from "@/components/ui/file-preview-card";
import { RmaStatusBadge } from "@/components/rma/RmaStatusBadge";
import {
  CheckinImageRequestBanner,
  RequestCheckinImagesDialog,
} from "@/components/rma/RequestCheckinImagesDialog";
import { canRequestNewCheckinImages } from "@/lib/receiving/checkin-image-request";
import { useUserAuthorization, useUserPermission } from "@/components/layout/RoleContext";
import { SupplierFormDialog } from "@/components/vendors/SupplierFormDialog";
import { hasAnyPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";

type DispositionChannel =
  | "RESTOCK"
  | "RELIST"
  | "RETURN_TO_VENDOR"
  | "REPAIR"
  | "SCRAP"
  | "HOLD";
type ChannelQuantities = Record<DispositionChannel, number>;

interface SelectOption {
  id: string;
  name: string;
  code?: string;
}

const DISPOSITION_CHANNELS = [
  "RESTOCK",
  "RELIST",
  "RETURN_TO_VENDOR",
  "REPAIR",
  "SCRAP",
  "HOLD",
] as const satisfies readonly DispositionChannel[];

const SELECTABLE_CHANNELS: readonly DispositionChannel[] = [
  "RELIST",
  "RETURN_TO_VENDOR",
  "SCRAP",
];

const CHANNEL_LABELS: Record<DispositionChannel, string> = {
  RESTOCK: "Previously restocked",
  RELIST: "List on eBay",
  RETURN_TO_VENDOR: "Send back to supplier",
  REPAIR: "Repair",
  SCRAP: "Dispose",
  HOLD: "Set aside",
};

const emptyChannelQuantities = (): ChannelQuantities => ({
  RESTOCK: 0,
  RELIST: 0,
  RETURN_TO_VENDOR: 0,
  REPAIR: 0,
  SCRAP: 0,
  HOLD: 0,
});

export default function SplitDispositionReviewPage() {
  const params = useParams();
  const id = params?.id as string;
  const router = useRouter();
  const authorization = useUserAuthorization();
  const canManageSuppliers = useUserPermission(PERMISSIONS.VENDOR_MANAGE);
  const [supplierDialogOpen, setSupplierDialogOpen] = React.useState(false);
  const [supplierDraftName, setSupplierDraftName] = React.useState("");

  const [rma, setRma] = React.useState<any>(null);
  const [existingApproval, setExistingApproval] = React.useState<any>(null);
  const [isViewerInspector, setIsViewerInspector] = React.useState(false);
  const [isViewerRequester, setIsViewerRequester] = React.useState(false);
  const [canAdminSelfApprove, setCanAdminSelfApprove] = React.useState(false);
  const [canPropose, setCanPropose] = React.useState(false);
  const [canApprove, setCanApprove] = React.useState(false);
  const [loadState, setLoadState] = React.useState<ResourceLoadState>({ status: "loading" });
  const loading = loadState.status === "loading";
  const [submittingAction, setSubmittingAction] = React.useState<null | "propose" | "approve" | "reject">(null);
  const submitting = submittingAction !== null;
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const loadError = getResourceLoadError(loadState);
  const [successMessage, setSuccessMessage] = React.useState<string | null>(null);
  const [requestImagesOpen, setRequestImagesOpen] = React.useState(false);
  const requestId = React.useRef(0);
  const [loadRetry, setLoadRetry] = React.useState(0);

  const [lineAllocations, setLineAllocations] = React.useState<Record<string, ChannelQuantities>>({});
  const [serializedUnitChannels, setSerializedUnitChannels] = React.useState<
    Record<string, Record<string, DispositionChannel>>
  >({});
  const [ebayAccounts, setEbayAccounts] = React.useState<SelectOption[]>([]);
  const [vendors, setVendors] = React.useState<SelectOption[]>([]);
  const [previewPhoto, setPreviewPhoto] = React.useState<DocumentPreviewFile | null>(null);

  // Metadata
  const [relistAccountId, setRelistAccountId] = React.useState("");
  const [relistNewItemId, setRelistNewItemId] = React.useState("");
  const [relistPrice, setRelistPrice] = React.useState("");
  const [vendorId, setVendorId] = React.useState("");
  const [vendorRmaNumber, setVendorRmaNumber] = React.useState("");
  const [scrapReason, setScrapReason] = React.useState("");
  const [rejectionReason, setRejectionReason] = React.useState("");

  React.useEffect(() => {
    const currentRequestId = ++requestId.current;
    async function load() {
      try {
        setLoadState({ status: "loading" });
        setErrorMessage(null);
        setSuccessMessage(null);
        setExistingApproval(null);
        setIsViewerInspector(false);
        setIsViewerRequester(false);
        setCanPropose(false);
        setCanApprove(false);
        setLineAllocations({});
        setSerializedUnitChannels({});
        setEbayAccounts([]);
        setVendors([]);
        setRelistAccountId("");
        setRelistNewItemId("");
        setVendorId("");
        setVendorRmaNumber("");
        setScrapReason("");
        setRejectionReason("");
        const res = await workflowFetch(`/api/disposition/${id}`);
        if (currentRequestId !== requestId.current) return;
        if (res.ok) {
          const json = await res.json();
          const rmaData = json.data?.rma || json.data;
          const lineItems = Array.isArray(rmaData?.lineItems) ? rmaData.lineItems : [];
          const approvalItems = json.data?.approval?.items || [];
          setEbayAccounts(json.data?.ebayAccounts || []);
          setVendors(json.data?.vendors || []);
          const nextAllocations: Record<string, ChannelQuantities> = {};
          const nextSerializedUnitChannels: Record<string, Record<string, DispositionChannel>> = {};

          for (const line of lineItems) {
            nextAllocations[line.id] = emptyChannelQuantities();
            nextSerializedUnitChannels[line.id] = {};
          }

          if (approvalItems.length > 0) {
            for (const item of approvalItems) {
              const lineId = item.rmaLineItemId;
              const rawChannel = item.dispositionChannel === "VENDOR_RETURN"
                ? "RETURN_TO_VENDOR"
                : item.dispositionChannel;
              if (!lineId || !DISPOSITION_CHANNELS.includes(rawChannel)) continue;
              const channel = rawChannel as DispositionChannel;
              if (item.serializedUnitId) {
                nextSerializedUnitChannels[lineId] ||= {};
                nextSerializedUnitChannels[lineId][item.serializedUnitId] = channel;
              } else {
                nextAllocations[lineId] ||= emptyChannelQuantities();
                nextAllocations[lineId][channel] += Number(item.quantity) || 0;
              }

              if (channel === "RELIST") {
                if (item.relistEbayAccountId) setRelistAccountId(item.relistEbayAccountId);
                if (item.relistNewItemId) setRelistNewItemId(item.relistNewItemId);
                if (item.relistPriceCents != null) setRelistPrice((item.relistPriceCents / 100).toFixed(2));
              } else if (channel === "RETURN_TO_VENDOR") {
                if (item.vendorId) setVendorId(item.vendorId);
                if (item.vendorRmaNumber) setVendorRmaNumber(item.vendorRmaNumber);
              } else if (channel === "SCRAP" && item.scrapReason) {
                setScrapReason(item.scrapReason);
              }
            }
          }

          setRma(rmaData);
          setLoadState({ status: "ready" });
          setExistingApproval(json.data?.approval || null);
          setIsViewerInspector(Boolean(json.data?.isViewerInspector));
          setIsViewerRequester(Boolean(json.data?.isViewerRequester));
          setCanAdminSelfApprove(Boolean(json.data?.canAdminSelfApprove));
          setCanPropose(Boolean(json.data?.canPropose));
          setCanApprove(Boolean(json.data?.canApprove));
          setLineAllocations(nextAllocations);
          setSerializedUnitChannels(nextSerializedUnitChannels);
        } else {
          // Fallback to RMA endpoint
          const fallbackRes = await workflowFetch(`/api/rma/${id}`);
          if (currentRequestId !== requestId.current) return;
          if (fallbackRes.ok) {
            const fallbackJson = await fallbackRes.json();
            setRma(fallbackJson.data);
            setLoadState({ status: "ready" });
            const fallbackLines = Array.isArray(fallbackJson.data?.lineItems)
              ? fallbackJson.data.lineItems
              : [];
            const fallbackAllocations: Record<string, ChannelQuantities> = {};
            const fallbackSerializedChannels: Record<string, Record<string, DispositionChannel>> = {};
            for (const line of fallbackLines) {
              const quantities = emptyChannelQuantities();
              fallbackAllocations[line.id] = quantities;
              fallbackSerializedChannels[line.id] = {};
              if (line.isSerialized) {
                fallbackSerializedChannels[line.id] = {};
              }
            }
            setLineAllocations(fallbackAllocations);
            setSerializedUnitChannels(fallbackSerializedChannels);
          } else {
            setLoadState({
              status: "unavailable",
              message: "Couldn't load this return. Reload the page or return to Processing.",
            });
          }
        }
      } catch (e) {
        if (currentRequestId !== requestId.current) return;
        console.error("Load error:", e);
        setLoadState({
          status: "unavailable",
          message: "Couldn't load this return. Reload the page or return to Processing.",
        });
      }
    }
    if (id) load();
    return () => {
      requestId.current += 1;
    };
  }, [id, loadRetry]);

  const lineItems = Array.isArray(rma?.lineItems) ? rma.lineItems : [];
  const receivedQty = lineItems.reduce(
    (total: number, line: any) => total + (Number(line.receivedQuantity) || 0),
    0
  );

  const getLineQuantities = (line: any): ChannelQuantities => {
    if (!line.isSerialized) {
      return { ...emptyChannelQuantities(), ...(lineAllocations[line.id] || {}) };
    }

    const totals = emptyChannelQuantities();
    for (const channel of Object.values(serializedUnitChannels[line.id] || {})) {
      totals[channel] += 1;
    }
    return totals;
  };

  const getLineTotal = (line: any) =>
    Object.values(getLineQuantities(line)).reduce((total, quantity) => total + quantity, 0);

  const totalAllocated = lineItems.reduce((total: number, line: any) => total + getLineTotal(line), 0);
  const isAllocationComplete = totalAllocated === receivedQty && receivedQty > 0;
  const isOverAllocated = lineItems.some(
    (line: any) => getLineTotal(line) > (Number(line.receivedQuantity) || 0)
  );
  const hasChannel = (channel: DispositionChannel) =>
    lineItems.some((line: any) => getLineQuantities(line)[channel] > 0);

  const getChannelItemCount = (channel: DispositionChannel) =>
    lineItems.reduce((acc: number, line: any) => acc + (getLineQuantities(line)[channel] || 0), 0);

  const getLineChannelsToDisplay = (line: any): DispositionChannel[] => {
    const quantities = getLineQuantities(line);
    return DISPOSITION_CHANNELS.filter(
      (ch) => SELECTABLE_CHANNELS.includes(ch) || (isProposalLocked && quantities[ch] > 0)
    );
  };

  const updateLineQuantity = (lineId: string, channel: DispositionChannel, rawValue: string) => {
    const parsedValue = Number.parseInt(rawValue, 10);
    const quantity = Number.isFinite(parsedValue) ? Math.max(0, parsedValue) : 0;
    setLineAllocations((current) => ({
      ...current,
      [lineId]: { ...emptyChannelQuantities(), ...(current[lineId] || {}), [channel]: quantity },
    }));
  };

  const updateSerializedChannel = (
    lineId: string,
    unitId: string,
    channel: string
  ) => {
    setSerializedUnitChannels((current) => {
      const lineChannels = { ...(current[lineId] || {}) };
      if (DISPOSITION_CHANNELS.includes(channel as DispositionChannel)) {
        lineChannels[unitId] = channel as DispositionChannel;
      } else {
        delete lineChannels[unitId];
      }
      return { ...current, [lineId]: lineChannels };
    });
  };
  const isAwaitingNewCheckinImages = rma?.status === "REQUIRE_NEW_CHECKIN_IMAGES";
  const canRequestImages = Boolean(
    authorization &&
      hasAnyPermission(authorization, [
        PERMISSIONS.DISPOSITION_PROPOSE,
        PERMISSIONS.DISPOSITION_APPROVE,
        PERMISSIONS.RMA_TRANSITION,
      ]) &&
      canRequestNewCheckinImages(rma)
  );
  const canUploadCheckinImages = Boolean(
    authorization && hasAnyPermission(authorization, [PERMISSIONS.RECEIVING_CONFIRM])
  );
  const isProposalLocked =
    existingApproval?.status === "PENDING" ||
    existingApproval?.status === "APPROVED" ||
    isAwaitingNewCheckinImages;
  const canEditProposal = canPropose && !isProposalLocked;
  const hasSupplierReturn = Array.isArray(existingApproval?.items) && existingApproval.items.some(
    (item: any) => item.dispositionChannel === "RETURN_TO_VENDOR" || item.dispositionChannel === "VENDOR_RETURN"
  );
  const pageTitle = existingApproval?.status === "PENDING" && canApprove
    ? "Review processing decision"
    : existingApproval?.status === "APPROVED"
      ? "Processing decision approved"
      : existingApproval?.status === "REJECTED" && canPropose
        ? "Update processing decision"
        : canPropose
          ? "Choose processing decision"
          : "Return details";

  const handleSubmitProposal = async () => {
    if (isAwaitingNewCheckinImages || isOverAllocated || totalAllocated === 0 || lineItems.length === 0) return;
    if (totalAllocated !== receivedQty) {
      setErrorMessage("Choose a processing outcome for every checked-in item.");
      return;
    }
    if (hasChannel("RELIST") && (!relistAccountId || !relistNewItemId.trim())) {
      setErrorMessage("Choose an eBay account and enter the new eBay item number.");
      return;
    }
    if (hasChannel("RETURN_TO_VENDOR") && !vendorId) {
      setErrorMessage("Choose the supplier for these items.");
      return;
    }
    if (hasChannel("SCRAP") && !scrapReason.trim()) {
      setErrorMessage("Enter a reason for disposal.");
      return;
    }
    try {
      setSubmittingAction("propose");
      setErrorMessage(null);
      setSuccessMessage(null);

      const items: any[] = [];
      for (const line of lineItems) {
        const quantities = getLineQuantities(line);
        const inspection = line.inspectionSessions?.[0];

        for (const channel of DISPOSITION_CHANNELS) {
          const quantity = quantities[channel];
          if (quantity <= 0) continue;

          const item: Record<string, unknown> = {
            rmaLineItemId: line.id,
            dispositionChannel: channel,
            quantity,
            conditionGrade: inspection?.appearanceGrade,
          };
          if (line.isSerialized) {
            item.serializedUnitIds = Object.entries(serializedUnitChannels[line.id] || {})
              .filter(([, assignedChannel]) => assignedChannel === channel)
              .map(([unitId]) => unitId);
          }
          if (channel === "RELIST") {
            item.relistEbayAccountId = relistAccountId;
            item.relistNewItemId = relistNewItemId.trim();
            if (relistPrice.trim()) {
              const num = parseFloat(relistPrice.trim());
              if (!isNaN(num) && num >= 0) {
                item.relistPriceCents = Math.round(num * 100);
              }
            }
          } else if (channel === "RETURN_TO_VENDOR") {
            item.vendorId = vendorId;
            item.vendorRmaNumber = vendorRmaNumber.trim() || undefined;
          } else if (channel === "SCRAP") {
            item.scrapReason = scrapReason.trim();
          }

          items.push(item);
        }
      }

      if (items.length === 0) {
        throw new Error("Choose at least one processing option before finalizing the decision.");
      }

      const propRes = await workflowFetch("/api/disposition", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rmaId: rma.id, items }),
      });

      if (!propRes.ok) {
        const err = await propRes.json();
        throw new Error(err.error || "Couldn't finalize these choices. Try again.");
      }

      await propRes.json();
      toast.success("Final decision approved. Return completed.");
      router.push(`/rma/${rma.id}`);
    } catch (e: any) {
      console.error("Final decision error:", e);
      const errText = e.message || "Couldn't finalize these choices. Try again.";
      setErrorMessage(errText);
      toast.error(errText);
    } finally {
      setSubmittingAction(null);
    }
  };

  const handleApprove = async () => {
    if (
      !existingApproval?.id ||
      !canApprove ||
      isAwaitingNewCheckinImages ||
      isOverAllocated ||
      ((isViewerInspector || isViewerRequester) && !canAdminSelfApprove)
    ) return;
    try {
      setSubmittingAction("approve");
      setErrorMessage(null);
      setSuccessMessage(null);

      const apprRes = await workflowFetch(`/api/disposition/${existingApproval.id}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "APPROVE" }),
      });

      if (!apprRes.ok) {
        const err = await apprRes.json();
        throw new Error(err.error || "Couldn't approve these choices. Try again.");
      }

      toast.success("Processing decision approved.");
      router.push("/disposition");
    } catch (e: any) {
      console.error("Approval error:", e);
      const errText = e.message || "Couldn't approve these choices. Try again.";
      setErrorMessage(errText);
      toast.error(errText);
    } finally {
      setSubmittingAction(null);
    }
  };

  const handleReject = async () => {
    if (!existingApproval?.id || !canApprove || isAwaitingNewCheckinImages || isViewerInspector || isViewerRequester) return;
    if (!rejectionReason.trim()) {
      const errText = "Add a reason before rejecting these choices.";
      setErrorMessage(errText);
      toast.error(errText);
      return;
    }
    try {
      setSubmittingAction("reject");
      setErrorMessage(null);
      setSuccessMessage(null);

      const res = await workflowFetch(`/api/disposition/${existingApproval.id}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "REJECT",
          rejectionReason: rejectionReason.trim(),
        }),
      });

      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || "Couldn't reject these choices. Try again.");
      }

      toast.success("Choices rejected.");
      router.push("/disposition");
    } catch (e: any) {
      console.error("Reject error:", e);
      const errText = e.message || "Couldn't reject these choices. Try again.";
      setErrorMessage(errText);
      toast.error(errText);
    } finally {
      setSubmittingAction(null);
    }
  };

  if (loading) {
    return (
      <AppShell>
        <DispositionDetailSkeleton />
      </AppShell>
    );
  }

  if (!rma) {
    return (
      <AppShell>
        <PageErrorState
          className="my-6"
          title="Return unavailable"
          description={loadError || "Couldn't load this return. Try again or return to Processing."}
          actions={
            <>
              <Button onClick={() => setLoadRetry((attempt) => attempt + 1)}>Try again</Button>
              <PageBackLink href="/disposition" label="Back to processing" className="mt-0 w-full justify-center sm:w-auto" />
            </>
          }
        />
      </AppShell>
    );
  }

  return (
    <AppShell>
      <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6 pb-12">
        <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="flex min-w-0 flex-col items-start gap-3">
            <PageBackLink href="/disposition" label="Back to processing" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="type-page-title">{pageTitle}</h1>
                <RmaStatusBadge status={rma.status} />
              </div>
              <div className="mt-2 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
                <span className="font-semibold text-foreground">{rma.orderId ? `Order #${rma.orderId}` : "Return"}</span>
                <span aria-hidden="true" className="text-border">·</span>
                <span className="break-words">{rma.ebayAccount?.accountName || "eBay account"}</span>
                <span aria-hidden="true" className="text-border">·</span>
                <span>{receivedQty} {receivedQty === 1 ? "item" : "items"} received</span>
              </div>
            </div>
          </div>
          {canRequestImages && (
            <Button
              type="button"
              variant="outline"
              className="gap-2 self-start sm:self-end"
              onClick={() => setRequestImagesOpen(true)}
            >
              <Camera className="h-4 w-4" aria-hidden="true" />
              Request new images
            </Button>
          )}
        </div>

        {isAwaitingNewCheckinImages && (
          <CheckinImageRequestBanner
            rmaId={rma.id}
            statusHistory={rma.statusHistory}
            canUploadPhotos={canUploadCheckinImages}
          />
        )}

        {successMessage && (
          <div className="flex items-center gap-2 rounded-md border border-success/30 bg-success/10 px-4 py-3 text-sm text-success">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{successMessage}</span>
          </div>
        )}

        {existingApproval?.status === "APPROVED" && (
          <div className="flex items-start gap-3 rounded-md border border-success/30 bg-success/10 p-4 text-success">
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
            <div>
              <p className="text-sm font-medium">Processing decision approved</p>
              <p className="mt-1 text-sm text-success">
                {hasSupplierReturn ? "Supplier shipment draft created. Add the supplier-provided label before warehouse processing." : "Inventory updated."}
                {existingApproval.approvedByUser?.name ? ` Approved by ${existingApproval.approvedByUser.name}.` : ""}
              </p>
            </div>
          </div>
        )}

        {existingApproval?.status === "PENDING" && !isAwaitingNewCheckinImages && (
          <div className="flex items-start gap-3 rounded-md border border-warning/30 bg-warning/10 p-4 text-warning">
            <Layers className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
            <div>
              <p className="text-sm font-medium">{canApprove ? "Awaiting your review" : "Waiting for eBay review"}</p>
              <p className="mt-1 text-sm text-warning">
                {canApprove
                  ? "Approve these choices to update inventory or create the supplier shipment draft."
                  : "Inventory changes and supplier shipment drafts wait for an eBay decision."}
              </p>
            </div>
          </div>
        )}

        {!canPropose && !existingApproval && !isAwaitingNewCheckinImages && (
          <div role="status" className="flex items-start gap-3 rounded-md border border-border bg-card/70 p-4 text-sm text-foreground">
            <Layers className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <div>
              <p className="font-medium">Waiting for an eBay decision</p>
              <p className="mt-1 text-muted-foreground">An eBay account manager will choose the processing decision.</p>
            </div>
          </div>
        )}

        {existingApproval?.status === "REJECTED" && (
          <div className="flex items-start gap-3 rounded-md border border-warning/30 bg-warning/10 p-4 text-warning">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div>
              <p className="text-sm font-medium">Proposal returned</p>
              <p className="mt-1 text-sm">{canPropose ? existingApproval.rejectionReason || "Update the choices and finalize the decision again." : "eBay staff can update the choices and finalize the decision again."}</p>
            </div>
          </div>
        )}

        {/* SoD Red Banner Warning */}
        {isViewerInspector && !canAdminSelfApprove && (
          <div className="flex items-start gap-3 rounded-md border border-destructive/30 bg-destructive/10 p-4 text-destructive">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
            <div>
              <div className="font-semibold text-sm">Another decision maker required</div>
              <div className="mt-1 text-sm">
                You checked this return, so you can&apos;t finalize its processing decision. Another eBay staff member must decide.
              </div>
            </div>
          </div>
        )}

        {isViewerRequester && !isViewerInspector && !canAdminSelfApprove && (
          <div className="flex items-start gap-3 rounded-md border border-destructive/30 bg-destructive/10 p-4 text-destructive">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
            <div>
              <div className="font-semibold text-sm">Another approver is needed</div>
              <div className="mt-1 text-sm">
                You suggested this processing decision, so another eBay staff member must decide.
              </div>
            </div>
          </div>
        )}

        {canAdminSelfApprove && (isViewerInspector || isViewerRequester) && existingApproval?.status === "PENDING" && (
          <div className="flex items-start gap-3 rounded-md border border-primary/25 bg-primary/5 p-4 text-foreground">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
            <div>
              <div className="text-sm font-semibold">Admin approval is available</div>
              <div className="mt-1 text-sm text-muted-foreground">
                You may approve this proposal yourself. The Admin override is recorded in the activity history.
              </div>
            </div>
          </div>
        )}

        {/* Return Labels & Check-In Verification Card */}
        {rma.attachments && rma.attachments.length > 0 && (
          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0 pb-3">
              <CardTitle className="flex items-center gap-2 text-base font-semibold">
                <FileText className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                <span>Return labels and check-in verification</span>
              </CardTitle>
              <div className="flex items-center gap-2">
                {canRequestImages && (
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
                <Badge variant="secondary" className="font-mono text-xs">
                  {rma.attachments.length} {rma.attachments.length === 1 ? "file" : "files"}
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-6">
              {(() => {
                const labelAttachments = rma.attachments.filter(
                  (att: any) => att.category === "RETURN_LABEL" || att.category === "CARRIER_LABEL"
                );
                const checkInPhotos = rma.attachments.filter(
                  (att: any) => att.category === "RECEIVING_PHOTO" || att.category === "DEFECT_PHOTO"
                );
                const hasBoth = labelAttachments.length > 0 && checkInPhotos.length > 0;

                return (
                  <div className="space-y-6">
                    {hasBoth ? (
                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
                        {/* Shipping & Return Labels */}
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
                                  setPreviewPhoto({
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

                        {/* Package Check-in Photos */}
                        <div className="space-y-3">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                              Package check-in photos
                            </span>
                            <Badge variant="secondary" className="text-xs font-mono">
                              {checkInPhotos.length}
                            </Badge>
                          </div>
                          <div className="grid grid-cols-2 gap-3.5">
                            {checkInPhotos.map((att: any) => (
                              <div
                                key={att.id}
                                onClick={() =>
                                  setPreviewPhoto({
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
                                    setPreviewPhoto({
                                      url: att.viewUrl || `/api/storage/attachment/${att.id}`,
                                      fileName: att.fileName,
                                      mimeType: att.mimeType,
                                      fileSizeBytes: att.fileSizeBytes,
                                      category: att.category,
                                    });
                                  }
                                }}
                                aria-label={`View photo ${att.fileName}`}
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
                                    setPreviewPhoto({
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

                        {checkInPhotos.length > 0 && (
                          <div className="space-y-3">
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                                Package check-in photos
                              </span>
                              <Badge variant="secondary" className="text-xs font-mono">
                                {checkInPhotos.length}
                              </Badge>
                            </div>
                            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3.5">
                              {checkInPhotos.map((att: any) => (
                                <div
                                  key={att.id}
                                  onClick={() =>
                                    setPreviewPhoto({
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
                                      setPreviewPhoto({
                                        url: att.viewUrl || `/api/storage/attachment/${att.id}`,
                                        fileName: att.fileName,
                                        mimeType: att.mimeType,
                                        fileSizeBytes: att.fileSizeBytes,
                                        category: att.category,
                                      });
                                    }
                                  }}
                                  aria-label={`View photo ${att.fileName}`}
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
                  </div>
                );
              })()}
            </CardContent>
          </Card>
        )}

        <Card className={canEditProposal && isOverAllocated ? "border-destructive/40" : ""}>
          <CardHeader className="pb-3">
            <CardTitle className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
              <span>{canPropose || existingApproval ? "Processing decision" : "Checked-in items"}</span>
              <span className={cn(
                "shrink-0 font-mono text-xs tabular-nums px-2.5 py-1 rounded-md",
                isOverAllocated
                  ? "bg-destructive/10 text-destructive font-semibold"
                  : totalAllocated === receivedQty && receivedQty > 0
                  ? "bg-success/10 text-success font-semibold"
                  : "bg-muted text-muted-foreground"
              )}>
                {canPropose || existingApproval
                  ? `${totalAllocated} of ${receivedQty} assigned`
                  : `${receivedQty} ${receivedQty === 1 ? "item" : "items"} received`}
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {lineItems.length === 0 && (
              <p className="rounded-md border border-warning/30 bg-warning/10 p-3 text-sm text-warning">
                This return has no items to assign.
              </p>
            )}
            {lineItems.map((line: any, index: number) => {
              const quantities = getLineQuantities(line);
              const allocated = getLineTotal(line);
              const received = Number(line.receivedQuantity) || 0;
              const overAllocated = allocated > received;
              const inspection = line.inspectionSessions?.[0];
              const inspectionPhotos = inspection?.photos || [];
              const availableUnits = (line.serializedUnits || []).filter(
                (unit: any) => unit.currentState === "QUARANTINE" || serializedUnitChannels[line.id]?.[unit.id]
              );
              const channelsToDisplay = getLineChannelsToDisplay(line);

              return (
                <section key={line.id} className="space-y-3.5 rounded-xl border border-border/80 p-4 bg-card/40">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-mono text-xs tabular-nums text-muted-foreground">
                        {line.sku ? `Item ID ${line.sku}` : `Item ${index + 1}`}
                      </p>
                      <h2 className="mt-1 break-words text-sm font-medium leading-5 text-foreground sm:text-base">
                        {line.title || "Returned item"}
                      </h2>
                      <p className="mt-1 text-xs text-muted-foreground">
                        Received {received} of {Number(line.expectedQuantity) || 0}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {overAllocated ? (
                        <span className="inline-flex items-center gap-1 rounded-md bg-destructive/10 px-2 py-1 text-xs font-semibold text-destructive">
                          <AlertCircle className="h-3.5 w-3.5" />
                          {allocated} / {received} assigned ({allocated - received} too many)
                        </span>
                      ) : allocated === received && received > 0 ? (
                        <span className="inline-flex items-center gap-1 rounded-md bg-success/10 px-2 py-1 text-xs font-semibold text-success">
                          <Check className="h-3.5 w-3.5" />
                          All {received} assigned
                        </span>
                      ) : (
                        <span className="font-mono text-xs tabular-nums text-muted-foreground">
                          {allocated} / {received} assigned
                        </span>
                      )}
                    </div>
                  </div>

                  {inspection && (
                    <div className="rounded-lg border border-border/70 bg-muted/30 p-3 sm:p-4">
                      <div className="grid gap-3 text-sm sm:grid-cols-3">
                        <div>
                          <p className="text-xs text-muted-foreground">Condition</p>
                          <p className="mt-0.5 font-medium">{inspection.appearanceGrade ? formatDisplayValue(inspection.appearanceGrade) : "Not recorded"}</p>
                        </div>
                        <div>
                          <p className="text-xs text-muted-foreground">Function</p>
                          <p className="mt-0.5 font-medium">{inspection.functionalStatus ? formatDisplayValue(inspection.functionalStatus) : "Not recorded"}</p>
                        </div>
                        <div>
                          <p className="text-xs text-muted-foreground">Checked by</p>
                          <p className="mt-0.5 break-words font-medium">{inspection.inspector?.name || inspection.inspector?.email || "Team member"}</p>
                        </div>
                      </div>
                      {inspection.inspectorNotes && <p className="mt-3 border-t border-border/60 pt-3 text-sm text-muted-foreground">{inspection.inspectorNotes}</p>}
                      <div className="mt-3 border-t border-border/60 pt-3">
                        <p className="mb-2 text-xs font-medium text-muted-foreground">Item check photos</p>
                        {inspectionPhotos.length > 0 ? (
                          <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 gap-3">
                            {inspectionPhotos.map((photo: any) => (
                              <button
                                key={photo.id}
                                type="button"
                                aria-label={`Preview ${photo.fileName}`}
                                onClick={() => setPreviewPhoto({
                                  url: photo.viewUrl || `/api/storage/attachment/${photo.id}`,
                                  fileName: photo.fileName,
                                  mimeType: photo.mimeType,
                                  fileSizeBytes: photo.fileSizeBytes,
                                  category: photo.category,
                                })}
                                className="group relative aspect-square overflow-hidden rounded-xl border border-border/80 bg-background shadow-sm transition-all hover:scale-[1.03] hover:border-primary/60 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring text-left"
                              >
                                <Image
                                  fill
                                  unoptimized
                                  sizes="160px"
                                  src={photo.viewUrl || `/api/storage/attachment/${photo.id}`}
                                  alt={photo.fileName}
                                  className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                                  loading="lazy"
                                />
                                <div className="absolute inset-x-0 bottom-0 flex flex-col justify-end bg-gradient-to-t from-black/85 via-black/40 to-transparent p-2 text-white">
                                  <span className="truncate text-xs font-medium text-white">{photo.fileName}</span>
                                  <span className="text-[10px] text-zinc-300">
                                    {(photo.fileSizeBytes / 1024).toFixed(0)} KB • Click to enlarge
                                  </span>
                                </div>
                              </button>
                            ))}
                          </div>
                        ) : (
                          <p className="text-sm text-muted-foreground">No item check photos uploaded.</p>
                        )}
                      </div>
                    </div>
                  )}

                  {!canPropose && !existingApproval ? (
                    <p className="rounded-md bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
                      Processing choices will appear here after eBay staff submit them.
                    </p>
                  ) : line.isSerialized ? (
                    <div className="space-y-2">
                      <p className="text-xs font-medium text-muted-foreground">Choose processing for each received item</p>
                      {availableUnits.length > 0 ? availableUnits.map((unit: any) => (
                        <div key={unit.id} className="grid items-center gap-2 sm:grid-cols-[minmax(0,1fr)_220px]">
                          <span className="truncate font-mono text-xs">{unit.serialNumber || "No serial number"}</span>
                          <SearchableSelect
                            aria-label={`Processing option for ${unit.serialNumber || "this item"}`}
                            value={serializedUnitChannels[line.id]?.[unit.id] || ""}
                            onChange={(val) => updateSerializedChannel(line.id, unit.id, val)}
                            disabled={!canEditProposal || submitting}
                            placeholder="Choose processing option"
                            searchPlaceholder="Search processing options..."
                            triggerClassName="h-9 text-xs"
                            options={SELECTABLE_CHANNELS.map((channel) => ({
                              value: channel,
                              label: CHANNEL_LABELS[channel],
                            }))}
                          />
                        </div>
                      )) : (
                        <p role="alert" className="rounded-md bg-warning/10 p-3 text-sm text-warning">
                          Add serial numbers during check-in before choosing a processing option.
                        </p>
                      )}
                    </div>
                  ) : received === 1 ? (
                    <div className="space-y-2">
                      <p className="text-xs font-medium text-muted-foreground">
                        Processing option
                      </p>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                        {channelsToDisplay.map((channel) => {
                          const isSelected = quantities[channel] === 1 && allocated === 1;
                          return (
                            <button
                              type="button"
                              key={channel}
                              disabled={!canEditProposal || submitting}
                              onClick={() => {
                                const next = emptyChannelQuantities();
                                next[channel] = 1;
                                setLineAllocations((prev) => ({ ...prev, [line.id]: next }));
                              }}
                              className={cn(
                                "flex min-h-11 items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors",
                                isSelected
                                  ? "border-primary bg-primary/10 shadow-sm"
                                  : "border-border hover:border-input hover:bg-muted/30 text-muted-foreground"
                              )}
                            >
                              <div className="flex w-full items-center justify-between">
                                <span className={cn("text-xs font-semibold", isSelected ? "text-primary" : "text-foreground")}>
                                  {CHANNEL_LABELS[channel]}
                                </span>
                                <span className="flex items-center gap-2 text-xs text-muted-foreground">
                                  {isSelected ? "Selected" : "Select"}
                                  <span className={cn("h-2 w-2 rounded-full", isSelected ? "bg-primary" : "bg-muted-foreground/30")} />
                                </span>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ) : (
                    <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                      {channelsToDisplay.map((channel) => {
                        const qty = quantities[channel] || 0;
                        const isSelected = qty > 0;
                        return (
                          <div
                            key={channel}
                            className={cn(
                              "space-y-2 rounded-lg border p-3 transition-colors",
                              isSelected ? "border-primary/40 bg-accent/20" : "border-border"
                            )}
                          >
                            <div className="flex items-center justify-between text-xs font-medium">
                              <span className="text-foreground">{CHANNEL_LABELS[channel]}</span>
                              <span className="font-mono text-muted-foreground tabular-nums">{qty} assigned</span>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <Button
                                type="button"
                                variant="outline"
                                size="icon"
                                disabled={!canEditProposal || submitting || qty <= 0}
                                onClick={() => updateLineQuantity(line.id, channel, String(qty - 1))}
                                className="h-8 w-8 shrink-0"
                                aria-label={`Decrease ${CHANNEL_LABELS[channel]}`}
                              >
                                <Minus className="h-3.5 w-3.5" />
                              </Button>
                              <Input
                                type="number"
                                min={0}
                                max={received}
                                step={1}
                                value={qty}
                                disabled={!canEditProposal || submitting || received <= 0}
                                onChange={(event) => updateLineQuantity(line.id, channel, event.target.value)}
                                className="h-8 text-center font-mono text-xs tabular-nums"
                                aria-label={`Number of items to ${CHANNEL_LABELS[channel].toLowerCase()} for ${line.sku || `item ${index + 1}`}`}
                              />
                              <Button
                                type="button"
                                variant="outline"
                                size="icon"
                                disabled={!canEditProposal || submitting || allocated >= received}
                                onClick={() => updateLineQuantity(line.id, channel, String(qty + 1))}
                                className="h-8 w-8 shrink-0"
                                aria-label={`Increase ${CHANNEL_LABELS[channel]}`}
                              >
                                <Plus className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <div className="space-y-1.5 pt-1">
                    <div className="h-2 overflow-hidden rounded-full bg-muted">
                      <div
                        className={cn(
                          "h-full transition-all duration-200",
                          overAllocated ? "bg-destructive" : allocated === received ? "bg-success" : "bg-primary"
                        )}
                        style={{ width: `${received > 0 ? Math.min(100, (allocated / received) * 100) : 0}%` }}
                      />
                    </div>
                    {overAllocated && (
                      <div className="flex items-center justify-between text-xs text-destructive">
                        <span>Allocated {allocated} items, but only {received} was checked in.</span>
                      </div>
                    )}
                  </div>
                </section>
              );
            })}
          </CardContent>
        </Card>

        {DISPOSITION_CHANNELS.some(hasChannel) && (
          <Card>
            <CardHeader className="pb-3">
              <CardTitle>Next-step details</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {DISPOSITION_CHANNELS.filter(hasChannel).map((channel) => {
                const itemCount = getChannelItemCount(channel);
                return (
                  <div key={channel} className="rounded-xl border border-border/70 p-4 space-y-3 bg-card/60">
                    <div className="flex items-center justify-between border-b border-border/50 pb-2.5">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-sm text-foreground">{CHANNEL_LABELS[channel]}</span>
                        <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
                          {itemCount} {itemCount === 1 ? "item" : "items"}
                        </span>
                      </div>
                    </div>

                    {channel === "RELIST" && (
                      <div className="grid gap-3 pt-1 sm:grid-cols-3">
                        <div className="space-y-1.5">
                          <label className="block text-xs font-medium text-foreground">
                            eBay account <span className="text-destructive">*</span>
                          </label>
                          <SearchableSelect
                            value={relistAccountId}
                            onChange={setRelistAccountId}
                            disabled={!canEditProposal || submitting}
                            placeholder="Choose an eBay account"
                            searchPlaceholder="Search eBay accounts..."
                            options={ebayAccounts.map((account) => ({
                              value: account.id,
                              label: account.code ? `${account.name} (${account.code})` : account.name,
                            }))}
                            triggerClassName="h-9 text-xs"
                          />
                        </div>
                        <div className="space-y-1.5">
                          <label className="block text-xs font-medium text-foreground">
                            New eBay item number <span className="text-destructive">*</span>
                          </label>
                          <Input
                            value={relistNewItemId}
                            disabled={!canEditProposal || submitting}
                            onChange={(event) => setRelistNewItemId(event.target.value)}
                            placeholder="Item listing number"
                            className="h-9 text-xs"
                          />
                        </div>
                        <div className="space-y-1.5">
                          <label className="block text-xs font-medium text-foreground">
                            Listing price ($)
                          </label>
                          <Input
                            type="number"
                            step="0.01"
                            min="0"
                            value={relistPrice}
                            disabled={!canEditProposal || submitting}
                            onChange={(event) => setRelistPrice(event.target.value)}
                            placeholder="0.00"
                            className="h-9 text-xs"
                          />
                        </div>
                      </div>
                    )}

                    {channel === "RETURN_TO_VENDOR" && (
                      <div className="grid gap-3 pt-1 sm:grid-cols-2">
                        <div className="space-y-1.5">
                          <label className="block text-xs font-medium text-foreground">
                            Supplier <span className="text-destructive">*</span>
                          </label>
                          <SearchableSelect
                            value={vendorId}
                            onChange={setVendorId}
                            disabled={!canEditProposal || submitting}
                            placeholder="Choose a supplier"
                            searchPlaceholder="Search suppliers..."
                            emptyText="No suppliers added yet."
                            footerAction={
                              canManageSuppliers && canEditProposal && !submitting
                                ? {
                                    label: "Add new supplier",
                                    icon: <Plus className="size-3.5" aria-hidden="true" />,
                                    onClick: (query) => {
                                      setSupplierDraftName(query);
                                      setSupplierDialogOpen(true);
                                    },
                                  }
                                : undefined
                            }
                            options={vendors.map((vendor) => ({
                              value: vendor.id,
                              label: vendor.code ? `${vendor.name} (${vendor.code})` : vendor.name,
                            }))}
                            triggerClassName="h-9 text-xs"
                          />
                          {vendors.length === 0 && (
                            <div className="flex flex-wrap items-center gap-2 pt-0.5">
                              <span role="alert" className="text-xs text-destructive">
                                No active suppliers are configured.
                              </span>
                              {canManageSuppliers && canEditProposal && !submitting && (
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  className="h-7 gap-1 px-2 text-xs"
                                  onClick={() => {
                                    setSupplierDraftName("");
                                    setSupplierDialogOpen(true);
                                  }}
                                >
                                  <Plus className="size-3" aria-hidden="true" />
                                  Add new supplier
                                </Button>
                              )}
                            </div>
                          )}
                        </div>
                        <div className="space-y-1.5">
                          <label className="block text-xs font-medium text-foreground">Supplier return number</label>
                          <Input
                            value={vendorRmaNumber}
                            disabled={!canEditProposal || submitting}
                            onChange={(event) => setVendorRmaNumber(event.target.value)}
                            placeholder="Optional"
                            className="h-9 text-xs"
                          />
                        </div>
                        <p className="text-xs text-muted-foreground sm:col-span-2">
                          The eBay decision creates the shipment draft. Add the supplier&apos;s label before warehouse processing.
                        </p>
                      </div>
                    )}

                    {channel === "SCRAP" && (
                      <div className="space-y-1.5 pt-1">
                        <label className="block text-xs font-medium text-foreground">
                          Reason for disposal <span className="text-destructive">*</span>
                        </label>
                        <Textarea
                          value={scrapReason}
                          disabled={!canEditProposal || submitting}
                          onChange={(event) => setScrapReason(event.target.value)}
                          rows={2}
                          placeholder="Why is this item being disposed of?"
                          className="min-h-[60px] text-xs"
                        />
                      </div>
                    )}

                  </div>
                );
              })}
            </CardContent>
          </Card>
        )}

        {existingApproval?.status === "PENDING" && canApprove && !isAwaitingNewCheckinImages && !isViewerInspector && !isViewerRequester && (
          <label className="space-y-2 text-sm font-medium">
            Why reject this suggestion?
            <Textarea
              value={rejectionReason}
              disabled={submitting}
              onChange={(event) => setRejectionReason(event.target.value)}
              rows={2}
            />
          </label>
        )}

        {errorMessage && (
          <div role="alert" className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
        )}

        {/* Actions Footer */}
        <div className="space-y-3 pt-2">
          {/* Allocation Validation Banner */}
          {canEditProposal && isOverAllocated ? (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-destructive/40 bg-destructive/10 p-3.5 text-sm text-destructive">
              <div className="flex items-center gap-2.5">
                <AlertCircle className="h-4 w-4 shrink-0 text-destructive" />
                <div>
                  <p className="font-semibold text-xs sm:text-sm">Too many items assigned</p>
                  <p className="text-xs text-destructive/90">
                    Checked in: {receivedQty} {receivedQty === 1 ? "item" : "items"}. Assigned for processing: {totalAllocated}. Reduce the numbers to continue.
                  </p>
                </div>
              </div>
            </div>
          ) : canEditProposal && !isAllocationComplete && lineItems.length > 0 ? (
            <div className="flex items-center gap-2.5 rounded-xl border border-border bg-muted/40 p-3.5 text-xs text-muted-foreground">
              <AlertCircle className="h-4 w-4 shrink-0 text-muted-foreground" />
              <span>Choose a processing option for every checked-in item.</span>
            </div>
          ) : null}

          <div className="flex flex-col-reverse sm:flex-row items-center justify-between gap-3 rounded-xl border border-border bg-card/60 p-4">
            <Button
              type="button"
              variant="outline"
              onClick={() => router.push("/disposition")}
              className="w-full sm:w-auto gap-2 text-xs"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to processing
            </Button>

            <div className="flex w-full sm:w-auto items-center justify-end gap-3">
              {isAwaitingNewCheckinImages ? (
                <div className="flex items-center gap-2 text-xs font-medium text-warning">
                  <Camera className="h-4 w-4 text-warning" aria-hidden="true" />
                  <span>Waiting for new check-in images</span>
                </div>
              ) : existingApproval?.status === "APPROVED" ? (
                <div className="flex items-center gap-2 text-xs font-medium text-success">
                  <CheckCircle2 className="h-4 w-4 text-success" />
                  <span>Processing decision approved</span>
                </div>
              ) : existingApproval?.status === "PENDING" && canApprove ? (
                <>
                  {!isViewerInspector && !isViewerRequester && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={handleReject}
                      disabled={submitting || !rejectionReason.trim()}
                      isPending={submittingAction === "reject"}
                      loadingText="Rejecting…"
                      className="w-full sm:w-auto border-destructive/40 text-destructive hover:bg-destructive/5 text-xs font-medium"
                    >
                      Reject suggestion
                    </Button>
                  )}
                  <Button
                    type="button"
                    onClick={handleApprove}
                    disabled={submitting || isOverAllocated || ((isViewerInspector || isViewerRequester) && !canAdminSelfApprove)}
                    isPending={submittingAction === "approve"}
                    loadingText="Approving…"
                    className="w-full sm:w-auto min-w-[170px] text-xs font-semibold"
                  >
                    <CheckCircle2 className="mr-1.5 h-4 w-4" />
                    Approve processing decision
                  </Button>
                </>
              ) : canPropose && !isProposalLocked ? (
                <Button
                  type="button"
                  onClick={handleSubmitProposal}
                  disabled={submitting || isOverAllocated || !isAllocationComplete}
                  isPending={submittingAction === "propose"}
                  loadingText="Approving decision…"
                  className="w-full sm:w-auto min-w-[170px] text-xs font-semibold"
                >
                  <Send className="mr-1.5 h-3.5 w-3.5" />
                  Approve and complete return
                </Button>
              ) : null}
            </div>
          </div>
        </div>
      </div>
      <RequestCheckinImagesDialog
        open={requestImagesOpen}
        onOpenChange={setRequestImagesOpen}
        rmaId={rma.id}
        orderLabel={rma.orderId ? `Order #${rma.orderId}` : rma.rmaNumber}
        onRequested={() => setLoadRetry((attempt) => attempt + 1)}
      />
      <DocumentPreviewModal
        file={previewPhoto}
        isOpen={Boolean(previewPhoto)}
        onClose={() => setPreviewPhoto(null)}
      />
      {canManageSuppliers && (
        <SupplierFormDialog
          open={supplierDialogOpen}
          onOpenChange={setSupplierDialogOpen}
          initialVendorName={supplierDraftName}
          onSaved={(created) => {
            setVendors((current) => {
              const next = current.some((vendor) => vendor.id === created.id)
                ? current
                : [...current, { id: created.id, name: created.vendorName, code: created.vendorCode }];
              return next.sort((a, b) => a.name.localeCompare(b.name));
            });
            setVendorId(created.id);
          }}
        />
      )}
    </AppShell>
  );
}
