"use client";

import * as React from "react";
import { Camera, Trash2, Upload, Loader2, Image as ImageIcon, Eye } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DocumentPreviewModal, type DocumentPreviewFile } from "@/components/ui/document-preview-modal";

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
  const [previewFile, setPreviewFile] = React.useState<DocumentPreviewFile | null>(null);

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
        const category = entityType === "INSPECTION_SESSION" ? "DEFECT_PHOTO" : "RECEIVING_PHOTO";

        // 1. Request presigned URL
        const presignRes = await fetch("/api/storage/presign", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fileName: file.name,
            mimeType: file.type || "image/jpeg",
            fileSizeBytes: file.size,
            category,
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
          headers: presignData.uploadHeaders || { "Content-Type": file.type || "image/jpeg" },
          body: file,
        });

        if (!uploadRes.ok) {
          throw new Error(`Couldn't upload ${file.name} (storage returned ${uploadRes.status}).`);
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
            className="relative group border border-border rounded-lg p-2.5 bg-card flex items-center gap-2.5 max-w-[260px]"
          >
            {photo.previewUrl ? (
              <button
                type="button"
                onClick={() =>
                  setPreviewFile({
                    url: photo.previewUrl!,
                    fileName: photo.fileName,
                    mimeType: photo.mimeType,
                    fileSizeBytes: photo.fileSizeBytes,
                    category: entityType === "INSPECTION_SESSION" ? "DEFECT_PHOTO" : "RECEIVING_PHOTO",
                  })
                }
                title={`Preview ${photo.fileName}`}
                className="relative h-12 w-12 shrink-0 overflow-hidden rounded-md border border-border group-hover:border-primary/50 transition-colors focus:outline-none focus:ring-2 focus:ring-primary"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={photo.previewUrl}
                  alt={photo.fileName}
                  width={48}
                  height={48}
                  loading="lazy"
                  decoding="async"
                  className="h-full w-full object-cover transition-transform group-hover:scale-105"
                />
                <div className="absolute inset-0 flex items-center justify-center bg-black/30 opacity-0 group-hover:opacity-100 transition-opacity">
                  <Eye className="h-4 w-4 text-white" aria-hidden="true" />
                </div>
              </button>
            ) : (
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-md border border-border bg-muted/40">
                <ImageIcon className="h-6 w-6 text-muted-foreground" aria-hidden="true" />
              </div>
            )}
            <div className="min-w-0 flex-1 overflow-hidden">
              <button
                type="button"
                onClick={() => {
                  if (photo.previewUrl) {
                    setPreviewFile({
                      url: photo.previewUrl,
                      fileName: photo.fileName,
                      mimeType: photo.mimeType,
                      fileSizeBytes: photo.fileSizeBytes,
                      category: entityType === "INSPECTION_SESSION" ? "DEFECT_PHOTO" : "RECEIVING_PHOTO",
                    });
                  }
                }}
                className="block text-left text-xs font-medium truncate hover:text-primary hover:underline focus:outline-none"
              >
                {photo.fileName}
              </button>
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

      <DocumentPreviewModal
        file={previewFile}
        isOpen={!!previewFile}
        onClose={() => setPreviewFile(null)}
      />
    </div>
  );
}
