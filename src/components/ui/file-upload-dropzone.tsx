"use client";

import * as React from "react";
import { Upload, AlertCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import { FilePreviewCard } from "@/components/ui/file-preview-card";
import { UploadAnimation } from "@/components/ui/upload-animation";
import type { DocumentPreviewFile } from "@/components/ui/document-preview-modal";

export interface FileUploadDropzoneProps {
  id?: string;
  name?: string;
  accept?: string;
  maxSizeBytes?: number;
  disabled?: boolean;
  uploading?: boolean;
  uploadingText?: string;
  error?: string | null;
  title?: string;
  hint?: string;
  file?: DocumentPreviewFile | null;
  onFileSelect: (file: File) => void | Promise<void>;
  onPreview?: () => void;
  onRemove?: () => void;
  className?: string;
  dropzoneClassName?: string;
  compact?: boolean;
  "aria-label"?: string;
}

const DEFAULT_MAX_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB
const DEFAULT_ACCEPT = "application/pdf,.pdf,image/*,.jpg,.jpeg,.png,.webp";

export function FileUploadDropzone({
  id,
  name,
  accept = DEFAULT_ACCEPT,
  maxSizeBytes = DEFAULT_MAX_SIZE_BYTES,
  disabled = false,
  uploading = false,
  uploadingText = "Uploading file…",
  error,
  title = "Attach shipping label",
  hint = "PDF, PNG, JPEG, or WebP · max 10 MB",
  file,
  onFileSelect,
  onPreview,
  onRemove,
  className,
  dropzoneClassName,
  compact = false,
  "aria-label": ariaLabel,
}: FileUploadDropzoneProps) {
  const [isDragging, setIsDragging] = React.useState(false);
  const [localError, setLocalError] = React.useState<string | null>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const generatedId = React.useId();
  const dropzoneId = id || generatedId;

  const activeError = error || localError;

  const validateAndHandleFile = (candidate: File | undefined) => {
    setLocalError(null);
    if (!candidate) return;

    if (maxSizeBytes && candidate.size > maxSizeBytes) {
      const maxMb = (maxSizeBytes / (1024 * 1024)).toFixed(0);
      setLocalError(`File exceeds maximum size of ${maxMb} MB.`);
      return;
    }

    if (accept) {
      const acceptedTypes = accept.split(",").map((t) => t.trim().toLowerCase());
      const rawExt = candidate.name.split(".").pop()?.toLowerCase() || "";
      const fileExt = `.${rawExt}`;
      const fileMime = candidate.type.toLowerCase();

      const isPdfCandidate = fileExt === ".pdf" || fileMime === "application/pdf";
      const isImageCandidate =
        ["jpg", "jpeg", "png", "webp", "gif", "bmp"].includes(rawExt) ||
        fileMime.startsWith("image/");

      const isAllowed = acceptedTypes.some((type) => {
        if (type === "application/pdf" || type === ".pdf") return isPdfCandidate;
        if (type === "image/*") return isImageCandidate;
        if (type.startsWith(".")) {
          return (
            fileExt === type ||
            (type === ".jpg" && fileExt === ".jpeg") ||
            (type === ".jpeg" && fileExt === ".jpg")
          );
        }
        if (type.endsWith("/*")) {
          return fileMime.startsWith(type.replace("/*", ""));
        }
        if (type === "image/jpeg") {
          return (
            fileMime === "image/jpeg" ||
            fileMime === "image/jpg" ||
            fileMime === "image/pjpeg" ||
            fileExt === ".jpg" ||
            fileExt === ".jpeg"
          );
        }
        if (type === "image/png") {
          return fileMime === "image/png" || fileExt === ".png";
        }
        if (type === "image/webp") {
          return fileMime === "image/webp" || fileExt === ".webp";
        }
        return fileMime === type || fileExt === type;
      });

      if (!isAllowed) {
        setLocalError("File format is not supported. Please upload a PDF or image.");
        return;
      }
    }

    onFileSelect(candidate);
  };

  const handleDragOver = (e: React.DragEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (disabled || uploading) return;
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    if (disabled || uploading) return;

    const droppedFile = e.dataTransfer.files?.[0];
    validateAndHandleFile(droppedFile);
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFile = e.target.files?.[0];
    validateAndHandleFile(selectedFile);
    // Reset input so re-selecting same file triggers change
    e.target.value = "";
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if (disabled || uploading) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      inputRef.current?.click();
    }
  };

  // If a file is already selected/attached, show the FilePreviewCard
  if (file && file.url) {
    return (
      <div className={cn("w-full space-y-2", className)}>
        <FilePreviewCard
          file={file}
          onPreview={onPreview ?? (() => {})}
          onRemove={disabled ? undefined : onRemove}
          disabled={disabled}
        />
        {activeError && (
          <p role="alert" className="flex items-center gap-1.5 text-xs text-destructive">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{activeError}</span>
          </p>
        )}
      </div>
    );
  }

  return (
    <div className={cn("w-full space-y-2", className)}>
      <label
        htmlFor={dropzoneId}
        onDragOver={handleDragOver}
        onDragEnter={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        onKeyDown={handleKeyDown}
        tabIndex={disabled || uploading ? -1 : 0}
        aria-label={ariaLabel || title}
        className={cn(
          "group relative flex w-full flex-col items-center justify-center rounded-xl border border-dashed text-center transition-all duration-150 focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-2",
          compact ? "p-3.5 min-h-[90px]" : "p-5 min-h-[120px]",
          disabled || uploading
            ? "cursor-not-allowed opacity-60 bg-muted/20 border-border"
            : "cursor-pointer bg-muted/15 hover:bg-muted/30 border-border/80 hover:border-primary/60",
          isDragging && !disabled && !uploading && "border-primary bg-primary/10 ring-2 ring-primary/30",
          activeError && "border-destructive/60 bg-destructive/5",
          dropzoneClassName
        )}
      >
        <input
          ref={inputRef}
          id={dropzoneId}
          name={name}
          type="file"
          accept={accept}
          aria-label={ariaLabel || title}
          className="sr-only"
          disabled={disabled || uploading}
          onChange={handleInputChange}
        />

        {uploading ? (
          <div className="flex flex-col items-center justify-center py-2">
            <UploadAnimation size={compact ? "sm" : "md"} text={uploadingText} />
          </div>
        ) : (
          <div className="flex flex-col items-center gap-1.5 py-0.5">
            <div
              className={cn(
                "flex items-center justify-center rounded-full bg-muted/60 transition-colors group-hover:bg-primary/15",
                compact ? "size-8" : "size-10"
              )}
            >
              <Upload
                className={cn(
                  "text-muted-foreground transition-colors group-hover:text-primary",
                  compact ? "size-4" : "size-5"
                )}
                aria-hidden="true"
              />
            </div>
            <div className="space-y-0.5">
              <span className={cn("block font-medium text-foreground", compact ? "text-xs" : "text-sm font-semibold")}>
                {title}
              </span>
              {hint && (
                <span className="block text-xs text-muted-foreground line-clamp-1">
                  {hint}
                </span>
              )}
            </div>
          </div>
        )}
      </label>

      {activeError && (
        <p role="alert" className="flex items-center gap-1.5 text-xs text-destructive">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{activeError}</span>
        </p>
      )}
    </div>
  );
}
