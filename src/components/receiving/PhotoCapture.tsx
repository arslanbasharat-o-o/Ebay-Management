"use client";

import { workflowFetch } from "@/lib/ui/use-workflow-alerts";

import * as React from "react";
import { Camera, Trash2, Eye, Image as ImageIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DocumentPreviewModal, type DocumentPreviewFile } from "@/components/ui/document-preview-modal";
import { UploadAnimation } from "@/components/ui/upload-animation";
import { resolvePhotoMimeType } from "@/lib/storage/mime";
import { cn } from "@/lib/utils";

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
  entityId?: string;
  disabled?: boolean;
}

export function PhotoCapture({
  photos,
  onChange,
  entityType = "RECEIVING_SESSION",
  entityId,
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
        const normalizedMime =
          resolvePhotoMimeType(file.name, file.type) ?? (file.type || "image/jpeg");

        // 1. Request presigned URL
        const presignRes = await workflowFetch("/api/storage/presign", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fileName: file.name,
            mimeType: normalizedMime,
            fileSizeBytes: file.size,
            category,
            entityType,
            ...(entityId ? { entityId } : {}),
          }),
        });

        if (!presignRes.ok) {
          const errData = await presignRes.json();
          throw new Error(errData.error || "Couldn't prepare the photo upload. Try again.");
        }

        const { data: presignData } = await presignRes.json();

        // 2. Upload file directly to S3/MinIO/RustFS
        const uploadRes = await workflowFetch(presignData.uploadUrl, {
          method: "PUT",
          headers: presignData.uploadHeaders || { "Content-Type": normalizedMime },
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
      // Reset input so user can re-select if needed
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

      {/* Prominent Photo Gallery Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3.5">
        {photos.map((photo, idx) => (
          <div
            key={idx}
            className="group relative aspect-square overflow-hidden rounded-xl border border-border/80 bg-muted/20 shadow-sm transition-all hover:border-primary/60 hover:shadow-md"
          >
            {photo.previewUrl ? (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={photo.previewUrl}
                  alt={photo.fileName}
                  loading="lazy"
                  decoding="async"
                  onClick={() =>
                    setPreviewFile({
                      url: photo.previewUrl!,
                      fileName: photo.fileName,
                      mimeType: photo.mimeType,
                      fileSizeBytes: photo.fileSizeBytes,
                      category: entityType === "INSPECTION_SESSION" ? "DEFECT_PHOTO" : "RECEIVING_PHOTO",
                    })
                  }
                  className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105 cursor-pointer"
                />

                {/* Top Actions: Delete Button */}
                <div className="absolute top-2 right-2 z-10">
                  <Button
                    type="button"
                    disabled={disabled}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleRemove(idx);
                    }}
                    aria-label={`Remove ${photo.fileName}`}
                    size="icon"
                    className="h-7 w-7 rounded-full bg-black/65 text-white backdrop-blur-sm hover:bg-destructive hover:text-white transition-colors"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                </div>

                {/* Bottom Overlay with File Info & Enlarge action */}
                <div
                  onClick={() =>
                    setPreviewFile({
                      url: photo.previewUrl!,
                      fileName: photo.fileName,
                      mimeType: photo.mimeType,
                      fileSizeBytes: photo.fileSizeBytes,
                      category: entityType === "INSPECTION_SESSION" ? "DEFECT_PHOTO" : "RECEIVING_PHOTO",
                    })
                  }
                  className="absolute inset-x-0 bottom-0 z-10 flex flex-col justify-end bg-gradient-to-t from-black/85 via-black/45 to-transparent p-2.5 text-white cursor-pointer transition-opacity"
                >
                  <p className="truncate text-xs font-medium text-white" title={photo.fileName}>
                    {photo.fileName}
                  </p>
                  <div className="flex items-center justify-between text-[11px] text-zinc-300">
                    <span className="tabular-nums">{(photo.fileSizeBytes / 1024).toFixed(0)} KB</span>
                    <span className="flex items-center gap-1 font-medium text-primary-foreground group-hover:underline">
                      <Eye className="h-3 w-3" />
                      Enlarge
                    </span>
                  </div>
                </div>
              </>
            ) : (
              <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-3 text-center text-muted-foreground">
                <ImageIcon className="h-8 w-8 text-muted-foreground" aria-hidden="true" />
                <span className="truncate text-xs font-medium">{photo.fileName}</span>
              </div>
            )}
          </div>
        ))}

        {/* Matching Add Photos Drop Card */}
        <label
          className={cn(
            "relative flex aspect-square cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-border/80 bg-muted/15 p-3 text-center transition-all hover:border-primary/60 hover:bg-primary/5 focus-within:ring-2 focus-within:ring-primary",
            (disabled || uploading) && "cursor-not-allowed opacity-60 bg-muted/20"
          )}
        >
          {uploading ? (
            <div className="flex flex-col items-center justify-center gap-2 p-2">
              <UploadAnimation size="sm" text="Uploading…" />
            </div>
          ) : (
            <div className="flex flex-col items-center gap-2 p-2">
              <div className="flex h-11 w-11 items-center justify-center rounded-full bg-primary/10 text-primary transition-transform group-hover:scale-105">
                <Camera className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <span className="block text-xs font-semibold text-foreground">Add photos</span>
                <span className="block text-[10px] text-muted-foreground mt-0.5">JPG, PNG, WebP</span>
              </div>
            </div>
          )}
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            multiple
            capture="environment"
            className="sr-only"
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
