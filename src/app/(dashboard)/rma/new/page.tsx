"use client";

import { workflowFetch } from "@/lib/ui/use-workflow-alerts";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { ResourceLoadState } from "@/lib/ui/resource-state";
import { AppShell } from "@/components/layout/AppShell";
import { useUserPermission } from "@/components/layout/RoleContext";
import { SupplierFormDialog } from "@/components/vendors/SupplierFormDialog";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Badge } from "@/components/ui/badge";
import {
  Plus,
  Trash2,
  AlertCircle,
  PackageCheck,
  Building2,
  ArrowLeft,
} from "lucide-react";
import { DocumentPreviewModal, type DocumentPreviewFile } from "@/components/ui/document-preview-modal";
import { FileUploadDropzone } from "@/components/ui/file-upload-dropzone";
import { resolveLabelMimeType } from "@/lib/storage/mime";
import { validateCarrierTrackingNumber } from "@/lib/tracking/validation";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";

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

interface VendorOption {
  id: string;
  vendorName: string;
  vendorCode: string;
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

type IntakePath = "WAREHOUSE" | "SUPPLIER" | "DISPOSED";

const DISPOSAL_REASONS = [
  "Customer kept item (courtesy / low value)",
  "Damaged / destroyed beyond repair",
  "Biohazard / unsafe to return",
  "Carrier lost in transit / written off",
  "Scrapped at customer site",
  "Other write-off",
];

const SUPPLIER_DECISIONS = [
  "Full refund approved",
  "Replacement unit promised",
  "Repair / RMA accepted",
  "Store credit issued",
  "Scrap and credit",
  "Pending supplier inspection",
];

function NewRmaForm() {
  const router = useRouter();
  const canManageSuppliers = useUserPermission(PERMISSIONS.VENDOR_MANAGE);
  const [supplierDialogOpen, setSupplierDialogOpen] = React.useState(false);
  const [supplierDraftName, setSupplierDraftName] = React.useState("");

  // Intake Path State (Upfront selection)
  const [intakePath, setIntakePath] = React.useState<IntakePath>("WAREHOUSE");

  React.useEffect(() => {
    try {
      if (typeof window !== "undefined") {
        const params = new URLSearchParams(window.location.search);
        const t = params.get("type")?.toUpperCase();
        if (t === "SUPPLIER") setIntakePath("SUPPLIER");
        else if (t === "DISPOSED") setIntakePath("DISPOSED");
        else if (t === "WAREHOUSE") setIntakePath("WAREHOUSE");
      }
    } catch {}
  }, []);

  const [loading, setLoading] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [validationAttempted, setValidationAttempted] = React.useState(false);
  const [accounts, setAccounts] = React.useState<EbayAccountOption[]>([]);
  const [vendors, setVendors] = React.useState<VendorOption[]>([]);
  const [catalog, setCatalog] = React.useState<CatalogItemOption[]>([]);
  const [catalogLoadState, setCatalogLoadState] = React.useState<ResourceLoadState>({ status: "loading" });
  const [accountsLoadState, setAccountsLoadState] = React.useState<ResourceLoadState>({ status: "loading" });
  const accountsLoading = accountsLoadState.status === "loading";
  const accountsUnavailable = accountsLoadState.status === "unavailable" || accountsLoadState.status === "restricted";

  // Core Form State
  const [ebayAccountId, setEbayAccountId] = React.useState("");
  const [returnRequestId, setReturnRequestId] = React.useState("");
  const [orderId, setOrderId] = React.useState("");
  const [buyerUsername, setBuyerUsername] = React.useState("");

  // Warehouse Path State
  const [carrier, setCarrier] = React.useState("");
  const [trackingNumber, setTrackingNumber] = React.useState("");
  const [reasonCategory, setReasonCategory] = React.useState("");
  const [priority, setPriority] = React.useState("NORMAL");
  const [internalNotes, setInternalNotes] = React.useState("");

  // Supplier Path State
  const [supplierName, setSupplierName] = React.useState("");
  const [supplierDecision, setSupplierDecision] = React.useState(SUPPLIER_DECISIONS[0]);
  const [customSupplierDecision, setCustomSupplierDecision] = React.useState("");

  // Disposed Path State
  const [disposalReason, setDisposalReason] = React.useState(DISPOSAL_REASONS[0]);
  const [pathNotes, setPathNotes] = React.useState("");

  // Label upload state (Warehouse or Supplier label)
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

  // Multi-line Items State
  const [lines, setLines] = React.useState<LineItemForm[]>([newLine(1)]);

  // Load eBay Accounts
  React.useEffect(() => {
    let mounted = true;
    workflowFetch("/api/accounts")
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

    return () => {
      mounted = false;
    };
  }, []);

  // Load Vendors for Supplier Return
  React.useEffect(() => {
    let mounted = true;
    workflowFetch("/api/vendors")
      .then(async (res) => {
        if (!res.ok) return;
        const data = await res.json();
        if (mounted && Array.isArray(data?.vendors)) {
          setVendors(
            data.vendors.map((v: any) => ({
              id: v.id,
              vendorName: v.vendorName,
              vendorCode: v.vendorCode,
            }))
          );
        }
      })
      .catch(() => {});

    return () => {
      mounted = false;
    };
  }, []);

  // Load Catalog Items
  React.useEffect(() => {
    let mounted = true;
    workflowFetch("/api/inventory/catalog")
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
  const handleLabelUpload = async (file: File) => {
    if (!file) return;

    try {
      setUploadingLabel(true);
      setErrorMessage(null);

      const mimeType = resolveLabelMimeType(file.name, file.type);

      const presignRes = await workflowFetch("/api/storage/presign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fileName: file.name,
          mimeType,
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

      const uploadRes = await workflowFetch(uploadUrl, {
        method: "PUT",
        headers: uploadHeaders || { "Content-Type": mimeType },
        body: file,
      });

      if (!uploadRes.ok) {
        throw new Error(`Couldn't upload the label (storage returned ${uploadRes.status}). Try again.`);
      }

      const previewUrl = URL.createObjectURL(file);
      setLabelAttachment({
        fileName: file.name,
        fileKey,
        mimeType,
        fileSizeBytes: file.size,
        previewUrl,
      });
    } catch (err: any) {
      setErrorMessage(err.message);
    } finally {
      setUploadingLabel(false);
    }
  };

  // Direct Submit Handler (No popup)
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setValidationAttempted(true);
    setErrorMessage(null);

    if (!ebayAccountId) {
      setErrorMessage("Choose an eBay account before creating the return.");
      document.getElementById("ebayAccountId")?.focus();
      return;
    }

    if (!orderId.trim()) {
      setErrorMessage("Enter the eBay order number.");
      document.getElementById("order-id")?.focus();
      return;
    }

    if (!buyerUsername.trim()) {
      setErrorMessage("Enter the buyer's eBay username.");
      document.getElementById("buyer-username")?.focus();
      return;
    }

    if (intakePath === "WAREHOUSE") {
      if (!carrier) {
        setErrorMessage("Select a delivery company.");
        document.getElementById("carrier")?.focus();
        return;
      }
      if (!trackingNumber.trim()) {
        setErrorMessage("Enter the return tracking number.");
        document.getElementById("tracking-number")?.focus();
        return;
      }
      if (!reasonCategory.trim()) {
        setErrorMessage("Select a return reason.");
        document.getElementById("reasonCategory")?.focus();
        return;
      }
    }

    if (intakePath === "SUPPLIER") {
      if (!supplierName.trim()) {
        setErrorMessage("Enter or select the supplier.");
        document.getElementById("supplier-name")?.focus();
        return;
      }
      const effectiveDecision = (supplierDecision === "OTHER" ? customSupplierDecision : supplierDecision) || "";
      if (!effectiveDecision.trim()) {
        setErrorMessage("Enter the supplier decision.");
        document.getElementById("supplier-decision")?.focus();
        return;
      }
      if (!carrier) {
        setErrorMessage("Select a delivery company.");
        document.getElementById("carrier")?.focus();
        return;
      }
      if (!trackingNumber.trim()) {
        setErrorMessage("Enter the supplier return tracking number.");
        document.getElementById("tracking-number")?.focus();
        return;
      }
    }

    let validatedTracking: string | undefined;
    if (intakePath !== "DISPOSED") {
      try {
        validatedTracking = validateCarrierTrackingNumber(trackingNumber, carrier);
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : "Enter a valid tracking number.");
        document.getElementById("tracking-number")?.focus();
        return;
      }
    }

    if (intakePath === "DISPOSED") {
      if (!pathNotes.trim()) {
        setErrorMessage("Enter a note explaining why this return was already disposed of.");
        document.getElementById("path-notes-disposed")?.focus();
        return;
      }
    }

    if (lines.length === 0) {
      setErrorMessage("Add at least one product to this return.");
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

    if (lines.some((line) => line.mode === "custom" && !line.title.trim())) {
      setErrorMessage("Enter an item title for all custom items.");
      return;
    }

    setLoading(true);

    try {
      const effectiveSupplierDecision =
        intakePath === "SUPPLIER"
          ? supplierDecision === "OTHER"
            ? customSupplierDecision.trim()
            : (supplierDecision || "").trim()
          : undefined;

      const effectiveReasonCategory =
        intakePath === "DISPOSED"
          ? disposalReason
          : intakePath === "SUPPLIER"
            ? "Returned to supplier"
            : reasonCategory;

      const effectivePathNotes =
        intakePath === "WAREHOUSE"
          ? undefined
          : pathNotes.trim() || undefined;

      const payload = {
        ebayAccountId,
        returnRequestId: returnRequestId.trim() || orderId.trim(),
        orderId: orderId.trim(),
        buyerUsername: buyerUsername.trim(),
        carrier: intakePath === "DISPOSED" ? undefined : carrier,
        trackingNumber: intakePath === "DISPOSED" ? undefined : validatedTracking,
        priority,
        reasonCategory: effectiveReasonCategory,
        internalNotes: internalNotes.trim() || undefined,
        intakePath,
        supplierName: intakePath === "SUPPLIER" ? supplierName.trim() : undefined,
        supplierDecision: effectiveSupplierDecision,
        pathNotes: effectivePathNotes,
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

      const res = await workflowFetch("/api/rma", {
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

      toast.success(
        intakePath === "DISPOSED"
          ? "Return logged as disposed."
          : intakePath === "SUPPLIER"
            ? "Supplier return submitted."
            : "Warehouse return created."
      );
      router.push(`/rma/${json.data.id}`);
    } catch (err: any) {
      setErrorMessage(err.message);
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
        <div className="flex items-center gap-2">
          <Button asChild variant="ghost" size="sm" className="h-8 px-2 text-xs">
            <Link href="/rma">
              <ArrowLeft className="h-3.5 w-3.5 mr-1" aria-hidden="true" />
              Returns
            </Link>
          </Button>
          <h1 className="type-page-title">Create a return</h1>
        </div>

        {errorMessage && (
          <div role="alert" className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
        )}

        {/* STEP 1: Upfront Destination Selection */}
        <div>
          <label className="text-sm font-semibold text-foreground mb-2 block">
            Return destination *
          </label>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4" role="radiogroup" aria-label="Return destination">
            {/* Option 1: Warehouse */}
            <button
              type="button"
              onClick={() => {
                setIntakePath("WAREHOUSE");
                setErrorMessage(null);
              }}
              className={cn(
                "group flex items-center gap-3.5 rounded-xl border p-4 text-left transition-all focus:outline-none focus-visible:ring-2",
                intakePath === "WAREHOUSE"
                  ? "border-primary bg-primary/5 shadow-xs ring-1 ring-primary/20"
                  : "border-border bg-card hover:border-primary/40 hover:bg-muted/30"
              )}
            >
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
                <PackageCheck className="h-5 w-5" aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1 flex items-center justify-between gap-2">
                <span className="font-semibold text-foreground text-sm">Warehouse</span>
                {intakePath === "WAREHOUSE" && (
                  <Badge variant="default" className="text-[10px] py-0">Active</Badge>
                )}
              </div>
            </button>

            {/* Option 2: Supplier */}
            <button
              type="button"
              onClick={() => {
                setIntakePath("SUPPLIER");
                setErrorMessage(null);
              }}
              className={cn(
                "group flex items-center gap-3.5 rounded-xl border p-4 text-left transition-all focus:outline-none focus-visible:ring-2",
                intakePath === "SUPPLIER"
                  ? "border-primary bg-primary/5 shadow-xs ring-1 ring-primary/20"
                  : "border-border bg-card hover:border-primary/40 hover:bg-muted/30"
              )}
            >
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
                <Building2 className="h-5 w-5" aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1 flex items-center justify-between gap-2">
                <span className="font-semibold text-foreground text-sm">Supplier</span>
                {intakePath === "SUPPLIER" && (
                  <Badge variant="default" className="text-[10px] py-0">Active</Badge>
                )}
              </div>
            </button>

            {/* Option 3: Disposed */}
            <button
              type="button"
              onClick={() => {
                setIntakePath("DISPOSED");
                setErrorMessage(null);
              }}
              className={cn(
                "group flex items-center gap-3.5 rounded-xl border p-4 text-left transition-all focus:outline-none focus-visible:ring-2",
                intakePath === "DISPOSED"
                  ? "border-primary bg-primary/5 shadow-xs ring-1 ring-primary/20"
                  : "border-border bg-card hover:border-primary/40 hover:bg-muted/30"
              )}
            >
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
                <Trash2 className="h-5 w-5" aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1 flex items-center justify-between gap-2">
                <span className="font-semibold text-foreground text-sm">Disposed</span>
                {intakePath === "DISPOSED" && (
                  <Badge variant="default" className="text-[10px] py-0">Active</Badge>
                )}
              </div>
            </button>
          </div>
        </div>

        {duplicateWarning && (
          <div className="flex flex-col gap-3 rounded-lg border border-warning/30 bg-warning/10 p-4 text-sm text-warning">
            <div className="flex items-center gap-2 font-medium">
              <AlertCircle className="h-4 w-4" aria-hidden="true" />
              <span>This tracking number is already in use</span>
            </div>
            <p>{duplicateWarning}</p>
            <div className="flex items-center gap-2">
              <Checkbox
                id="override"
                checked={overrideDuplicate}
                onChange={(e) => setOverrideDuplicate(e.target.checked)}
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

        {/* Section 1: Core Order & Account Identification */}
        <Card>
          <CardHeader>
            <CardTitle>eBay order details</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label htmlFor="ebayAccountId" className="text-sm font-medium">eBay account</label>
              <SearchableSelect
                id="ebayAccountId"
                name="ebayAccountId"
                aria-label="eBay account"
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
              <label htmlFor="order-id" className="text-sm font-medium">eBay order number *</label>
              <Input
                id="order-id"
                placeholder="eBay order number"
                value={orderId}
                onChange={(e) => setOrderId(e.target.value)}
                required
                className="mt-1 font-mono"
              />
            </div>

            <div>
              <label htmlFor="buyer-username" className="text-sm font-medium">Buyer&apos;s eBay name *</label>
              <Input
                id="buyer-username"
                placeholder="Buyer username"
                value={buyerUsername}
                onChange={(e) => setBuyerUsername(e.target.value)}
                required
                className="mt-1"
              />
            </div>

            <div>
              <label htmlFor="return-request-id" className="text-sm font-medium">
                eBay return request ID <span className="text-xs text-muted-foreground font-normal">(optional)</span>
              </label>
              <Input
                id="return-request-id"
                placeholder="Leave blank to use order number"
                value={returnRequestId}
                onChange={(e) => setReturnRequestId(e.target.value)}
                className="mt-1 font-mono"
              />
            </div>
          </CardContent>
        </Card>

        {/* Section 2: Destination-Tailored Form */}

        {/* PATH A: Returning to Warehouse */}
        {intakePath === "WAREHOUSE" && (
          <>
            <Card>
              <CardHeader>
                <CardTitle>Return shipping to warehouse</CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="carrier" className="text-sm font-medium">Delivery company *</label>
                  <SearchableSelect
                    id="carrier"
                    name="carrier"
                    value={carrier}
                    onChange={(val) => setCarrier(val)}
                    required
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
                  <label htmlFor="tracking-number" className="text-sm font-medium">Tracking number *</label>
                  <Input
                    id="tracking-number"
                    placeholder="Tracking number"
                    value={trackingNumber}
                    onChange={(e) => setTrackingNumber(e.target.value)}
                    required
                    className="mt-1 font-mono text-sm"
                  />
                </div>

                <div className="col-span-1 md:col-span-2">
                  <label className="text-sm font-medium">Return shipping label (optional)</label>
                  <div className="mt-1">
                    <FileUploadDropzone
                      title="Add return label"
                      hint="Drag and drop or browse · PDF, PNG, JPEG, or WebP up to 10 MB"
                      uploading={uploadingLabel}
                      uploadingText="Uploading label…"
                      file={
                        labelAttachment
                          ? {
                              url: labelAttachment.previewUrl || "",
                              fileName: labelAttachment.fileName,
                              mimeType: labelAttachment.mimeType,
                              fileSizeBytes: labelAttachment.fileSizeBytes,
                              category: "RETURN_LABEL",
                            }
                          : null
                      }
                      onFileSelect={handleLabelUpload}
                      onPreview={() => {
                        if (labelAttachment) {
                          setPreviewFile({
                            url: labelAttachment.previewUrl || "",
                            fileName: labelAttachment.fileName,
                            mimeType: labelAttachment.mimeType,
                            fileSizeBytes: labelAttachment.fileSizeBytes,
                            category: "RETURN_LABEL",
                          });
                        }
                      }}
                      onRemove={() => setLabelAttachment(null)}
                    />
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Reason and notes</CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="reasonCategory" className="text-sm font-medium">Return reason *</label>
                  <SearchableSelect
                    id="reasonCategory"
                    name="reasonCategory"
                    value={reasonCategory}
                    onChange={(val) => setReasonCategory(val)}
                    placeholder="Select return reason"
                    searchPlaceholder="Search reason..."
                    options={[
                      { value: "Defective / Does not work", label: "Defective / Does not work" },
                      { value: "Doesn't fit", label: "Doesn't fit" },
                      { value: "Wrong item sent", label: "Wrong item sent" },
                      { value: "Changed mind", label: "Changed mind" },
                      { value: "Not as described", label: "Not as described" },
                      { value: "Arrived damaged", label: "Arrived damaged" },
                      { value: "Missing parts or pieces", label: "Missing parts or pieces" },
                      { value: "Other", label: "Other reason" },
                    ]}
                    className="mt-1"
                  />
                </div>

                <div>
                  <label htmlFor="priority" className="text-sm font-medium">Priority</label>
                  <SearchableSelect
                    id="priority"
                    name="priority"
                    value={priority}
                    onChange={(val) => setPriority(val)}
                    placeholder="Select priority"
                    searchPlaceholder="Search priority..."
                    options={[
                      { value: "LOW", label: "Low" },
                      { value: "NORMAL", label: "Normal" },
                      { value: "HIGH", label: "High" },
                      { value: "URGENT", label: "Urgent" },
                    ]}
                    className="mt-1"
                  />
                </div>

                <div className="col-span-1 md:col-span-2">
                  <label htmlFor="internalNotes" className="text-sm font-medium">Internal notes (optional)</label>
                  <Textarea
                    id="internalNotes"
                    placeholder="Add operational notes or instructions for the warehouse check-in team..."
                    value={internalNotes}
                    onChange={(e) => setInternalNotes(e.target.value)}
                    rows={2}
                    className="mt-1"
                  />
                </div>
              </CardContent>
            </Card>
          </>
        )}

        {/* PATH B: Returning to Supplier */}
        {intakePath === "SUPPLIER" && (
          <>
            <Card>
              <CardHeader>
                <CardTitle>Supplier details and decision</CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="supplier-name" className="text-sm font-medium">Supplier / Vendor *</label>
                    {canManageSuppliers && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 gap-1 px-2 text-xs text-primary hover:text-primary"
                        onClick={() => {
                          setSupplierDraftName(supplierName.trim());
                          setSupplierDialogOpen(true);
                        }}
                      >
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        Add new supplier
                      </Button>
                    )}
                  </div>
                  <div className="mt-1 space-y-2">
                    <SearchableSelect
                      aria-label="Select supplier"
                      value={vendors.find((v) => v.vendorName === supplierName)?.id ?? ""}
                      onChange={(vendorId) => {
                        const selected = vendors.find((v) => v.id === vendorId);
                        if (selected) setSupplierName(selected.vendorName);
                      }}
                      placeholder="Select saved supplier"
                      searchPlaceholder="Search suppliers..."
                      emptyText="No suppliers added yet."
                      footerAction={
                        canManageSuppliers
                          ? {
                              label: "Add new supplier",
                              icon: <Plus className="size-3.5" aria-hidden="true" />,
                              onClick: (query) => {
                                setSupplierDraftName(query || supplierName.trim());
                                setSupplierDialogOpen(true);
                              },
                            }
                          : undefined
                      }
                      options={vendors.map((v) => ({
                        value: v.id,
                        label: v.vendorName,
                        subLabel: v.vendorCode,
                      }))}
                    />
                    <Input
                      id="supplier-name"
                      placeholder="Or enter supplier name"
                      value={supplierName}
                      onChange={(e) => setSupplierName(e.target.value)}
                      required
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="supplier-decision" className="text-sm font-medium">Supplier decision *</label>
                  <SearchableSelect
                    id="supplier-decision"
                    name="supplier-decision"
                    value={supplierDecision}
                    onChange={(val) => setSupplierDecision(val)}
                    placeholder="Select supplier decision"
                    searchPlaceholder="Search decision..."
                    options={[
                      ...SUPPLIER_DECISIONS.map((d) => ({ value: d, label: d })),
                      { value: "OTHER", label: "Other decision (specify below)" },
                    ]}
                    className="mt-1"
                  />
                  {supplierDecision === "OTHER" && (
                    <Input
                      placeholder="Specify supplier decision..."
                      value={customSupplierDecision}
                      onChange={(e) => setCustomSupplierDecision(e.target.value)}
                      required
                      className="mt-2"
                    />
                  )}
                </div>

                <div className="col-span-1 md:col-span-2">
                  <label htmlFor="path-notes" className="text-sm font-medium">Supplier notes / return authorization</label>
                  <Textarea
                    id="path-notes"
                    placeholder="Add supplier return authorization notes, return RMA #, or refund conditions..."
                    value={pathNotes}
                    onChange={(e) => setPathNotes(e.target.value)}
                    rows={2}
                    className="mt-1"
                  />
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Supplier return label and tracking</CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="carrier" className="text-sm font-medium">Delivery company *</label>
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
                  <label htmlFor="tracking-number" className="text-sm font-medium">Supplier return tracking number *</label>
                  <Input
                    id="tracking-number"
                    placeholder="Tracking number"
                    value={trackingNumber}
                    onChange={(e) => setTrackingNumber(e.target.value)}
                    required
                    className="mt-1 font-mono text-sm"
                  />
                </div>

                <div className="col-span-1 md:col-span-2">
                  <label className="text-sm font-medium">Supplier return label</label>
                  <div className="mt-1">
                    <FileUploadDropzone
                      title="Attach supplier return label"
                      hint="Drag and drop or browse · PDF, PNG, JPEG, or WebP up to 10 MB"
                      uploading={uploadingLabel}
                      uploadingText="Uploading label…"
                      file={
                        labelAttachment
                          ? {
                              url: labelAttachment.previewUrl || "",
                              fileName: labelAttachment.fileName,
                              mimeType: labelAttachment.mimeType,
                              fileSizeBytes: labelAttachment.fileSizeBytes,
                              category: "RETURN_LABEL",
                            }
                          : null
                      }
                      onFileSelect={handleLabelUpload}
                      onPreview={() => {
                        if (labelAttachment) {
                          setPreviewFile({
                            url: labelAttachment.previewUrl || "",
                            fileName: labelAttachment.fileName,
                            mimeType: labelAttachment.mimeType,
                            fileSizeBytes: labelAttachment.fileSizeBytes,
                            category: "RETURN_LABEL",
                          });
                        }
                      }}
                      onRemove={() => setLabelAttachment(null)}
                    />
                  </div>
                </div>
              </CardContent>
            </Card>
          </>
        )}

        {/* PATH C: Already Disposed */}
        {intakePath === "DISPOSED" && (
          <Card>
            <CardHeader>
              <CardTitle>Disposal details</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <label htmlFor="disposal-reason" className="text-sm font-medium">Why was this return disposed of? *</label>
                <SearchableSelect
                  id="disposal-reason"
                  name="disposal-reason"
                  value={disposalReason}
                  onChange={(val) => setDisposalReason(val)}
                  placeholder="Select reason for disposal"
                  searchPlaceholder="Search reason..."
                  options={DISPOSAL_REASONS.map((r) => ({ value: r, label: r }))}
                  className="mt-1"
                />
              </div>

              <div>
                <label htmlFor="path-notes-disposed" className="text-sm font-medium">
                  Disposal explanation and notes *
                </label>
                <Textarea
                  id="path-notes-disposed"
                  placeholder="Reason for disposal"
                  value={pathNotes}
                  onChange={(e) => setPathNotes(e.target.value)}
                  rows={4}
                  required
                  className="mt-1"
                />
              </div>
            </CardContent>
          </Card>
        )}

        {/* Section 3: Multi-Line Products (Common to all paths) */}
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

        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <Button type="button" variant="outline" onClick={() => router.back()}>
            Cancel
          </Button>
          <Button
            type="submit"
            isPending={loading}
            loadingText="Saving return…"
            className="px-6"
          >
            {intakePath === "DISPOSED"
              ? "Log return as disposed"
              : intakePath === "SUPPLIER"
                ? "Submit supplier return"
                : "Create return"}
          </Button>
        </div>
      </form>

      <DocumentPreviewModal
        file={previewFile}
        isOpen={!!previewFile}
        onClose={() => setPreviewFile(null)}
      />
      {canManageSuppliers && (
        <SupplierFormDialog
          open={supplierDialogOpen}
          onOpenChange={setSupplierDialogOpen}
          initialVendorName={supplierDraftName}
          onSaved={(created) => {
            setVendors((current) => {
              const next = current.some((v) => v.id === created.id)
                ? current
                : [...current, { id: created.id, vendorName: created.vendorName, vendorCode: created.vendorCode }];
              return next.sort((a, b) => a.vendorName.localeCompare(b.vendorName));
            });
            setSupplierName(created.vendorName);
          }}
        />
      )}
    </AppShell>
  );
}

export default function NewRmaPage() {
  return <NewRmaForm />;
}
