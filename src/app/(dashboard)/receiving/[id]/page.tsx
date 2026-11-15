"use client";

import * as React from "react";
import { useParams, useRouter } from "next/navigation";
import { AppShell } from "@/components/layout/AppShell";
import { PageBackLink } from "@/components/ui/page-back-link";
import { PageErrorState } from "@/components/ui/page-error-state";
import { getResourceLoadError, type ResourceLoadState } from "@/lib/ui/resource-state";
import { formatWarehouseLocationLabel } from "@/lib/ui/display-labels";
import { isReceivingClosureEvent } from "@/lib/receiving/states";
import { PackageConditionPicker } from "@/components/receiving/PackageConditionPicker";
import { PhotoCapture, type CapturedPhoto } from "@/components/receiving/PhotoCapture";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { SearchableSelect } from "@/components/ui/searchable-select";
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from "@/components/ui/table";
import { type PackageCondition } from "@/lib/receiving/session";
import { AlertCircle, Check, ShieldAlert } from "lucide-react";
import { toast } from "sonner";
import { useUserPermission, useUserRole } from "@/components/layout/RoleContext";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { ReceivingWorkstationSkeleton } from "@/components/ui/skeleton";

interface SerializedEntry {
  serialNumber: string;
}

interface ReceivingLocationOption {
  id: string;
  code: string;
  name: string;
  zone: string;
  locationType: string;
}

