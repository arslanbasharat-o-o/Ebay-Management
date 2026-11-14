"use client";

import * as React from "react";
import { useParams, useRouter } from "next/navigation";
import { AppShell } from "@/components/layout/AppShell";
import { getResourceLoadError, type ResourceLoadState } from "@/lib/ui/resource-state";
import { isReceivingClosureEvent } from "@/lib/receiving/states";
import { PackageConditionPicker } from "@/components/receiving/PackageConditionPicker";
import { PhotoCapture, type CapturedPhoto } from "@/components/receiving/PhotoCapture";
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
import { type PackageCondition } from "@/lib/receiving/session";
import { AlertCircle, Check, ShieldAlert, ArrowLeft } from "lucide-react";
import { useUserRole } from "@/components/layout/RoleContext";
import { hasPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";

interface SerializedEntry {
  serialNumber?: string;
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
  const canConfirmReceiving = role ? hasPermission(role, PERMISSIONS.RECEIVING_CONFIRM) : false;

  const [rma, setRma] = React.useState<any>(null);
  const [legacyRecovery, setLegacyRecovery] = React.useState<any>(null);
  const [legacyReopenReason, setLegacyReopenReason] = React.useState("");
  const [legacyReopening, setLegacyReopening] = React.useState(false);
  const [loadState, setLoadState] = React.useState<ResourceLoadState>({ status: "loading" });
  const loading = loadState.status === "loading";
  const loadError = getResourceLoadError(loadState);
  const [submitting, setSubmitting] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const requestId = React.useRef(0);

  // Receiving Session Inputs
  const [receivingLocationId, setReceivingLocationId] = React.useState("");
  const [receivingLocations, setReceivingLocations] = React.useState<ReceivingLocationOption[]>([]);
  const [locationsLoadState, setLocationsLoadState] = React.useState<ResourceLoadState>({ status: "loading" });
  const locationsLoading = locationsLoadState.status === "loading";
  const locationsUnavailable = locationsLoadState.status === "unavailable" || locationsLoadState.status === "restricted";
  const [packageCount, setPackageCount] = React.useState<number | "">("");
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
        if (!response.ok) throw new Error("We couldn't load receiving locations. Please try again.");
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
            if (l.isSerialized) {
              initSerials[l.id] = [];
            }
          });

          setReceivedQtys(initQtys);
          setSerialsMap(initSerials);
          setLoadState({ status: "ready" });
        } else {
          if (currentRequestId !== requestId.current) return;
          setLoadState({
            status: "unavailable",
            message: "We couldn't load this return. Go back to the receiving queue and try again.",
          });
        }
      } catch (err) {
        if (currentRequestId !== requestId.current) return;
        console.error("Failed to load RMA details:", err);
        setLoadState({
          status: "unavailable",
          message: "We couldn't load this return. Go back to the receiving queue and try again.",
        });
      }
    }
    if (id) loadRma();
    return () => {
      requestId.current += 1;
    };
  }, [id]);

  const updateReceivedQty = (lineId: string, qty: number, isSerialized: boolean) => {
    const validQty = Math.max(0, qty);
    setReceivedQtys((prev) => ({ ...prev, [lineId]: validQty }));

    if (isSerialized) {
      setSerialsMap((prev) => {
        const currentList = prev[lineId] || [];
        if (currentList.length < validQty) {
          const added = Array.from({ length: validQty - currentList.length }, () => ({
            serialNumber: "",
          }));
          return { ...prev, [lineId]: [...currentList, ...added] };
        } else {
          return { ...prev, [lineId]: currentList.slice(0, validQty) };
        }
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
    if (!rma) return;
    if (!receivingLocationId) {
      setErrorMessage("Choose a receiving dock before confirming the package.");
      return;
    }
    if (packageCount === "" || !Number.isInteger(packageCount) || packageCount < 1) {
      setErrorMessage("Enter how many packages arrived.");
      return;
    }
    if (!packageCondition) {
      setErrorMessage("Record the package's condition before confirming receipt.");
      return;
    }
    const lineWithUnexplainedDifference = rma.lineItems?.find((line: any) => {
      const expectedRemaining = Math.max(0, line.expectedQuantity - (line.receivedQuantity ?? 0));
      const quantityReceived = receivedQtys[line.id] ?? 0;
      return quantityReceived !== expectedRemaining && !discrepancyReasons[line.id]?.trim();
    });
    if (lineWithUnexplainedDifference) {
      setErrorMessage(`Add a reason for the quantity difference on item ${lineWithUnexplainedDifference.lineNumber}.`);
      return;
    }
    try {
      setSubmitting(true);
      setErrorMessage(null);

      const itemsPayload = rma.lineItems.map((line: any) => {
        const qtyReceived = receivedQtys[line.id] ?? 0;
        const expectedRemaining = Math.max(0, line.expectedQuantity - (line.receivedQuantity ?? 0));
        const serializedUnits = line.isSerialized ? serialsMap[line.id] : undefined;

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
      if (!res.ok) throw new Error(json.error || "We couldn't finish receiving. Please try again.");

      router.push(`/rma/${rma.id}`);
    } catch (err: any) {
      setErrorMessage(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleCloseReceiving = async () => {
    if (!rma) return;
    const remainingQuantity = (rma.lineItems || []).reduce(
      (sum: number, line: any) =>
        sum + Math.max(0, line.expectedQuantity - (line.receivedQuantity ?? 0)),
      0
    );
    if (remainingQuantity > 0 && !closureReason.trim()) {
      setErrorMessage("Add a reason for finishing intake with items still expected.");
      return;
    }
    try {
      setSubmitting(true);
      setErrorMessage(null);
      const res = await fetch("/api/receiving/close", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rmaId: rma.id, reason: closureReason.trim() || undefined }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "We couldn't finish receiving. Please try again.");
      router.push(`/rma/${rma.id}`);
    } catch (err: any) {
      setErrorMessage(err.message || "We couldn't finish receiving. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleReopenLegacyReceiving = async () => {
    if (!legacyReopenReason.trim()) {
      setErrorMessage("Tell us why this older receipt needs to be reopened.");
      return;
    }
    try {
      setLegacyReopening(true);
      setErrorMessage(null);
      const res = await fetch("/api/receiving/reopen-legacy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rmaId: rma.id, reason: legacyReopenReason.trim() }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "We couldn't reopen this receipt. Please try again.");
      router.push(`/rma/${rma.id}`);
    } catch (err: any) {
      setErrorMessage(err.message || "We couldn't reopen this receipt. Please try again.");
    } finally {
      setLegacyReopening(false);
    }
  };

  if (loading) {
    return (
      <AppShell>
        <div className="p-8 text-center text-muted-foreground">Loading package details…</div>
      </AppShell>
    );
  }

  if (!rma) {
    return (
      <AppShell>
        <div className="mx-auto max-w-lg rounded-lg border p-6 text-center">
          <h1 className="font-semibold">Return unavailable</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {loadError || "We couldn't load this return. Refresh the page and try again."}
          </p>
          <Button className="mt-4" variant="outline" onClick={() => router.push("/receiving")}>
            Back to receiving queue
          </Button>
        </div>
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
          <h1 className="text-xl font-medium">Receiving is complete</h1>
          <p className="text-sm text-muted-foreground">
            This return is ready for inspection. No more units can be received.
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
          <h1 className="text-xl font-medium">Older receipt needs review</h1>
          {reopenable && canConfirmReceiving ? (
            <>
              <p className="text-sm text-muted-foreground">
                No inspection or disposition records exist. An authorized receiver may reopen receiving, review the physical counts, then close intake explicitly.
              </p>
              <Input
                aria-label="Reason for reopening this receipt"
                placeholder="Tell us why this receipt needs to be reopened"
                value={legacyReopenReason}
                onChange={(event) => setLegacyReopenReason(event.target.value)}
                maxLength={1000}
              />
              <Button onClick={handleReopenLegacyReceiving} disabled={legacyReopening}>
                {legacyReopening ? "Reopening receiving…" : "Reopen receiving"}
              </Button>
            </>
          ) : (
            <p role="alert" className="text-sm text-destructive">
              {reopenable && !canConfirmReceiving
                ? "Your role can view this legacy receipt but cannot reopen it."
                : `Admin review required${legacyRecovery?.reason ? `: ${legacyRecovery.reason}.` : "."} This return cannot be reopened through receiving.`}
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
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 pb-12">
        <div className="flex items-center gap-3">
          <Button variant="outline" size="icon" onClick={() => router.back()}>
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <div>
            <h1 className="text-3xl font-medium tracking-tight">
              {rma.status === "RECEIVED" ? "Continue receiving" : "Receive package"} — {rma.rmaNumber}
            </h1>
          </div>
        </div>

        {errorMessage && (
          <div className="flex items-center gap-2 rounded-lg border border-destructive/20 bg-destructive/5 p-4 text-sm text-destructive">
            <AlertCircle className="h-4 w-4" />
            <span>{errorMessage}</span>
          </div>
        )}

        {!canConfirmReceiving && (
          <p className="rounded-md border border-border bg-muted/30 p-3 text-sm text-muted-foreground">
            Your role can view this receipt but cannot record, close, or reopen receiving.
          </p>
        )}

        <fieldset disabled={!canConfirmReceiving} className="contents">
        {/* Step 1: Package Intake & Condition */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base font-medium">Package details</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label htmlFor="receivingLocationId" className="text-sm font-medium">Receiving dock</label>
                <select
                  id="receivingLocationId"
                  className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  value={receivingLocationId}
                  onChange={(e) => setReceivingLocationId(e.target.value)}
                  disabled={locationsLoading || locationsUnavailable || receivingLocations.length === 0}
                  required
                >
                  <option value="">{locationsLoading ? "Loading docks..." : "Select a dock"}</option>
                  {receivingLocations.map((location) => (
                    <option key={location.id} value={location.id}>
                      {location.code} — {location.name}
                    </option>
                  ))}
                </select>
                {locationsUnavailable && <p role="alert" className="mt-1 text-sm text-destructive">We couldn't load receiving docks. Refresh the page to try again.</p>}
                {!locationsLoading && !locationsUnavailable && receivingLocations.length === 0 && <p className="mt-1 text-sm text-muted-foreground">No receiving docks are set up for your account.</p>}
              </div>

              <div>
                <label htmlFor="packageCount" className="text-sm font-medium">Number of packages</label>
                <Input
                  id="packageCount"
                  type="number"
                  min="1"
                  value={packageCount}
                  onChange={(e) => setPackageCount(e.target.value === "" ? "" : Number(e.target.value))}
                  className="mt-1"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-sm font-medium">Package condition</label>
              <PackageConditionPicker value={packageCondition} onChange={setPackageCondition} />
            </div>

            <div>
              <label className="mb-1 block text-sm font-medium">Package condition photos</label>
              <PhotoCapture photos={photos} onChange={setPhotos} />
            </div>

            <div>
              <label htmlFor="receiving-notes" className="text-sm font-medium">Notes about this delivery</label>
              <Input
                id="receiving-notes"
                value={receivingNotes}
                onChange={(e) => setReceivingNotes(e.target.value)}
                className="mt-1"
              />
            </div>
          </CardContent>
        </Card>

        {/* Step 2: Line Verification & Discrepancies */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base font-medium">Check the items</CardTitle>
          </CardHeader>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Line</TableHead>
                <TableHead>SKU</TableHead>
                <TableHead>eBay item ID</TableHead>
                <TableHead>Title</TableHead>
                <TableHead className="text-center">Still expected</TableHead>
                <TableHead className="text-center">Received</TableHead>
                <TableHead>Discrepancy</TableHead>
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
                      <TableCell>{line.lineNumber}</TableCell>
                      <TableCell className="font-mono text-sm font-medium">{line.sku}</TableCell>
                      <TableCell className="font-mono text-sm">{line.itemId || "—"}</TableCell>
                      <TableCell className="text-sm">{line.title}</TableCell>
                      <TableCell className="text-center font-medium tabular-nums">{expectedRemaining}</TableCell>
                      <TableCell className="text-center">
                        <Input
                          type="number"
                          min="0"
                          className="mx-auto h-9 w-20 text-center text-sm font-medium tabular-nums"
                          value={received}
                          onChange={(e) =>
                            updateReceivedQty(line.id, parseInt(e.target.value, 10) || 0, isSerialized)
                          }
                        />
                      </TableCell>
                      <TableCell>
                        {diff === 0 ? (
                          <span className="text-sm text-emerald-700 dark:text-emerald-300">Matches expected</span>
                        ) : diff < 0 ? (
                          <span className="text-sm text-amber-700 dark:text-amber-300">Short by {Math.abs(diff)}</span>
                        ) : (
                          <span className="text-sm text-rose-700 dark:text-rose-300">Over (+{diff})</span>
                        )}
                        {diff !== 0 && (
                          <Input
                            aria-label={`Reason for line ${line.lineNumber} quantity discrepancy`}
                            value={discrepancyReasons[line.id] || ""}
                            onChange={(event) =>
                              setDiscrepancyReasons((current) => ({
                                ...current,
                                [line.id]: event.target.value,
                              }))
                            }
                            className="mt-2 h-9 text-sm"
                          />
                        )}
                      </TableCell>
                    </TableRow>

                    {/* Serialized Unit Inputs if Line is Serialized */}
                    {isSerialized && received > 0 && (
                      <TableRow className="bg-muted/30">
                        <TableCell colSpan={7} className="p-3">
                          <div className="mb-2 text-sm font-medium">
                            Serialized unit details · {received} required
                          </div>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                            {Array.from({ length: received }).map((_, idx) => {
                              const entry = serialsMap[line.id]?.[idx] || { serialNumber: "" };

                              return (
                                <div key={idx} className="flex flex-col gap-2 rounded-md border border-border bg-background p-3 text-sm">
                                  <div className="flex items-center justify-between font-mono text-xs font-medium">
                                    <span>Unit #{idx + 1}</span>
                                    <span className="text-muted-foreground">Serial number</span>
                                  </div>
                                  <Input
                                    aria-label={`Serial number for unit ${idx + 1}`}
                                    value={entry.serialNumber || ""}
                                    onChange={(e) => updateSerialEntry(line.id, idx, "serialNumber", e.target.value)}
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

        {/* Quarantine Invariant Warning Banner */}
        <div className="flex items-start gap-3 rounded-lg border border-primary/20 bg-primary/[0.03] p-4 text-sm">
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
          <div>
            <div className="font-medium">Received items will stay in quarantine until inspection.</div>
            <div className="mt-1 text-sm text-muted-foreground">
              Confirm receipt to move these units into dock quarantine. They stay unavailable until inspection is complete.
            </div>
          </div>
        </div>

        </fieldset>

        <div className="flex justify-end gap-3">
          <Button variant="outline" onClick={() => router.back()}>
            Cancel
          </Button>
          {canConfirmReceiving && <Button onClick={handleConfirmReceiving} disabled={submitting} className="gap-2 px-6">
            <Check className="h-4 w-4" />
            {submitting ? "Moving to quarantine…" : "Confirm receipt"}
          </Button>}
        </div>

        {canConfirmReceiving && rma.status === "RECEIVED" && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base font-medium">Finish receiving</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-sm text-muted-foreground">
                {remainingQuantity > 0
                  ? `${remainingQuantity} expected unit(s) remain. Closing will finalize this shortage and send the return to inspection.`
                  : "All expected units have been received. Close intake when the package count is complete."}
              </p>
              <Input
                aria-label="Receiving closure reason"
                value={closureReason}
                onChange={(event) => setClosureReason(event.target.value)}
                maxLength={1000}
              />
              <div className="flex justify-end">
                <Button onClick={handleCloseReceiving} disabled={submitting}>
                  {submitting ? "Closing receiving…" : "Finish receiving and start inspection"}
                </Button>
              </div>
            </CardContent>
          </Card>
        )}
      </div>
    </AppShell>
  );
}
