"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { ResourceLoadState } from "@/lib/ui/resource-state";
import { AppShell } from "@/components/layout/AppShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { SearchableSelect } from "@/components/ui/searchable-select";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Plus, Trash2, Upload, AlertCircle, CheckCircle2 } from "lucide-react";
import { DocumentPreviewModal, type DocumentPreviewFile } from "@/components/ui/document-preview-modal";
import { FilePreviewCard } from "@/components/ui/file-preview-card";

interface LineItemForm {
  lineNumber: number;
  mode: "catalog" | "custom";
  inventoryProductId: string | null;
  sku: string;
  itemId: string;
  title: string;
  unitPriceUsd: string;
  expectedQuantity: number;
}

interface CatalogListingOption {
  ebayAccountId: string;
  ebayItemId: string | null;
  listedPriceCents: number | null;
}

interface CatalogItemOption {
  id: string;
  sku: string;
  name: string;
  description: string | null;
  ebayPriceCents: number | null;
  listings: CatalogListingOption[];
}

const newLine = (lineNumber: number): LineItemForm => ({
  lineNumber,
  mode: "catalog",
  inventoryProductId: null,
  sku: "",
  itemId: "",
  title: "",
  unitPriceUsd: "",
  expectedQuantity: 1,
});

function catalogListingFields(item: CatalogItemOption, accountId: string) {
  const listing = item.listings.find((entry) => entry.ebayAccountId === accountId);
  const priceCents = listing?.listedPriceCents ?? item.ebayPriceCents;
  return {
    itemId: listing?.ebayItemId ?? "",
    unitPriceUsd: priceCents == null ? "" : (priceCents / 100).toFixed(2),
  };
}

interface EbayAccountOption {
  id: string;
  accountName: string;
  accountCode: string;
  isActive: boolean;
}

