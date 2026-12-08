"use client";

import * as React from "react";
import { Loader2, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { PACKING_DOCUMENT_STATUSES } from "@/lib/shipping/states";
import { printAttachmentDocument } from "@/lib/ui/print-label";

type DocumentState =
  | { status: "loading" }
  | { status: "empty" }
  | { status: "error"; message: string }
  | { status: "ready"; url: string; shipmentCount: number; missingLabels: string[] };

function PackingDocumentsDialog({ status, search }: {
  status: string;
  search: string;
}) {
  const [state, setState] = React.useState<DocumentState>({ status: "loading" });
  const printedUrl = React.useRef<string | null>(null);
  const [attempt, setAttempt] = React.useState(0);

  React.useEffect(() => {
    const controller = new AbortController();
    let url: string | undefined;
    void import("@/lib/ui/packing-documents")
      .then(({ preparePackingDocuments }) => preparePackingDocuments(status, search, controller.signal))
      .then((result) => {
        if (controller.signal.aborted) return;
        if (!result) {
          setState({ status: "empty" });
          return;
        }
        url = URL.createObjectURL(result.pdf);
        setState({
          status: "ready",
          url,
          shipmentCount: result.shipmentCount,
          missingLabels: result.missingLabels,
        });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setState({
          status: "error",
          message: error instanceof Error ? error.message : "Couldn't prepare packing documents. Try again.",
        });
      });
    return () => {
      controller.abort();
      if (url) {
        const documentUrl = url;
        if (printedUrl.current === documentUrl) {
          window.setTimeout(() => URL.revokeObjectURL(documentUrl), 120_000);
        } else {
          URL.revokeObjectURL(documentUrl);
        }
      }
    };
  }, [status, search, attempt]);

  const labelCount = state.status === "ready" ? state.shipmentCount - state.missingLabels.length : 0;
  return (
    <DialogContent>
      <DialogHeader>
        <DialogTitle>Print packing documents</DialogTitle>
        <DialogDescription>
          Parcel slips and attached shipping labels for shipments matching your filters.
        </DialogDescription>
      </DialogHeader>
      {state.status === "loading" && (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 motion-safe:animate-spin" aria-hidden="true" />
          Preparing PDF…
        </p>
      )}
      {state.status === "empty" && <p role="status" className="text-sm">No matching shipments to print.</p>}
      {state.status === "error" && <p role="alert" className="text-sm text-destructive">{state.message}</p>}
      {state.status === "ready" && (
        <div className="space-y-2 text-sm">
          <p role="status">
            {state.shipmentCount} parcel {state.shipmentCount === 1 ? "slip" : "slips"} ·{" "}
            {labelCount} shipping {labelCount === 1 ? "label" : "labels"}
          </p>
          {state.missingLabels.length > 0 && (
            <details>
              <summary className="cursor-pointer">
                {state.missingLabels.length} {state.missingLabels.length === 1 ? "shipment has" : "shipments have"} no attached label
              </summary>
              <ul className="mt-1 max-h-32 list-disc overflow-auto pl-5 text-muted-foreground">
                {state.missingLabels.map((order, index) => <li key={index}>{order}</li>)}
              </ul>
            </details>
          )}
        </div>
      )}
      <DialogFooter>
        <DialogClose asChild><Button variant="outline">Close</Button></DialogClose>
        {state.status === "error" && (
          <Button onClick={() => {
            setState({ status: "loading" });
            setAttempt((current) => current + 1);
          }}>Try again</Button>
        )}
        {state.status === "ready" && (
          <>
            <Button asChild variant="outline">
              <a href={state.url} target="_blank" rel="noopener noreferrer" onClick={() => {
                printedUrl.current = state.url;
              }}>Open PDF</a>
            </Button>
            <Button onClick={() => {
              printedUrl.current = state.url;
              printAttachmentDocument({ url: state.url, fileName: "Packing documents.pdf", isPdf: true });
            }}>
              <Printer className="size-4" aria-hidden="true" />
              Print all
            </Button>
          </>
        )}
      </DialogFooter>
    </DialogContent>
  );
}

export function PackingDocumentsButton({ status, search }: { status: string; search: string }) {
  const [open, setOpen] = React.useState(false);
  if (status !== "OPEN" && status !== "ALL" && !PACKING_DOCUMENT_STATUSES.some((value) => value === status)) {
    return null;
  }
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          <Printer className="size-4" aria-hidden="true" />
          Print packing documents
        </Button>
      </DialogTrigger>
      {open && <PackingDocumentsDialog status={status} search={search} />}
    </Dialog>
  );
}
