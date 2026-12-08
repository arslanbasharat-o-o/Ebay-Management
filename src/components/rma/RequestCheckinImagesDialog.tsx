"use client";

import * as React from "react";
import Link from "next/link";
import { Camera, Check, AlertCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { workflowFetch } from "@/lib/ui/use-workflow-alerts";
import {
  CHECKIN_IMAGE_REQUEST_PRESETS,
  getLatestCheckinImageRequest,
} from "@/lib/receiving/checkin-image-request";
import { formatTimestamp } from "@/lib/utils";
import { cn } from "@/lib/utils";

export function CheckinImageRequestBanner({
  rmaId,
  statusHistory,
  canUploadPhotos = false,
}: {
  rmaId: string;
  statusHistory?: Array<{
    id: string;
    newStatus: string;
    notes?: string | null;
    metadata?: unknown;
    createdAt: string | Date;
    actor?: { name?: string | null; email?: string | null } | null;
  }> | null;
  canUploadPhotos?: boolean;
}) {
  const latestRequest = React.useMemo(
    () => getLatestCheckinImageRequest(statusHistory),
    [statusHistory]
  );

  return (
    <div
      role="status"
      className="flex flex-col gap-3 rounded-lg border border-warning/35 bg-warning/10 p-4 sm:flex-row sm:items-start sm:justify-between"
    >
      <div className="flex items-start gap-3">
        <Camera className="mt-0.5 h-5 w-5 shrink-0 text-warning" aria-hidden="true" />
        <div className="space-y-1.5">
          <p className="text-sm font-semibold text-foreground">
            Require New Check-in Images
          </p>
          {latestRequest && (
            <>
              <p className="text-xs text-muted-foreground">
                Requested by {latestRequest.actorName} ·{" "}
                {formatTimestamp(latestRequest.createdAt, "MMM d, yyyy · HH:mm")}
              </p>
              {latestRequest.presetLabels.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {latestRequest.presetLabels.map((label) => (
                    <span
                      key={label}
                      className="inline-flex items-center rounded-md border border-warning/30 bg-background/80 px-2 py-0.5 text-xs font-medium text-foreground"
                    >
                      {label}
                    </span>
                  ))}
                </div>
              )}
              {latestRequest.note && (
                <p className="text-sm text-foreground">{latestRequest.note}</p>
              )}
            </>
          )}
        </div>
      </div>

      {canUploadPhotos && (
        <Button asChild size="sm" className="shrink-0 gap-2 self-start">
          <Link href={`/receiving/${rmaId}`}>
            <Camera className="h-4 w-4" aria-hidden="true" />
            Upload new photos
          </Link>
        </Button>
      )}
    </div>
  );
}

export function RequestCheckinImagesDialog({
  open,
  onOpenChange,
  rmaId,
  orderLabel,
  onRequested,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  rmaId: string;
  orderLabel?: string | null;
  onRequested: () => Promise<void> | void;
}) {
  const [selectedPresets, setSelectedPresets] = React.useState<string[]>([]);
  const [note, setNote] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (open) {
      setSelectedPresets([]);
      setNote("");
      setError(null);
    }
  }, [open]);

  const togglePreset = (presetId: string) => {
    setSelectedPresets((current) =>
      current.includes(presetId)
        ? current.filter((item) => item !== presetId)
        : [...current, presetId]
    );
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;

    try {
      setSubmitting(true);
      setError(null);

      const response = await workflowFetch(`/api/rma/${rmaId}/request-checkin-images`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          presets: selectedPresets,
          note: note.trim() || undefined,
        }),
      });
      const json = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(json?.error || "Couldn't request new check-in images. Try again.");
      }

      toast.success("Requested new check-in images.");
      onOpenChange(false);
      await onRequested();
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "Couldn't request new check-in images. Try again."
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!submitting) onOpenChange(nextOpen);
      }}
    >
      <DialogContent className="sm:max-w-md">
        <form onSubmit={handleSubmit}>
          <DialogHeader>
            <DialogTitle>Request new check-in images</DialogTitle>
            <DialogDescription>
              {orderLabel || "Warehouse will be notified to upload updated check-in photos."}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <span className="block text-sm font-medium">
                Photos needed <span className="font-normal text-muted-foreground">(optional)</span>
              </span>
              <div className="flex flex-wrap gap-2">
                {CHECKIN_IMAGE_REQUEST_PRESETS.map((preset) => {
                  const selected = selectedPresets.includes(preset.id);
                  return (
                    <Button
                      key={preset.id}
                      type="button"
                      variant={selected ? "default" : "outline"}
                      size="sm"
                      aria-pressed={selected}
                      disabled={submitting}
                      onClick={() => togglePreset(preset.id)}
                      className={cn("h-8 gap-1.5 text-xs")}
                    >
                      {selected && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
                      {preset.label}
                    </Button>
                  );
                })}
              </div>
            </div>

            <label className="block space-y-1.5 text-sm font-medium">
              <span>
                Note <span className="font-normal text-muted-foreground">(optional)</span>
              </span>
              <Textarea
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder="Describe what should be visible in the new photos"
                rows={3}
                maxLength={1000}
                disabled={submitting}
              />
            </label>

            {error && (
              <div
                role="alert"
                className="flex items-center gap-2 rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive"
              >
                <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{error}</span>
              </div>
            )}
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={submitting}
            >
              Cancel
            </Button>
            <Button type="submit" isPending={submitting} loadingText="Sending request…">
              Request new images
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