export default function ReceivingWorkstationPage() {
  const params = useParams();
  const id = params?.id as string;
  const router = useRouter();
  const role = useUserRole();
  const canConfirmReceiving = useUserPermission(PERMISSIONS.RECEIVING_CONFIRM);

  const [rma, setRma] = React.useState<any>(null);
  const [legacyRecovery, setLegacyRecovery] = React.useState<any>(null);
  const [legacyReopenReason, setLegacyReopenReason] = React.useState("");
  const [legacyReopening, setLegacyReopening] = React.useState(false);
  const [loadState, setLoadState] = React.useState<ResourceLoadState>({ status: "loading" });
  const loading = loadState.status === "loading";
  const loadError = getResourceLoadError(loadState);
  const [submitting, setSubmitting] = React.useState(false);
  const requestId = React.useRef(0);
  const [loadRetry, setLoadRetry] = React.useState(0);

  // Receiving Session Inputs
  const [receivingLocationId, setReceivingLocationId] = React.useState("");
  const [receivingLocations, setReceivingLocations] = React.useState<ReceivingLocationOption[]>([]);
  const [locationsLoadState, setLocationsLoadState] = React.useState<ResourceLoadState>({ status: "loading" });
  const locationsLoading = locationsLoadState.status === "loading";
  const locationsUnavailable = locationsLoadState.status === "unavailable" || locationsLoadState.status === "restricted";
  const [packageCount, setPackageCount] = React.useState<number | "">(1);
  const [packageCondition, setPackageCondition] = React.useState<PackageCondition | "">("");
  const [receivingNotes, setReceivingNotes] = React.useState("");
  const [closureReason, setClosureReason] = React.useState("");

  // Line item received counts and condition
  const [receivedQtys, setReceivedQtys] = React.useState<Record<string, number>>({});
  const [discrepancyReasons, setDiscrepancyReasons] = React.useState<Record<string, string>>({});
  const [serialsMap, setSerialsMap] = React.useState<Record<string, SerializedEntry[]>>({});

  // Photos
  const [photos, setPhotos] = React.useState<CapturedPhoto[]>([]);

  React.useEffect(() => {
    let mounted = true;

    void fetch("/api/locations")
      .then((response) => {
        if (!response.ok) throw new Error("Couldn't load work areas. Try again.");
        return response.json();
      })
      .then((data: { locations?: ReceivingLocationOption[] }) => {
        if (mounted) {
          setReceivingLocations(
            (data.locations || []).filter((location) => location.locationType === "RECEIVING")
          );
          setLocationsLoadState({ status: "ready" });
        }
      })
      .catch(() => {
        if (mounted) setLocationsLoadState({ status: "unavailable" });
      });

    return () => {
      mounted = false;
    };
  }, []);

  React.useEffect(() => {
    const currentRequestId = ++requestId.current;
    async function loadRma() {
      try {
        setLoadState({ status: "loading" });
        const res = await fetch(`/api/rma/${id}`);
        if (res.ok) {
          const json = await res.json();
          if (currentRequestId !== requestId.current) return;
          setRma(json.data);
          const recoveryRes = await fetch(`/api/receiving/legacy/${id}`);
          if (currentRequestId !== requestId.current) return;
          if (recoveryRes.ok) {
            const recoveryJson = await recoveryRes.json();
            setLegacyRecovery(recoveryJson.data);
          } else {
            setLegacyRecovery({
              state: "ADMIN_REVIEW_REQUIRED",
              reason: "Receiving was reopened after inspection and disposition activity was confirmed.",
            });
          }

          // Start at zero: the operator records only the units physically counted.
          const initQtys: Record<string, number> = {};
          const initSerials: Record<string, SerializedEntry[]> = {};

          json.data?.lineItems?.forEach((l: any) => {
            initQtys[l.id] = 0;
            if (l.isSerialized) initSerials[l.id] = [];
          });

          setReceivedQtys(initQtys);
          setSerialsMap(initSerials);
          setLoadState({ status: "ready" });
        } else {
          if (currentRequestId !== requestId.current) return;
          setLoadState({
            status: "unavailable",
            message: "Couldn't load this return. Go back to the check-in list and try again.",
          });
        }
      } catch (err) {
        if (currentRequestId !== requestId.current) return;
        console.error("Failed to load RMA details:", err);
        setLoadState({
          status: "unavailable",
          message: "Couldn't load this return. Go back to the check-in list and try again.",
        });
      }
    }
    if (id) loadRma();
    return () => {
      requestId.current += 1;
    };
  }, [id, loadRetry]);

  const updateReceivedQty = (lineId: string, qty: number, isSerialized: boolean) => {
    const validQty = Math.max(0, qty);
    setReceivedQtys((prev) => ({ ...prev, [lineId]: validQty }));

    if (isSerialized) {
      setSerialsMap((prev) => {
        const currentList = prev[lineId] || [];
        if (currentList.length >= validQty) {
          // Keep extra entries so lowering then raising the quantity doesn't
          // wipe serial numbers the user already typed.
          return prev;
        }
        const added = Array.from({ length: validQty - currentList.length }, () => ({
          serialNumber: "",
        }));
        return { ...prev, [lineId]: [...currentList, ...added] };
      });
    }
  };

  const updateSerialEntry = (
    lineId: string,
    index: number,
    field: "serialNumber",
    val: string
  ) => {
    setSerialsMap((prev) => {
      const lineSerials = [...(prev[lineId] || [])];
      lineSerials[index] = {
        ...lineSerials[index],
        [field]: val.trim().toUpperCase(),
      };
      return { ...prev, [lineId]: lineSerials };
    });
  };

  const handleConfirmReceiving = async () => {
    if (!rma || submitting) return;
    if (!receivingLocationId) {
      toast.error("Choose a work area before checking in the package.");
      document.getElementById("receivingLocationId")?.focus();
      return;
    }
    if (packageCount === "" || !Number.isInteger(packageCount) || packageCount < 1) {
      toast.error("Enter how many packages arrived.");
      document.getElementById("packageCount")?.focus();
      return;
    }
    if (!packageCondition) {
      toast.error("Choose the package condition before checking it in.");
      return;
    }
    const lineWithUnexplainedDifference = rma.lineItems?.find((line: any) => {
      const expectedRemaining = Math.max(0, line.expectedQuantity - (line.receivedQuantity ?? 0));
      const quantityReceived = receivedQtys[line.id] ?? 0;
      return quantityReceived !== expectedRemaining && !discrepancyReasons[line.id]?.trim();
    });
    if (lineWithUnexplainedDifference) {
      toast.error(`Add a reason for the quantity difference on item ${lineWithUnexplainedDifference.lineNumber}.`);
      return;
    }
    const lineWithMissingSerial = rma.lineItems?.find((line: any) => {
      if (!line.isSerialized) return false;
      const quantityReceived = receivedQtys[line.id] ?? 0;
      if (quantityReceived === 0) return false;
      const serials = (serialsMap[line.id] ?? []).slice(0, quantityReceived);
      return serials.length !== quantityReceived || serials.some((entry) => !entry.serialNumber?.trim());
    });
    if (lineWithMissingSerial) {
      toast.error(`Enter a serial number for each unit received on item ${lineWithMissingSerial.lineNumber}.`);
      return;
    }
    try {
      setSubmitting(true);

      const itemsPayload = rma.lineItems.map((line: any) => {
        const qtyReceived = receivedQtys[line.id] ?? 0;
        const expectedRemaining = Math.max(0, line.expectedQuantity - (line.receivedQuantity ?? 0));
        const serializedUnits = line.isSerialized
          ? (serialsMap[line.id] ?? []).slice(0, qtyReceived)
          : undefined;

        return {
          rmaLineItemId: line.id,
          quantityReceived: qtyReceived,
          discrepancyReason:
            qtyReceived !== expectedRemaining ? discrepancyReasons[line.id]?.trim() || undefined : undefined,
          serializedUnits,
        };
      });

      const res = await fetch("/api/receiving", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rmaId: rma.id,
          receivingLocationId,
          packageCount,
          packageCondition,
          receivingNotes: receivingNotes || undefined,
          photoAttachments: photos.map((p) => ({
            fileName: p.fileName,
            fileKey: p.fileKey,
            mimeType: p.mimeType,
            fileSizeBytes: p.fileSizeBytes,
          })),
          items: itemsPayload,
        }),
      });

      const json = await res.json();
      if (!res.ok) {
        const errorMsg = json.details?.fieldErrors
          ? Object.entries(json.details.fieldErrors)
              .map(([field, errs]) => `${field}: ${(errs as string[]).join(", ")}`)
              .join("; ") || json.error
          : json.error || "Couldn't finish check-in. Try again.";
        throw new Error(errorMsg);
      }

      toast.success("Check-in saved.");
      router.push(`/rma/${rma.id}`);
    } catch (err: any) {
      toast.error(err.message || "Couldn't finish check-in. Try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleCloseReceiving = async () => {
    if (!rma || submitting) return;
    const remainingQuantity = (rma.lineItems || []).reduce(
      (sum: number, line: any) =>
        sum + Math.max(0, line.expectedQuantity - (line.receivedQuantity ?? 0)),
      0
    );
    if (remainingQuantity > 0 && !closureReason.trim()) {
      toast.error("Add a reason for finishing check-in with items still expected.");
      return;
    }
    try {
      setSubmitting(true);
      const res = await fetch("/api/receiving/close", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rmaId: rma.id, reason: closureReason.trim() || undefined }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Couldn't finish check-in. Try again.");
      toast.success("Check-in finished.");
      router.push(`/rma/${rma.id}`);
    } catch (err: any) {
      toast.error(err.message || "Couldn't finish check-in. Try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleReopenLegacyReceiving = async () => {
    if (!legacyReopenReason.trim()) {
      toast.error("Tell us why this earlier check-in needs to be reopened.");
      return;
    }
    try {
      setLegacyReopening(true);
      const res = await fetch("/api/receiving/reopen-legacy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rmaId: rma.id, reason: legacyReopenReason.trim() }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Couldn't reopen this check-in. Try again.");
      toast.success("Check-in reopened.");
      router.push(`/rma/${rma.id}`);
    } catch (err: any) {
      toast.error(err.message || "Couldn't reopen this check-in. Try again.");
    } finally {
      setLegacyReopening(false);
    }
  };

  if (loading) {
    return (
      <AppShell>
        <ReceivingWorkstationSkeleton />
      </AppShell>
    );
  }

  if (!rma) {
    return (
      <AppShell>
        <PageErrorState
          className="my-6"
          title="Return unavailable"
          description={loadError || "Couldn't load this return. Try again or return to check-in."}
          actions={
            <>
              <Button onClick={() => setLoadRetry((attempt) => attempt + 1)}>Try again</Button>
              <PageBackLink href="/receiving" label="Back to check-in list" className="mt-0 w-full justify-center sm:w-auto" />
            </>
          }
        />
      </AppShell>
    );
  }

  const receivingClosed =
    legacyRecovery?.state === "CLOSED" ||
    (rma.statusHistory || []).some(isReceivingClosureEvent);
  if (receivingClosed) {
    return (
      <AppShell>
        <div className="mx-auto flex max-w-xl flex-col gap-4 rounded-lg border border-border p-6 text-center">
          <h1 className="type-state-title">Check-in complete</h1>
          <p className="text-sm text-muted-foreground">
            This return is ready for an item check. No more items can be added.
          </p>
          <Button variant="outline" onClick={() => router.push(`/rma/${rma.id}`)}>
            View return
          </Button>
        </div>
      </AppShell>
    );
  }

  if (rma.status === "INSPECTION_IN_PROGRESS") {
    const reopenable = legacyRecovery?.state === "REOPENABLE";
    return (
      <AppShell>
        <div className="mx-auto flex max-w-xl flex-col gap-4 rounded-lg border border-border p-6">
          <h1 className="type-state-title">Earlier check-in needs review</h1>
          {reopenable && canConfirmReceiving ? (
            <>
              <p className="text-sm text-muted-foreground">
                No item check or next step is recorded. An authorized staff member can reopen this check-in, confirm the item counts, and save it.
              </p>
              <Input
                aria-label="Why reopen this check-in?"
                placeholder="Why does this check-in need to be reopened?"
                value={legacyReopenReason}
                onChange={(event) => setLegacyReopenReason(event.target.value)}
                maxLength={1000}
              />
              <Button onClick={handleReopenLegacyReceiving} isPending={legacyReopening} loadingText="Reopening check-in…">
                Reopen check-in
              </Button>
            </>
          ) : (
            <p role="alert" className="text-sm text-destructive">
              {reopenable && !canConfirmReceiving
                ? "You can view this earlier check-in, but you can't reopen it."
                : `A manager needs to review this${legacyRecovery?.reason ? `: ${legacyRecovery.reason}.` : "."} This return can't be reopened here.`}
            </p>
          )}
          <Button variant="outline" onClick={() => router.push(`/rma/${rma.id}`)}>
            View return
          </Button>
        </div>
      </AppShell>
    );
  }

  const remainingQuantity = (rma.lineItems || []).reduce(
    (sum: number, line: any) =>
      sum + Math.max(0, line.expectedQuantity - (line.receivedQuantity ?? 0)),
    0
  );

  return (
    <AppShell>
      <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6 pb-12">
        <div className="flex min-w-0 flex-col items-start gap-3">
          <PageBackLink href="/receiving" label="Back to check-in list" />
          <div className="min-w-0">
            <h1 className="type-page-title">
              {rma.status === "RECEIVED" ? "Continue check-in" : "Check in return"} —{" "}
              <span className="break-all font-mono">{rma.rmaNumber}</span>
            </h1>
          </div>
        </div>

        {!canConfirmReceiving && (
          <p className="rounded-md border border-border bg-muted/30 p-3 text-sm text-muted-foreground">
            You can view this check-in, but you can&apos;t add items, finish it, or reopen it.
          </p>
        )}

        <fieldset disabled={!canConfirmReceiving} className="contents">
        {/* Package intake */}
        <Card>
          <CardHeader>
            <CardTitle>Package details</CardTitle>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label htmlFor="receivingLocationId" className="block text-sm font-medium">Work area</label>
                <SearchableSelect
                  id="receivingLocationId"
                  name="receivingLocationId"
                  value={receivingLocationId}
                  onChange={(val) => setReceivingLocationId(val)}
                  disabled={locationsLoading || locationsUnavailable || receivingLocations.length === 0}
                  required
                  placeholder={locationsLoading ? "Loading areas..." : "Choose an area"}
                  searchPlaceholder="Search work areas..."
                  options={receivingLocations.map((location) => ({
                    value: location.id,
                    label: formatWarehouseLocationLabel(location),
                  }))}
                />
                {locationsUnavailable && <p role="alert" className="text-sm text-destructive">Couldn&apos;t load work areas. Reload the page to try again.</p>}
                {!locationsLoading && !locationsUnavailable && receivingLocations.length === 0 && <p className="text-sm text-muted-foreground">No work areas are available.</p>}
              </div>

              <div className="space-y-1.5">
                <label htmlFor="packageCount" className="block text-sm font-medium">Number of packages</label>
                <Input
                  id="packageCount"
                  type="number"
                  min="1"
                  value={packageCount}
                  onChange={(e) => setPackageCount(e.target.value === "" ? "" : Number(e.target.value))}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="block text-sm font-medium">Package condition</span>
              <PackageConditionPicker value={packageCondition} onChange={setPackageCondition} />
            </div>

            <div className="space-y-1.5">
              <span className="block text-sm font-medium">Package condition photos</span>
              <PhotoCapture photos={photos} onChange={setPhotos} />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="receiving-notes" className="block text-sm font-medium">
                Notes about this delivery <span className="font-normal text-muted-foreground">(optional)</span>
              </label>
              <Input
                id="receiving-notes"
                value={receivingNotes}
                onChange={(e) => setReceivingNotes(e.target.value)}
                placeholder="Anything the next person should know"
              />
            </div>
          </CardContent>
        </Card>

        {/* Line verification */}
        <Card>
          <CardHeader className="pb-4">
            <CardTitle>Check the items</CardTitle>
          </CardHeader>
          <Table caption="Items checked in for this return" className="min-w-[60rem]">
            <colgroup>
              <col className="w-16" />
              <col className="w-48" />
              <col className="w-44" />
              <col className="min-w-[16rem]" />
              <col className="w-32" />
              <col className="w-36" />
              <col className="w-44" />
            </colgroup>
            <TableHeader>
              <TableRow>
                <TableHead className="text-center">#</TableHead>
                <TableHead>Item ID</TableHead>
                <TableHead>eBay item number</TableHead>
                <TableHead>Item name</TableHead>
                <TableHead className="text-center">Still expected</TableHead>
                <TableHead className="text-center">Checked in</TableHead>
                <TableHead className="text-center">Difference</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rma.lineItems?.map((line: any) => {
                const received = receivedQtys[line.id] ?? 0;
                const expectedRemaining = Math.max(0, line.expectedQuantity - (line.receivedQuantity ?? 0));
                const diff = received - expectedRemaining;
                const isSerialized = !!line.isSerialized;
                return (
                  <React.Fragment key={line.id}>
                    <TableRow>
                      <TableCell className="text-center font-mono tabular-nums text-muted-foreground">{line.lineNumber}</TableCell>
                      <TableCell className="font-mono text-sm font-medium">
                        <span className="block truncate" title={line.sku}>{line.sku}</span>
                      </TableCell>
                      <TableCell className="font-mono text-sm">
                        <span className="block truncate" title={line.itemId || undefined}>{line.itemId || "—"}</span>
                      </TableCell>
                      <TableCell className="text-sm">
                        <span className="block break-words" title={line.title}>{line.title}</span>
                      </TableCell>
                      <TableCell className="text-center font-medium tabular-nums">{expectedRemaining}</TableCell>
                      <TableCell className="text-center tabular-nums">
                        <Input
                          type="number"
                          min="0"
                          inputMode="numeric"
                          aria-label={`Units checked in for item ${line.lineNumber}`}
                          className="mx-auto h-9 w-24 text-center text-sm font-medium tabular-nums"
                          value={received}
                          onFocus={(e) => e.target.select()}
                          onChange={(e) => {
                            const cleaned = e.target.value.replace(/^0+(?=\d)/, "");
                            updateReceivedQty(line.id, parseInt(cleaned, 10) || 0, isSerialized);
                          }}
                        />
                      </TableCell>
                      <TableCell className="text-center">
                        {diff === 0 ? (
                          <span className="inline-flex items-center justify-center gap-1.5 text-xs font-medium text-success">
                            <Check aria-hidden="true" className="size-3.5" />
                            Counts match
                          </span>
                        ) : diff < 0 ? (
                          <span className="inline-flex items-center justify-center gap-1.5 text-xs font-medium text-warning">
                            <span className="size-1.5 shrink-0 rounded-full bg-warning" aria-hidden="true" />
                            Missing {Math.abs(diff)}
                          </span>
                        ) : (
                          <span className="inline-flex items-center justify-center gap-1.5 text-xs font-medium text-destructive">
                            <span className="size-1.5 shrink-0 rounded-full bg-destructive" aria-hidden="true" />
                            Extra +{diff}
                          </span>
                        )}
                      </TableCell>
                    </TableRow>

                    {diff !== 0 && (
                      <TableRow className="border-t-0 bg-muted/20 hover:bg-muted/30">
                        <TableCell colSpan={7} className="py-2.5 px-4">
                          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                            <div className="flex items-center gap-1.5 shrink-0 text-xs font-medium text-foreground">
                              <AlertCircle className={`size-3.5 ${diff > 0 ? "text-destructive" : "text-warning"}`} aria-hidden="true" />
                              <span>Reason for {diff > 0 ? `extra +${diff}` : `missing ${Math.abs(diff)}`} item:</span>
                            </div>
                            <Input
                              aria-label={`Why the item count differs for item ${line.lineNumber}`}
                              value={discrepancyReasons[line.id] || ""}
                              placeholder="Explain why the physical count differs from expected"
                              onChange={(event) =>
                                setDiscrepancyReasons((current) => ({
                                  ...current,
                                  [line.id]: event.target.value,
                                }))
                              }
                              className="h-8 max-w-xl text-xs bg-background"
                              required
                            />
                          </div>
                        </TableCell>
                      </TableRow>
                    )}

                    {isSerialized && received > 0 && (
                      <TableRow className="bg-muted/30">
                        <TableCell colSpan={7} className="p-3">
                          <div className="mb-2 text-sm font-medium">
                            Serial numbers · {received} needed
                          </div>
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            {Array.from({ length: received }).map((_, idx) => {
                              const entry = serialsMap[line.id]?.[idx] || { serialNumber: "" };

                              return (
                                <div key={idx} className="flex flex-col gap-2 rounded-md border border-border bg-background p-3 text-sm">
                                  <div className="flex items-center justify-between font-mono text-xs font-medium">
                                    <span>Item {idx + 1}</span>
                                    <span className="text-muted-foreground">Serial number</span>
                                  </div>
                                  <Input
                                    aria-label={`Serial number for item ${line.lineNumber}, item ${idx + 1}`}
                                    value={entry.serialNumber || ""}
                                    onChange={(e) => updateSerialEntry(line.id, idx, "serialNumber", e.target.value)}
                                    required
                                    className="h-9 font-mono text-sm"
                                  />
                                </div>
                              );
                            })}
                          </div>
                        </TableCell>
                      </TableRow>
                    )}
                  </React.Fragment>
                );
              })}
            </TableBody>
          </Table>
        </Card>

        {/* Items stay aside until checked */}
        <div className="flex items-start gap-3 rounded-lg border border-primary/20 bg-primary/[0.03] p-4 text-sm">
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
          <div>
            <div className="font-medium">Items will be set aside until their item check is complete.</div>
          </div>
        </div>

        </fieldset>

        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <Button variant="outline" onClick={() => router.back()} className="sm:w-auto">
            Cancel
          </Button>
          {canConfirmReceiving && <Button onClick={handleConfirmReceiving} isPending={submitting} loadingText="Saving check-in…" className="gap-2 px-6 sm:w-auto">
            <Check className="h-4 w-4" aria-hidden="true" />
            Confirm check-in
          </Button>}
        </div>

        {canConfirmReceiving && rma.status === "RECEIVED" && (
          <Card>
            <CardHeader>
              <CardTitle>Finish check-in</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-sm text-muted-foreground">
                {remainingQuantity > 0
                  ? `${remainingQuantity} expected ${remainingQuantity === 1 ? "item is" : "items are"} missing. Finishing check-in will record this and send the return for an item check.`
                  : "Count all packages before finishing check-in."}
              </p>
              <label className="block space-y-1.5">
                <span className="text-sm font-medium">Reason for finishing</span>
                <Input
                  aria-label="Why is this check-in ending?"
                  value={closureReason}
                  onChange={(event) => setClosureReason(event.target.value)}
                  placeholder="For example: remaining units never arrived"
                  maxLength={1000}
                />
              </label>
              <div className="flex justify-end">
                <Button onClick={handleCloseReceiving} isPending={submitting} loadingText="Finishing check-in…">
                  Finish check-in and start item check
                </Button>
              </div>
            </CardContent>
          </Card>
        )}
      </div>
    </AppShell>
  );
}
