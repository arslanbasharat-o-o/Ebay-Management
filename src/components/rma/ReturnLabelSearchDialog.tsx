"use client";

import * as React from "react";
import { FileUp, LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { isLabelIdentifier, MAX_LABEL_IDENTIFIERS, normalizeLabelIdentifier } from "@/lib/rma/label-identifiers";

interface Props {
  initialIdentifiers: string[];
  onClose: () => void;
  onSearch: (identifiers: string[]) => void;
}

export function ReturnLabelSearchDialog({ initialIdentifiers, onClose, onSearch }: Props) {
  const [input, setInput] = React.useState(initialIdentifiers.join("\n"));
  const [manualEntry, setManualEntry] = React.useState(initialIdentifiers.length > 0);
  const [fileName, setFileName] = React.useState("");
  const [scanning, setScanning] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [dragging, setDragging] = React.useState(false);
  const fileInput = React.useRef<HTMLInputElement>(null);
  const request = React.useRef<AbortController | null>(null);

  React.useEffect(() => () => request.current?.abort(), []);

  const scan = async (file?: File) => {
    if (!file || scanning) return;
    if (file.size > 12 * 1024 * 1024 || !/\.(pdf|jpe?g|png|webp)$/i.test(file.name)) {
      setError("Choose a PDF, JPG, PNG, or WebP file up to 12 MB.");
      return;
    }
    setFileName(file.name);
    setError(null);
    setScanning(true);
    const controller = new AbortController();
    request.current = controller;
    try {
      const form = new FormData();
      form.set("file", file);
      const response = await fetch("/api/rma/label-search", { method: "POST", body: form, signal: controller.signal });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error || "Couldn't read the label.");
      const identifiers = Array.isArray(data?.identifiers)
        ? data.identifiers.filter((id: unknown): id is string => typeof id === "string" && isLabelIdentifier(id)).slice(0, MAX_LABEL_IDENTIFIERS)
        : [];
      if (identifiers.length) {
        onSearch(identifiers);
      } else {
        setManualEntry(true);
        setError("No readable identifier was found. Try a clearer label or enter one number manually.");
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        setManualEntry(true);
        setError(err instanceof Error ? err.message : "Couldn't read the label.");
      }
    } finally {
      if (!controller.signal.aborted) setScanning(false);
    }
  };

  const search = () => {
    const ids = input.split(/[,\n]+/).map((id) => id.trim()).filter(Boolean);
    if (!ids.length || ids.length > MAX_LABEL_IDENTIFIERS || !ids.every(isLabelIdentifier)) {
      setError("Enter up to 20 valid identifiers, one per line.");
      return;
    }
    const unique = [...new Map(ids.map((id) => [normalizeLabelIdentifier(id), id])).values()];
    onSearch(unique);
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>Search by return label</DialogTitle>
        </DialogHeader>
        <input
          ref={fileInput}
          type="file"
          accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp"
          className="sr-only"
          tabIndex={-1}
          aria-label="Choose return label file"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            void scan(file);
          }}
        />
        <div
          className={`flex flex-col items-center gap-3 rounded-xl border border-dashed p-6 ${dragging ? "border-primary bg-primary/5" : "border-border"}`}
          onDragOver={(event) => { event.preventDefault(); if (!scanning) setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            void scan(event.dataTransfer.files[0]);
          }}
        >
          {scanning ? <LoaderCircle className="size-6 animate-spin text-muted-foreground" aria-hidden="true" /> : <FileUp className="size-6 text-muted-foreground" aria-hidden="true" />}
          <Button type="button" variant="outline" disabled={scanning} onClick={() => fileInput.current?.click()}>
            {scanning ? "Reading label…" : "Choose label file"}
          </Button>
          <span className="text-xs text-muted-foreground">PDF (up to 3 pages), JPG, PNG or WebP · up to 12 MB</span>
          {fileName && <span className="max-w-full break-all text-sm">{fileName}</span>}
        </div>
        <Button type="button" variant="ghost" className="self-start" aria-expanded={manualEntry} aria-controls="label-manual-entry" onClick={() => setManualEntry(!manualEntry)}>
          {manualEntry ? "Hide manual entry" : "Enter identifiers manually"}
        </Button>
        {manualEntry && (
          <div id="label-manual-entry" className="flex flex-col gap-2">
            <label htmlFor="label-identifiers" className="text-sm font-medium">Tracking or order identifiers</label>
            <Textarea id="label-identifiers" value={input} onChange={(event) => setInput(event.target.value)} disabled={scanning} />
          </div>
        )}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          {manualEntry && <Button type="button" disabled={scanning || !input.trim()} onClick={search}>Search returns</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
