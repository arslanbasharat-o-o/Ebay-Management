"use client";

import * as React from "react";
import { useParams, useRouter } from "next/navigation";
import { AppShell } from "@/components/layout/AppShell";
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
import { validateLuhnChecksum } from "@/lib/scanner/barcode";
import { type PackageCondition } from "@/lib/receiving/session";
import { AlertCircle, Check, ShieldAlert, ArrowLeft, CheckCircle2, XCircle } from "lucide-react";

interface SerializedEntry {
  serialNumber?: string;
  imei1?: string;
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

  const [rma, setRma] = React.useState<any>(null);
  const [loading, setLoading] = React.useState(true);
  const [submitting, setSubmitting] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);

  // Receiving Session Inputs
  const [receivingLocationId, setReceivingLocationId] = React.useState("");
  const [receivingLocations, setReceivingLocations] = React.useState<ReceivingLocationOption[]>([]);
  const [locationsLoading, setLocationsLoading] = React.useState(true);
  const [locationsUnavailable, setLocationsUnavailable] = React.useState(false);
  const [packageCount, setPackageCount] = React.useState(1);
  const [packageCondition, setPackageCondition] = React.useState<PackageCondition>("INTACT");
  const [receivingNotes, setReceivingNotes] = React.useState("");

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
        if (!response.ok) throw new Error("Could not load receiving locations");
        return response.json();
      })
      .then((data: { locations?: ReceivingLocationOption[] }) => {
        if (mounted) {
          setReceivingLocations(
            (data.locations || []).filter((location) => location.locationType === "RECEIVING")
          );
        }
      })
      .catch(() => {
        if (mounted) setLocationsUnavailable(true);
      })
      .finally(() => {
        if (mounted) setLocationsLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, []);

  React.useEffect(() => {
    async function loadRma() {
      try {
        setLoading(true);
        const res = await fetch(`/api/rma/${id}`);
        if (res.ok) {
          const json = await res.json();
          setRma(json.data);

          // Default received quantities to expected
          const initQtys: Record<string, number> = {};
          const initSerials: Record<string, SerializedEntry[]> = {};

          json.data?.lineItems?.forEach((l: any) => {
            initQtys[l.id] = l.expectedQuantity;
            if (l.isSerialized) {
              initSerials[l.id] = Array.from({ length: l.expectedQuantity }, () => ({
                serialNumber: "",
                imei1: "",
              }));
            }
          });

          setReceivedQtys(initQtys);
          setSerialsMap(initSerials);
        } else {
          setErrorMessage("Could not load this RMA. Return to the receiving queue and try again.");
        }
      } catch (err) {
        console.error("Failed to load RMA details:", err);
        setErrorMessage("Could not load this RMA. Return to the receiving queue and try again.");
      } finally {
        setLoading(false);
      }
    }
    if (id) loadRma();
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
            imei1: "",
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
    field: "serialNumber" | "imei1",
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
      setErrorMessage("Select the receiving dock before confirming receipt.");
      return;
    }
    try {
      setSubmitting(true);
      setErrorMessage(null);

      const itemsPayload = rma.lineItems.map((line: any) => {
        const qtyReceived = receivedQtys[line.id] ?? 0;
        const serializedUnits = line.isSerialized ? serialsMap[line.id] : undefined;

        return {
          rmaLineItemId: line.id,
          quantityReceived: qtyReceived,
          discrepancyReason: discrepancyReasons[line.id] || undefined,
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
      if (!res.ok) throw new Error(json.error || "Receiving failed");

      router.push(`/rma/${rma.id}`);
    } catch (err: any) {
      setErrorMessage(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <AppShell>
        <div className="p-8 text-center text-muted-foreground">Loading receipt...</div>
      </AppShell>
    );
  }

  if (!rma) {
    return (
      <AppShell>
        <div className="mx-auto max-w-lg rounded-lg border p-6 text-center">
          <h1 className="font-semibold">RMA unavailable</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {errorMessage || "This RMA could not be loaded."}
          </p>
          <Button className="mt-4" variant="outline" onClick={() => router.push("/receiving")}>
            Return to receiving queue
          </Button>
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell>
      <div className="flex flex-col gap-6 max-w-5xl mx-auto pb-12">
        <div className="flex items-center gap-3">
          <Button variant="outline" size="icon" onClick={() => router.back()}>
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <div>
            <h1 className="text-2xl font-bold tracking-tight">
              Receive package — {rma.rmaNumber}
            </h1>
            <p className="text-sm text-muted-foreground">
              Received units stay in quarantine until inspection is complete.
            </p>
          </div>
        </div>

        {errorMessage && (
          <div className="p-4 rounded-md bg-destructive/10 border border-destructive/20 text-destructive text-sm flex items-center gap-2">
            <AlertCircle className="h-4 w-4" />
            <span>{errorMessage}</span>
          </div>
        )}

        {/* Step 1: Package Intake & Condition */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">1. Parcel Intake & Package Condition</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label htmlFor="receivingLocationId" className="text-xs font-semibold">Receiving dock</label>
                <select
                  id="receivingLocationId"
                  className="w-full h-9 px-3 rounded-md border text-sm bg-background mt-1"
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
                {locationsUnavailable && <p role="alert" className="mt-1 text-xs text-destructive">Could not load receiving docks. Refresh the page and try again.</p>}
                {!locationsLoading && !locationsUnavailable && receivingLocations.length === 0 && <p className="mt-1 text-xs text-muted-foreground">No active receiving docks are assigned to your account.</p>}
              </div>

              <div>
                <label className="text-xs font-semibold">Package Count</label>
                <Input
                  type="number"
                  min="1"
                  value={packageCount}
                  onChange={(e) => setPackageCount(parseInt(e.target.value, 10) || 1)}
                  className="mt-1"
                />
              </div>
            </div>

            <div>
              <label className="text-xs font-semibold block mb-1">Exterior Package Condition</label>
              <PackageConditionPicker value={packageCondition} onChange={setPackageCondition} />
            </div>

            <div>
              <label className="text-xs font-semibold block mb-1">Condition Photos (Private S3 Storage)</label>
              <PhotoCapture photos={photos} onChange={setPhotos} />
            </div>

            <div>
              <label className="text-xs font-semibold">Receiving Notes / Courier Remarks</label>
              <Input
                placeholder="e.g. Delivered by UPS driver, box slightly dented on left corner"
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
            <CardTitle className="text-base">2. Item-by-Item Verification & Discrepancy Recording</CardTitle>
          </CardHeader>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Line</TableHead>
                <TableHead>SKU</TableHead>
                <TableHead>Title</TableHead>
                <TableHead className="text-center">Expected</TableHead>
                <TableHead className="text-center">Received</TableHead>
                <TableHead>Discrepancy</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rma.lineItems?.map((line: any) => {
                const received = receivedQtys[line.id] ?? line.expectedQuantity;
                const diff = received - line.expectedQuantity;
                const isSerialized = !!line.isSerialized;

                return (
                  <React.Fragment key={line.id}>
                    <TableRow>
                      <TableCell>{line.lineNumber}</TableCell>
                      <TableCell className="font-mono text-xs font-semibold">{line.sku}</TableCell>
                      <TableCell className="text-xs">{line.title}</TableCell>
                      <TableCell className="text-center font-semibold">{line.expectedQuantity}</TableCell>
                      <TableCell className="text-center">
                        <Input
                          type="number"
                          min="0"
                          className="w-20 text-xs mx-auto text-center font-semibold"
                          value={received}
                          onChange={(e) =>
                            updateReceivedQty(line.id, parseInt(e.target.value, 10) || 0, isSerialized)
                          }
                        />
                      </TableCell>
                      <TableCell>
                        {diff === 0 ? (
                          <span className="text-xs font-semibold text-emerald-600">Exact Match</span>
                        ) : diff < 0 ? (
                          <span className="text-xs font-semibold text-amber-600">Short ({diff})</span>
                        ) : (
                          <span className="text-xs font-semibold text-rose-600">Over (+{diff})</span>
                        )}
                      </TableCell>
                    </TableRow>

                    {/* Serialized Unit Inputs if Line is Serialized */}
                    {isSerialized && received > 0 && (
                      <TableRow className="bg-muted/30">
                        <TableCell colSpan={6} className="p-3">
                          <div className="text-xs font-semibold mb-2">
                            Serialized Units Registration ({received} units required)
                          </div>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                            {Array.from({ length: received }).map((_, idx) => {
                              const entry = serialsMap[line.id]?.[idx] || { serialNumber: "", imei1: "" };
                              const imeiClean = entry.imei1 || "";
                              const is15Digit = /^\d{15}$/.test(imeiClean);
                              const isLuhnValid = is15Digit && validateLuhnChecksum(imeiClean);

                              return (
                                <div key={idx} className="p-2 border rounded bg-background flex flex-col gap-1 text-xs">
                                  <div className="flex items-center justify-between font-mono font-medium text-[11px]">
                                    <span>Unit #{idx + 1}</span>
                                    {imeiClean.length > 0 && (
                                      isLuhnValid ? (
                                        <span className="text-emerald-600 flex items-center gap-0.5">
                                          <CheckCircle2 className="h-3 w-3" /> Luhn Valid
                                        </span>
                                      ) : (
                                        <span className="text-rose-600 flex items-center gap-0.5">
                                          <XCircle className="h-3 w-3" /> Invalid IMEI
                                        </span>
                                      )
                                    )}
                                  </div>
                                  <div className="flex gap-2">
                                    <Input
                                      placeholder="Serial Number"
                                      value={entry.serialNumber || ""}
                                      onChange={(e) => updateSerialEntry(line.id, idx, "serialNumber", e.target.value)}
                                      className="text-xs font-mono h-7"
                                    />
                                    <Input
                                      placeholder="15-digit IMEI"
                                      value={entry.imei1 || ""}
                                      onChange={(e) => updateSerialEntry(line.id, idx, "imei1", e.target.value)}
                                      className="text-xs font-mono h-7"
                                    />
                                  </div>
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
        <div className="p-4 rounded-md border border-indigo-300 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-900 dark:text-indigo-200 text-sm flex items-start gap-3">
          <ShieldAlert className="h-5 w-5 text-indigo-600 shrink-0 mt-0.5" />
          <div>
          <div className="font-semibold">Received units go to quarantine</div>
            <div className="text-xs mt-1">
              Confirm receipt to move these units into dock quarantine. They stay unavailable until inspection is complete.
            </div>
          </div>
        </div>

        <div className="flex justify-end gap-3">
          <Button variant="outline" onClick={() => router.back()}>
            Cancel
          </Button>
          <Button onClick={handleConfirmReceiving} disabled={submitting} className="gap-2 px-6 bg-indigo-600 hover:bg-indigo-700 text-white">
            <Check className="h-4 w-4" />
            {submitting ? "Moving to Quarantine..." : "Confirm Physical Receipt & Move to Quarantine"}
          </Button>
        </div>
      </div>
    </AppShell>
  );
}
