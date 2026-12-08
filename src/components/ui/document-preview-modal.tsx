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
  ImagePlus,
  RotateCcw,
  AlertTriangle,
  Loader2,
  RefreshCw,
  ExternalLink,
  Maximize2,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { printAttachmentDocument } from "@/lib/ui/print-label";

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
  onUpdatePhoto?: () => void;
  updatePhotoLabel?: string;
  positionLabel?: string;
  onPrevious?: () => void;
  onNext?: () => void;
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
  onUpdatePhoto,
  updatePhotoLabel = "Change photo",
  positionLabel,
  onPrevious,
  onNext,
}: DocumentPreviewModalProps) {
  const [zoom, setZoom] = React.useState(1);
  const [rotation, setRotation] = React.useState(0);
  const [loading, setLoading] = React.useState(true);
  const [hasError, setHasError] = React.useState(false);
  const [reloadNonce, setReloadNonce] = React.useState(0);
  const [labelFormat, setLabelFormat] = React.useState<"thermal" | "standard">("thermal");
  const iframeRef = React.useRef<HTMLIFrameElement>(null);
  const imageStageRef = React.useRef<HTMLDivElement>(null);
  const dragState = React.useRef<{ active: boolean; startX: number; startY: number; scrollLeft: number; scrollTop: number; moved: boolean }>({
    active: false,
    startX: 0,
    startY: 0,
    scrollLeft: 0,
    scrollTop: 0,
    moved: false,
  });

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
    if (
      file.category === "INVENTORY_ITEM" ||
      file.category === "RECEIVING_PHOTO" ||
      file.category === "DEFECT_PHOTO" ||
      file.category === "PACKING_PHOTO"
    ) {
      return true;
    }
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
  const handleRotateLeft = () => setRotation((r) => (r + 270) % 360);
  const handleOpenInTab = React.useCallback(() => {
    if (!file?.url) return;
    window.open(file.url, "_blank", "noopener,noreferrer");
  }, [file?.url]);
  const handleReloadDocument = React.useCallback(() => {
    setHasError(false);
    setLoading(true);
    setReloadNonce((n) => n + 1);
  }, []);
  const isLabelFile = file?.category === "CARRIER_LABEL" || file?.category === "RETURN_LABEL";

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
    const isThermal = labelFormat === "thermal";
    const pageCSS = isThermal
      ? "@page { size: 4in 6in; margin: 0; }"
      : "@page { size: auto; margin: 10mm; }";
    printAttachmentDocument({
      url: file.url,
      fileName: file.fileName,
      isPdf,
      pageCss: pageCSS,
      rotation,
      existingPdfIframe: iframeRef.current,
      onError: () => setHasError(true),
    });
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
      } else if (isImage && e.key === "ArrowLeft" && onPrevious) {
        e.preventDefault();
        onPrevious();
      } else if (isImage && e.key === "ArrowRight" && onNext) {
        e.preventDefault();
        onNext();
      } else if (e.key.toLowerCase() === "p" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        handlePrint();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, isImage, onClose, handlePrint, onPrevious, onNext]);

  if (!isOpen || !file) return null;

  return (
    <DialogPrimitive.Root open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content
          className={cn(
            "fixed left-[50%] top-[50%] z-50 flex h-[92dvh] w-[96vw] max-w-6xl translate-x-[-50%] translate-y-[-50%] flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95"
          )}
          aria-label={file.fileName}
        >
          {/* Header */}
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border bg-muted/40 px-3 py-2.5 sm:px-5 sm:py-3">
            <div className="flex min-w-0 flex-1 items-center gap-2.5 sm:gap-3">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary sm:h-9 sm:w-9">
                {isPdf ? (
                  <FileText className="h-4 w-4 sm:h-5 sm:w-5" aria-hidden="true" />
                ) : (
                  <ImageIcon className="h-4 w-4 sm:h-5 sm:w-5" aria-hidden="true" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                  <DialogPrimitive.Title className="truncate text-sm font-semibold text-foreground">
                    {file.fileName}
                  </DialogPrimitive.Title>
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
            <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
              {onUpdatePhoto && (
                <Button
                  type="button"
                  variant="default"
                  size="sm"
                  onClick={onUpdatePhoto}
                  className="h-8 gap-1.5 px-2.5 text-xs font-medium"
                >
                  <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{updatePhotoLabel}</span>
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleOpenInTab}
                title="Open in new tab"
                className="h-8 gap-1.5 px-2 text-xs font-medium sm:px-2.5"
              >
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden md:inline">Open</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handlePrint}
                title="Print document (Ctrl+P / Cmd+P)"
                className="h-8 gap-1.5 px-2 text-xs font-medium sm:px-2.5"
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
                className="h-8 gap-1.5 px-2 text-xs font-medium sm:px-2.5"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Download</span>
              </Button>
              <DialogPrimitive.Close asChild>
                <Button
                  type="button"
                  variant="ghost"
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
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/20 px-3 py-2 sm:px-5">
            {isImage ? (
              <div className="flex flex-wrap items-center gap-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={handleZoomOut}
                  disabled={zoom <= 0.5}
                  title="Zoom out (-)"
                  className="h-8 w-8"
                >
                  <ZoomOut className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
                <span className="w-11 text-center font-mono text-xs tabular-nums text-muted-foreground">
                  {Math.round(zoom * 100)}%
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={handleZoomIn}
                  disabled={zoom >= 3}
                  title="Zoom in (+)"
                  className="h-8 w-8"
                >
                  <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={handleResetZoom}
                  title="Fit to screen (0)"
                  className="h-8 w-8"
                >
                  <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={handleRotateLeft}
                  title="Rotate counter-clockwise 90°"
                  className="h-8 w-8"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={handleRotate}
                  title="Rotate 90° (R)"
                  className="h-8 w-8"
                >
                  <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
                {(onPrevious || onNext || positionLabel) && (
                  <div className="ml-2 flex items-center gap-1 border-l border-border pl-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={onPrevious}
                      disabled={!onPrevious}
                      aria-label="Previous photo"
                      className="h-8 w-8"
                    >
                      <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                    </Button>
                    {positionLabel && (
                      <span className="px-1 font-mono text-xs tabular-nums text-muted-foreground">
                        {positionLabel}
                      </span>
                    )}
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={onNext}
                      disabled={!onNext}
                      aria-label="Next photo"
                      className="h-8 w-8"
                    >
                      <ChevronRight className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  </div>
                )}
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span className="font-medium text-foreground">Document viewer</span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleReloadDocument}
                  className="h-7 gap-1 px-2 text-xs"
                >
                  <RefreshCw className="h-3 w-3" aria-hidden="true" />
                  Reload
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleOpenInTab}
                  className="h-7 gap-1 px-2 text-xs"
                >
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  Open full view
                </Button>
              </div>
            )}

            {(isPdf || isLabelFile) && (
              <div className="flex items-center gap-2">
                <span className="hidden text-xs text-muted-foreground sm:inline">Print format:</span>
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
            )}
          </div>

          {/* Main Viewer Canvas */}
          <div className="relative flex min-h-0 flex-1 flex-col items-center justify-center overflow-hidden bg-zinc-950/90 p-2 sm:p-5">
            {loading && !hasError && (
              <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-background/60 backdrop-blur-sm">
                <Loader2 className="h-7 w-7 animate-spin text-primary" aria-hidden="true" />
                <span className="text-xs text-muted-foreground">Loading document…</span>
              </div>
            )}

            {hasError ? (
              <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-border bg-card p-6 text-center shadow-lg sm:p-8">
                <AlertTriangle className="h-9 w-9 text-destructive" aria-hidden="true" />
                <div>
                  <p className="text-sm font-semibold text-foreground">Document could not be displayed</p>
                  <p className="mt-1 max-w-sm text-xs text-muted-foreground">
                    Open the file in a new tab or download it if your device restricts embedded document rendering.
                  </p>
                </div>
                <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleReloadDocument}
                    className="gap-1.5"
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    Retry
                  </Button>
                  <Button type="button" variant="outline" size="sm" onClick={handleOpenInTab} className="gap-1.5">
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    Open in new tab
                  </Button>
                  <Button type="button" size="sm" onClick={handleDownload} className="gap-1.5">
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    Download
                  </Button>
                </div>
              </div>
            ) : isPdf ? (
              <div className="flex h-full min-h-0 w-full flex-col items-center justify-center">
                {/* Note: In Chromium, CSS transforms on parents of PDF iframes cause blank white renders.
                    We avoid transform on the PDF container completely. */}
                <div
                  className={cn(
                    "flex min-h-0 w-full flex-1 flex-col items-center justify-center transition-all duration-200",
                    labelFormat === "thermal"
                      ? "max-w-[480px] max-h-[720px]"
                      : "max-w-5xl max-h-full"
                  )}
                >
                  <iframe
                    key={`${pdfSourceUrl}-${reloadNonce}`}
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
                <div className="mt-2.5 flex flex-wrap items-center justify-center gap-2 text-xs text-zinc-300">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={handleOpenInTab}
                    className="h-7 gap-1.5 px-2.5 text-xs"
                  >
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    Open full view
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={handleDownload}
                    className="h-7 gap-1.5 px-2.5 text-xs"
                  >
                    <Download className="h-3 w-3" aria-hidden="true" />
                    Download
                  </Button>
                </div>
              </div>
            ) : (
              <div
                ref={imageStageRef}
                onMouseDown={(e) => {
                  if (zoom <= 1 || !imageStageRef.current) return;
                  dragState.current = {
                    active: true,
                    startX: e.clientX,
                    startY: e.clientY,
                    scrollLeft: imageStageRef.current.scrollLeft,
                    scrollTop: imageStageRef.current.scrollTop,
                    moved: false,
                  };
                }}
                onMouseMove={(e) => {
                  if (!dragState.current.active || !imageStageRef.current) return;
                  const dx = e.clientX - dragState.current.startX;
                  const dy = e.clientY - dragState.current.startY;
                  if (Math.abs(dx) > 4 || Math.abs(dy) > 4) dragState.current.moved = true;
                  imageStageRef.current.scrollLeft = dragState.current.scrollLeft - dx;
                  imageStageRef.current.scrollTop = dragState.current.scrollTop - dy;
                }}
                onMouseUp={() => {
                  dragState.current.active = false;
                }}
                onMouseLeave={() => {
                  dragState.current.active = false;
                }}
                className={cn(
                  "flex h-full w-full overflow-auto overscroll-contain p-2",
                  zoom > 1 ? "cursor-grab active:cursor-grabbing" : "items-center justify-center"
                )}
              >
                <div
                  className="m-auto flex shrink-0 items-center justify-center transition-all duration-150 ease-out"
                  style={
                    zoom > 1
                      ? {
                          width: `${Math.round(zoom * 100)}%`,
                          minWidth: `${Math.round(zoom * 100)}%`,
                        }
                      : undefined
                  }
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={file.url}
                    alt={file.fileName}
                    loading="eager"
                    decoding="async"
                    draggable={false}
                    onClick={() => {
                      if (dragState.current.moved) {
                        dragState.current.moved = false;
                        return;
                      }
                      setZoom((current) => (current > 1 ? 1 : 2));
                    }}
                    onLoad={() => setLoading(false)}
                    onError={() => {
                      setLoading(false);
                      setHasError(true);
                    }}
                    style={{ transform: `rotate(${rotation}deg)` }}
                    className={cn(
                      "rounded-xl object-contain shadow-2xl transition-all duration-200 select-none",
                      zoom > 1
                        ? "h-auto w-full cursor-zoom-out"
                        : "max-h-[72dvh] max-w-full cursor-zoom-in",
                      loading && "opacity-0"
                    )}
                  />
                </div>
              </div>
            )}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
