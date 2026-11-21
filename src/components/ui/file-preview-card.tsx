"use client";

import * as React from "react";
import { Eye, FileText, Trash2, Download, Printer, Tag } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { DocumentPreviewFile } from "@/components/ui/document-preview-modal";

interface FilePreviewCardProps {
  file: DocumentPreviewFile;
  onPreview: () => void;
  onRemove?: () => void;
  onDownload?: () => void;
  onPrint?: () => void;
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
  onPrint,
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

  const handleDownload = React.useCallback(() => {
    if (onDownload) {
      onDownload();
      return;
    }
    const a = document.createElement("a");
    a.href = file.url;
    a.download = file.fileName || "download";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }, [file.fileName, file.url, onDownload]);

  const handlePrint = React.useCallback(() => {
    if (onPrint) {
      onPrint();
      return;
    }
    try {
      const printIframe = document.createElement("iframe");
      printIframe.style.position = "fixed";
      printIframe.style.right = "0";
      printIframe.style.bottom = "0";
      printIframe.style.width = "0";
      printIframe.style.height = "0";
      printIframe.style.border = "0";
      printIframe.src = file.url;
      document.body.appendChild(printIframe);
      printIframe.onload = () => {
        try {
          printIframe.contentWindow?.focus();
          printIframe.contentWindow?.print();
        } catch (err) {
          console.error("Print error:", err);
        }
      };
      setTimeout(() => {
        try {
          document.body.removeChild(printIframe);
        } catch {}
      }, 60000);
    } catch (err) {
      console.error("Print frame error:", err);
    }
  }, [file.url, onPrint]);

  // Prominent Shipping Label Presentation (FedEx / Carrier Style)
  if (isShippingLabel) {
    return (
      <div
        className={cn(
          "relative flex flex-col rounded-xl border border-border/90 bg-card p-4 shadow-sm transition-all w-full",
          className
        )}
      >
        {/* Label Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-3">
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

          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handlePrint}
              title="Print"
              className="h-7 gap-1 px-2 text-xs font-medium"
            >
              <Printer className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Print</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleDownload}
              title="Save"
              className="h-7 gap-1 px-2 text-xs font-medium"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Save</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onPreview}
              title="Preview"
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
                  Preview
                </span>
              </div>
            </>
          ) : isPdf ? (
            <div className="relative flex h-full min-h-[260px] max-h-[380px] w-full max-w-[340px] flex-col items-center justify-between rounded-lg border border-zinc-200/90 bg-white p-5 text-zinc-900 shadow-sm transition-shadow group-hover:shadow-md">
              <div className="flex w-full items-center justify-between border-b border-zinc-200 pb-2">
                <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-zinc-700">
                  THERMAL DOCUMENT
                </span>
                <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[10px] text-zinc-600">
                  4×6 THERMAL
                </span>
              </div>

              {/* Simulated Thermal Barcode and Routing Block */}
              <div className="my-auto flex w-full flex-col items-center justify-center gap-2 py-4">
                <svg
                  className="h-16 w-full max-w-[260px] text-zinc-900"
                  viewBox="0 0 240 60"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <rect x="0" y="0" width="4" height="60" />
                  <rect x="7" y="0" width="2" height="60" />
                  <rect x="12" y="0" width="6" height="60" />
                  <rect x="22" y="0" width="3" height="60" />
                  <rect x="28" y="0" width="8" height="60" />
                  <rect x="40" y="0" width="2" height="60" />
                  <rect x="45" y="0" width="5" height="60" />
                  <rect x="54" y="0" width="3" height="60" />
                  <rect x="61" y="0" width="7" height="60" />
                  <rect x="72" y="0" width="2" height="60" />
                  <rect x="78" y="0" width="9" height="60" />
                  <rect x="91" y="0" width="4" height="60" />
                  <rect x="98" y="0" width="3" height="60" />
                  <rect x="105" y="0" width="7" height="60" />
                  <rect x="116" y="0" width="2" height="60" />
                  <rect x="122" y="0" width="5" height="60" />
                  <rect x="131" y="0" width="4" height="60" />
                  <rect x="139" y="0" width="8" height="60" />
                  <rect x="151" y="0" width="3" height="60" />
                  <rect x="158" y="0" width="6" height="60" />
                  <rect x="168" y="0" width="2" height="60" />
                  <rect x="174" y="0" width="5" height="60" />
                  <rect x="183" y="0" width="7" height="60" />
                  <rect x="194" y="0" width="3" height="60" />
                  <rect x="201" y="0" width="6" height="60" />
                  <rect x="211" y="0" width="4" height="60" />
                  <rect x="219" y="0" width="2" height="60" />
                  <rect x="225" y="0" width="6" height="60" />
                  <rect x="235" y="0" width="5" height="60" />
                </svg>
                <span className="font-mono text-[11px] tracking-widest text-zinc-600">
                  CARRIER 4×6 ROUTING
                </span>
              </div>

              <div className="w-full border-t border-dashed border-zinc-200 pt-2 text-center">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary">
                  <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                  Click to open high-resolution viewer
                </span>
              </div>

              {/* Hover overlay */}
              <div className="absolute inset-0 flex items-center justify-center rounded-lg bg-black/40 opacity-0 backdrop-blur-[1px] transition-opacity group-hover:opacity-100">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground shadow-lg transition-transform group-hover:scale-105">
                  <Eye className="h-4 w-4" aria-hidden="true" />
                  Preview label
                </span>
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center gap-2 text-muted-foreground p-6">
              <FileText className="h-10 w-10 text-primary" aria-hidden="true" />
              <span className="text-xs font-medium text-foreground">{file.fileName || categoryLabel}</span>
            </div>
          )}
        </button>

        {/* Footer info & Actions */}
        <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-2.5">
          <span className="truncate text-xs font-mono text-muted-foreground" title={file.fileName}>
            {file.fileName}
          </span>
        </div>
      </div>
    );
  }

  // Standard Compact / Document File Card
  return (
    <div
      className={cn(
        "flex flex-col items-start justify-between gap-3 rounded-lg border border-border bg-card p-3 sm:flex-row sm:items-center w-full",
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
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={handleDownload}
          aria-label={`Download ${file.fileName}`}
          title="Download file"
          className="h-8 w-8 text-muted-foreground hover:text-foreground"
        >
          <Download className="h-3.5 w-3.5" aria-hidden="true" />
        </Button>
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
