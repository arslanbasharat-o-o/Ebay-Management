"use client";

import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import {
  X,
  ZoomIn,
  ZoomOut,
  RotateCw,
  Printer,
  Download,
  FileText,
  Image as ImageIcon,
  RotateCcw,
  AlertTriangle,
  Loader2,
  ExternalLink,
  RefreshCw,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface DocumentPreviewFile {
  url: string;
  fileName: string;
  mimeType?: string;
  fileSizeBytes?: number;
  category?: string;
  title?: string;
}

interface DocumentPreviewModalProps {
  file: DocumentPreviewFile | null;
  isOpen: boolean;
  onClose: () => void;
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

export function DocumentPreviewModal({
  file,
  isOpen,
  onClose,
}: DocumentPreviewModalProps) {
  const [zoom, setZoom] = React.useState(1);
  const [rotation, setRotation] = React.useState(0);
  const [loading, setLoading] = React.useState(true);
  const [hasError, setHasError] = React.useState(false);
  const [labelFormat, setLabelFormat] = React.useState<"thermal" | "standard">("thermal");
  const iframeRef = React.useRef<HTMLIFrameElement>(null);

  // Load workstation preference if available
  React.useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const stored = localStorage.getItem("ebay_workstation_settings");
      if (stored) {
        const parsed = JSON.parse(stored);
        if (parsed.labelFormat === "standard-8.5x11") {
          setLabelFormat("standard");
        } else {
          setLabelFormat("thermal");
        }
      }
    } catch {
      // Ignore
    }
  }, []);

  // Reset state when file changes or modal opens
  React.useEffect(() => {
    if (isOpen) {
      setZoom(1);
      setRotation(0);
      setLoading(true);
      setHasError(false);
    }
  }, [isOpen, file?.url]);

  const isImage = React.useMemo(() => {
    if (!file) return false;
    if (/\.(jpe?g|png|webp|gif|svg|bmp)$/i.test(file.fileName)) return true;
    if (file.mimeType?.startsWith("image/")) return true;
    return false;
  }, [file]);

  const isPdf = React.useMemo(() => {
    if (!file) return false;
    if (isImage) return false;
    if (file.mimeType === "application/pdf") return true;
    return file.fileName.toLowerCase().endsWith(".pdf") || file.url.toLowerCase().includes(".pdf");
  }, [file, isImage]);

  // Direct clean PDF URL for iframe rendering
  const pdfSourceUrl = React.useMemo(() => {
    if (!file?.url) return "";
    return file.url;
  }, [file?.url]);

  // Safety fallback for PDF load event: Chromium PDF plugin does not always emit standard DOM load events
  React.useEffect(() => {
    if (!isOpen || !isPdf) return undefined;
    const timer = setTimeout(() => {
      setLoading(false);
    }, 1200);
    return () => clearTimeout(timer);
  }, [isOpen, isPdf, file?.url]);

  const categoryLabel = file?.category
    ? CATEGORY_LABELS[file.category] || file.category
    : isPdf
    ? "Document label"
    : "Photo";

  const handleZoomIn = () => setZoom((z) => Math.min(3, +(z + 0.25).toFixed(2)));
  const handleZoomOut = () => setZoom((z) => Math.max(0.5, +(z - 0.25).toFixed(2)));
  const handleResetZoom = () => {
    setZoom(1);
    setRotation(0);
  };
  const handleRotate = () => setRotation((r) => (r + 90) % 360);

  const handleOpenInNewWindow = React.useCallback(() => {
    if (!file?.url) return;
    window.open(file.url, "_blank", "noopener,noreferrer");
  }, [file?.url]);

  const handleDownload = React.useCallback(() => {
    if (!file) return;
    const a = document.createElement("a");
    a.href = file.url;
    a.download = file.fileName || "download";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }, [file]);

  const handlePrint = React.useCallback(() => {
    if (!file) return;

    if (isPdf) {
      // 1. Direct print on the existing PDF iframe
      if (iframeRef.current?.contentWindow) {
        try {
          iframeRef.current.contentWindow.focus();
          iframeRef.current.contentWindow.print();
          return;
        } catch {
          // Cross-origin / sandboxed PDF viewer restriction, fall through to dedicated iframe
        }
      }

      // 2. Hidden dedicated print iframe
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
          } catch {
            const printWin = window.open(file.url, "_blank");
            if (printWin) {
              printWin.focus();
              printWin.onload = () => {
                try {
                  printWin.print();
                } catch {
                  // Ignore
                }
              };
            }
          }
        };

        setTimeout(() => {
          try {
            document.body.removeChild(printIframe);
          } catch {
            // Ignore
          }
        }, 60000);
        return;
      } catch {
        const printWin = window.open(file.url, "_blank");
        printWin?.focus();
        return;
      }
    }

    // 3. For Image files:
    const printIframe = document.createElement("iframe");
    printIframe.style.position = "fixed";
    printIframe.style.right = "0";
    printIframe.style.bottom = "0";
    printIframe.style.width = "0";
    printIframe.style.height = "0";
    printIframe.style.border = "0";
    document.body.appendChild(printIframe);

    const doc = printIframe.contentWindow?.document;
    if (!doc) return;

    const isThermal = labelFormat === "thermal";
    const pageCSS = isThermal
      ? "@page { size: 4in 6in; margin: 0; }"
      : "@page { size: auto; margin: 10mm; }";

    doc.open();
    doc.write(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>${file.fileName}</title>
          <style>
            ${pageCSS}
            html, body {
              margin: 0;
              padding: 0;
              height: 100%;
              display: flex;
              align-items: center;
              justify-content: center;
              background: #fff;
            }
            img {
              max-width: 100%;
              max-height: 100%;
              object-fit: contain;
              transform: rotate(${rotation}deg);
            }
          </style>
          <script>
            function doPrint() {
              setTimeout(function() {
                window.focus();
                window.print();
              }, 150);
            }
          </script>
        </head>
        <body>
          <img src="${file.url}" alt="${file.fileName}" onload="doPrint()" />
        </body>
      </html>
    `);
    doc.close();

    setTimeout(() => {
      try {
        printIframe.contentWindow?.focus();
        printIframe.contentWindow?.print();
      } catch {
        // Ignore
      }
    }, 400);

    setTimeout(() => {
      try {
        document.body.removeChild(printIframe);
      } catch {
        // Ignore
      }
    }, 60000);
  }, [file, isPdf, labelFormat, rotation]);

  // Keyboard controls
  React.useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      } else if (isImage && (e.key === "+" || e.key === "=")) {
        e.preventDefault();
        setZoom((z) => Math.min(3, +(z + 0.25).toFixed(2)));
      } else if (isImage && (e.key === "-" || e.key === "_")) {
        e.preventDefault();
        setZoom((z) => Math.max(0.5, +(z - 0.25).toFixed(2)));
      } else if (isImage && e.key === "0") {
        e.preventDefault();
        setZoom(1);
        setRotation(0);
      } else if (isImage && e.key.toLowerCase() === "r" && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        setRotation((r) => (r + 90) % 360);
      } else if (e.key.toLowerCase() === "p" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        handlePrint();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, isImage, onClose, handlePrint]);

  if (!isOpen || !file) return null;

  return (
    <DialogPrimitive.Root open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content
          className={cn(
            "fixed left-[50%] top-[50%] z-50 flex h-[94vh] w-[96vw] max-w-6xl translate-x-[-50%] translate-y-[-50%] flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95"
          )}
          aria-label={file.fileName}
        >
          {/* Header */}
          <div className="flex shrink-0 items-center justify-between border-b border-border bg-muted/40 px-5 py-3">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                {isPdf ? (
                  <FileText className="h-5 w-5" aria-hidden="true" />
                ) : (
                  <ImageIcon className="h-5 w-5" aria-hidden="true" />
                )}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2 className="truncate text-sm font-semibold text-foreground">
                    {file.fileName}
                  </h2>
                  <span className="shrink-0 rounded-md border border-primary/20 bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
                    {categoryLabel}
                  </span>
                </div>
                {file.fileSizeBytes && file.fileSizeBytes > 0 && (
                  <p className="text-xs tabular-nums text-muted-foreground">
                    {(file.fileSizeBytes / 1024).toFixed(0)} KB
                  </p>
                )}
              </div>
            </div>

            {/* Action Buttons */}
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleOpenInNewWindow}
                title="Open in new window"
                className="h-8 gap-1.5 px-2.5 text-xs font-medium"
              >
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Pop out</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handlePrint}
                title="Print document (Ctrl+P / Cmd+P)"
                className="h-8 gap-1.5 px-2.5 text-xs font-medium"
              >
                <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Print</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleDownload}
                title="Download file"
                className="h-8 gap-1.5 px-2.5 text-xs font-medium"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Download</span>
              </Button>
              <DialogPrimitive.Close asChild>
                <Button
                  type="button"
                  variant="icon"
                  size="icon"
                  aria-label="Close preview"
                  className="h-8 w-8 rounded-md text-muted-foreground hover:text-foreground"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </Button>
              </DialogPrimitive.Close>
            </div>
          </div>

          {/* Subtoolbar Controls */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/20 px-5 py-2">
            {isImage ? (
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={handleZoomOut}
                  disabled={zoom <= 0.5}
                  title="Zoom out (-)"
                  className="h-7 w-7"
                >
                  <ZoomOut className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
                <span className="w-12 text-center font-mono text-xs tabular-nums text-muted-foreground">
                  {Math.round(zoom * 100)}%
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={handleZoomIn}
                  disabled={zoom >= 3}
                  title="Zoom in (+)"
                  className="h-7 w-7"
                >
                  <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={handleResetZoom}
                  title="Reset zoom (0)"
                  className="h-7 w-7"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={handleRotate}
                  title="Rotate 90° (R)"
                  className="h-7 w-7"
                >
                  <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </div>
            ) : (
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <span className="font-medium text-foreground">PDF viewer</span>
                <span>•</span>
                <span>Native high-resolution render</span>
              </div>
            )}

            {/* Print format selector */}
            <div className="flex items-center gap-2">
              <span className="hidden text-xs text-muted-foreground sm:inline">Format:</span>
              <div className="inline-flex rounded-lg border border-border bg-card p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setLabelFormat("thermal")}
                  className={cn(
                    "rounded-md px-2.5 py-1 font-medium transition-colors",
                    labelFormat === "thermal"
                      ? "bg-primary text-primary-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  4×6 Thermal
                </button>
                <button
                  type="button"
                  onClick={() => setLabelFormat("standard")}
                  className={cn(
                    "rounded-md px-2.5 py-1 font-medium transition-colors",
                    labelFormat === "standard"
                      ? "bg-primary text-primary-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  8.5×11 Sheet
                </button>
              </div>
            </div>
          </div>

          {/* Main Viewer Canvas */}
          <div className="relative flex flex-1 flex-col items-center justify-center overflow-auto bg-zinc-950/80 p-4 sm:p-6">
            {loading && !hasError && (
              <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-background/60 backdrop-blur-sm">
                <Loader2 className="h-7 w-7 animate-spin text-primary" aria-hidden="true" />
                <span className="text-xs text-muted-foreground">Loading document…</span>
              </div>
            )}

            {hasError ? (
              <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-border bg-card p-8 text-center shadow-lg">
                <AlertTriangle className="h-9 w-9 text-destructive" aria-hidden="true" />
                <div>
                  <p className="text-sm font-semibold text-foreground">Document could not be displayed</p>
                  <p className="mt-1 text-xs text-muted-foreground max-w-sm">
                    The file may be in an unsupported format or your browser has blocked embedded frame rendering.
                  </p>
                </div>
                <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setHasError(false);
                      setLoading(true);
                    }}
                    className="gap-1.5"
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    Retry
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleOpenInNewWindow}
                    className="gap-1.5"
                  >
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    Open in new window
                  </Button>
                  <Button type="button" size="sm" onClick={handleDownload} className="gap-1.5">
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    Download file
                  </Button>
                </div>
              </div>
            ) : isPdf ? (
              <div className="flex h-full w-full flex-col items-center justify-center">
                {/* Note: In Chromium, CSS transforms on parents of PDF iframes cause blank white renders.
                    We avoid transform on the PDF container completely. */}
                <div
                  className={cn(
                    "flex h-full w-full flex-col items-center justify-center transition-all duration-200",
                    labelFormat === "thermal"
                      ? "max-w-[480px] max-h-[720px] aspect-[4/6]"
                      : "max-w-5xl max-h-[82vh]"
                  )}
                >
                  <iframe
                    ref={iframeRef}
                    src={pdfSourceUrl}
                    title={file.fileName}
                    onLoad={() => setLoading(false)}
                    onError={() => {
                      setLoading(false);
                      setHasError(true);
                    }}
                    className="h-full w-full rounded-xl border border-zinc-200/40 bg-white shadow-2xl"
                  />
                </div>

                {/* Helper fallback action bar below viewer */}
                <div className="mt-3 flex items-center justify-center gap-2 text-xs text-zinc-400">
                  <span>Having trouble viewing?</span>
                  <button
                    type="button"
                    onClick={handleOpenInNewWindow}
                    className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                  >
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    Open in new window
                  </button>
                  <span>·</span>
                  <button
                    type="button"
                    onClick={handleDownload}
                    className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                  >
                    <Download className="h-3 w-3" aria-hidden="true" />
                    Download
                  </button>
                </div>
              </div>
            ) : (
              <div
                className="flex h-full w-full items-center justify-center overflow-auto"
                style={{
                  transform: `scale(${zoom}) rotate(${rotation}deg)`,
                  transformOrigin: "center center",
                  transition: "transform 150ms ease-out",
                }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={file.url}
                  alt={file.fileName}
                  loading="eager"
                  decoding="async"
                  onLoad={() => setLoading(false)}
                  onError={() => {
                    setLoading(false);
                    setHasError(true);
                  }}
                  className={cn(
                    "max-h-[78vh] max-w-[88vw] rounded-xl object-contain shadow-2xl transition-opacity duration-200",
                    loading && "opacity-0"
                  )}
                />
              </div>
            )}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
