"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import type { ResourceLoadState } from "@/lib/ui/resource-state";
import { AppShell } from "@/components/layout/AppShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Plus, Trash2, Upload, AlertCircle, CheckCircle2 } from "lucide-react";

interface LineItemForm {
  lineNumber: number;
  sku: string;
  itemId: string;
  title: string;
  unitPriceUsd: string;
  expectedQuantity: number;
}

interface CatalogItemOption {
  sku: string;
  name: string;
  description: string | null;
  ebayPriceCents: number | null;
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
  const [accounts, setAccounts] = React.useState<EbayAccountOption[]>([]);
  const [catalog, setCatalog] = React.useState<CatalogItemOption[]>([]);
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
  } | null>(null);

  // Duplicate Tracking Override state
  const [duplicateWarning, setDuplicateWarning] = React.useState<string | null>(null);
  const [overrideDuplicate, setOverrideDuplicate] = React.useState(false);
  const [overrideNotes, setOverrideNotes] = React.useState("");

  // Multi-line Items State
  const [lines, setLines] = React.useState<LineItemForm[]>([
    {
      lineNumber: 1,
      sku: "",
      itemId: "",
      title: "",
      unitPriceUsd: "",
      expectedQuantity: 1,
    },
  ]);

  React.useEffect(() => {
    let mounted = true;

    void fetch("/api/accounts")
      .then((response) => {
        if (!response.ok) throw new Error("Couldn't load the eBay accounts. Try again.");
        return response.json();
      })
      .then((data: { accounts?: EbayAccountOption[] }) => {
        if (mounted) {
          setAccounts((data.accounts || []).filter((account) => account.isActive));
          setAccountsLoadState({ status: "ready" });
        }
      })
      .catch(() => {
        if (mounted) setAccountsLoadState({ status: "unavailable" });
      });

    return () => {
      mounted = false;
    };
  }, []);

  React.useEffect(() => {
    let mounted = true;
    void fetch("/api/inventory/catalog")
      .then(async (response) => {
        const data = await response.json().catch(() => null);
        if (!response.ok) throw new Error(data?.error || "Couldn't load the item catalog.");
        if (mounted) setCatalog(Array.isArray(data?.data) ? data.data : []);
      })
      .catch(() => {
        if (mounted) setCatalog([]);
      });
    return () => { mounted = false; };
  }, []);

  const addLine = () => {
    setLines((prev) => [
      ...prev,
      {
        lineNumber: prev.length + 1,
        sku: "",
        itemId: "",
        title: "",
        unitPriceUsd: "",
        expectedQuantity: 1,
      },
    ]);
  };

  const removeLine = (idx: number) => {
    if (lines.length <= 1) return;
    setLines((prev) => prev.filter((_, i) => i !== idx).map((l, i) => ({ ...l, lineNumber: i + 1 })));
  };

  const updateLine = (idx: number, patch: Partial<LineItemForm>) => {
    setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));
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
      const { uploadUrl, fileKey } = presignData.data;

      // 2. Direct PUT to S3 / MinIO
      const uploadRes = await fetch(uploadUrl, {
        method: "PUT",
        headers: {
          "Content-Type": file.type || "application/pdf",
        },
        body: file,
      });

      if (!uploadRes.ok) {
        throw new Error("Couldn't upload the label. Try again.");
      }

      setLabelAttachment({
        fileName: file.name,
        fileKey,
        mimeType: file.type || "application/pdf",
        fileSizeBytes: file.size,
      });
    } catch (err: any) {
      setErrorMessage(err.message);
    } finally {
      setUploadingLabel(false);
    }
  };

  // Submit Intake Handler
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    if (!ebayAccountId) {
      setErrorMessage("Choose an eBay account before creating the return.");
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
        overrideDuplicateTracking: overrideDuplicate,
        duplicateResolutionNotes: overrideNotes || undefined,
        labelAttachment: labelAttachment || undefined,
        lineItems: lines.map(({ unitPriceUsd, ...line }) => ({
          ...line,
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
          setDuplicateWarning(json.error);
          return;
        }
        throw new Error(json.error || "Couldn't create the return. Try again.");
      }

      router.push(`/rma/${json.data.id}`);
    } catch (err: any) {
      setErrorMessage(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <AppShell>
      <form onSubmit={handleSubmit} className="mx-auto flex w-full max-w-5xl flex-col gap-6 pb-12">
        <div>
          <h1 className="type-page-title">Create a return</h1>
        </div>

        {errorMessage && (
          <div className="p-4 rounded-md bg-destructive/10 border border-destructive/20 text-destructive text-sm flex items-center gap-2">
            <AlertCircle className="h-4 w-4" />
            <span>{errorMessage}</span>
          </div>
        )}

        {duplicateWarning && (
          <div className="flex flex-col gap-3 rounded-lg border border-warning/30 bg-warning/10 p-4 text-sm text-warning">
            <div className="flex items-center gap-2 font-medium">
              <AlertCircle className="h-4 w-4" />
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
              <select
                id="ebayAccountId"
                className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                value={ebayAccountId}
                onChange={(e) => setEbayAccountId(e.target.value)}
                disabled={accountsLoading || accountsUnavailable || accounts.length === 0}
                required
              >
                <option value="">{accountsLoading ? "Loading accounts..." : "Select an account"}</option>
                {accounts.map((account) => (
                  <option key={account.id} value={account.id}>
                    {account.accountName} ({account.accountCode})
                  </option>
                ))}
              </select>
              {accountsUnavailable && <p role="alert" className="mt-1 text-sm text-destructive">Couldn&apos;t load accounts. Reload the page to try again.</p>}
              {!accountsLoading && !accountsUnavailable && accounts.length === 0 && <p className="mt-1 text-sm text-muted-foreground">No active eBay accounts are available.</p>}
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
              <label className="text-sm font-medium">Delivery company</label>
              <select
                className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                value={carrier}
                onChange={(e) => setCarrier(e.target.value)}
              >
                <option value="USPS">USPS</option>
                <option value="UPS">UPS</option>
                <option value="FEDEX">FedEx</option>
                <option value="DHL">DHL</option>
                <option value="OTHER">Other delivery company</option>
              </select>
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
                  <div className="flex min-w-0 flex-wrap items-center justify-center gap-3 text-sm font-medium text-success sm:flex-nowrap">
                    <CheckCircle2 className="h-5 w-5 shrink-0" />
                    <span className="min-w-0 break-all">Attached: {labelAttachment.fileName} ({(labelAttachment.fileSizeBytes / 1024).toFixed(0)} KB)</span>
                    <Button className="shrink-0" variant="ghost" size="sm" onClick={() => setLabelAttachment(null)}>
                      Remove
                    </Button>
                  </div>
                ) : (
                    <label className="flex cursor-pointer flex-col items-center gap-2">
                    <Upload className="h-5 w-5 text-muted-foreground" />
                    <span className="text-sm font-medium">
                      {uploadingLabel ? "Uploading…" : "Add return label"}
                    </span>
                    <span className="text-xs text-muted-foreground">PDF, PNG, JPEG, or WebP · max 10 MB</span>
                    <input
                      type="file"
                      accept=".pdf,image/png,image/jpeg,image/webp"
                      className="hidden"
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
              <Plus className="h-4 w-4" />
              Add item
            </Button>
          </CardHeader>
          <CardContent className="space-y-4">
            <datalist id="inventory-catalog-skus">
              {catalog.map((item) => <option key={item.sku} value={item.sku}>{item.name}</option>)}
            </datalist>
            {lines.map((line, idx) => (
              <div key={idx} className="grid grid-cols-1 items-end gap-3 rounded-md border bg-muted/10 p-3 sm:grid-cols-2 xl:grid-cols-7">
                <div className="xl:col-span-1">
                  <label htmlFor={`sku-${idx}`} className="text-sm font-medium">Item code</label>
                  <Input
                    id={`sku-${idx}`}
                    list="inventory-catalog-skus"
                    value={line.sku}
                    onChange={(e) => {
                      const sku = e.target.value.trim().toUpperCase();
                      const match = catalog.find((item) => item.sku.toUpperCase() === sku);
                      updateLine(idx, {
                        sku,
                        ...(match ? {
                          title: match.name,
                          unitPriceUsd: match.ebayPriceCents == null ? "" : (match.ebayPriceCents / 100).toFixed(2),
                        } : {}),
                      });
                    }}
                    required
                    className="font-mono text-sm uppercase"
                  />
                </div>

                <div className="sm:col-span-2 xl:col-span-2">
                  <label htmlFor={`product-title-${idx}`} className="text-sm font-medium">Title or description</label>
                  <Input
                    id={`product-title-${idx}`}
                    value={line.title}
                    onChange={(e) => updateLine(idx, { title: e.target.value })}
                    required
                    className="text-sm"
                  />
                </div>

                <div className="xl:col-span-1">
                  <label htmlFor={`item-id-${idx}`} className="text-sm font-medium">eBay item number</label>
                  <Input
                    id={`item-id-${idx}`}
                    value={line.itemId}
                    onChange={(e) => updateLine(idx, { itemId: e.target.value.trim() })}
                    inputMode="numeric"
                    required
                    className="font-mono text-sm"
                  />
                </div>

                <div className="xl:col-span-1">
                  <label className="text-sm font-medium">Number expected</label>
                  <Input
                    type="number"
                    min="1"
                    value={line.expectedQuantity}
                    onChange={(e) => updateLine(idx, { expectedQuantity: parseInt(e.target.value, 10) || 1 })}
                    required
                    className="text-sm"
                  />
                </div>

                <div className="xl:col-span-1">
                  <label htmlFor={`item-price-${idx}`} className="text-sm font-medium">Unit price (USD)</label>
                  <Input
                    id={`item-price-${idx}`}
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="0.01"
                    value={line.unitPriceUsd}
                    onChange={(e) => updateLine(idx, { unitPriceUsd: e.target.value })}
                    className="text-sm"
                  />
                </div>

                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-9 w-9 text-destructive"
                    onClick={() => removeLine(idx)}
                    disabled={lines.length <= 1}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        <div className="flex justify-end gap-3">
          <Button type="button" variant="outline" onClick={() => router.back()}>
            Cancel
          </Button>
          <Button type="submit" loading={loading} className="px-6">
            {loading ? "Saving return…" : "Create return"}
          </Button>
        </div>
      </form>
    </AppShell>
  );
}
