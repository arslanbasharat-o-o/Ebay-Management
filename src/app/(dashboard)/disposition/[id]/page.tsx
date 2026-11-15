"use client";

import * as React from "react";
import { useParams, useRouter } from "next/navigation";
import { AppShell } from "@/components/layout/AppShell";
import { getResourceLoadError, type ResourceLoadState } from "@/lib/ui/resource-state";
import { formatDisplayValue, formatWarehouseLocationLabel } from "@/lib/ui/display-labels";
import { PageBackLink } from "@/components/ui/page-back-link";
import { PageErrorState } from "@/components/ui/page-error-state";
import { PageSkeleton, Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import {
  ShieldAlert,
  CheckCircle2,
  Layers,
  AlertCircle,
} from "lucide-react";

type DispositionChannel =
  | "RESTOCK"
  | "RELIST"
  | "RETURN_TO_VENDOR"
  | "REPAIR"
  | "SCRAP"
  | "HOLD";
type ChannelQuantities = Record<DispositionChannel, number>;

interface TargetLocation {
  id: string;
  code: string;
  name: string;
  zone: string;
  locationType: string;
}

const DISPOSITION_CHANNELS = [
  "RESTOCK",
  "RELIST",
  "RETURN_TO_VENDOR",
  "REPAIR",
  "SCRAP",
  "HOLD",
] as const satisfies readonly DispositionChannel[];

const CHANNEL_LABELS: Record<DispositionChannel, string> = {
  RESTOCK: "Return to stock",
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

interface VendorOption {
  id: string;
  vendorName: string;
  vendorCode: string;
  isActive: boolean;
}

export default function SplitDispositionReviewPage() {
  const params = useParams();
  const id = params?.id as string;
  const router = useRouter();

  const [rma, setRma] = React.useState<any>(null);
  const [existingApproval, setExistingApproval] = React.useState<any>(null);
  const [isViewerInspector, setIsViewerInspector] = React.useState(false);
  const [isViewerRequester, setIsViewerRequester] = React.useState(false);
  const [canAdminSelfApprove, setCanAdminSelfApprove] = React.useState(false);
  const [canPropose, setCanPropose] = React.useState(false);
  const [canApprove, setCanApprove] = React.useState(false);
  const [loadState, setLoadState] = React.useState<ResourceLoadState>({ status: "loading" });
  const loading = loadState.status === "loading";
  const [submitting, setSubmitting] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const loadError = getResourceLoadError(loadState);
  const [successMessage, setSuccessMessage] = React.useState<string | null>(null);
  const requestId = React.useRef(0);
  const [loadRetry, setLoadRetry] = React.useState(0);

  const [lineAllocations, setLineAllocations] = React.useState<Record<string, ChannelQuantities>>({});
  const [serializedUnitChannels, setSerializedUnitChannels] = React.useState<
    Record<string, Record<string, DispositionChannel>>
  >({});
  const [targetLocationsByChannel, setTargetLocationsByChannel] = React.useState<
    Partial<Record<DispositionChannel, TargetLocation[]>>
  >({});
  const [targetLocationByChannel, setTargetLocationByChannel] = React.useState<
    Partial<Record<DispositionChannel, string>>
  >({});

  // Metadata
  const [relistAccountId, setRelistAccountId] = React.useState("");
  const [relistNewItemId, setRelistNewItemId] = React.useState("");
  const [vendorId, setVendorId] = React.useState("");
  const [vendorRmaNumber, setVendorRmaNumber] = React.useState("");
  const [repairWorkOrderId, setRepairWorkOrderId] = React.useState("");
  const [repairTechnicianId, setRepairTechnicianId] = React.useState("");
  const [vendors, setVendors] = React.useState<VendorOption[]>([]);
  const [vendorsLoadState, setVendorsLoadState] = React.useState<ResourceLoadState>({ status: "loading" });
  const vendorsLoading = vendorsLoadState.status === "loading";
  const vendorsUnavailable = vendorsLoadState.status === "unavailable" || vendorsLoadState.status === "restricted";
  const [scrapReason, setScrapReason] = React.useState("");
  const [holdReason, setHoldReason] = React.useState("");
  const [rejectionReason, setRejectionReason] = React.useState("");

  React.useEffect(() => {
    let mounted = true;

    void fetch("/api/vendors")
      .then((response) => {
        if (!response.ok) throw new Error("Couldn't load suppliers. Try again.");
        return response.json();
      })
      .then((data: { vendors?: VendorOption[] }) => {
        if (mounted) {
          setVendors((data.vendors || []).filter((vendor) => vendor.isActive));
          setVendorsLoadState({ status: "ready" });
        }
      })
      .catch(() => {
        if (mounted) setVendorsLoadState({ status: "unavailable" });
      });

    return () => {
      mounted = false;
    };
  }, []);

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
        setTargetLocationsByChannel({});
        setTargetLocationByChannel({});
        setRelistAccountId("");
        setRelistNewItemId("");
        setVendorId("");
        setVendorRmaNumber("");
        setRepairWorkOrderId("");
        setRepairTechnicianId("");
        setScrapReason("");
        setHoldReason("");
        setRejectionReason("");
        const res = await fetch(`/api/disposition/${id}`);
        if (currentRequestId !== requestId.current) return;
        if (res.ok) {
          const json = await res.json();
          const rmaData = json.data?.rma || json.data;
          const lineItems = Array.isArray(rmaData?.lineItems) ? rmaData.lineItems : [];
          const approvalItems = json.data?.approval?.items || [];
          const availableTargets = json.data?.targetLocationsByChannel || {};
          const nextAllocations: Record<string, ChannelQuantities> = {};
          const nextSerializedUnitChannels: Record<string, Record<string, DispositionChannel>> = {};
          const nextTargetLocations: Partial<Record<DispositionChannel, string>> = {};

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
              if (item.targetLocationId) nextTargetLocations[channel] = item.targetLocationId;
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
              } else if (channel === "RETURN_TO_VENDOR") {
                if (item.vendorId) setVendorId(item.vendorId);
                if (item.vendorRmaNumber) setVendorRmaNumber(item.vendorRmaNumber);
              } else if (channel === "REPAIR") {
                if (item.repairWorkOrderId) setRepairWorkOrderId(item.repairWorkOrderId);
                if (item.repairTechnicianId) setRepairTechnicianId(item.repairTechnicianId);
              } else if (channel === "SCRAP" && item.scrapReason) {
                setScrapReason(item.scrapReason);
              } else if (channel === "HOLD" && item.holdReason) {
                setHoldReason(item.holdReason);
              }
            }
          } else {
            for (const line of lineItems) {
              const received = Number(line.receivedQuantity) || 0;
              if (received <= 0) continue;

              const recommended = line.inspectionSessions?.[0]?.recommendedDisposition;
              const channel: DispositionChannel = DISPOSITION_CHANNELS.includes(recommended)
                ? recommended
                : "RESTOCK";

              if (line.isSerialized) {
                for (const unit of line.serializedUnits || []) {
                  if (unit.currentState === "QUARANTINE") {
                    const lineUnits = nextSerializedUnitChannels[line.id];
                    if (lineUnits) {
                      lineUnits[unit.id] = channel;
                    }
                  }
                }
              } else {
                const lineAlloc = nextAllocations[line.id];
                if (lineAlloc) {
                  lineAlloc[channel] = received;
                }
              }
            }
          }

          setRma(rmaData);
          setLoadState({ status: "ready" });
          setExistingApproval(json.data?.approval || null);
          setTargetLocationsByChannel(availableTargets);
          setTargetLocationByChannel(nextTargetLocations);
          setIsViewerInspector(Boolean(json.data?.isViewerInspector));
          setIsViewerRequester(Boolean(json.data?.isViewerRequester));
          setCanAdminSelfApprove(Boolean(json.data?.canAdminSelfApprove));
          setCanPropose(Boolean(json.data?.canPropose));
          setCanApprove(Boolean(json.data?.canApprove));
          setLineAllocations(nextAllocations);
          setSerializedUnitChannels(nextSerializedUnitChannels);
        } else {
          // Fallback to RMA endpoint
          const fallbackRes = await fetch(`/api/rma/${id}`);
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
              const received = Number(line.receivedQuantity) || 0;
              if (line.isSerialized) {
                const recommended = line.inspectionSessions?.[0]?.recommendedDisposition;
                const channel: DispositionChannel = DISPOSITION_CHANNELS.includes(recommended)
                  ? recommended
                  : "RESTOCK";
                for (const unit of line.serializedUnits || []) {
                  if (unit.currentState === "QUARANTINE") {
                    const fallbackUnits = fallbackSerializedChannels[line.id];
                    if (fallbackUnits) {
                      fallbackUnits[unit.id] = channel;
                    }
                  }
                }
              } else {
                quantities.RESTOCK = received;
              }
            }
            setLineAllocations(fallbackAllocations);
            setSerializedUnitChannels(fallbackSerializedChannels);
          } else {
            setLoadState({
              status: "unavailable",
              message: "Couldn't load this return. Reload the page or return to Next steps.",
            });
          }
        }
      } catch (e) {
        if (currentRequestId !== requestId.current) return;
        console.error("Load error:", e);
        setLoadState({
          status: "unavailable",
          message: "Couldn't load this return. Reload the page or return to Next steps.",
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
  const isOverAllocated = lineItems.some(
    (line: any) => getLineTotal(line) > (Number(line.receivedQuantity) || 0)
  );
  const hasChannel = (channel: DispositionChannel) =>
    lineItems.some((line: any) => getLineQuantities(line)[channel] > 0);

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
  const isProposalLocked =
    existingApproval?.status === "PENDING" || existingApproval?.status === "APPROVED";

  const handleSubmitProposal = async () => {
    if (isOverAllocated || totalAllocated === 0 || lineItems.length === 0) return;
    const missingTarget = DISPOSITION_CHANNELS.find(
      (channel) => hasChannel(channel) && !targetLocationByChannel[channel]
    );
    if (missingTarget) {
      setErrorMessage(`Choose an active work area for ${CHANNEL_LABELS[missingTarget].toLowerCase()}, or ask an administrator to configure one.`);
      return;
    }
    if (hasChannel("RETURN_TO_VENDOR") && (!vendorId || !vendorRmaNumber.trim())) {
      setErrorMessage("Enter a supplier and return number before requesting approval.");
      return;
    }
    if (hasChannel("REPAIR") && (!repairWorkOrderId.trim() || !repairTechnicianId.trim())) {
      setErrorMessage("Enter the repair job number and repairer ID before requesting approval.");
      return;
    }
    if (hasChannel("SCRAP") && !scrapReason.trim()) {
      setErrorMessage("Enter a reason for disposal.");
      return;
    }
    if (hasChannel("HOLD") && !holdReason.trim()) {
      setErrorMessage("Enter a reason for the hold.");
      return;
    }
    try {
      setSubmitting(true);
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
            targetLocationId: targetLocationByChannel[channel]!,
            conditionGrade: inspection?.appearanceGrade,
          };

          if (line.isSerialized) {
            item.serializedUnitIds = Object.entries(serializedUnitChannels[line.id] || {})
              .filter(([, assignedChannel]) => assignedChannel === channel)
              .map(([unitId]) => unitId);
          }
          if (channel === "RELIST") {
            item.relistEbayAccountId = relistAccountId || rma.ebayAccountId;
            item.relistNewItemId = relistNewItemId.trim() || undefined;
          } else if (channel === "RETURN_TO_VENDOR") {
            item.vendorId = vendorId;
            item.vendorRmaNumber = vendorRmaNumber.trim();
          } else if (channel === "REPAIR") {
            item.repairWorkOrderId = repairWorkOrderId.trim();
            item.repairTechnicianId = repairTechnicianId.trim();
          } else if (channel === "SCRAP") {
            item.scrapReason = scrapReason.trim();
          } else if (channel === "HOLD") {
            item.holdReason = holdReason.trim();
          }

          items.push(item);
        }
      }

      if (items.length === 0) {
        throw new Error("Choose at least one next step before requesting approval.");
      }

      const propRes = await fetch("/api/disposition", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rmaId: rma.id, items }),
      });

      if (!propRes.ok) {
        const err = await propRes.json();
        throw new Error(err.error || "Couldn't send these choices for approval. Try again.");
      }

      const json = await propRes.json();
      setExistingApproval({
        id: json.data.dispositionApprovalId,
        status: "PENDING",
        items,
      });
      setIsViewerRequester(true);
      setSuccessMessage("Next steps sent for approval. Stock updates after approval.");
    } catch (e: any) {
      console.error("Proposal submission error:", e);
      setErrorMessage(e.message || "Couldn't send these choices for approval. Try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleApprove = async () => {
    if (
      !existingApproval?.id ||
      !canApprove ||
      isOverAllocated ||
      ((isViewerInspector || isViewerRequester) && !canAdminSelfApprove)
    ) return;
    try {
      setSubmitting(true);
      setErrorMessage(null);
      setSuccessMessage(null);

      const apprRes = await fetch(`/api/disposition/${existingApproval.id}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "APPROVE" }),
      });

      if (!apprRes.ok) {
        const err = await apprRes.json();
        throw new Error(err.error || "Couldn't approve these choices. Try again.");
      }

      router.push("/disposition");
    } catch (e: any) {
      console.error("Approval error:", e);
      setErrorMessage(e.message || "Couldn't approve these choices. Try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleReject = async () => {
    if (!existingApproval?.id || !canApprove || isViewerInspector || isViewerRequester) return;
    if (!rejectionReason.trim()) {
      setErrorMessage("Add a reason before rejecting these choices.");
      return;
    }
    try {
      setSubmitting(true);
      setErrorMessage(null);
      setSuccessMessage(null);

      const res = await fetch(`/api/disposition/${existingApproval.id}/approve`, {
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

      router.push("/disposition");
    } catch (e: any) {
      console.error("Reject error:", e);
      setErrorMessage(e.message || "Couldn't reject these choices. Try again.");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <AppShell>
        <PageSkeleton label="Loading next steps" variant="detail" />
      </AppShell>
    );
  }

  if (!rma) {
    return (
      <AppShell>
        <PageErrorState
          className="my-6"
          title="Return unavailable"
          description={loadError || "Couldn't load this return. Try again or return to Next steps."}
          actions={
            <>
              <Button onClick={() => setLoadRetry((attempt) => attempt + 1)}>Try again</Button>
              <PageBackLink href="/disposition" label="Back to next steps" className="mt-0 w-full justify-center sm:w-auto" />
            </>
          }
        />
      </AppShell>
    );
  }

  return (
    <AppShell>
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 pb-12">
        <div className="flex min-w-0 flex-col items-start gap-3">
          <PageBackLink href="/disposition" label="Back to next steps" />
          <div className="min-w-0">
            <h1 className="type-page-title flex min-w-0 flex-wrap items-baseline gap-x-2">
              <span>Choose what happens next</span>
              <span className="break-all font-mono text-muted-foreground">{rma.rmaNumber}</span>
            </h1>
            <p className="mt-1 break-words text-sm text-muted-foreground">
              {rma.ebayAccount?.accountName || "eBay account"} · {receivedQty} {receivedQty === 1 ? "item" : "items"} received
            </p>
          </div>
        </div>

        {errorMessage && (
          <div className="flex items-center gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}

        {successMessage && (
          <div className="flex items-center gap-2 rounded-md border border-success/30 bg-success/10 px-4 py-3 text-sm text-success">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{successMessage}</span>
          </div>
        )}

        {existingApproval?.status === "APPROVED" && (
          <div className="flex items-start gap-3 rounded-md border border-success/30 bg-success/10 p-4 text-success">
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" />
            <div>
              <div className="font-semibold text-sm">Next steps approved</div>
              <div className="mt-1 text-sm text-success">
                Stock is up to date.
                {existingApproval.approvedByUser?.name ? ` Approved by ${existingApproval.approvedByUser.name}.` : ""}
              </div>
            </div>
          </div>
        )}

        {existingApproval?.status === "PENDING" && (
          <div className="flex items-start gap-3 rounded-md border border-warning/30 bg-warning/10 p-4 text-warning">
            <Layers className="mt-0.5 h-5 w-5 shrink-0" />
            <div>
              <div className="font-semibold text-sm">Waiting for approval</div>
              <div className="mt-1 text-sm text-warning">
                Stock will update after a manager approves these choices.
              </div>
            </div>
          </div>
        )}

        {/* SoD Red Banner Warning */}
        {isViewerInspector && !canAdminSelfApprove && (
          <div className="flex items-start gap-3 rounded-md border border-destructive/30 bg-destructive/10 p-4 text-destructive">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" />
            <div>
              <div className="font-semibold text-sm">Waiting for a manager</div>
              <div className="mt-1 text-sm">
                You checked this return, so you can suggest what happens next but can&apos;t approve it. Ask a manager to review it.
              </div>
            </div>
          </div>
        )}

        {isViewerRequester && !isViewerInspector && !canAdminSelfApprove && (
          <div className="flex items-start gap-3 rounded-md border border-destructive/30 bg-destructive/10 p-4 text-destructive">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" />
            <div>
              <div className="font-semibold text-sm">Another approver is needed</div>
              <div className="mt-1 text-sm">
                You suggested these next steps, so you can&apos;t approve them. Ask another manager to review them.
              </div>
            </div>
          </div>
        )}

        {canAdminSelfApprove && (isViewerInspector || isViewerRequester) && existingApproval?.status === "PENDING" && (
          <div className="flex items-start gap-3 rounded-md border border-primary/25 bg-primary/5 p-4 text-foreground">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
            <div>
              <div className="text-sm font-semibold">Admin approval is available</div>
              <div className="mt-1 text-sm text-muted-foreground">
                You may approve this proposal yourself. The Admin override is recorded in the activity history.
              </div>
            </div>
          </div>
        )}

        <Card className={isOverAllocated ? "border-destructive/40 bg-destructive/5" : ""}>
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
              <span>Choose what happens to each item</span>
              <span className={`shrink-0 font-mono text-sm tabular-nums ${isOverAllocated ? "text-destructive" : "text-muted-foreground"}`}>
                {totalAllocated} of {receivedQty} items chosen
              </span>
            </CardTitle>
            <p className="text-sm text-muted-foreground">
              The total assigned can&apos;t exceed the number checked in.
            </p>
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
              const availableUnits = (line.serializedUnits || []).filter(
                (unit: any) => unit.currentState === "QUARANTINE" || serializedUnitChannels[line.id]?.[unit.id]
              );

              return (
                <section key={line.id} className="space-y-3 rounded-lg border p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="type-card-title break-words">
                        {line.sku ? `Item code ${line.sku}` : `Item ${index + 1}`}
                        {line.title ? <span className="ml-2 font-normal text-muted-foreground">{line.title}</span> : null}
                      </h2>
                      <p className="text-sm text-muted-foreground">
                        Received {received} of {Number(line.expectedQuantity) || 0} expected
                      </p>
                    </div>
                    <p className={`shrink-0 text-sm font-medium tabular-nums ${overAllocated ? "text-destructive" : "text-muted-foreground"}`}>
                      {allocated} / {received} assigned
                    </p>
                  </div>

                  {inspection && (
                    <div className="rounded-md bg-muted/40 p-3 text-sm">
                      <div className="flex flex-wrap gap-x-4 gap-y-1">
                        <span>Condition: <strong>{inspection.appearanceGrade ? formatDisplayValue(inspection.appearanceGrade) : "Not recorded"}</strong></span>
                        <span>Does it work?: <strong>{inspection.functionalStatus ? formatDisplayValue(inspection.functionalStatus) : "Not recorded"}</strong></span>
                        <span>Suggested next step: <strong>{inspection.recommendedDisposition ? CHANNEL_LABELS[inspection.recommendedDisposition as DispositionChannel] || formatDisplayValue(inspection.recommendedDisposition) : "Not recorded"}</strong></span>
                        {inspection.inspector?.email && <span>Checked by: {inspection.inspector.email}</span>}
                      </div>
                      {inspection.inspectorNotes && <p className="mt-2 text-muted-foreground">{inspection.inspectorNotes}</p>}
                    </div>
                  )}

                  {line.isSerialized ? (
                    <div className="space-y-2">
                      <p className="text-sm font-medium">Choose what happens to each scanned item.</p>
                      {availableUnits.length > 0 ? availableUnits.map((unit: any) => (
                        <div key={unit.id} className="grid items-center gap-2 sm:grid-cols-[minmax(0,1fr)_220px]">
                          <span className="truncate font-mono text-xs">{unit.serialNumber || "No serial number"}</span>
                          <select
                          aria-label={`Next step for ${unit.serialNumber || "this item"}`}
                            value={serializedUnitChannels[line.id]?.[unit.id] || ""}
                            disabled={isProposalLocked || submitting}
                            onChange={(event) => updateSerializedChannel(line.id, unit.id, event.target.value)}
                            className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            <option value="">Choose a next step</option>
                            {DISPOSITION_CHANNELS.map((channel) => (
                              <option key={channel} value={channel}>{CHANNEL_LABELS[channel]}</option>
                            ))}
                          </select>
                        </div>
                      )) : (
                        <p role="alert" className="rounded-md bg-warning/10 p-3 text-sm text-warning">
                          Add serial numbers during check-in before choosing next steps.
                        </p>
                      )}
                    </div>
                  ) : (
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {DISPOSITION_CHANNELS.map((channel) => (
                        <label key={channel} className="space-y-2 text-sm font-medium">
                          <span>{CHANNEL_LABELS[channel]}</span>
                          <Input
                            type="number"
                            min={0}
                            max={received}
                            step={1}
                            value={quantities[channel]}
                            disabled={isProposalLocked || submitting || received <= 0}
                            onChange={(event) => updateLineQuantity(line.id, channel, event.target.value)}
                            className="font-mono"
                            aria-label={`Number of items to ${CHANNEL_LABELS[channel].toLowerCase()} for ${line.sku || `item ${index + 1}`}`}
                          />
                        </label>
                      ))}
                    </div>
                  )}

                  <div className="space-y-1">
                    <div className="flex justify-between text-xs text-muted-foreground">
                      <span>Items chosen</span>
                      <span>{allocated} / {received}</span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-muted">
                      <div
                        className={`h-full ${overAllocated ? "bg-destructive" : "bg-success"}`}
                        style={{ width: `${received > 0 ? Math.min(100, (allocated / received) * 100) : 0}%` }}
                      />
                    </div>
                    {overAllocated && (
                      <p className="text-sm text-destructive">Choose no more than {received} items.</p>
                    )}
                  </div>
                </section>
              );
            })}
          </CardContent>
        </Card>

        {(hasChannel("RESTOCK") || hasChannel("RELIST") || hasChannel("RETURN_TO_VENDOR") || hasChannel("REPAIR") || hasChannel("SCRAP") || hasChannel("HOLD")) && (
          <Card>
            <CardHeader>
            <CardTitle>Next-step details</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2">
              {DISPOSITION_CHANNELS.filter(hasChannel).map((channel) => {
                const targetLocations = targetLocationsByChannel[channel] || [];
                return (
                  <label key={channel} className="space-y-2 text-sm font-medium">
                    Work area for {CHANNEL_LABELS[channel].toLowerCase()}
                    <select
                      value={targetLocationByChannel[channel] || ""}
                      disabled={isProposalLocked || submitting || targetLocations.length === 0}
                      onChange={(event) =>
                        setTargetLocationByChannel((current) => ({ ...current, [channel]: event.target.value }))
                      }
                      className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <option value="">Choose a work area</option>
                      {targetLocations.map((location) => (
                        <option key={location.id} value={location.id}>
                          {formatWarehouseLocationLabel(location)}
                        </option>
                      ))}
                    </select>
                    {targetLocations.length === 0 && (
                      <span role="alert" className="block text-xs text-destructive">
                        No work area is set up for this next step.
                      </span>
                    )}
                  </label>
                );
              })}
              {hasChannel("RELIST") && (
                <div className="space-y-2 sm:col-span-2 sm:grid sm:grid-cols-2 sm:gap-3 sm:space-y-0">
                  <label className="space-y-2 text-sm font-medium">
                    eBay account
                    <Input
                      value={relistAccountId}
                      disabled={isProposalLocked || submitting}
                      onChange={(event) => setRelistAccountId(event.target.value)}
                    />
                  </label>
                  <label className="space-y-2 text-sm font-medium">
                    New eBay item number (optional)
                    <Input
                      value={relistNewItemId}
                      disabled={isProposalLocked || submitting}
                      onChange={(event) => setRelistNewItemId(event.target.value)}
                    />
                  </label>
                </div>
              )}

              {hasChannel("RETURN_TO_VENDOR") && (
                <>
                  <label className="space-y-2 text-sm font-medium">
                    Supplier
                    <select
                      value={vendorId}
                      disabled={isProposalLocked || submitting || vendorsLoading}
                      onChange={(event) => setVendorId(event.target.value)}
                      className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <option value="">Select a supplier</option>
                      {vendors.map((vendor) => (
                        <option key={vendor.id} value={vendor.id}>{vendor.vendorName} ({vendor.vendorCode})</option>
                      ))}
                    </select>
                    {vendorsLoading && (
                      <span role="status" aria-label="Loading suppliers" className="mt-2 block">
                        <Skeleton className="h-3 w-28" />
                      </span>
                    )}
                    {vendorsUnavailable && <span role="alert" className="block text-xs text-destructive">Couldn&apos;t load suppliers. Reload the page to try again.</span>}
                    {!vendorsLoading && !vendorsUnavailable && vendors.length === 0 && <span className="block text-xs text-muted-foreground">No active suppliers are available.</span>}
                  </label>
                  <label className="space-y-2 text-sm font-medium">
                    Supplier return number
                    <Input
                      value={vendorRmaNumber}
                      disabled={isProposalLocked || submitting}
                      onChange={(event) => setVendorRmaNumber(event.target.value)}
                    />
                  </label>
                </>
              )}

              {hasChannel("REPAIR") && (
                <>
                  <label className="space-y-2 text-sm font-medium">
                    Repair job number
                    <Input
                      value={repairWorkOrderId}
                      disabled={isProposalLocked || submitting}
                      onChange={(event) => setRepairWorkOrderId(event.target.value)}
                    />
                  </label>
                  <label className="space-y-2 text-sm font-medium">
                    Repairer account ID
                    <Input
                      value={repairTechnicianId}
                      disabled={isProposalLocked || submitting}
                      onChange={(event) => setRepairTechnicianId(event.target.value)}
                    />
                  </label>
                </>
              )}

              {hasChannel("SCRAP") && (
                <label className="space-y-2 text-sm font-medium sm:col-span-2">
                  Reason for disposal
                  <textarea
                    value={scrapReason}
                    disabled={isProposalLocked || submitting}
                    onChange={(event) => setScrapReason(event.target.value)}
                    rows={2}
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                </label>
              )}

              {hasChannel("HOLD") && (
                <label className="space-y-2 text-sm font-medium sm:col-span-2">
                  Reason for setting the item aside
                  <textarea
                    value={holdReason}
                    disabled={isProposalLocked || submitting}
                    onChange={(event) => setHoldReason(event.target.value)}
                    rows={2}
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                </label>
              )}
            </CardContent>
          </Card>
        )}

        {existingApproval?.status === "PENDING" && canApprove && !isViewerInspector && !isViewerRequester && (
          <label className="space-y-2 text-sm font-medium">
            Why reject this suggestion?
            <textarea
              value={rejectionReason}
              disabled={submitting}
              onChange={(event) => setRejectionReason(event.target.value)}
              rows={2}
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </label>
        )}

        {/* Actions */}
        <div className="flex flex-col gap-3 sm:flex-row">
          {existingApproval?.status === "APPROVED" ? (
            <Button
              variant="outline"
              onClick={() => router.push("/disposition")}
              className="w-full"
            >
              Return to next steps
            </Button>
          ) : existingApproval?.status === "PENDING" && canApprove ? (
            <>
              {!isViewerInspector && !isViewerRequester && (
                <Button
                  variant="outline"
                  onClick={handleReject}
                  disabled={submitting || !rejectionReason.trim()}
                  loading={submitting}
                  loadingText="Rejecting…"
                  className="w-full border-destructive/40 text-destructive hover:bg-destructive/5 sm:w-1/3"
                >
                  Reject suggestion
                </Button>
              )}
              <Button
                onClick={handleApprove}
                disabled={submitting || isOverAllocated || ((isViewerInspector || isViewerRequester) && !canAdminSelfApprove)}
                loading={submitting}
                loadingText="Approving…"
                className="w-full font-semibold sm:w-2/3"
              >
                {submitting
                  ? "Approving…"
                  : isViewerInspector && !canAdminSelfApprove
                  ? "You can't approve your own item check"
                  : isViewerRequester && !canAdminSelfApprove
                  ? "You can't approve your own suggestion"
                  : isOverAllocated
                  ? "Assign the correct number of items first"
                  : "Approve and update stock"}
              </Button>
            </>
          ) : existingApproval?.status === "PENDING" ? (
            <p className="w-full rounded-md border bg-muted/30 p-3 text-sm text-muted-foreground">
              This suggestion is waiting for a manager&apos;s approval.
            </p>
          ) : canPropose ? (
            <Button
              onClick={handleSubmitProposal}
              disabled={submitting || isOverAllocated || totalAllocated === 0}
              loading={submitting}
              loadingText="Sending for approval…"
              className="w-full font-semibold"
            >
              {submitting
                ? "Sending for approval…"
                : isOverAllocated
                ? "Assign the correct number of items first"
                : totalAllocated === 0
                ? "Choose what happens to the items"
                : "Send for approval"}
            </Button>
          ) : (
            <p className="w-full rounded-md border bg-muted/30 p-3 text-sm text-muted-foreground">
              You can view these next steps, but you can&apos;t suggest changes.
            </p>
          )}
        </div>
      </div>
    </AppShell>
  );
}
