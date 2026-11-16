"use client";

import * as React from "react";
import { Eye, FileText, Image as ImageIcon, Trash2, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { DocumentPreviewFile } from "@/components/ui/document-preview-modal";

interface FilePreviewCardProps {
  file: DocumentPreviewFile;
  onPreview: () => void;
  onRemove?: () => void;
  onDownload?: () => void;
  disabled?: boolean;
  className?: string;
}

const CATEGORY_LABELS: Record<string, string> = {
  RETURN_LABEL: "Return label",
  CARRIER_LABEL: "Shipping label",
  RECEIVING_PHOTO: "Check-in photo",
  DEFECT_PHOTO: "Defect photo",
  PACKING_PHOTO: "Packing photo",
  INVENTORY_ITEM: "Item photo",
  OTHER: "Photo attachment",
};

export function FilePreviewCard({
  file,
  onPreview,
  onRemove,
  onDownload,
  disabled = false,
  className,
}: FilePreviewCardProps) {
  const isImage =
    file.mimeType?.startsWith("image/") ||
    /\.(jpe?g|png|webp|gif|svg)$/i.test(file.fileName);

  const categoryLabel = file.category
    ? CATEGORY_LABELS[file.category] || file.category
    : isImage
    ? "Photo"
    : "Document";

  return (
    <div
      className={cn(
        "flex flex-col items-start justify-between gap-3 rounded-lg border border-border bg-card p-3 sm:flex-row sm:items-center",
        className
      )}
    >
      <div className="flex min-w-0 items-center gap-3">
        {/* Thumbnail or Icon */}
        <button
          type="button"
          onClick={onPreview}
          aria-label={`Preview ${file.fileName}`}
          className="group relative flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-muted/40 transition-colors hover:border-primary/50 focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-1"
        >
          {isImage ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={file.url}
                alt={file.fileName}
                loading="lazy"
                decoding="async"
                className="h-full w-full object-cover transition-transform group-hover:scale-105"
              />
              <div className="absolute inset-0 flex items-center justify-center bg-black/30 opacity-0 transition-opacity group-hover:opacity-100">
                <Eye className="h-4 w-4 text-white" aria-hidden="true" />
              </div>
            </>
          ) : (
            <div className="flex h-full w-full items-center justify-center bg-primary/10 transition-colors group-hover:bg-primary/20">
              <FileText className="h-5 w-5 text-primary" aria-hidden="true" />
            </div>
          )}
        </button>

        {/* File info */}
        <div className="min-w-0">
          <button
            type="button"
            onClick={onPreview}
            className="truncate text-left text-sm font-medium text-foreground hover:text-primary hover:underline focus:outline-none"
          >
            {file.fileName}
          </button>
          <div className="flex items-center gap-2 text-xs tabular-nums text-muted-foreground">
            <span>{categoryLabel}</span>
            {file.fileSizeBytes && file.fileSizeBytes > 0 && (
              <>
                <span>•</span>
                <span>{(file.fileSizeBytes / 1024).toFixed(0)} KB</span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Action buttons */}
      <div className="flex shrink-0 items-center gap-1.5 self-end sm:self-center">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onPreview}
          className="h-8 gap-1 px-2.5 text-xs font-medium"
        >
          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Preview</span>
        </Button>
        {onDownload && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onDownload}
            aria-label={`Download ${file.fileName}`}
            className="h-8 w-8 text-muted-foreground hover:text-foreground"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        )}
        {onRemove && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            disabled={disabled}
            onClick={onRemove}
            aria-label={`Remove ${file.fileName}`}
            className="h-8 w-8 text-muted-foreground hover:text-destructive"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        )}
      </div>
    </div>
  );
}
