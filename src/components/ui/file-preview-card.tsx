"use client";

import * as React from "react";
import { Eye, FileText, Image as ImageIcon, Trash2, Download, Printer, Tag } from "lucide-react";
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
  variant?: "auto" | "label" | "compact";
}

const CATEGORY_LABELS: Record<string, string> = {
  RETURN_LABEL: "Return shipping label",
  CARRIER_LABEL: "Shipping label",
  RECEIVING_PHOTO: "Check-in photo",
  DEFECT_PHOTO: "Defect inspection photo",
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
  variant = "auto",
}: FilePreviewCardProps) {
  const isImage =
    /\.(jpe?g|png|webp|gif|svg|bmp)$/i.test(file.fileName) ||
    Boolean(file.mimeType?.startsWith("image/"));

  const isPdf =
    !isImage &&
    (file.mimeType === "application/pdf" || /\.pdf$/i.test(file.fileName));

  const isShippingLabel =
    variant === "label" ||
    (variant === "auto" &&
      (file.category === "RETURN_LABEL" ||
        file.category === "CARRIER_LABEL" ||
        /label/i.test(file.fileName)));

  const categoryLabel = file.category
    ? CATEGORY_LABELS[file.category] || file.category
    : isShippingLabel
    ? "Shipping label"
    : isImage
    ? "Photo"
    : "Document";

  const sizeKb =
    file.fileSizeBytes && file.fileSizeBytes > 0
      ? `${(file.fileSizeBytes / 1024).toFixed(0)} KB`
      : null;

  // Prominent Shipping Label Presentation (FedEx / Carrier Style)
  if (isShippingLabel) {
    return (
      <div
        className={cn(
          "relative flex flex-col rounded-2xl border-2 border-border/90 bg-card p-4 shadow-sm transition-all max-w-sm sm:max-w-md w-full",
          className
        )}
      >
        {/* Label Header */}
        <div className="flex items-center justify-between gap-2 border-b border-border/60 pb-3">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Tag className="h-4 w-4" aria-hidden="true" />
            </span>
            <div>
              <span className="block text-xs font-semibold uppercase tracking-wider text-foreground">
                {categoryLabel}
              </span>
              <span className="block text-[11px] tabular-nums text-muted-foreground">
                {isPdf ? "PDF document" : isImage ? "Image label" : "Document"}
                {sizeKb && ` • ${sizeKb}`}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onPreview}
              title="Preview / Enlarge label"
              className="h-7 gap-1 px-2 text-xs font-medium"
            >
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Preview</span>
            </Button>
            {onRemove && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                disabled={disabled}
                onClick={onRemove}
                aria-label={`Remove ${file.fileName}`}
                className="h-7 w-7 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            )}
          </div>
        </div>

        {/* Hero Label Area */}
        <button
          type="button"
          onClick={onPreview}
          aria-label={`Preview ${file.fileName}`}
          className="group relative my-3 flex min-h-[260px] max-h-[380px] w-full cursor-pointer items-center justify-center overflow-hidden rounded-xl border border-zinc-200 bg-white p-2.5 shadow-inner transition-all hover:border-primary/60 dark:border-zinc-800 dark:bg-zinc-950 focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-1"
        >
          {isImage ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={file.url}
                alt={file.fileName}
                loading="lazy"
                decoding="async"
                className="max-h-[340px] w-full rounded object-contain transition-transform duration-200 group-hover:scale-[1.02]"
              />
              <div className="absolute inset-0 flex items-center justify-center bg-black/30 opacity-0 backdrop-blur-[1px] transition-opacity group-hover:opacity-100">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-black/75 px-3 py-1.5 text-xs font-medium text-white shadow">
                  <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                  Click to enlarge label
                </span>
              </div>
            </>
          ) : isPdf ? (
            <div className="relative flex h-full min-h-[260px] w-full flex-col items-center justify-center gap-2 rounded bg-muted/30 p-4 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                <FileText className="h-7 w-7" aria-hidden="true" />
              </div>
              <span className="text-xs font-medium text-foreground">PDF Shipping Label</span>
              <span className="text-[11px] text-muted-foreground">Click to view high-resolution label document</span>
              <span className="mt-1 inline-flex items-center gap-1.5 rounded-full bg-primary/15 px-3 py-1 text-xs font-medium text-primary">
                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                Open label viewer
              </span>
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center gap-2 text-muted-foreground">
              <FileText className="h-10 w-10 text-primary" aria-hidden="true" />
              <span className="text-xs font-medium text-foreground">Shipping document</span>
            </div>
          )}
        </button>

        {/* Footer info & Actions */}
        <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-2.5">
          <span className="truncate text-[11px] text-muted-foreground font-mono" title={file.fileName}>
            {file.fileName}
          </span>
          <div className="flex items-center gap-1 shrink-0">
            {onDownload && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={onDownload}
                className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Save</span>
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onPreview}
              className="h-7 gap-1 px-2.5 text-xs font-medium"
            >
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Verify label</span>
            </Button>
          </div>
        </div>
      </div>
    );
  }

  // Standard Compact / Document File Card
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
          className="group relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-muted/40 transition-colors hover:border-primary/50 focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-1"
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
            {sizeKb && (
              <>
                <span>•</span>
                <span>{sizeKb}</span>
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
