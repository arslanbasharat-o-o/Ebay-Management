"use client";

import * as React from "react";
import { useParams, useRouter } from "next/navigation";
import { AppShell } from "@/components/layout/AppShell";
import { getResourceLoadError, type ResourceLoadState } from "@/lib/ui/resource-state";
import { formatDisplayValue, formatWarehouseLocationLabel } from "@/lib/ui/display-labels";
import { PageBackLink } from "@/components/ui/page-back-link";
import { PageErrorState } from "@/components/ui/page-error-state";
import { DispositionDetailSkeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import {
  ShieldAlert,
  CheckCircle2,
  Layers,
  AlertCircle,
  ArrowLeft,
  Send,
  Plus,
  Minus,
  RotateCcw,
  Check,
} from "lucide-react";
import { toast } from "sonner";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { cn } from "@/lib/utils";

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

// Supplier returns are retained for historical proposals only; new work can't
// select the channel.
const SELECTABLE_CHANNELS: readonly DispositionChannel[] = [
  "RESTOCK",
  "RELIST",
  "REPAIR",
  "SCRAP",
  "HOLD",
];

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
  const [submittingAction, setSubmittingAction] = React.useState<null | "propose" | "approve" | "reject">(null);
  const submitting = submittingAction !== null;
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
  const [repairWorkOrderId, setRepairWorkOrderId] = React.useState("");
  const [repairTechnicianId, setRepairTechnicianId] = React.useState("");
  const [scrapReason, setScrapReason] = React.useState("");
  const [holdReason, setHoldReason] = React.useState("");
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
        setTargetLocationsByChannel({});
        setTargetLocationByChannel({});
        setRelistAccountId("");
        setRelistNewItemId("");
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
              const channel: DispositionChannel = SELECTABLE_CHANNELS.includes(recommended)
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
                const channel: DispositionChannel = SELECTABLE_CHANNELS.includes(recommended)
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

  const getChannelItemCount = (channel: DispositionChannel) =>
    lineItems.reduce((acc: number, line: any) => acc + (getLineQuantities(line)[channel] || 0), 0);

  const getLineChannelsToDisplay = (line: any): DispositionChannel[] => {
    const quantities = getLineQuantities(line);
    return DISPOSITION_CHANNELS.filter(
      (ch) => SELECTABLE_CHANNELS.includes(ch) || quantities[ch] > 0
    );
  };

  const handleAutoFitLine = (lineId: string, preferredChannel?: DispositionChannel) => {
    const line = lineItems.find((l: any) => l.id === lineId);
    if (!line) return;
    const received = Number(line.receivedQuantity) || 0;
    const recommended = line.inspectionSessions?.[0]?.recommendedDisposition;
    const targetChannel: DispositionChannel =
      preferredChannel ||
      (SELECTABLE_CHANNELS.includes(recommended) ? recommended : "RESTOCK");

    if (line.isSerialized) {
      const units = (line.serializedUnits || []).filter(
        (u: any) => u.currentState === "QUARANTINE" || serializedUnitChannels[line.id]?.[u.id]
      );
      const nextUnitChannels: Record<string, DispositionChannel> = {};
      units.forEach((u: any) => {
        nextUnitChannels[u.id] = targetChannel;
      });
      setSerializedUnitChannels((prev) => ({
        ...prev,
        [lineId]: nextUnitChannels,
      }));
    } else {
      const nextQuantities = emptyChannelQuantities();
      nextQuantities[targetChannel] = received;
      setLineAllocations((prev) => ({
        ...prev,
        [lineId]: nextQuantities,
      }));
    }
  };

  const handleAutoFitAll = () => {
    for (const line of lineItems) {
      handleAutoFitLine(line.id);
    }
  };

  const handleClearLine = (lineId: string) => {
    const line = lineItems.find((l: any) => l.id === lineId);
    if (!line) return;
    if (line.isSerialized) {
      setSerializedUnitChannels((prev) => ({
        ...prev,
        [lineId]: {},
      }));
    } else {
      setLineAllocations((prev) => ({
        ...prev,
        [lineId]: emptyChannelQuantities(),
      }));
    }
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
      const successText = "Next steps sent for approval. Stock updates after approval.";
      setSuccessMessage(successText);
      toast.success(successText);
    } catch (e: any) {
      console.error("Proposal submission error:", e);
      const errText = e.message || "Couldn't send these choices for approval. Try again.";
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
      isOverAllocated ||
      ((isViewerInspector || isViewerRequester) && !canAdminSelfApprove)
    ) return;
    try {
      setSubmittingAction("approve");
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

      toast.success("Next steps approved.");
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
    if (!existingApproval?.id || !canApprove || isViewerInspector || isViewerRequester) return;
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
      <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6 pb-12">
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
            <Layers className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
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
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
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
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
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
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
            <div>
              <div className="text-sm font-semibold">Admin approval is available</div>
              <div className="mt-1 text-sm text-muted-foreground">
                You may approve this proposal yourself. The Admin override is recorded in the activity history.
              </div>
            </div>
          </div>
        )}

        <Card className={isOverAllocated ? "border-destructive/40" : ""}>
          <CardHeader className="pb-3">
            <CardTitle className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
              <span>Choose what happens to each item</span>
              <span className={cn(
                "shrink-0 font-mono text-xs tabular-nums px-2.5 py-1 rounded-md",
                isOverAllocated
                  ? "bg-destructive/10 text-destructive font-semibold"
                  : totalAllocated === receivedQty && receivedQty > 0
                  ? "bg-success/10 text-success font-semibold"
                  : "bg-muted text-muted-foreground"
              )}>
                {totalAllocated} of {receivedQty} items chosen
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
              const availableUnits = (line.serializedUnits || []).filter(
                (unit: any) => unit.currentState === "QUARANTINE" || serializedUnitChannels[line.id]?.[unit.id]
              );
              const channelsToDisplay = getLineChannelsToDisplay(line);

              return (
                <section key={line.id} className="space-y-3.5 rounded-xl border border-border/80 p-4 bg-card/40">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="type-card-title break-words">
                        {line.sku ? `Item ID ${line.sku}` : `Item ${index + 1}`}
                        {line.title ? <span className="ml-2 font-normal text-muted-foreground">{line.title}</span> : null}
                      </h2>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        Received {received} of {Number(line.expectedQuantity) || 0} expected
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
                      {!isProposalLocked && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => handleAutoFitLine(line.id)}
                          className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                        >
                          Reset to {received}
                        </Button>
                      )}
                    </div>
                  </div>

                  {inspection && (
                    <div className="rounded-lg bg-muted/40 p-3 text-xs">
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
                      <p className="text-xs font-medium text-muted-foreground">Choose what happens to each scanned item:</p>
                      {availableUnits.length > 0 ? availableUnits.map((unit: any) => (
                        <div key={unit.id} className="grid items-center gap-2 sm:grid-cols-[minmax(0,1fr)_220px]">
                          <span className="truncate font-mono text-xs">{unit.serialNumber || "No serial number"}</span>
                          <SearchableSelect
                            aria-label={`Next step for ${unit.serialNumber || "this item"}`}
                            value={serializedUnitChannels[line.id]?.[unit.id] || ""}
                            onChange={(val) => updateSerializedChannel(line.id, unit.id, val)}
                            disabled={isProposalLocked || submitting}
                            placeholder="Choose a next step"
                            searchPlaceholder="Search next steps..."
                            triggerClassName="h-9 text-xs"
                            options={SELECTABLE_CHANNELS.map((channel) => ({
                              value: channel,
                              label: CHANNEL_LABELS[channel],
                            }))}
                          />
                        </div>
                      )) : (
                        <p role="alert" className="rounded-md bg-warning/10 p-3 text-sm text-warning">
                          Add serial numbers during check-in before choosing next steps.
                        </p>
                      )}
                    </div>
                  ) : received === 1 ? (
                    <div className="space-y-2">
                      <p className="text-xs font-medium text-muted-foreground">
                        Assign this item to:
                      </p>
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
                        {channelsToDisplay.map((channel) => {
                          const isSelected = quantities[channel] === 1 && allocated === 1;
                          return (
                            <button
                              type="button"
                              key={channel}
                              disabled={isProposalLocked || submitting}
                              onClick={() => {
                                const next = emptyChannelQuantities();
                                next[channel] = 1;
                                setLineAllocations((prev) => ({ ...prev, [line.id]: next }));
                              }}
                              className={cn(
                                "flex flex-col items-start gap-1 rounded-lg border p-3 text-left transition-all",
                                isSelected
                                  ? "border-primary bg-primary/10 shadow-sm"
                                  : "border-border hover:border-input hover:bg-muted/30 text-muted-foreground"
                              )}
                            >
                              <div className="flex w-full items-center justify-between">
                                <span className={cn("text-xs font-semibold", isSelected ? "text-primary" : "text-foreground")}>
                                  {CHANNEL_LABELS[channel]}
                                </span>
                                <span className={cn("h-2 w-2 rounded-full", isSelected ? "bg-primary" : "bg-muted-foreground/30")} />
                              </div>
                              <span className="text-[11px] text-muted-foreground">
                                {isSelected ? "1 assigned" : "0 assigned"}
                              </span>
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
                                disabled={isProposalLocked || submitting || qty <= 0}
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
                                disabled={isProposalLocked || submitting || received <= 0}
                                onChange={(event) => updateLineQuantity(line.id, channel, event.target.value)}
                                className="h-8 text-center font-mono text-xs tabular-nums"
                                aria-label={`Number of items to ${CHANNEL_LABELS[channel].toLowerCase()} for ${line.sku || `item ${index + 1}`}`}
                              />
                              <Button
                                type="button"
                                variant="outline"
                                size="icon"
                                disabled={isProposalLocked || submitting || allocated >= received}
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
                        <button
                          type="button"
                          onClick={() => handleAutoFitLine(line.id)}
                          className="font-medium underline hover:text-destructive/80"
                        >
                          Fit to {received}
                        </button>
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
                const targetLocations = targetLocationsByChannel[channel] || [];
                const itemCount = getChannelItemCount(channel);
                return (
                  <div key={channel} className="rounded-xl border border-border/70 p-4 space-y-3 bg-card/60">
                    <div className="flex items-center justify-between border-b border-border/50 pb-2.5">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-sm text-foreground">{CHANNEL_LABELS[channel]}</span>
                        <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                          {itemCount} {itemCount === 1 ? "item" : "items"}
                        </span>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-xs font-medium text-foreground">
                        Work area for {CHANNEL_LABELS[channel].toLowerCase()} <span className="text-destructive">*</span>
                      </label>
                      <SearchableSelect
                        value={targetLocationByChannel[channel] || ""}
                        onChange={(val) =>
                          setTargetLocationByChannel((current) => ({ ...current, [channel]: val }))
                        }
                        disabled={isProposalLocked || submitting || targetLocations.length === 0}
                        placeholder={targetLocations.length === 0 ? "No work area configured" : "Choose a work area"}
                        searchPlaceholder="Search work areas..."
                        options={targetLocations.map((location) => ({
                          value: location.id,
                          label: formatWarehouseLocationLabel(location),
                        }))}
                        triggerClassName="h-9 text-xs"
                      />
                      {targetLocations.length === 0 && (
                        <span role="alert" className="block text-xs text-destructive">
                          No work area is set up for this next step. Please configure one in Settings.
                        </span>
                      )}
                    </div>

                    {channel === "RELIST" && (
                      <div className="grid gap-3 pt-1 sm:grid-cols-2">
                        <div className="space-y-1.5">
                          <label className="block text-xs font-medium text-foreground">
                            eBay account <span className="text-destructive">*</span>
                          </label>
                          <Input
                            value={relistAccountId}
                            disabled={isProposalLocked || submitting}
                            onChange={(event) => setRelistAccountId(event.target.value)}
                            placeholder="eBay account ID or name"
                            className="h-9 text-xs"
                          />
                        </div>
                        <div className="space-y-1.5">
                          <label className="block text-xs font-medium text-foreground">
                            New eBay item number <span className="text-muted-foreground font-normal">(optional)</span>
                          </label>
                          <Input
                            value={relistNewItemId}
                            disabled={isProposalLocked || submitting}
                            onChange={(event) => setRelistNewItemId(event.target.value)}
                            placeholder="Item listing number"
                            className="h-9 text-xs"
                          />
                        </div>
                      </div>
                    )}

                    {channel === "REPAIR" && (
                      <div className="grid gap-3 pt-1 sm:grid-cols-2">
                        <div className="space-y-1.5">
                          <label className="block text-xs font-medium text-foreground">
                            Repair job number <span className="text-destructive">*</span>
                          </label>
                          <Input
                            value={repairWorkOrderId}
                            disabled={isProposalLocked || submitting}
                            onChange={(event) => setRepairWorkOrderId(event.target.value)}
                            placeholder="Work order #"
                            className="h-9 text-xs"
                          />
                        </div>
                        <div className="space-y-1.5">
                          <label className="block text-xs font-medium text-foreground">
                            Repairer account ID <span className="text-destructive">*</span>
                          </label>
                          <Input
                            value={repairTechnicianId}
                            disabled={isProposalLocked || submitting}
                            onChange={(event) => setRepairTechnicianId(event.target.value)}
                            placeholder="Technician ID"
                            className="h-9 text-xs"
                          />
                        </div>
                      </div>
                    )}

                    {channel === "SCRAP" && (
                      <div className="space-y-1.5 pt-1">
                        <label className="block text-xs font-medium text-foreground">
                          Reason for disposal <span className="text-destructive">*</span>
                        </label>
                        <textarea
                          value={scrapReason}
                          disabled={isProposalLocked || submitting}
                          onChange={(event) => setScrapReason(event.target.value)}
                          rows={2}
                          placeholder="Why is this item being disposed of? (requires supervisor approval)"
                          className="w-full rounded-lg border border-input bg-background px-3 py-2 text-xs focus:outline-none focus-visible:outline-none focus:border-input focus-visible:border-input"
                        />
                      </div>
                    )}

                    {channel === "HOLD" && (
                      <div className="space-y-1.5 pt-1">
                        <label className="block text-xs font-medium text-foreground">
                          Reason for setting the item aside <span className="text-destructive">*</span>
                        </label>
                        <textarea
                          value={holdReason}
                          disabled={isProposalLocked || submitting}
                          onChange={(event) => setHoldReason(event.target.value)}
                          rows={2}
                          placeholder="Why is this item being placed on hold?"
                          className="w-full rounded-lg border border-input bg-background px-3 py-2 text-xs focus:outline-none focus-visible:outline-none focus:border-input focus-visible:border-input"
                        />
                      </div>
                    )}
                  </div>
                );
              })}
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
              className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm focus:outline-none focus-visible:outline-none focus:border-input focus-visible:border-input"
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
          {isOverAllocated ? (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-destructive/40 bg-destructive/10 p-3.5 text-sm text-destructive">
              <div className="flex items-center gap-2.5">
                <AlertCircle className="h-4 w-4 shrink-0 text-destructive" />
                <div>
                  <p className="font-semibold text-xs sm:text-sm">Too many items assigned</p>
                  <p className="text-xs text-destructive/90">
                    Checked in: {receivedQty} {receivedQty === 1 ? "item" : "items"}. Assigned across next steps: {totalAllocated}. Reduce the numbers to continue.
                  </p>
                </div>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={handleAutoFitAll}
                className="shrink-0 border-destructive/40 bg-background text-destructive hover:bg-destructive/10 text-xs"
              >
                <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
                Auto-fit to {receivedQty}
              </Button>
            </div>
          ) : totalAllocated === 0 && lineItems.length > 0 && !isProposalLocked ? (
            <div className="flex items-center gap-2.5 rounded-xl border border-border bg-muted/40 p-3.5 text-xs text-muted-foreground">
              <AlertCircle className="h-4 w-4 shrink-0 text-muted-foreground" />
              <span>Assign where each checked-in item should go above to send for approval.</span>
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
              Back to next steps
            </Button>

            <div className="flex w-full sm:w-auto items-center justify-end gap-3">
              {existingApproval?.status === "APPROVED" ? (
                <div className="flex items-center gap-2 text-xs font-medium text-success">
                  <CheckCircle2 className="h-4 w-4 text-success" />
                  <span>Next steps approved and stock updated</span>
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
                    Approve and update stock
                  </Button>
                </>
              ) : existingApproval?.status === "PENDING" ? (
                <p className="text-xs text-muted-foreground">
                  This suggestion is waiting for a manager&apos;s approval.
                </p>
              ) : canPropose ? (
                <Button
                  type="button"
                  onClick={handleSubmitProposal}
                  disabled={submitting || isOverAllocated || totalAllocated === 0}
                  isPending={submittingAction === "propose"}
                  loadingText="Sending for approval…"
                  className="w-full sm:w-auto min-w-[170px] text-xs font-semibold"
                >
                  <Send className="mr-1.5 h-3.5 w-3.5" />
                  Send for approval
                </Button>
              ) : (
                <p className="text-xs text-muted-foreground">
                  You can view these next steps, but you can&apos;t suggest changes.
                </p>
              )}
            </div>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