export default function NewRmaPage() {
  const router = useRouter();
  const [loading, setLoading] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [validationAttempted, setValidationAttempted] = React.useState(false);
  const [accounts, setAccounts] = React.useState<EbayAccountOption[]>([]);
  const [catalog, setCatalog] = React.useState<CatalogItemOption[]>([]);
  const [catalogLoadState, setCatalogLoadState] = React.useState<ResourceLoadState>({ status: "loading" });
  const [accountsLoadState, setAccountsLoadState] = React.useState<ResourceLoadState>({ status: "loading" });
  const accountsLoading = accountsLoadState.status === "loading";
  const accountsUnavailable = accountsLoadState.status === "unavailable" || accountsLoadState.status === "restricted";

  // Form State
  const [ebayAccountId, setEbayAccountId] = React.useState("");
  const [returnRequestId, setReturnRequestId] = React.useState("");
  const [orderId, setOrderId] = React.useState("");
  const [buyerUsername, setBuyerUsername] = React.useState("");
  const [carrier, setCarrier] = React.useState("USPS");
  const [trackingNumber, setTrackingNumber] = React.useState("");
  const [reasonCategory, setReasonCategory] = React.useState("Defective / Does not work");
  const [priority, setPriority] = React.useState("NORMAL");
  const [internalNotes, setInternalNotes] = React.useState("");

  // Label upload state
  const [uploadingLabel, setUploadingLabel] = React.useState(false);
  const [labelAttachment, setLabelAttachment] = React.useState<{
    fileName: string;
    fileKey: string;
    mimeType: string;
    fileSizeBytes: number;
    previewUrl?: string;
  } | null>(null);
  const [previewFile, setPreviewFile] = React.useState<DocumentPreviewFile | null>(null);

  // Duplicate Tracking Override state
  const [duplicateWarning, setDuplicateWarning] = React.useState<string | null>(null);
  const [overrideDuplicate, setOverrideDuplicate] = React.useState(false);
  const [overrideNotes, setOverrideNotes] = React.useState("");

  // Return destination state
  type IntakePath = "WAREHOUSE" | "SUPPLIER" | "DISPOSED";
  const [pathDialogOpen, setPathDialogOpen] = React.useState(false);
  const [intakePath, setIntakePath] = React.useState<IntakePath>("WAREHOUSE");
  const [supplierName, setSupplierName] = React.useState("");
  const [supplierDecision, setSupplierDecision] = React.useState("");
  const [pathNotes, setPathNotes] = React.useState("");
  const [pathError, setPathError] = React.useState<string | null>(null);

  // Multi-line Items State
  const [lines, setLines] = React.useState<LineItemForm[]>([newLine(1)]);

  React.useEffect(() => {
    let mounted = true;

    fetch("/api/accounts")
      .then(async (res) => {
        if (!res.ok) throw new Error("Couldn't load the eBay accounts.");
        const data: { accounts: EbayAccountOption[] } = await res.json();
        if (!mounted) return;
        setAccounts(data.accounts.filter((account) => account.isActive));
        setAccountsLoadState({ status: "ready" });
      })
      .catch(() => {
        if (mounted) setAccountsLoadState({ status: "unavailable" });
      });

    fetch("/api/inventory/catalog")
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (!res.ok) throw new Error(data?.error || "Couldn't load the item catalog.");
        if (!mounted) return;
        setCatalog(Array.isArray(data?.data) ? data.data : []);
        setCatalogLoadState({ status: "ready" });
      })
      .catch((error: Error) => {
        if (mounted) setCatalogLoadState({ status: "unavailable", message: error.message });
      });

    return () => {
      mounted = false;
    };
  }, []);

  React.useEffect(() => {
    if (catalogLoadState.status === "ready" && catalog.length === 0) {
      setLines((prev) =>
        prev.map((line) =>
          line.mode === "catalog" && !line.inventoryProductId
            ? { ...line, mode: "custom" }
            : line
        )
      );
    }
  }, [catalogLoadState.status, catalog.length]);

  const addLine = () => {
    setLines((prev) => [...prev, newLine(prev.length + 1)]);
  };

  const removeLine = (idx: number) => {
    if (lines.length <= 1) return;
    setLines((prev) => prev.filter((_, i) => i !== idx).map((l, i) => ({ ...l, lineNumber: i + 1 })));
  };

  const accountCatalog = catalog.filter((item) => item.listings.some((listing) => listing.ebayAccountId === ebayAccountId));

  const updateLine = (idx: number, patch: Partial<LineItemForm>) => {
    setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));
  };

  // Account drives which listing (item id and price) a catalog line prefills from.
  const selectAccount = (accountId: string) => {
    setEbayAccountId(accountId);
    setLines((prev) =>
      prev.map((line) => {
        if (line.mode !== "catalog" || !line.inventoryProductId) return line;
        const item = catalog.find((entry) => entry.id === line.inventoryProductId);
        if (!item?.listings.some((listing) => listing.ebayAccountId === accountId)) {
          return { ...line, inventoryProductId: null, sku: "", itemId: "", title: "", unitPriceUsd: "" };
        }
        return { ...line, ...catalogListingFields(item, accountId) };
      })
    );
  };

  // Pre-signed S3 Label Upload Handler
  const handleLabelUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      setUploadingLabel(true);
      setErrorMessage(null);

      // 1. Get Pre-Signed PUT URL
      const presignRes = await fetch("/api/storage/presign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fileName: file.name,
          mimeType: file.type || "application/pdf",
          fileSizeBytes: file.size,
          category: "RETURN_LABEL",
          entityType: "RMA_RECORD",
        }),
      });

      if (!presignRes.ok) {
        const err = await presignRes.json();
        throw new Error(err.error || "Couldn't prepare the label upload. Try again.");
      }

      const presignData = await presignRes.json();
      const { uploadUrl, fileKey, uploadHeaders } = presignData.data;

      // 2. Direct PUT to S3 / MinIO
      const uploadRes = await fetch(uploadUrl, {
        method: "PUT",
        headers: uploadHeaders || { "Content-Type": file.type || "application/pdf" },
        body: file,
      });

      if (!uploadRes.ok) {
        throw new Error(`Couldn't upload the label (storage returned ${uploadRes.status}). Try again.`);
      }

      const previewUrl = URL.createObjectURL(file);
      setLabelAttachment({
        fileName: file.name,
        fileKey,
        mimeType: file.type || "application/pdf",
        fileSizeBytes: file.size,
        previewUrl,
      });
    } catch (err: any) {
      setErrorMessage(err.message);
    } finally {
      setUploadingLabel(false);
    }
  };

  // Submit Intake Handler: validates, then asks where the return is going.
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const form = e.currentTarget;
    setValidationAttempted(true);
    setErrorMessage(null);
    if (!ebayAccountId) {
      setErrorMessage("Choose an eBay account before creating the return.");
      document.getElementById("ebayAccountId")?.focus();
      return;
    }
    if (lines.some((line) => line.mode === "catalog" && !line.inventoryProductId)) {
      setErrorMessage("Select a catalog item or switch the line to a custom item.");
      const invalidIdx = lines.findIndex((line) => line.mode === "catalog" && !line.inventoryProductId);
      if (invalidIdx >= 0) {
        document.getElementById(`catalog-${invalidIdx}`)?.focus();
      }
      return;
    }
    const invalidField = form.querySelector<HTMLElement>(":invalid");
    if (invalidField) {
      setErrorMessage("Complete all required fields before creating the return.");
      invalidField.focus();
      return;
    }
    setPathError(null);
    setPathDialogOpen(true);
  };

  const submitReturn = async () => {
    setPathError(null);
    if (intakePath === "SUPPLIER" && (!supplierName.trim() || !supplierDecision.trim())) {
      setPathError("Enter the supplier and the supplier decision.");
      return;
    }
    if (intakePath === "SUPPLIER" && !trackingNumber.trim()) {
      setPathError("Enter the supplier return tracking number.");
      return;
    }
    if (intakePath === "DISPOSED" && !pathNotes.trim()) {
      setPathError("Enter a note explaining why the return was already disposed of.");
      return;
    }
    setLoading(true);

    try {
      const payload = {
        ebayAccountId,
        returnRequestId,
        orderId,
        buyerUsername,
        carrier,
        trackingNumber: trackingNumber || undefined,
        priority,
        reasonCategory,
        internalNotes,
        intakePath,
        supplierName: intakePath === "SUPPLIER" ? supplierName : undefined,
        supplierDecision: intakePath === "SUPPLIER" ? supplierDecision : undefined,
        pathNotes: intakePath === "WAREHOUSE" ? undefined : pathNotes,
        overrideDuplicateTracking: overrideDuplicate,
        duplicateResolutionNotes: overrideNotes || undefined,
        labelAttachment: labelAttachment || undefined,
        lineItems: lines.map(({ unitPriceUsd, mode: _mode, lineNumber, inventoryProductId, sku, itemId, title, expectedQuantity }) => ({
          lineNumber,
          inventoryProductId,
          sku: sku.trim() || undefined,
          itemId: itemId.trim() || undefined,
          title,
          expectedQuantity,
          itemPriceCents: unitPriceUsd.trim() === "" ? null : Math.round(Number(unitPriceUsd) * 100),
        })),
      };

      const res = await fetch("/api/rma", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const json = await res.json();

      if (!res.ok) {
        if (json.requiresOverride) {
          setPathDialogOpen(false);
          setDuplicateWarning(json.error);
          return;
        }
        throw new Error(json.error || "Couldn't create the return. Try again.");
      }

      setPathDialogOpen(false);
      toast.success(
        intakePath === "DISPOSED"
          ? "Return logged as disposed."
          : intakePath === "SUPPLIER"
            ? "Supplier return sent for approval."
            : "Return created."
      );
      router.push(`/rma/${json.data.id}`);
    } catch (err: any) {
      setPathError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <AppShell>
      <form
        noValidate
        data-validation-attempted={validationAttempted || undefined}
        onSubmit={handleSubmit}
        onChange={(event) => {
          if (!event.currentTarget.querySelector(":invalid")) {
            setValidationAttempted(false);
            setErrorMessage(null);
          }
        }}
        className="mx-auto flex w-full max-w-[1400px] flex-col gap-6 pb-12"
      >
        <div>
          <h1 className="type-page-title">Create a return</h1>
        </div>

        {errorMessage && (
          <div role="alert" className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
            <AlertCircle className="h-4 w-4" aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
        )}

        {duplicateWarning && (
          <div className="flex flex-col gap-3 rounded-lg border border-warning/30 bg-warning/10 p-4 text-sm text-warning">
            <div className="flex items-center gap-2 font-medium">
              <AlertCircle className="h-4 w-4" aria-hidden="true" />
              <span>This tracking number is already in use</span>
            </div>
            <p>{duplicateWarning}</p>
            <div className="flex items-center gap-2">
              <input
                type="checkbox"
                id="override"
                checked={overrideDuplicate}
                onChange={(e) => setOverrideDuplicate(e.target.checked)}
                className="rounded"
              />
              <label htmlFor="override" className="cursor-pointer text-sm font-medium">
                Allow this duplicate with a manager&apos;s approval
              </label>
            </div>
            {overrideDuplicate && (
              <Input
                aria-label="Why should a manager allow this duplicate?"
                value={overrideNotes}
                onChange={(e) => setOverrideNotes(e.target.value)}
                required
              />
            )}
          </div>
        )}

        {/* Section 1: Account & Return Identification */}
        <Card>
          <CardHeader>
            <CardTitle>Return and account details</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label htmlFor="ebayAccountId" className="text-sm font-medium">eBay account</label>
              <SearchableSelect
                id="ebayAccountId"
                name="ebayAccountId"
                value={ebayAccountId}
                onChange={(val) => selectAccount(val)}
                disabled={accountsLoading || accountsUnavailable || accounts.length === 0}
                required
                placeholder={accountsLoading ? "Loading accounts..." : "Select an account"}
                searchPlaceholder="Search eBay accounts..."
                options={accounts.map((account) => ({
                  value: account.id,
                  label: account.accountName,
                  subLabel: account.accountCode,
                }))}
                className="mt-1"
              />
              {accountsUnavailable && <p role="alert" className="mt-1 text-sm text-destructive">Couldn&apos;t load accounts. Reload the page to try again.</p>}
              {!accountsLoading && !accountsUnavailable && accounts.length === 0 && (
                <p className="mt-1 text-sm text-muted-foreground">
                  No active eBay accounts available.{" "}
                  <Link href="/accounts" className="font-semibold text-primary underline underline-offset-4 hover:text-primary/80">
                    Add an account
                  </Link>{" "}
                  to start creating returns.
                </p>
              )}
            </div>

            <div>
              <label htmlFor="return-request-id" className="text-sm font-medium">eBay return request number</label>
              <Input
                id="return-request-id"
                value={returnRequestId}
                onChange={(e) => setReturnRequestId(e.target.value)}
                required
                className="mt-1"
              />
            </div>

            <div>
              <label htmlFor="order-id" className="text-sm font-medium">eBay order number</label>
              <Input
                id="order-id"
                value={orderId}
                onChange={(e) => setOrderId(e.target.value)}
                required
                className="mt-1"
              />
            </div>

            <div>
              <label htmlFor="buyer-username" className="text-sm font-medium">Buyer&apos;s eBay name</label>
              <Input
                id="buyer-username"
                value={buyerUsername}
                onChange={(e) => setBuyerUsername(e.target.value)}
                required
                className="mt-1"
              />
            </div>
          </CardContent>
        </Card>

        {/* Section 2: Carrier Logistics & Label Upload */}
        <Card>
          <CardHeader>
            <CardTitle>Return shipping</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label htmlFor="carrier" className="text-sm font-medium">Delivery company</label>
              <SearchableSelect
                id="carrier"
                name="carrier"
                value={carrier}
                onChange={(val) => setCarrier(val)}
                placeholder="Select delivery company"
                searchPlaceholder="Search delivery company..."
                options={[
                  { value: "USPS", label: "USPS" },
                  { value: "UPS", label: "UPS" },
                  { value: "FEDEX", label: "FedEx" },
                  { value: "DHL", label: "DHL" },
                  { value: "OTHER", label: "Other delivery company" },
                ]}
                className="mt-1"
              />
            </div>

            <div>
              <label htmlFor="tracking-number" className="text-sm font-medium">Tracking number</label>
              <Input
                id="tracking-number"
                value={trackingNumber}
                onChange={(e) => setTrackingNumber(e.target.value)}
                className="mt-1 font-mono text-sm"
              />
            </div>

            <div className="col-span-1 md:col-span-2">
              <label className="text-sm font-medium">Return shipping label</label>
              <div className="mt-1 flex min-h-28 flex-col items-center justify-center rounded-lg border border-dashed border-border bg-muted/20 p-4">
                {labelAttachment ? (
                  <div className="w-full">
                    <FilePreviewCard
                      file={{
                        url: labelAttachment.previewUrl || "",
                        fileName: labelAttachment.fileName,
                        mimeType: labelAttachment.mimeType,
                        fileSizeBytes: labelAttachment.fileSizeBytes,
                        category: "RETURN_LABEL",
                      }}
                      onPreview={() =>
                        setPreviewFile({
                          url: labelAttachment.previewUrl || "",
                          fileName: labelAttachment.fileName,
                          mimeType: labelAttachment.mimeType,
                          fileSizeBytes: labelAttachment.fileSizeBytes,
                          category: "RETURN_LABEL",
                        })
                      }
                      onRemove={() => setLabelAttachment(null)}
                    />
                  </div>
                ) : (
                  <label className="flex w-full cursor-pointer flex-col items-center justify-center gap-1.5 py-2 text-center">
                    <Upload className="h-6 w-6 text-muted-foreground" aria-hidden="true" />
                    <span className="block text-sm font-semibold text-foreground">
                      {uploadingLabel ? "Uploading…" : "Add return label"}
                    </span>
                    <span className="block text-xs text-muted-foreground">PDF, PNG, JPEG, or WebP · max 10 MB</span>
                    <input
                      type="file"
                      accept=".pdf,image/png,image/jpeg,image/webp"
                      className="sr-only"
                      onChange={handleLabelUpload}
                      disabled={uploadingLabel}
                    />
                  </label>
                )}
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Section 3: Multi-Line Products */}
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
            <CardTitle>Items in this return</CardTitle>
            <Button type="button" variant="outline" size="sm" onClick={addLine} className="gap-1">
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add item
            </Button>
          </CardHeader>
          <CardContent className="space-y-4">
            {lines.map((line, idx) => (
              <div key={idx} className="space-y-3 rounded-md border bg-muted/10 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex gap-1" role="group" aria-label={`Item ${idx + 1} source`}>
                    <Button
                      type="button"
                      size="sm"
                      variant={line.mode === "catalog" ? "secondary" : "ghost"}
                      aria-pressed={line.mode === "catalog"}
                      onClick={() => updateLine(idx, { mode: "catalog" })}
                    >
                      From catalog
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={line.mode === "custom" ? "secondary" : "ghost"}
                      aria-pressed={line.mode === "custom"}
                      onClick={() => {
                        if (line.mode !== "custom") {
                          updateLine(idx, { mode: "custom", inventoryProductId: null, sku: "", itemId: "", unitPriceUsd: "" });
                        }
                      }}
                    >
                      Add custom item
                    </Button>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-9 w-9 text-destructive"
                    onClick={() => removeLine(idx)}
                    disabled={lines.length <= 1}
                    aria-label={`Remove item ${idx + 1}`}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-6 lg:grid-cols-12 items-start">
                  {line.mode === "catalog" ? (
                    <div className="sm:col-span-6 lg:col-span-6">
                      <label htmlFor={`catalog-${idx}`} className="text-sm font-medium">Catalog item</label>
                      <SearchableSelect
                        id={`catalog-${idx}`}
                        name={`catalog-${idx}`}
                        value={line.inventoryProductId ?? ""}
                        onChange={(val) => {
                          const item = accountCatalog.find((entry) => entry.id === val);
                          updateLine(idx, item
                            ? { inventoryProductId: item.id, sku: item.sku, title: item.name, ...catalogListingFields(item, ebayAccountId) }
                            : { inventoryProductId: null, sku: "", title: "", itemId: "", unitPriceUsd: "" });
                        }}
                        disabled={!ebayAccountId || catalogLoadState.status !== "ready" || accountCatalog.length === 0}
                        required
                        placeholder={!ebayAccountId ? "Select an eBay account first" : catalogLoadState.status === "loading" ? "Loading catalog…" : "Select a listed item"}
                        searchPlaceholder="Search catalog by SKU or title..."
                        options={accountCatalog.map((item) => ({
                          value: item.id,
                          label: item.name,
                          subLabel: [item.sku, item.listings.find((listing) => listing.ebayAccountId === ebayAccountId)?.ebayItemId].filter(Boolean).join(" · "),
                          description: item.description || undefined,
                        }))}
                        className="mt-1"
                      />
                      {catalogLoadState.status === "unavailable" && <p role="status" className="mt-1 text-xs text-destructive">{catalogLoadState.message}</p>}
                      {catalogLoadState.status === "ready" && ebayAccountId && accountCatalog.length === 0 && (
                        <p role="status" className="mt-1 text-xs text-muted-foreground">
                          No listings for this account. Switch to custom item or{" "}
                          <Link href="/inventory" className="font-semibold text-primary underline underline-offset-4 hover:text-primary/80">
                            add a listing in inventory
                          </Link>.
                        </p>
                      )}
                    </div>
                  ) : (
                    <div className="sm:col-span-6 lg:col-span-6">
                      <label htmlFor={`product-title-${idx}`} className="text-sm font-medium">Title or description</label>
                      <Input
                        id={`product-title-${idx}`}
                        value={line.title}
                        onChange={(e) => updateLine(idx, { title: e.target.value })}
                        required
                        className="mt-1 text-sm"
                      />
                    </div>
                  )}

                  <div className="sm:col-span-3 lg:col-span-3">
                    <label htmlFor={`item-quantity-${idx}`} className="text-sm font-medium">Number expected</label>
                    <Input
                      id={`item-quantity-${idx}`}
                      type="number"
                      min="1"
                      value={line.expectedQuantity}
                      onChange={(e) => updateLine(idx, { expectedQuantity: parseInt(e.target.value, 10) || 0 })}
                      required
                      className="mt-1 text-sm"
                    />
                  </div>

                  <div className="sm:col-span-3 lg:col-span-3">
                    <label htmlFor={`item-price-${idx}`} className="text-sm font-medium">Unit price (USD)</label>
                    <Input
                      id={`item-price-${idx}`}
                      type="number"
                      inputMode="decimal"
                      min="0"
                      step="0.01"
                      value={line.unitPriceUsd}
                      onChange={(e) => updateLine(idx, { unitPriceUsd: e.target.value })}
                      className="mt-1 text-sm"
                    />
                  </div>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        <div className="flex justify-end gap-3">
          <Button type="button" variant="outline" onClick={() => router.back()}>
            Cancel
          </Button>
          <Button type="submit" isPending={loading} loadingText="Saving return…" className="px-6">
            Create return
          </Button>
        </div>
      </form>

      <Dialog open={pathDialogOpen} onOpenChange={(open) => { if (!loading) setPathDialogOpen(open); }}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>Return destination</DialogTitle>
          </DialogHeader>

          <div className="space-y-4">
            <div className="grid gap-2" role="group" aria-label="Return destination">
              {([
                { value: "WAREHOUSE", label: "Returning to warehouse" },
                { value: "SUPPLIER", label: "Returning to supplier" },
                { value: "DISPOSED", label: "Already disposed" },
              ] as const).map((option) => (
                <Button
                  key={option.value}
                  type="button"
                  variant={intakePath === option.value ? "secondary" : "outline"}
                  className="h-auto justify-start py-3"
                  aria-pressed={intakePath === option.value}
                  onClick={() => { setIntakePath(option.value); setPathError(null); }}
                >
                  {option.label}
                </Button>
              ))}
            </div>

            {intakePath === "SUPPLIER" && (
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="supplier-name" className="text-sm font-medium">Supplier</label>
                  <Input
                    id="supplier-name"
                    value={supplierName}
                    onChange={(e) => setSupplierName(e.target.value)}
                    className="mt-1"
                  />
                </div>
                <div>
                  <label htmlFor="supplier-decision" className="text-sm font-medium">Supplier decision</label>
                  <Input
                    id="supplier-decision"
                    value={supplierDecision}
                    onChange={(e) => setSupplierDecision(e.target.value)}
                    className="mt-1"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="path-notes" className="text-sm font-medium">Notes</label>
                  <textarea
                    id="path-notes"
                    value={pathNotes}
                    onChange={(e) => setPathNotes(e.target.value)}
                    rows={3}
                    className="mt-1 flex w-full rounded-lg border border-input bg-background px-3 py-2 text-sm transition-colors placeholder:text-muted-foreground focus:outline-none focus-visible:border-input"
                  />
                </div>
              </div>
            )}

            {intakePath === "DISPOSED" && (
              <div>
                <label htmlFor="path-notes" className="text-sm font-medium">Notes</label>
                <textarea
                  id="path-notes"
                  value={pathNotes}
                  onChange={(e) => setPathNotes(e.target.value)}
                  rows={3}
                  required
                  className="mt-1 flex w-full rounded-lg border border-input bg-background px-3 py-2 text-sm transition-colors placeholder:text-muted-foreground focus:outline-none focus-visible:border-input"
                />
              </div>
            )}

            {pathError && (
              <p role="alert" className="flex items-center gap-2 text-sm text-destructive">
                <AlertCircle className="h-4 w-4" aria-hidden="true" />
                {pathError}
              </p>
            )}
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setPathDialogOpen(false)} disabled={loading}>
              Cancel
            </Button>
            <Button type="button" onClick={submitReturn} isPending={loading} loadingText="Saving return…">
              {intakePath === "DISPOSED" ? "Dispose" : intakePath === "SUPPLIER" ? "Request approval" : "Create return"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <DocumentPreviewModal
        file={previewFile}
        isOpen={!!previewFile}
        onClose={() => setPreviewFile(null)}
      />
    </AppShell>
  );
}
