"use client";

import * as React from "react";
import { useParams, useRouter } from "next/navigation";
import { AppShell } from "@/components/layout/AppShell";
import { getResourceLoadError, type ResourceLoadState } from "@/lib/ui/resource-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import {
  ShieldAlert,
  ArrowLeft,
  CheckCircle2,
  Layers,
  AlertCircle,
} from "lucide-react";

const CHANNEL_LOCATIONS = {
  RESTOCK: "b0000001-0000-0000-0000-000000000006",
  RELIST: "b0000001-0000-0000-0000-000000000006",
  RETURN_TO_VENDOR: "b0000001-0000-0000-0000-000000000018",
  REPAIR: "b0000001-0000-0000-0000-000000000016",
  SCRAP: "b0000001-0000-0000-0000-000000000019",
  HOLD: "b0000001-0000-0000-0000-000000000003",
} as const;

type DispositionChannel = keyof typeof CHANNEL_LOCATIONS;
type ChannelQuantities = Record<DispositionChannel, number>;

const DISPOSITION_CHANNELS: DispositionChannel[] = [
  "RESTOCK",
  "RELIST",
  "RETURN_TO_VENDOR",
  "REPAIR",
  "SCRAP",
  "HOLD",
];

const CHANNEL_LABELS: Record<DispositionChannel, string> = {
  RESTOCK: "Restock",
  RELIST: "Relist on eBay",
  RETURN_TO_VENDOR: "Return to vendor",
  REPAIR: "Repair",
  SCRAP: "Scrap",
  HOLD: "Hold",
};

const emptyChannelQuantities = (): ChannelQuantities => ({
  RESTOCK: 0,
  RELIST: 0,
  RETURN_TO_VENDOR: 0,
  REPAIR: 0,
  SCRAP: 0,
  HOLD: 0,
});

