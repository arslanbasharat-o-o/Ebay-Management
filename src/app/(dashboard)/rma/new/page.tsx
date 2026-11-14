"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { AppShell } from "@/components/layout/AppShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Plus, Trash2, Upload, AlertCircle, CheckCircle2 } from "lucide-react";

interface LineItemForm {
  lineNumber: number;
  sku: string;
  itemId?: string;
  title: string;
  category: string;
  deviceModel: string;
  modelNumber?: string;
  variant?: string;
  isSerialized: boolean;
  expectedQuantity: number;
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
  const [accountsLoading, setAccountsLoading] = React.useState(true);
  const [accountsUnavailable, setAccountsUnavailable] = React.useState(false);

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
      title: "",
      category: "LCD_ASSEMBLY",
      deviceModel: "",
      isSerialized: false,
      expectedQuantity: 1,
    },
  ]);

  React.useEffect(() => {
    let mounted = true;

    void fetch("/api/accounts")
      .then((response) => {
        if (!response.ok) throw new Error("Could not load eBay accounts");
        return response.json();
      })
      .then((data: { accounts?: EbayAccountOption[] }) => {
        if (mounted) setAccounts((data.accounts || []).filter((account) => account.isActive));
      })
      .catch(() => {
        if (mounted) setAccountsUnavailable(true);
      })
      .finally(() => {
        if (mounted) setAccountsLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, []);

  const addLine = () => {
    setLines((prev) => [
      ...prev,
      {
        lineNumber: prev.length + 1,
        sku: "",
        title: "",
        category: "LCD_ASSEMBLY",
        deviceModel: "",
        isSerialized: false,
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
        throw new Error(err.error || "Failed to generate presigned upload URL");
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
        throw new Error("Failed to upload file binary to S3 storage");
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
      setErrorMessage("Select an eBay seller account before creating the RMA.");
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
        lineItems: lines,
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
        throw new Error(json.error || "Failed to create RMA");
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
      <form onSubmit={handleSubmit} className="flex flex-col gap-6 max-w-5xl mx-auto pb-12">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">New RMA Return Intake</h1>
          <p className="text-sm text-muted-foreground">
            Register an inbound eBay return with multi-line items and private S3 shipping label
          </p>
        </div>

        {errorMessage && (
          <div className="p-4 rounded-md bg-destructive/10 border border-destructive/20 text-destructive text-sm flex items-center gap-2">
            <AlertCircle className="h-4 w-4" />
            <span>{errorMessage}</span>
          </div>
        )}

        {duplicateWarning && (
          <div className="p-4 rounded-md bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-sm flex flex-col gap-3">
            <div className="flex items-center gap-2 font-semibold">
              <AlertCircle className="h-4 w-4" />
              <span>Duplicate Tracking Number Detected</span>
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
              <label htmlFor="override" className="text-xs font-medium cursor-pointer">
                Authorize supervisor duplicate override
              </label>
            </div>
            {overrideDuplicate && (
              <Input
                placeholder="Enter justification for duplicate tracking override..."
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
            <CardTitle className="text-base">1. eBay Account & Return Information</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label htmlFor="ebayAccountId" className="text-xs font-semibold">eBay seller account</label>
              <select
                id="ebayAccountId"
                className="w-full h-9 px-3 rounded-md border text-sm bg-background mt-1"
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
              {accountsUnavailable && <p role="alert" className="mt-1 text-xs text-destructive">Could not load accounts. Refresh the page and try again.</p>}
              {!accountsLoading && !accountsUnavailable && accounts.length === 0 && <p className="mt-1 text-xs text-muted-foreground">No active eBay accounts are available.</p>}
            </div>

            <div>
              <label className="text-xs font-semibold">eBay Return Request ID (Unique)</label>
              <Input
                placeholder="e.g. RET-502918239"
                value={returnRequestId}
                onChange={(e) => setReturnRequestId(e.target.value)}
                required
                className="mt-1"
              />
            </div>

            <div>
              <label className="text-xs font-semibold">eBay Order ID</label>
              <Input
                placeholder="e.g. 19-09482-10492"
                value={orderId}
                onChange={(e) => setOrderId(e.target.value)}
                required
                className="mt-1"
              />
            </div>

            <div>
              <label className="text-xs font-semibold">Buyer eBay Username</label>
              <Input
                placeholder="e.g. tech_repairs_austin"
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
            <CardTitle className="text-base">2. Logistics & Return Shipping Label</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="text-xs font-semibold">Carrier</label>
              <select
                className="w-full h-9 px-3 rounded-md border text-sm bg-background mt-1"
                value={carrier}
                onChange={(e) => setCarrier(e.target.value)}
              >
                <option value="USPS">USPS</option>
                <option value="UPS">UPS</option>
                <option value="FEDEX">FedEx</option>
                <option value="DHL">DHL</option>
                <option value="OTHER">Other Carrier</option>
              </select>
            </div>

            <div>
              <label className="text-xs font-semibold">Tracking Number</label>
              <Input
                placeholder="e.g. 9400111899562537482910"
                value={trackingNumber}
                onChange={(e) => setTrackingNumber(e.target.value)}
                className="mt-1 font-mono text-sm"
              />
            </div>

            <div className="col-span-2">
              <label className="text-xs font-semibold">Inbound Return Shipping Label (PDF / Image)</label>
              <div className="mt-1 border-2 border-dashed rounded-md p-4 flex flex-col items-center justify-center bg-muted/20">
                {labelAttachment ? (
                  <div className="flex items-center gap-3 text-sm text-emerald-600 font-medium">
                    <CheckCircle2 className="h-5 w-5" />
                    <span>Attached: {labelAttachment.fileName} ({(labelAttachment.fileSizeBytes / 1024).toFixed(0)} KB)</span>
                    <Button variant="ghost" size="sm" onClick={() => setLabelAttachment(null)}>
                      Remove
                    </Button>
                  </div>
                ) : (
                  <label className="cursor-pointer flex flex-col items-center gap-1">
                    <Upload className="h-6 w-6 text-muted-foreground" />
                    <span className="text-sm font-medium">
                      {uploadingLabel ? "Uploading to secure S3 storage..." : "Click to upload return label"}
                    </span>
                    <span className="text-xs text-muted-foreground">PDF, PNG, JPEG up to 10MB</span>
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
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle className="text-base">3. Line Items Expected</CardTitle>
            <Button type="button" variant="outline" size="sm" onClick={addLine} className="gap-1">
              <Plus className="h-4 w-4" />
              Add Product Line
            </Button>
          </CardHeader>
          <CardContent className="space-y-4">
            {lines.map((line, idx) => (
              <div key={idx} className="p-3 border rounded-md bg-muted/10 grid grid-cols-1 md:grid-cols-6 gap-3 items-end">
                <div className="md:col-span-1">
                  <label className="text-xs font-semibold">SKU</label>
                  <Input
                    value={line.sku}
                    onChange={(e) => updateLine(idx, { sku: e.target.value.toUpperCase() })}
                    placeholder="SKU"
                    required
                    className="font-mono text-xs uppercase"
                  />
                </div>

                <div className="md:col-span-2">
                  <label className="text-xs font-semibold">Title / Description</label>
                  <Input
                    value={line.title}
                    onChange={(e) => updateLine(idx, { title: e.target.value })}
                    placeholder="Product title"
                    required
                    className="text-xs"
                  />
                </div>

                <div className="md:col-span-1">
                  <label className="text-xs font-semibold">Category</label>
                  <select
                    className="w-full h-9 px-2 rounded-md border text-xs bg-background"
                    value={line.category}
                    onChange={(e) => updateLine(idx, { category: e.target.value })}
                  >
                    <option value="LCD_ASSEMBLY">LCD Assembly</option>
                    <option value="BATTERY">Battery</option>
                    <option value="CHARGING_PORT">Charging Port</option>
                    <option value="CAMERA">Camera</option>
                    <option value="SPEAKER">Speaker</option>
                    <option value="FLEX_CABLE">Flex Cable</option>
                    <option value="BACK_GLASS">Back Glass</option>
                    <option value="SMALL_PARTS">Small Parts</option>
                    <option value="COMPLETE_DEVICE">Complete Device</option>
                  </select>
                </div>

                <div className="md:col-span-1">
                  <label className="text-xs font-semibold">Expected Qty</label>
                  <Input
                    type="number"
                    min="1"
                    value={line.expectedQuantity}
                    onChange={(e) => updateLine(idx, { expectedQuantity: parseInt(e.target.value, 10) || 1 })}
                    required
                    className="text-xs"
                  />
                </div>

                <div className="flex items-center gap-2">
                  <label className="flex items-center gap-1 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={line.isSerialized}
                      onChange={(e) => updateLine(idx, { isSerialized: e.target.checked })}
                    />
                    <span>IMEI</span>
                  </label>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="text-destructive h-8 w-8"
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

        {/* Section 4: Notes and Submit Button */}
        <div className="flex justify-end gap-3">
          <Button type="button" variant="outline" onClick={() => router.back()}>
            Cancel
          </Button>
          <Button type="submit" disabled={loading} className="px-6">
            {loading ? "Allocating RMA & Saving..." : "Create RMA Record"}
          </Button>
        </div>
      </form>
    </AppShell>
  );
}
