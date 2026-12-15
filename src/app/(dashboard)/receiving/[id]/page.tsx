"use client";

import { workflowFetch } from "@/lib/ui/use-workflow-alerts";

import * as React from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { AppShell } from "@/components/layout/AppShell";
import { PageBackLink } from "@/components/ui/page-back-link";
import { PageErrorState } from "@/components/ui/page-error-state";
import { getResourceLoadError, type ResourceLoadState } from "@/lib/ui/resource-state";
import { isReceivingClosureEvent } from "@/lib/receiving/states";
import { PackageConditionPicker } from "@/components/receiving/PackageConditionPicker";
import { PhotoCapture, type CapturedPhoto } from "@/components/receiving/PhotoCapture";
import { CheckinImageRequestBanner } from "@/components/rma/RequestCheckinImagesDialog";
import { DocumentPreviewModal, type DocumentPreviewFile } from "@/components/ui/document-preview-modal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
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
import { Check, Eye, RotateCcw, ShieldAlert, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useUserPermission } from "@/components/layout/RoleContext";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { ReceivingWorkstationSkeleton } from "@/components/ui/skeleton";

interface SerializedEntry {
  serialNumber: string;
}

export default function ReceivingWorkstationPage() {
  const params = useParams();
  const id = params?.id as string;
  const router = useRouter();
  const canConfirmReceiving = useUserPermission(PERMISSIONS.RECEIVING_CONFIRM);
  const canViewNextSteps = useUserPermission(PERMISSIONS.DISPOSITION_VIEW);
  const canViewRma = useUserPermission(PERMISSIONS.RMA_VIEW);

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
  const [packageCondition, setPackageCondition] = React.useState<PackageCondition | "">("");
  const [receivingNotes, setReceivingNotes] = React.useState("");
  const [closureReason, setClosureReason] = React.useState("");

  // Line item received counts
  const [receivedQtys, setReceivedQtys] = React.useState<Record<string, number>>({});
  const [serialsMap, setSerialsMap] = React.useState<Record<string, SerializedEntry[]>>({});

  // Photos
  const [photos, setPhotos] = React.useState<CapturedPhoto[]>([]);
  const [newCheckinPhotos, setNewCheckinPhotos] = React.useState<CapturedPhoto[]>([]);
  const [stagedRemovedPhotoIds, setStagedRemovedPhotoIds] = React.useState<string[]>([]);
  const [photoUpdateNote, setPhotoUpdateNote] = React.useState("");
  const [submittingNewPhotos, setSubmittingNewPhotos] = React.useState(false);
  const [previewExistingPhoto, setPreviewExistingPhoto] = React.useState<DocumentPreviewFile | null>(null);

  React.useEffect(() => {
    const currentRequestId = ++requestId.current;
    async function loadRma() {
      try {
        setLoadState({ status: "loading" });
        const res = await workflowFetch(`/api/rma/${id}`);
        if (res.ok) {
          const json = await res.json();
          if (currentRequestId !== requestId.current) return;
          setRma(json.data);
          const recoveryRes = await workflowFetch(`/api/receiving/legacy/${id}`);
          if (currentRequestId !== requestId.current) return;
          if (recoveryRes.ok) {
            const recoveryJson = await recoveryRes.json();
            setLegacyRecovery(recoveryJson.data);
          } else {
            setLegacyRecovery({
              state: "ADMIN_REVIEW_REQUIRED",
              reason: "Check-in was reopened after item check and processing activity was confirmed.",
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
          setNewCheckinPhotos([]);
          setStagedRemovedPhotoIds([]);
          setPhotoUpdateNote("");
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
    if (!packageCondition) {
      toast.error("Choose the package condition before checking it in.");
      return;
    }
    if (Object.values(receivedQtys).every((qty) => qty <= 0)) {
      toast.error("Check in at least one item.");
      return;
    }
    const remainingAfterSave = (rma.lineItems || []).reduce(
      (sum: number, line: any) =>
        sum +
        Math.max(
          0,
          line.expectedQuantity - (line.receivedQuantity ?? 0) - (receivedQtys[line.id] ?? 0)
        ),
      0
    );
    if (remainingAfterSave > 0 && !closureReason.trim()) {
      toast.error("Add a reason for finishing check-in with items still expected.");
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
            qtyReceived !== expectedRemaining ? closureReason.trim() || undefined : undefined,
          serializedUnits,
        };
      });

      const res = await workflowFetch("/api/receiving", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rmaId: rma.id,
          finishReceiving: true,
          closureReason: remainingAfterSave > 0 ? closureReason.trim() : undefined,
          packageCount: 1,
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

      toast.success("Check-in completed and sent for review.");
      router.replace(canViewNextSteps ? `/disposition/${rma.id}` : `/rma/${rma.id}`);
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
      const res = await workflowFetch("/api/receiving/reopen-legacy", {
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

  const handleSubmitNewCheckinPhotos = async () => {
    if (!rma || submittingNewPhotos) return;
    if (newCheckinPhotos.length === 0) {
      toast.error("Upload at least one new check-in photo before submitting.");
      return;
    }

    try {
      setSubmittingNewPhotos(true);
      const res = await workflowFetch(`/api/receiving/${rma.id}/checkin-images`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          addedPhotos: newCheckinPhotos.map((photo) => ({
            fileName: photo.fileName,
            fileKey: photo.fileKey,
            mimeType: photo.mimeType,
            fileSizeBytes: photo.fileSizeBytes,
          })),
          removedAttachmentIds: stagedRemovedPhotoIds,
          notes: photoUpdateNote.trim() || undefined,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(json?.error || "Couldn't save the new check-in photos. Try again.");
      }

      toast.success("New check-in photos submitted for review.");
      router.replace(canViewRma ? `/rma/${rma.id}` : "/receiving");
    } catch (err: unknown) {
      toast.error(
        err instanceof Error ? err.message : "Couldn't save the new check-in photos. Try again."
      );
    } finally {
      setSubmittingNewPhotos(false);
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
              <PageBackLink href="/receiving" label="Back to receive & check" className="mt-0 w-full justify-center sm:w-auto" />
            </>
          }
        />
      </AppShell>
    );
  }

  if (rma.status === "REQUIRE_NEW_CHECKIN_IMAGES") {
    const existingCheckinPhotos = (rma.attachments || []).filter(
      (att: any) => att.category === "RECEIVING_PHOTO"
    );
    const latestSessionId = [...(rma.receivingSessions || [])].sort(
      (left: any, right: any) =>
        new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime()
    )[0]?.id as string | undefined;

    return (
      <AppShell>
        <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6 pb-12">
          <div className="flex min-w-0 flex-col items-start gap-3">
            <PageBackLink href="/receiving" label="Back to receive & check" />
            <div className="min-w-0">
              <h1 className="type-page-title">
                Upload new check-in photos — {rma.orderId ? `Order #${rma.orderId}` : "Return"}
              </h1>
            </div>
          </div>

          <CheckinImageRequestBanner
            rmaId={rma.id}
            statusHistory={rma.statusHistory}
          />

          {!canConfirmReceiving && (
            <p className="rounded-md border border-border bg-muted/30 p-3 text-sm text-muted-foreground">
              You can view this check-in, but you can&apos;t upload or replace check-in photos.
            </p>
          )}

          {existingCheckinPhotos.length > 0 && (
            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
                <CardTitle>Existing check-in photos</CardTitle>
                <Badge variant="secondary" className="font-mono text-xs">
                  {existingCheckinPhotos.length - stagedRemovedPhotoIds.length} kept
                  {stagedRemovedPhotoIds.length > 0
                    ? ` · ${stagedRemovedPhotoIds.length} marked to remove`
                    : ""}
                </Badge>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                  {existingCheckinPhotos.map((att: any) => {
                    const markedForRemoval = stagedRemovedPhotoIds.includes(att.id);
                    const fileUrl = att.viewUrl || `/api/storage/attachment/${att.id}`;
                    return (
                      <div
                        key={att.id}
                        className={`flex flex-col overflow-hidden rounded-xl border bg-card transition-opacity ${
                          markedForRemoval ? "border-destructive/40 opacity-55" : "border-border"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewExistingPhoto({
                              url: fileUrl,
                              fileName: att.fileName,
                              mimeType: att.mimeType,
                              fileSizeBytes: att.fileSizeBytes,
                              category: att.category,
                            })
                          }
                          aria-label={`Preview ${att.fileName}`}
                          className="group relative aspect-[4/3] w-full overflow-hidden bg-muted/20 text-left focus:outline-none focus:ring-2 focus:ring-ring"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={fileUrl}
                            alt={att.fileName}
                            loading="lazy"
                            className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                          />
                          <span className="absolute inset-0 flex items-center justify-center bg-black/25 opacity-0 transition-opacity group-hover:opacity-100">
                            <span className="inline-flex items-center gap-1 rounded-full bg-black/80 px-2.5 py-1 text-xs font-medium text-white">
                              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                              Enlarge
                            </span>
                          </span>
                        </button>
                        <div className="flex items-center justify-between gap-2 p-2.5">
                          <span className="min-w-0 truncate text-xs font-medium" title={att.fileName}>
                            {att.fileName}
                          </span>
                          {canConfirmReceiving && (
                            <Button
                              type="button"
                              variant={markedForRemoval ? "secondary" : "ghost"}
                              size="sm"
                              disabled={submittingNewPhotos}
                              onClick={() =>
                                setStagedRemovedPhotoIds((current) =>
                                  current.includes(att.id)
                                    ? current.filter((item) => item !== att.id)
                                    : [...current, att.id]
                                )
                              }
                              aria-label={
                                markedForRemoval
                                  ? `Keep ${att.fileName}`
                                  : `Remove ${att.fileName}`
                              }
                              className="h-7 shrink-0 gap-1 px-2 text-xs"
                            >
                              {markedForRemoval ? (
                                <>
                                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                                  Keep
                                </>
                              ) : (
                                <>
                                  <Trash2 className="h-3.5 w-3.5 text-destructive" aria-hidden="true" />
                                  Remove
                                </>
                              )}
                            </Button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle>New check-in photos</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <PhotoCapture
                photos={newCheckinPhotos}
                onChange={setNewCheckinPhotos}
                entityType="RECEIVING_SESSION"
                entityId={latestSessionId}
                disabled={!canConfirmReceiving || submittingNewPhotos}
              />

              <label className="block space-y-1.5 text-sm font-medium">
                <span>
                  Note for reviewer <span className="font-normal text-muted-foreground">(optional)</span>
                </span>
                <Textarea
                  value={photoUpdateNote}
                  onChange={(event) => setPhotoUpdateNote(event.target.value)}
                  placeholder="Optional details about the updated photos"
                  rows={2}
                  maxLength={1000}
                  disabled={!canConfirmReceiving || submittingNewPhotos}
                />
              </label>
            </CardContent>
          </Card>

          <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="outline"
              onClick={() => router.back()}
              disabled={submittingNewPhotos}
              className="sm:w-auto"
            >
              Cancel
            </Button>
            {canConfirmReceiving && (
              <Button
                type="button"
                onClick={handleSubmitNewCheckinPhotos}
                disabled={submittingNewPhotos || newCheckinPhotos.length === 0}
                isPending={submittingNewPhotos}
                loadingText="Submitting photos…"
                className="gap-2 px-6 sm:w-auto"
              >
                <Check className="h-4 w-4" aria-hidden="true" />
                Submit new check-in photos
              </Button>
            )}
          </div>
        </div>
        <DocumentPreviewModal
          file={previewExistingPhoto}
          isOpen={Boolean(previewExistingPhoto)}
          onClose={() => setPreviewExistingPhoto(null)}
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
          <Button onClick={() => router.replace(canViewNextSteps ? `/disposition/${rma.id}` : `/rma/${rma.id}`)}>
            {canViewNextSteps ? "View processing" : "View return"}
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
                No item check or processing decision is recorded. An authorized staff member can reopen this check-in, confirm the item counts, and save it.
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

  const missingQuantity = (rma.lineItems || []).reduce(
    (sum: number, line: any) =>
      sum +
      Math.max(
        0,
        line.expectedQuantity - (line.receivedQuantity ?? 0) - (receivedQtys[line.id] ?? 0)
      ),
    0
  );
  const hasEnteredUnits = Object.values(receivedQtys).some((qty) => qty > 0);

  return (
    <AppShell>
      <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6 pb-12">
        <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="flex min-w-0 flex-col items-start gap-3">
            <PageBackLink href="/receiving" label="Back to receive & check" />
            <div className="min-w-0">
              <h1 className="type-page-title">
                Check in return — {rma.orderId ? `Order #${rma.orderId}` : "Return"}
              </h1>
            </div>
          </div>
          {canViewRma && (
            <Button asChild variant="outline" size="sm">
              <Link href={`/rma/${rma.id}`}>View return &amp; tracking</Link>
            </Button>
          )}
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
            <div className="space-y-1.5">
              <span className="block text-sm font-medium">Package condition</span>
              <PackageConditionPicker value={packageCondition} onChange={setPackageCondition} />
            </div>

            <div className="space-y-1.5">
              <span className="block text-sm font-medium">Package and item photos</span>
              <PhotoCapture photos={photos} onChange={setPhotos} />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="receiving-notes" className="block text-sm font-medium">
                Notes about these items <span className="font-normal text-muted-foreground">(optional)</span>
              </label>
              <Input
                id="receiving-notes"
                value={receivingNotes}
                onChange={(e) => setReceivingNotes(e.target.value)}
                placeholder="Condition, missing parts, or anything the reviewer should know"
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
                          <span className="inline-flex items-center justify-center text-xs font-medium text-warning">
                            Missing {Math.abs(diff)}
                          </span>
                        ) : (
                          <span className="inline-flex items-center justify-center text-xs font-medium text-destructive">
                            Extra +{diff}
                          </span>
                        )}
                      </TableCell>
                    </TableRow>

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
            <div className="font-medium">Items are set aside until their processing decision is approved.</div>
          </div>
        </div>

        </fieldset>

        {canConfirmReceiving && missingQuantity > 0 && hasEnteredUnits && (
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">
              {missingQuantity} expected {missingQuantity === 1 ? "item is" : "items are"} missing
            </span>
            <Input
              aria-label="Why is this check-in ending with items still expected?"
              value={closureReason}
              onChange={(event) => setClosureReason(event.target.value)}
              placeholder="Reason for finishing now"
              maxLength={1000}
            />
          </label>
        )}

        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <Button variant="outline" onClick={() => router.back()} className="sm:w-auto">
            Cancel
          </Button>
          {canConfirmReceiving && <Button onClick={handleConfirmReceiving} isPending={submitting} loadingText="Checking in…" className="gap-2 px-6 sm:w-auto">
            <Check className="h-4 w-4" aria-hidden="true" />
            Confirm check-in
          </Button>}
        </div>
      </div>
    </AppShell>
  );
}