function formatDisplayText(value: string) {
  const label = value.replace(/_/g, " ").toLowerCase();
  if (label.length === 1) return label.toUpperCase();
  return label.charAt(0).toUpperCase() + label.slice(1);
}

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
  const [canPropose, setCanPropose] = React.useState(false);
  const [canApprove, setCanApprove] = React.useState(false);
  const [loadState, setLoadState] = React.useState<ResourceLoadState>({ status: "loading" });
  const loading = loadState.status === "loading";
  const [submitting, setSubmitting] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const loadError = getResourceLoadError(loadState);
  const [successMessage, setSuccessMessage] = React.useState<string | null>(null);
  const requestId = React.useRef(0);

  const [lineAllocations, setLineAllocations] = React.useState<Record<string, ChannelQuantities>>({});
  const [serializedUnitChannels, setSerializedUnitChannels] = React.useState<
    Record<string, Record<string, DispositionChannel>>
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
        if (!response.ok) throw new Error("We couldn't load vendors. Please try again.");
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
          setIsViewerInspector(Boolean(json.data?.isViewerInspector));
          setIsViewerRequester(Boolean(json.data?.isViewerRequester));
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
              message: "We couldn't load this return. Refresh the page or go back to the disposition queue.",
            });
          }
        }
      } catch (e) {
        if (currentRequestId !== requestId.current) return;
        console.error("Load error:", e);
        setLoadState({
          status: "unavailable",
          message: "We couldn't load this return. Refresh the page or go back to the disposition queue.",
        });
      }
    }
    if (id) load();
    return () => {
      requestId.current += 1;
    };
  }, [id]);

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
    if (hasChannel("RETURN_TO_VENDOR") && (!vendorId || !vendorRmaNumber.trim())) {
      setErrorMessage("Choose a vendor and enter its return number before submitting.");
      return;
    }
    if (hasChannel("REPAIR") && (!repairWorkOrderId.trim() || !repairTechnicianId.trim())) {
      setErrorMessage("Add the repair order number and assign a technician before submitting.");
      return;
    }
    if (hasChannel("SCRAP") && !scrapReason.trim()) {
      setErrorMessage("Tell us why these items should be disposed of before submitting.");
      return;
    }
    if (hasChannel("HOLD") && !holdReason.trim()) {
      setErrorMessage("Tell us why these items should be put on hold before submitting.");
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
            targetLocationId: CHANNEL_LOCATIONS[channel],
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
        throw new Error("Assign at least one item to a destination before submitting.");
      }

      const propRes = await fetch("/api/disposition", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rmaId: rma.id, items }),
      });

      if (!propRes.ok) {
        const err = await propRes.json();
        throw new Error(err.error || "We couldn't submit the proposal. Please try again.");
      }

      const json = await propRes.json();
      setExistingApproval({
        id: json.data.dispositionApprovalId,
        status: "PENDING",
        items,
      });
      setIsViewerRequester(true);
      setSuccessMessage("Proposal sent for approval. Inventory updates after a manager approves it.");
    } catch (e: any) {
      console.error("Proposal submission error:", e);
      setErrorMessage(e.message || "We couldn't submit the proposal. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleApprove = async () => {
    if (!existingApproval?.id || !canApprove || isOverAllocated || isViewerInspector || isViewerRequester) return;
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
        throw new Error(err.error || "We couldn't approve this proposal. Please try again.");
      }

      router.push("/disposition");
    } catch (e: any) {
      console.error("Approval error:", e);
      setErrorMessage(e.message || "We couldn't approve this proposal. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleReject = async () => {
    if (!existingApproval?.id || !canApprove || isViewerInspector || isViewerRequester) return;
    if (!rejectionReason.trim()) {
      setErrorMessage("Add a reason before rejecting this proposal.");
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
        throw new Error(err.error || "We couldn't reject this proposal. Please try again.");
      }

      router.push("/disposition");
    } catch (e: any) {
      console.error("Reject error:", e);
      setErrorMessage(e.message || "We couldn't reject this proposal. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <AppShell>
        <div role="status" className="mx-auto flex max-w-lg items-center justify-center rounded-xl border bg-card px-6 py-10 text-center text-sm text-muted-foreground">
          Loading disposition review…
        </div>
      </AppShell>
    );
  }

  if (!rma) {
    return (
      <AppShell>
        <div className="mx-auto max-w-lg rounded-xl border bg-card p-6 text-center">
          <h1 className="text-xl font-medium">Return unavailable</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {loadError || "We couldn't load this return. Refresh the page and try again."}
          </p>
          <Button className="mt-4" variant="outline" onClick={() => router.push("/disposition")}>
            Back to disposition queue
          </Button>
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell>
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="icon" aria-label="Back to disposition review" onClick={() => router.push("/disposition")}>
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <div>
            <h1 className="text-2xl font-medium tracking-tight">Disposition review <span className="font-mono text-muted-foreground">{rma.rmaNumber}</span></h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {rma.ebayAccount?.accountName || "eBay Seller"} · {receivedQty} received {receivedQty === 1 ? "unit" : "units"}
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
          <div className="flex items-center gap-2 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-800 dark:text-emerald-200">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{successMessage}</span>
          </div>
        )}

        {existingApproval?.status === "APPROVED" && (
          <div className="flex items-start gap-3 rounded-md border border-emerald-500/30 bg-emerald-500/10 p-4 text-emerald-900 dark:text-emerald-200">
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700 dark:text-emerald-300" />
            <div>
              <div className="font-semibold text-sm">Disposition approved</div>
              <div className="mt-1 text-sm text-emerald-800 dark:text-emerald-200">
                Inventory is up to date.
                {existingApproval.approvedByUser?.name ? ` Approved by ${existingApproval.approvedByUser.name}.` : ""}
              </div>
            </div>
          </div>
        )}

        {existingApproval?.status === "PENDING" && (
          <div className="flex items-start gap-3 rounded-md border border-amber-500/30 bg-amber-500/10 p-4 text-amber-950 dark:text-amber-200">
            <Layers className="mt-0.5 h-5 w-5 shrink-0 text-amber-700 dark:text-amber-300" />
            <div>
              <div className="font-semibold text-sm">Waiting for approval</div>
              <div className="mt-1 text-sm text-amber-900 dark:text-amber-200">
                Waiting for supervisor approval before inventory changes.
              </div>
            </div>
          </div>
        )}

        {/* SoD Red Banner Warning */}
        {isViewerInspector && (
          <div className="flex items-start gap-3 rounded-md border border-destructive/30 bg-destructive/10 p-4 text-destructive">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" />
            <div>
              <div className="font-semibold text-sm">Waiting for supervisor approval</div>
              <div className="mt-1 text-sm">
                You inspected this return, so you can submit a disposition but cannot approve it. Ask a supervisor to review it.
              </div>
            </div>
          </div>
        )}

        {isViewerRequester && !isViewerInspector && (
          <div className="flex items-start gap-3 rounded-md border border-destructive/30 bg-destructive/10 p-4 text-destructive">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" />
            <div>
              <div className="font-semibold text-sm">Another approver is needed</div>
              <div className="mt-1 text-sm">
                You submitted this proposal, so you can't approve it. Ask another authorized supervisor to review it.
              </div>
            </div>
          </div>
        )}

        <Card className={isOverAllocated ? "border-destructive/40 bg-destructive/5" : ""}>
          <CardHeader>
            <CardTitle className="flex items-center justify-between text-base font-medium">
              <span>Choose a destination for each item</span>
              <span className={`font-mono text-sm tabular-nums ${isOverAllocated ? "text-destructive" : "text-muted-foreground"}`}>
                {totalAllocated} of {receivedQty} units allocated
              </span>
            </CardTitle>
            <p className="text-sm text-muted-foreground">
              Assign each received item to a destination. Allocations cannot exceed the received quantity for that item.
            </p>
          </CardHeader>
          <CardContent className="space-y-4">
            {lineItems.length === 0 && (
              <p className="rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-900 dark:text-amber-200">
                This RMA has no item lines to allocate.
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
                    <div>
                      <h2 className="text-base font-medium">
                        {line.sku || `Item ${index + 1}`}
                        {line.title ? <span className="ml-2 font-normal text-muted-foreground">{line.title}</span> : null}
                      </h2>
                      <p className="text-sm text-muted-foreground">
                        Received {received} of {Number(line.expectedQuantity) || 0} expected
                      </p>
                    </div>
                    <p className={`text-sm font-medium tabular-nums ${overAllocated ? "text-destructive" : "text-muted-foreground"}`}>
                      {allocated} / {received} allocated
                    </p>
                  </div>

                  {inspection && (
                    <div className="rounded-md bg-muted/40 p-3 text-sm">
                      <div className="flex flex-wrap gap-x-4 gap-y-1">
                        <span>Grade: <strong>{inspection.appearanceGrade ? formatDisplayText(inspection.appearanceGrade) : "Not recorded"}</strong></span>
                        <span>Function: <strong>{inspection.functionalStatus ? formatDisplayText(inspection.functionalStatus) : "Not recorded"}</strong></span>
                        <span>Inspector recommendation: <strong>{inspection.recommendedDisposition ? CHANNEL_LABELS[inspection.recommendedDisposition as DispositionChannel] || formatDisplayText(inspection.recommendedDisposition) : "Not recorded"}</strong></span>
                        {inspection.inspector?.email && <span>Inspector: {inspection.inspector.email}</span>}
                      </div>
                      {inspection.inspectorNotes && <p className="mt-2 text-muted-foreground">{inspection.inspectorNotes}</p>}
                    </div>
                  )}

                  {line.isSerialized ? (
                    <div className="space-y-2">
                      <p className="text-sm font-medium">Choose where each scanned unit should go.</p>
                      {availableUnits.length > 0 ? availableUnits.map((unit: any) => (
                        <div key={unit.id} className="grid items-center gap-2 sm:grid-cols-[minmax(0,1fr)_220px]">
                          <span className="truncate font-mono text-xs">{unit.serialNumber || unit.id}</span>
                          <select
                            aria-label={`Destination for ${unit.serialNumber || unit.id}`}
                            value={serializedUnitChannels[line.id]?.[unit.id] || ""}
                            disabled={isProposalLocked || submitting}
                            onChange={(event) => updateSerializedChannel(line.id, unit.id, event.target.value)}
                            className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            <option value="">Unassigned</option>
                            {DISPOSITION_CHANNELS.map((channel) => (
                              <option key={channel} value={channel}>{CHANNEL_LABELS[channel]}</option>
                            ))}
                          </select>
                        </div>
                      )) : (
                        <p role="alert" className="rounded-md bg-amber-500/10 p-3 text-sm text-amber-900 dark:text-amber-200">
                          No received items have a serial number yet. Add serial numbers during receiving before choosing a destination.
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
                            aria-label={`${CHANNEL_LABELS[channel]} quantity for ${line.sku || `item ${index + 1}`}`}
                          />
                        </label>
                      ))}
                    </div>
                  )}

                  <div className="space-y-1">
                    <div className="flex justify-between text-xs text-muted-foreground">
                      <span>Allocated</span>
                      <span>{allocated} / {received}</span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-muted">
                      <div
                        className={`h-full ${overAllocated ? "bg-destructive" : "bg-emerald-600 dark:bg-emerald-400"}`}
                        style={{ width: `${received > 0 ? Math.min(100, (allocated / received) * 100) : 0}%` }}
                      />
                    </div>
                    {overAllocated && (
                      <p className="text-sm text-destructive">Reduce this item&apos;s allocation to {received} units or fewer.</p>
                    )}
                  </div>
                </section>
              );
            })}
          </CardContent>
        </Card>

        {(hasChannel("RELIST") || hasChannel("RETURN_TO_VENDOR") || hasChannel("REPAIR") || hasChannel("SCRAP") || hasChannel("HOLD")) && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base font-medium">Destination details</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2">
              {hasChannel("RELIST") && (
                <div className="space-y-2 sm:col-span-2 sm:grid sm:grid-cols-2 sm:gap-3 sm:space-y-0">
                  <label className="space-y-2 text-sm font-medium">
                    eBay seller account ID
                    <Input
                      value={relistAccountId}
                      disabled={isProposalLocked || submitting}
                      onChange={(event) => setRelistAccountId(event.target.value)}
                    />
                  </label>
                  <label className="space-y-2 text-sm font-medium">
                    New eBay item ID (optional)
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
                    Vendor
                    <select
                      value={vendorId}
                      disabled={isProposalLocked || submitting || vendorsLoading}
                      onChange={(event) => setVendorId(event.target.value)}
                      className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <option value="">Select a vendor</option>
                      {vendors.map((vendor) => (
                        <option key={vendor.id} value={vendor.id}>{vendor.vendorName} ({vendor.vendorCode})</option>
                      ))}
                    </select>
                    {vendorsLoading && <span className="block text-xs text-muted-foreground">Loading vendors…</span>}
                    {vendorsUnavailable && <span role="alert" className="block text-xs text-destructive">We couldn't load vendors. Refresh the page to try again.</span>}
                    {!vendorsLoading && !vendorsUnavailable && vendors.length === 0 && <span className="block text-xs text-muted-foreground">No active vendors are available.</span>}
                  </label>
                  <label className="space-y-2 text-sm font-medium">
                    Vendor RMA number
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
                    Repair work order
                    <Input
                      value={repairWorkOrderId}
                      disabled={isProposalLocked || submitting}
                      onChange={(event) => setRepairWorkOrderId(event.target.value)}
                    />
                  </label>
                  <label className="space-y-2 text-sm font-medium">
                    Assigned technician ID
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
                  Scrap reason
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
                  Hold reason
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
            Reason for rejection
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
              Return to disposition queue
            </Button>
          ) : existingApproval?.status === "PENDING" && canApprove ? (
            <>
              <Button
                variant="outline"
                onClick={handleReject}
                disabled={submitting || isViewerInspector || isViewerRequester || !rejectionReason.trim()}
                className="w-full border-destructive/40 text-destructive hover:bg-destructive/5 sm:w-1/3"
              >
                Reject proposal
              </Button>
              <Button
                onClick={handleApprove}
                disabled={submitting || isOverAllocated || isViewerInspector || isViewerRequester}
                className="w-full font-semibold sm:w-2/3"
              >
                {submitting
                  ? "Approving…"
                  : isViewerInspector
                  ? "You cannot approve your own inspection"
                  : isViewerRequester
                  ? "You cannot approve your proposal"
                  : isOverAllocated
                  ? "Fix the quantity allocation first"
                  : "Approve and update inventory"}
              </Button>
            </>
          ) : existingApproval?.status === "PENDING" ? (
            <p className="w-full rounded-md border bg-muted/30 p-3 text-sm text-muted-foreground">
              This proposal is waiting for an authorized supervisor.
            </p>
          ) : canPropose ? (
            <Button
              onClick={handleSubmitProposal}
              disabled={submitting || isOverAllocated || totalAllocated === 0}
              className="w-full font-semibold"
            >
              {submitting
                ? "Submitting…"
                : isOverAllocated
                ? "Fix the quantity allocation first"
                : totalAllocated === 0
                ? "Allocate units to continue"
                : "Submit proposal"}
            </Button>
          ) : (
            <p className="w-full rounded-md border bg-muted/30 p-3 text-sm text-muted-foreground">
              You can view this disposition but cannot submit a proposal.
            </p>
          )}
        </div>
      </div>
    </AppShell>
  );
}
