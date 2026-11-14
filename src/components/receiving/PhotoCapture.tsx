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
          throw new Error(errData.error || "Failed to get upload authorization");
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
          throw new Error(`Upload to storage failed for ${file.name}`);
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
      setError(err.message || "Photo upload failed");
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
        <div className="text-xs text-rose-600 bg-rose-50 p-2 rounded border border-rose-200">
          {error}
        </div>
      )}

      <div className="flex flex-wrap gap-3 items-center">
        {photos.map((photo, idx) => (
          <div
            key={idx}
            className="relative group border rounded-md p-2 bg-muted/30 flex items-center gap-2 max-w-[200px]"
          >
            {photo.previewUrl ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={photo.previewUrl}
                alt={photo.fileName}
                className="h-10 w-10 object-cover rounded"
              />
            ) : (
              <ImageIcon className="h-6 w-6 text-muted-foreground shrink-0" />
            )}
            <div className="overflow-hidden">
              <div className="text-xs font-medium truncate">{photo.fileName}</div>
              <div className="text-[10px] text-muted-foreground">
                {(photo.fileSizeBytes / 1024).toFixed(0)} KB
              </div>
            </div>
            <button
              type="button"
              disabled={disabled}
              onClick={() => handleRemove(idx)}
              className="text-muted-foreground hover:text-rose-600 ml-auto shrink-0 p-1"
              title="Remove photo"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}

        <label
          className={`border-2 border-dashed rounded-md px-4 py-3 flex items-center gap-2 text-xs font-medium cursor-pointer transition-colors ${
            disabled || uploading
              ? "opacity-50 cursor-not-allowed bg-muted/20"
              : "hover:bg-muted/40 border-muted-foreground/30"
          }`}
        >
          {uploading ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin text-primary" />
              <span>Uploading to S3...</span>
            </>
          ) : (
            <>
              <Camera className="h-4 w-4 text-primary" />
              <span>+ Add Condition Photos</span>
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
