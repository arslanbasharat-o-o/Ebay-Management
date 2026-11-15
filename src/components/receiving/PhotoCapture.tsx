"use client";

import * as React from "react";
import { Camera, Trash2, Upload, Loader2, Image as ImageIcon } from "lucide-react";
import { Button } from "@/components/ui/button";

export interface CapturedPhoto {
  fileName: string;
  fileKey: string;
  mimeType: string;
  fileSizeBytes: number;
  previewUrl?: string;
}

interface PhotoCaptureProps {
  photos: CapturedPhoto[];
  onChange: (photos: CapturedPhoto[]) => void;
  entityType?: "RECEIVING_SESSION" | "INSPECTION_SESSION";
  disabled?: boolean;
}

export function PhotoCapture({
  photos,
  onChange,
  entityType = "RECEIVING_SESSION",
  disabled = false,
}: PhotoCaptureProps) {
  const [uploading, setUploading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    setUploading(true);
    setError(null);

    try {
      const newPhotos: CapturedPhoto[] = [];

      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        if (!file) continue;

        // 1. Request presigned URL
        const presignRes = await fetch("/api/storage/presign", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fileName: file.name,
            mimeType: file.type || "image/jpeg",
            fileSizeBytes: file.size,
            category: "RECEIVING_PHOTO",
            entityType,
          }),
        });

        if (!presignRes.ok) {
          const errData = await presignRes.json();
          throw new Error(errData.error || "Couldn't prepare the photo upload. Try again.");
        }

        const { data: presignData } = await presignRes.json();

        // 2. Upload file directly to S3/MinIO
        const uploadRes = await fetch(presignData.uploadUrl, {
          method: "PUT",
          headers: {
            "Content-Type": file.type || "image/jpeg",
          },
          body: file,
        });

        if (!uploadRes.ok) {
          throw new Error(`Couldn't upload ${file.name}`);
        }

        const previewUrl = URL.createObjectURL(file);
        newPhotos.push({
          fileName: file.name,
          fileKey: presignData.fileKey,
          mimeType: file.type || "image/jpeg",
          fileSizeBytes: file.size,
          previewUrl,
        });
      }

      onChange([...photos, ...newPhotos]);
    } catch (err: any) {
      setError(err.message || "Couldn't upload the photo. Try again.");
    } finally {
      setUploading(false);
      // Reset input
      e.target.value = "";
    }
  };

  const handleRemove = (index: number) => {
    const updated = photos.filter((_, i) => i !== index);
    onChange(updated);
  };

  return (
    <div className="space-y-3">
      {error && (
        <div role="alert" className="text-sm text-destructive bg-destructive/10 p-3 rounded-md border border-destructive/20">
          {error}
        </div>
      )}

      <div className="flex flex-wrap gap-3 items-center">
        {photos.map((photo, idx) => (
          <div
            key={idx}
            className="relative group border border-border rounded-lg p-3 bg-card flex items-center gap-3 max-w-[240px]"
          >
            {photo.previewUrl ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={photo.previewUrl}
                alt={photo.fileName}
                width={48}
                height={48}
                loading="lazy"
                decoding="async"
                className="h-12 w-12 object-cover rounded-md"
              />
            ) : (
              <ImageIcon className="h-6 w-6 text-muted-foreground shrink-0" aria-hidden="true" />
            )}
            <div className="overflow-hidden">
              <div className="text-xs font-medium truncate">{photo.fileName}</div>
              <div className="text-xs tabular-nums text-muted-foreground">
                {(photo.fileSizeBytes / 1024).toFixed(0)} KB
              </div>
            </div>
            <Button
              type="button"
              disabled={disabled}
              onClick={() => handleRemove(idx)}
              aria-label={`Remove ${photo.fileName}`}
              variant="icon"
              size="icon"
              className="size-8 rounded-md text-muted-foreground hover:text-destructive"
            >
              <Trash2 aria-hidden="true" className="h-4 w-4" />
            </Button>
          </div>
        ))}

        <label
          className={`border border-dashed rounded-lg px-4 py-3 flex items-center gap-2 text-sm font-medium cursor-pointer transition-colors ${
            disabled || uploading
              ? "opacity-70 cursor-not-allowed bg-muted/20"
              : "hover:bg-muted/50 border-border"
          }`}
        >
          {uploading ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden="true" />
              <span>Uploading…</span>
            </>
          ) : (
            <>
              <Camera className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              <span>Add package condition photos</span>
            </>
          )}
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            multiple
            capture="environment"
            className="hidden"
            onChange={handleFileSelect}
            disabled={disabled || uploading}
          />
        </label>
      </div>
    </div>
  );
}
