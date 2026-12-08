"use client";

import { useWorkflowAlerts, workflowFetch } from "@/lib/ui/use-workflow-alerts";

import * as React from "react";
import Link from "next/link";
import { PendingActionDot } from "@/components/ui/pending-action-dot";
import { AppShell } from "@/components/layout/AppShell";
import { useHasFullAccessRole, useUserPermission } from "@/components/layout/RoleContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TableSkeletonRows } from "@/components/ui/skeleton";
import { SearchableSelect } from "@/components/ui/searchable-select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { getResourceLoadError, type ResourceLoadState } from "@/lib/ui/resource-state";
import { useStickyState } from "@/lib/ui/use-sticky-state";
import { getInventoryStockStatus, hasPendingItemIdMarking, type InventoryStockStatus } from "@/lib/inventory/status";
import {
  ColumnVisibilityMenu,
  TablePagination,
  useClientPagination,
  useTableColumns,
  type TableColumnDef,
} from "@/components/ui/table-controls";

const INVENTORY_COLUMNS: readonly TableColumnDef[] = [
  { id: "item", label: "Item", required: true },
  { id: "stock", label: "Stock" },
  { id: "price", label: "Price" },
  { id: "listings", label: "eBay listings" },
  { id: "status", label: "Status" },
];
import { PERMISSIONS } from "@/lib/rbac/roles";
import { validateCarrierTrackingNumber } from "@/lib/tracking/validation";
import { resolvePhotoMimeType, type AllowedPhotoMimeType } from "@/lib/storage/mime";
import { formatCurrency } from "@/lib/utils";
import {
  AlertTriangle,
  ArrowRightLeft,
  Boxes,
  CheckCircle2,
  ImagePlus,
  MoreHorizontal,
  Package,
  PackageMinus,
  PackageX,
  Pencil,
  Plus,
  Search,
  Send,
  Tag,
  Trash2,
  Upload,
  X,
  Eye,
} from "lucide-react";
import { DocumentPreviewModal } from "@/components/ui/document-preview-modal";

type StockLocation = {
  locationId: string;
  code: string;
  name: string;
  locationType: string;
  state: string;
  quantity: number;
};

type InventoryListing = {
  id: string;
  ebayAccountId: string;
  accountName: string;
  accountCode: string;
  ebayItemId: string | null;
  listedPriceCents: number | null;
  isActive: boolean;
  itemIdMarkingPending: boolean;
  itemIdMarkedAt: string | Date | null;
};

type InventoryItem = {
  sku: string;
  productId: string | null;
  name: string;
  description: string | null;
  ebayPriceCents: number | null;
  unitCostCents: number | null;
  imageUrl: string | null;
  imageMimeType?: string | null;
  imageFileName?: string | null;
  imageSizeBytes?: number | null;
  onHand: number;
  allocated: number;
  available: number;
  returnedQuantity: number;
  scrappedQuantity: number;
  stateTotals: Record<string, number>;
  locations: StockLocation[];
  listings: InventoryListing[];
  pendingItemIds?: { id: string; ebayItemId: string | null }[];
};

type AccountOption = { id: string; accountName: string; accountCode: string; isActive: boolean };

type ViewFilter = "AVAILABLE" | "HELD" | "SUPPLIER_RETURN" | "DISPOSAL" | "OUT";

const stockStatusDisplay: Record<
  InventoryStockStatus,
  { label: string; variant: "success" | "warning" | "outline" | "info" | "destructive" | "secondary"; Icon: typeof CheckCircle2 }
> = {
  IN_STOCK: { label: "In stock", variant: "success", Icon: CheckCircle2 },
  RETURN_TO_SUPPLIER: { label: "Return to supplier", variant: "info", Icon: ArrowRightLeft },
  PENDING_DISPOSAL: { label: "Pending disposal", variant: "warning", Icon: PackageMinus },
  HELD: { label: "Held", variant: "warning", Icon: AlertTriangle },
  SCRAPPED: { label: "Scrapped", variant: "destructive", Icon: X },
  RETURNED_TO_SUPPLIER: { label: "Returned to supplier", variant: "secondary", Icon: ArrowRightLeft },
  OUT_OF_STOCK: { label: "Out of stock", variant: "outline", Icon: PackageX },
};

const maxPhotoSize = 25 * 1024 * 1024;

type UploadedPhotoPayload = {
  fileName: string;
  fileKey: string;
  mimeType: AllowedPhotoMimeType;
  fileSizeBytes: number;
};

function validateInventoryPhoto(file: File): { mimeType: AllowedPhotoMimeType } | { error: string } {
  const mimeType = resolvePhotoMimeType(file.name, file.type);
  if (!mimeType) {
    return { error: "Choose a JPG, PNG, or WebP image." };
  }
  if (file.size > maxPhotoSize) {
    return { error: "Choose an image smaller than 25 MB." };
  }
  return { mimeType };
}

async function uploadInventoryPhoto(file: File, productId?: string): Promise<UploadedPhotoPayload> {
  const validation = validateInventoryPhoto(file);
  if ("error" in validation) {
    throw new Error(validation.error);
  }
  const { mimeType } = validation;
  const presignResponse = await workflowFetch("/api/storage/presign", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      fileName: file.name,
      mimeType,
      fileSizeBytes: file.size,
      category: "OTHER",
      entityType: "INVENTORY_ITEM",
      ...(productId ? { entityId: productId } : {}),
    }),
  });
  const presign = await presignResponse.json().catch(() => null);
  if (!presignResponse.ok) throw new Error(presign?.error || "Couldn't prepare the photo upload.");

  const uploadResponse = await workflowFetch(presign.data.uploadUrl, {
    method: "PUT",
    headers: presign.data.uploadHeaders || { "Content-Type": mimeType },
    body: file,
  });
  if (!uploadResponse.ok) {
    throw new Error(`The photo couldn't be uploaded (storage returned ${uploadResponse.status}). Try again.`);
  }
  return {
    fileName: file.name,
    fileKey: presign.data.fileKey,
    mimeType,
    fileSizeBytes: file.size,
  };
}

async function commitInventoryItemPhoto(productId: string, payload: UploadedPhotoPayload): Promise<void> {
  const saveResponse = await workflowFetch(`/api/inventory/items/${productId}/image`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const saved = await saveResponse.json().catch(() => null);
  if (!saveResponse.ok) throw new Error(saved?.error || "Couldn't save this photo.");
}

async function fetchActiveAccounts(signal?: AbortSignal): Promise<AccountOption[]> {
  const response = await workflowFetch("/api/accounts", { signal });
  if (!response.ok) throw new Error("Couldn't load eBay accounts.");
  const { accounts } = await response.json() as { accounts: AccountOption[] };
  return accounts.filter((account) => account.isActive);
}

function safeDisplayImageUrl(url?: string | null): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) return trimmed;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

/** Shared click-and-drop image picker used for both item details and photo updates. */
function InventoryPhotoDropzone({
  file,
  currentImageUrl,
  inputAriaLabel,
  removeAriaLabel,
  placeholderText,
  previewAlt,
  previewBoxClass = "size-14",
  previewPx = 56,
  disabled = false,
  onSelect,
  onRemove,
}: {
  file: File | null;
  currentImageUrl?: string | null;
  inputAriaLabel: string;
  removeAriaLabel: string;
  placeholderText: string;
  previewAlt: string;
  previewBoxClass?: string;
  previewPx?: number;
  disabled?: boolean;
  onSelect: (file?: File) => void;
  onRemove: () => void;
}) {
  const [dragging, setDragging] = React.useState(false);
  const [bitmapReady, setBitmapReady] = React.useState(false);
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const safeCurrentImageUrl = React.useMemo(
    () => safeDisplayImageUrl(currentImageUrl),
    [currentImageUrl]
  );

  React.useEffect(() => {
    let cancelled = false;
    setBitmapReady(false);
    if (!file || typeof createImageBitmap !== "function") {
      return () => {
        cancelled = true;
      };
    }
    createImageBitmap(file)
      .then((bitmap) => {
        try {
          if (cancelled) return;
          const canvas = canvasRef.current;
          const context = canvas?.getContext("2d");
          if (!canvas || !context || bitmap.width <= 0 || bitmap.height <= 0) return;
          canvas.width = previewPx;
          canvas.height = previewPx;
          const scale = Math.max(previewPx / bitmap.width, previewPx / bitmap.height);
          const drawWidth = bitmap.width * scale;
          const drawHeight = bitmap.height * scale;
          const offsetX = (previewPx - drawWidth) / 2;
          const offsetY = (previewPx - drawHeight) / 2;
          context.clearRect(0, 0, previewPx, previewPx);
          context.drawImage(bitmap, offsetX, offsetY, drawWidth, drawHeight);
          setBitmapReady(true);
        } finally {
          bitmap.close?.();
        }
      })
      .catch(() => {
        if (!cancelled) setBitmapReady(false);
      });
    return () => {
      cancelled = true;
    };
  }, [file, previewPx]);

  return (
    <div className="flex items-center gap-3">
      <label
        onDragOver={(event) => {
          event.preventDefault();
          if (!disabled) setDragging(true);
        }}
        onDragLeave={(event) => {
          event.preventDefault();
          setDragging(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          if (!disabled) onSelect(event.dataTransfer.files?.[0]);
        }}
        className={`flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-lg border border-dashed p-3 transition-colors focus-within:outline-none focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 ${
          dragging ? "border-primary bg-primary/10" : "border-input bg-muted/20 hover:bg-accent/30"
        }`}
      >
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
          aria-label={inputAriaLabel}
          className="sr-only"
          disabled={disabled}
          onChange={(event) => {
            onSelect(event.target.files?.[0]);
            event.target.value = "";
          }}
        />
        <div className={`flex ${previewBoxClass} shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-background`}>
          {file ? (
            <>
              <canvas
                ref={canvasRef}
                width={previewPx}
                height={previewPx}
                role="img"
                aria-label={previewAlt}
                className={bitmapReady ? "h-full w-full" : "sr-only"}
              />
              {!bitmapReady && <ImagePlus aria-hidden="true" className="size-5 text-muted-foreground" />}
            </>
          ) : safeCurrentImageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={safeCurrentImageUrl}
              alt={previewAlt}
              width={previewPx}
              height={previewPx}
              className="h-full w-full object-cover"
            />
          ) : (
            <ImagePlus aria-hidden="true" className="size-5 text-muted-foreground" />
          )}
        </div>
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium">
            {file?.name || placeholderText}
          </span>
          <span className="mt-0.5 block text-xs font-normal text-muted-foreground">
            JPG, PNG, or WebP · up to 25 MB
          </span>
        </span>
      </label>
      {file && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={removeAriaLabel}
          disabled={disabled}
          onClick={onRemove}
        >
          <X aria-hidden="true" className="size-4" />
        </Button>
      )}
    </div>
  );
}

export default function InventoryPage() {
  const isAdmin = useHasFullAccessRole();
  const { counts: pendingCounts } = useWorkflowAlerts();
  const canViewShipments = useUserPermission(PERMISSIONS.SHIPPING_VIEW);
  const canManage = useUserPermission(PERMISSIONS.INVENTORY_ADJUST);
  const canCreateShipment = useUserPermission(PERMISSIONS.SHIPPING_CREATE_ORDER);
  const canViewAccounts = useUserPermission(PERMISSIONS.EBAY_ACCOUNT_VIEW);
  const canManagePrices = useUserPermission(PERMISSIONS.INVENTORY_PRICE_MANAGE);
  const canViewCosts = useUserPermission(PERMISSIONS.INVENTORY_COST_VIEW);
  const [selectedSkus, setSelectedSkus] = React.useState<string[]>([]);
  const [bulkShipmentOpen, setBulkShipmentOpen] = React.useState(false);
  const [bulkLines, setBulkLines] = React.useState<Array<{ sku: string; name: string; available: number; quantity: number }>>([]);
  const [bulkAddSku, setBulkAddSku] = React.useState("");
  const [bulkEbayAccountId, setBulkEbayAccountId] = React.useState("");
  const [bulkOrderId, setBulkOrderId] = React.useState("");
  const [bulkCustomerName, setBulkCustomerName] = React.useState("");
  const [bulkCarrier, setBulkCarrier] = React.useState("");
  const [bulkTrackingNumber, setBulkTrackingNumber] = React.useState("");
  const [bulkStreet1, setBulkStreet1] = React.useState("");
  const [bulkCity, setBulkCity] = React.useState("");
  const [bulkState, setBulkState] = React.useState("");
  const [bulkPostalCode, setBulkPostalCode] = React.useState("");
  const [bulkCountry, setBulkCountry] = React.useState("US");
  const [bulkNotes, setBulkNotes] = React.useState("");
  const [bulkSubmitting, setBulkSubmitting] = React.useState(false);
  const [bulkError, setBulkError] = React.useState<string | null>(null);
  const [items, setItems] = React.useState<InventoryItem[]>([]);
  const [loadState, setLoadState] = React.useState<ResourceLoadState>({ status: "loading" });
  const [search, setSearch] = useStickyState("inventory.search", "");
  const [viewFilter, setViewFilter] = useStickyState<ViewFilter>("inventory.viewFilter", "AVAILABLE");
  const [accountFilter, setAccountFilter] = useStickyState<string>("inventory.accountFilter", "ALL");
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<InventoryItem | null>(null);
  const [deleteItem, setDeleteItem] = React.useState<InventoryItem | null>(null);
  const [deletingItem, setDeletingItem] = React.useState(false);
  const [deleteItemError, setDeleteItemError] = React.useState<string | null>(null);
  const [form, setForm] = React.useState({ sku: "", name: "", description: "" });
  const [initialQuantity, setInitialQuantity] = React.useState("1");
  const [initialListing, setInitialListing] = React.useState({ ebayAccountId: "", ebayItemId: "" });
  const [createAccounts, setCreateAccounts] = React.useState<AccountOption[]>([]);
  const [createAccountsStatus, setCreateAccountsStatus] = React.useState<"loading" | "ready" | "error">("loading");
  const [priceForm, setPriceForm] = React.useState({ ebayPrice: "", unitCost: "" });
  const [photoFile, setPhotoFile] = React.useState<File | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [photoItem, setPhotoItem] = React.useState<InventoryItem | null>(null);
  const [updatePhotoFile, setUpdatePhotoFile] = React.useState<File | null>(null);
  const [updatePhotoError, setUpdatePhotoError] = React.useState<string | null>(null);
  const [updatingPhoto, setUpdatingPhoto] = React.useState(false);
  const [receiptItem, setReceiptItem] = React.useState<InventoryItem | null>(null);
  const [receiptForm, setReceiptForm] = React.useState({ quantity: "1", reason: "New warehouse stock intake", notes: "" });
  const [receiptSaving, setReceiptSaving] = React.useState(false);
  const [receiptError, setReceiptError] = React.useState<string | null>(null);
  const [adjustItem, setAdjustItem] = React.useState<InventoryItem | null>(null);
  const [adjustForm, setAdjustForm] = React.useState({ quantity: "1", reason: "", notes: "" });
  const [adjustSaving, setAdjustSaving] = React.useState(false);
  const [adjustError, setAdjustError] = React.useState<string | null>(null);
  const [pageMessage, setPageMessage] = React.useState<{ type: "success" | "error"; text: string } | null>(null);
  const [listingItem, setListingItem] = React.useState<InventoryItem | null>(null);
  const [listings, setListings] = React.useState<InventoryListing[]>([]);
  const [listingAccounts, setListingAccounts] = React.useState<AccountOption[]>([]);
  const [listingsLoading, setListingsLoading] = React.useState(false);
  const [listingForm, setListingForm] = React.useState({ ebayAccountId: "", ebayItemId: "", listedPriceUsd: "", isActive: true });
  const [listingSaving, setListingSaving] = React.useState(false);
  const [listingAction, setListingAction] = React.useState<{ id: string; kind: "toggle" | "delete" } | null>(null);
  const listingOperationRef = React.useRef(false);
  const listingRequestId = React.useRef(0);
  const [listingError, setListingError] = React.useState<string | null>(null);
  const [previewItem, setPreviewItem] = React.useState<InventoryItem | null>(null);
  const loadError = getResourceLoadError(loadState);
  const loading = loadState.status === "loading";

  const loadInventory = React.useCallback(async () => {
    try {
      setLoadState({ status: "loading" });
      const response = await workflowFetch("/api/inventory");
      const json = await response.json().catch(() => null);
      if (!response.ok) throw new Error(json?.error || "Couldn't load inventory. Try again.");
      setItems(Array.isArray(json?.data) ? json.data : []);
      setLoadState({ status: "ready" });
    } catch (error) {
      setLoadState({
        status: "unavailable",
        message: error instanceof Error ? error.message : "Couldn't load inventory. Try again.",
      });
    }
  }, []);

  React.useEffect(() => {
    void loadInventory();
  }, [loadInventory]);

  const getItemStatus = React.useCallback((item: InventoryItem) => {
    return getInventoryStockStatus({
      ...item,
      hasActiveListings: item.listings.length > 0 && item.listings.some((l) => l.isActive),
    });
  }, []);

  const openBulkShipmentDialog = React.useCallback((overrideItems?: InventoryItem[]) => {
    const picked = overrideItems ?? items.filter((item) => selectedSkus.includes(item.sku) && item.available > 0);
    setBulkLines(
      picked.map((item) => ({
        sku: item.sku,
        name: item.name,
        available: item.available,
        quantity: 1,
      }))
    );
    const activeAccountSets = picked.map(
      (item) => new Set(item.listings.filter((l) => l.isActive).map((l) => l.ebayAccountId))
    );
    const firstAccountSet = activeAccountSets[0];
    const sharedAccount =
      firstAccountSet
        ? [...firstAccountSet].find((id) => activeAccountSets.every((s) => s.has(id))) ?? ""
        : "";
    const onlyAccount = createAccounts.length === 1 ? createAccounts[0] : undefined;
    setBulkEbayAccountId(sharedAccount || onlyAccount?.id || "");
    setBulkAddSku("");
    setBulkOrderId("");
    setBulkCustomerName("");
    setBulkCarrier("");
    setBulkTrackingNumber("");
    setBulkStreet1("");
    setBulkCity("");
    setBulkState("");
    setBulkPostalCode("");
    setBulkCountry("US");
    setBulkNotes("");
    setBulkError(null);
    setBulkShipmentOpen(true);
  }, [createAccounts, items, selectedSkus]);

  const handleBulkShipmentSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (bulkSubmitting) return;
    setBulkError(null);

    if (bulkLines.length === 0) {
      setBulkError("Select at least one available inventory item.");
      return;
    }
    for (const line of bulkLines) {
      if (!Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > line.available) {
        setBulkError(`Enter a valid quantity (1–${line.available}) for ${line.sku}.`);
        return;
      }
    }
    const trimmedBulkTracking = bulkTrackingNumber.trim();
    if (trimmedBulkTracking && !bulkCarrier) {
      setBulkError("Select a delivery company.");
      return;
    }
    let validatedBulkTracking: string | undefined;
    if (trimmedBulkTracking) {
      try {
        validatedBulkTracking = validateCarrierTrackingNumber(trimmedBulkTracking, bulkCarrier || undefined);
      } catch (err) {
        setBulkError(err instanceof Error ? err.message : "Enter a valid tracking number.");
        return;
      }
    }

    const hasAddress = Boolean(
      bulkStreet1.trim() || bulkCity.trim() || bulkState.trim() || bulkPostalCode.trim()
    );

    setBulkSubmitting(true);
    try {
      const response = await workflowFetch("/api/shipping", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          purpose: "ORDER",
          ebayAccountId: bulkEbayAccountId || undefined,
          externalOrderId: bulkOrderId.trim() || undefined,
          customerName:
            bulkCustomerName.trim() ||
            (bulkOrderId.trim() ? `Order ${bulkOrderId.trim()}` : "Shipment"),
          carrier: bulkCarrier || undefined,
          trackingNumber: validatedBulkTracking,
          ...(hasAddress
            ? {
                shippingAddress: {
                  name: bulkCustomerName.trim() || undefined,
                  street1: bulkStreet1.trim() || undefined,
                  city: bulkCity.trim() || undefined,
                  state: bulkState.trim() || undefined,
                  postalCode: bulkPostalCode.trim() || undefined,
                  country: bulkCountry.trim() || undefined,
                },
              }
            : {}),
          notes: bulkNotes.trim() || undefined,
          items: bulkLines.map((line) => ({
            sku: line.sku,
            quantity: line.quantity,
          })),
        }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(data?.error || "Couldn't create shipment.");
      }

      setBulkShipmentOpen(false);
      setSelectedSkus([]);
      setPageMessage({
        type: "success",
        text: `Shipment ${data?.data?.shipmentNumber ?? ""} created and ready to pull.`,
      });
      await loadInventory();
    } catch (error) {
      setBulkError(error instanceof Error ? error.message : "Couldn't create shipment.");
    } finally {
      setBulkSubmitting(false);
    }
  };

  const handleDeleteItem = async () => {
    if (!deleteItem?.productId) return;
    try {
      setDeletingItem(true);
      setDeleteItemError(null);
      const res = await workflowFetch(`/api/inventory/items/${deleteItem.productId}`, {
        method: "DELETE",
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || "Failed to delete item.");
      setDeleteItem(null);
      await loadInventory();
    } catch (err: unknown) {
      setDeleteItemError(err instanceof Error ? err.message : "Failed to delete item.");
    } finally {
      setDeletingItem(false);
    }
  };

  const itemsNeedingIdMarking = React.useMemo(
    () => items.filter(hasPendingItemIdMarking),
    [items]
  );
  const normalItems = React.useMemo(
    () => items.filter((item) => !hasPendingItemIdMarking(item)),
    [items]
  );
  const totalOnHand = normalItems.reduce((total, item) => total + item.onHand, 0);
  const totalAvailable = normalItems.reduce((total, item) => total + item.available, 0);
  const heldItems = normalItems.filter((item) => item.onHand > item.available && !item.listings.some((l) => l.isActive)).length;
  const supplierReturnCount = normalItems.filter((item) => {
    const status = getItemStatus(item);
    return status === "RETURN_TO_SUPPLIER" || status === "RETURNED_TO_SUPPLIER";
  }).length;
  const disposalCount = normalItems.filter((item) => {
    const status = getItemStatus(item);
    return status === "PENDING_DISPOSAL" || status === "SCRAPPED";
  }).length;

  const filteredItems = normalItems.filter((item) => {
    const query = search.trim().toLowerCase();
    const matchesSearch = !query ||
      item.name.toLowerCase().includes(query) ||
      item.sku.toLowerCase().includes(query) ||
      item.description?.toLowerCase().includes(query) ||
      item.listings.some((listing) =>
        [listing.accountName, listing.accountCode, listing.ebayItemId]
          .some((value) => value?.toLowerCase().includes(query))
      ) ||
      item.locations.some((location) => location.name.toLowerCase().includes(query) || location.code.toLowerCase().includes(query));
    const status = getItemStatus(item);
    const matchesView =
      (viewFilter === "AVAILABLE" && item.available > 0) ||
      (viewFilter === "HELD" && item.onHand > item.available && !item.listings.some((l) => l.isActive)) ||
      (viewFilter === "SUPPLIER_RETURN" && (status === "RETURN_TO_SUPPLIER" || status === "RETURNED_TO_SUPPLIER")) ||
      (viewFilter === "DISPOSAL" && (status === "PENDING_DISPOSAL" || status === "SCRAPPED")) ||
      (viewFilter === "OUT" && item.onHand === 0);
    const matchesAccount =
      accountFilter === "ALL" ||
      item.listings.some((listing) => listing.ebayAccountId === accountFilter && listing.isActive);
    return matchesSearch && matchesView && matchesAccount;
  });

  const {
    columns: inventoryColumns,
    isVisible,
    toggleColumn,
    resetColumns,
    hiddenCount,
    isCustomized,
  } = useTableColumns("inventory.columns.v1", INVENTORY_COLUMNS);

  const inventoryColumnCount =
    1 +
    (canCreateShipment ? 1 : 0) +
    (canManage || canCreateShipment ? 1 : 0) +
    (isVisible("stock") ? 1 : 0) +
    (isVisible("price") ? 1 : 0) +
    (isVisible("listings") ? 1 : 0) +
    (isVisible("status") ? 1 : 0);

  const {
    page,
    setPage,
    pageSize,
    total: paginatedTotal,
    totalPages,
    pageItems,
  } = useClientPagination(filteredItems, `${viewFilter}|${accountFilter}|${search}`, 25);

  const selectableVisibleSkus = React.useMemo(
    () => pageItems.filter((item) => item.available > 0).map((item) => item.sku),
    [pageItems]
  );
  const allVisibleSelected =
    selectableVisibleSkus.length > 0 &&
    selectableVisibleSkus.every((sku) => selectedSkus.includes(sku));
  const someVisibleSelected =
    selectableVisibleSkus.some((sku) => selectedSkus.includes(sku));

  React.useEffect(() => {
    const availableSkuSet = new Set(
      normalItems.filter((item) => item.available > 0).map((item) => item.sku)
    );
    setSelectedSkus((current) => {
      const next = current.filter((sku) => availableSkuSet.has(sku));
      return next.length === current.length ? current : next;
    });
  }, [normalItems]);

  const openCreateDialog = (item?: InventoryItem) => {
    setEditing(item || null);
    const existingListing = item?.listings.find((l) => l.isActive) || item?.listings[0];
    setInitialListing({
      ebayAccountId: existingListing?.ebayAccountId || "",
      ebayItemId: existingListing?.ebayItemId || "",
    });
    setForm({ sku: item?.sku || "", name: item?.name || "", description: item?.description || "" });
    setInitialQuantity(item && !item.productId && item.onHand > 0 ? "0" : "1");
    setPriceForm({
      ebayPrice: item?.ebayPriceCents == null ? "" : (item.ebayPriceCents / 100).toFixed(2),
      unitCost: item?.unitCostCents == null ? "" : (item.unitCostCents / 100).toFixed(2),
    });
    setPhotoFile(null);
    setFormError(null);
    setPageMessage(null);
    setDialogOpen(true);
  };

  const openPhotoDialog = (item: InventoryItem) => {
    if (!item.productId) {
      openCreateDialog(item);
      return;
    }
    setPhotoItem(item);
    setUpdatePhotoFile(null);
    setUpdatePhotoError(null);
    setPageMessage(null);
  };

  React.useEffect(() => {
    if (!canViewAccounts) return;
    const controller = new AbortController();
    fetchActiveAccounts(controller.signal).then((accounts) => {
      setCreateAccounts(accounts);
      setCreateAccountsStatus("ready");
    }).catch(() => {
      if (!controller.signal.aborted) setCreateAccountsStatus("error");
    });
    return () => controller.abort();
  }, [canViewAccounts]);

  const openReceiptDialog = (item: InventoryItem) => {
    setReceiptItem(item);
    setReceiptError(null);
    setReceiptForm({ quantity: "1", reason: "New warehouse stock intake", notes: "" });
  };

  const openAdjustDialog = (item: InventoryItem) => {
    setAdjustItem(item);
    setAdjustError(null);
    setAdjustForm({
      quantity: "1",
      reason: "Stock written off",
      notes: "",
    });
  };

  const handleAdjustStock = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!adjustItem) return;
    setAdjustSaving(true);
    setAdjustError(null);
    try {
      const response = await workflowFetch("/api/inventory/adjustments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sku: adjustItem.sku,
          mode: "REMOVE",
          quantity: Number(adjustForm.quantity),
          reason: adjustForm.reason,
          notes: adjustForm.notes,
          idempotencyKey: crypto.randomUUID(),
        }),
      });
      const json = await response.json().catch(() => null);
      if (!response.ok) throw new Error(json?.error || "Couldn't update this stock.");
      setAdjustItem(null);
      setPageMessage({
        type: "success",
        text: `${adjustForm.quantity} × ${adjustItem.sku} removed from available stock.`,
      });
      await loadInventory();
    } catch (error) {
      setAdjustError(error instanceof Error ? error.message : "Couldn't update this stock.");
    } finally {
      setAdjustSaving(false);
    }
  };

  const handleReceiveStock = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!receiptItem) return;
    setReceiptSaving(true);
    setReceiptError(null);
    try {
      const response = await workflowFetch("/api/inventory/receipts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sku: receiptItem.sku,
          quantity: Number(receiptForm.quantity),
          reason: receiptForm.reason,
          notes: receiptForm.notes,
          idempotencyKey: crypto.randomUUID(),
        }),
      });
      const json = await response.json().catch(() => null);
      if (!response.ok) throw new Error(json?.error || "Couldn't receive this stock.");
      setReceiptItem(null);
      setPageMessage({ type: "success", text: `${receiptForm.quantity} ${receiptItem.sku} received into available stock.` });
      await loadInventory();
    } catch (error) {
      setReceiptError(error instanceof Error ? error.message : "Couldn't receive this stock.");
    } finally {
      setReceiptSaving(false);
    }
  };

  const fetchListings = async (productId: string): Promise<InventoryListing[]> => {
    const response = await workflowFetch(`/api/inventory/items/${productId}/listings`);
    const json = await response.json().catch(() => null);
    if (!response.ok) throw new Error(json?.error || "Couldn't load the eBay listings.");
    return Array.isArray(json?.data) ? json.data : [];
  };

  const openListingsDialog = async (item: InventoryItem) => {
    if (!item.productId) return;
    const requestId = ++listingRequestId.current;
    setListingItem(item);
    setListingError(null);
    setListingForm({ ebayAccountId: "", ebayItemId: "", listedPriceUsd: "", isActive: true });
    setListings([]);
    setListingAccounts([]);
    setListingsLoading(true);
    try {
      const [activeAccounts, rows] = await Promise.all([
        fetchActiveAccounts(),
        fetchListings(item.productId),
      ]);
      if (requestId !== listingRequestId.current) return;
      setListings(rows);
      setListingAccounts(activeAccounts);
    } catch (error) {
      if (requestId === listingRequestId.current) {
        setListingError(error instanceof Error ? error.message : "Couldn't load the eBay listings.");
      }
    } finally {
      if (requestId === listingRequestId.current) setListingsLoading(false);
    }
  };

  const refreshListings = async (productId: string) => {
    const rows = await fetchListings(productId);
    setListings(rows);
    setItems((current) => current.map((item) =>
      item.productId === productId ? { ...item, listings: rows } : item
    ));
    window.dispatchEvent(new Event("sidebar:alerts-updated"));
  };

  const handleSaveListing = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!listingItem?.productId || !listingForm.ebayAccountId || listingOperationRef.current) return;
    listingOperationRef.current = true;
    setListingSaving(true);
    setListingError(null);
    try {
      const response = await workflowFetch(`/api/inventory/items/${listingItem.productId}/listings`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ebayAccountId: listingForm.ebayAccountId,
          isActive: listingForm.isActive,
          // Omit blank values so re-saving a listing doesn't erase its stored item ID/price.
          ...(listingForm.ebayItemId.trim() ? { ebayItemId: listingForm.ebayItemId.trim() } : {}),
          ...(canManagePrices && listingForm.listedPriceUsd.trim()
            ? { listedPriceCents: Math.round(Number(listingForm.listedPriceUsd) * 100) }
            : {}),
        }),
      });
      const json = await response.json().catch(() => null);
      if (!response.ok) throw new Error(json?.error || "Couldn't save this listing.");
      setListingForm((current) => ({ ...current, ebayItemId: "", listedPriceUsd: "" }));
      await refreshListings(listingItem.productId);
    } catch (error) {
      setListingError(error instanceof Error ? error.message : "Couldn't save this listing.");
    } finally {
      setListingSaving(false);
      listingOperationRef.current = false;
    }
  };

  const handleDeleteListing = async (listing: InventoryListing) => {
    if (!listingItem?.productId || listingOperationRef.current) return;
    listingOperationRef.current = true;
    setListingAction({ id: listing.id, kind: "delete" });
    setListingError(null);
    try {
      const response = await workflowFetch(`/api/inventory/items/${listingItem.productId}/listings/${listing.id}`, { method: "DELETE" });
      const json = await response.json().catch(() => null);
      if (!response.ok) throw new Error(json?.error || "Couldn't remove this listing.");
      await refreshListings(listingItem.productId);
    } catch (error) {
      setListingError(error instanceof Error ? error.message : "Couldn't remove this listing.");
    } finally {
      listingOperationRef.current = false;
      setListingAction(null);
    }
  };

  const handleToggleListing = async (listing: InventoryListing) => {
    if (!listingItem?.productId || listingOperationRef.current) return;
    listingOperationRef.current = true;
    setListingAction({ id: listing.id, kind: "toggle" });
    setListingError(null);
    try {
      const response = await workflowFetch(`/api/inventory/items/${listingItem.productId}/listings/${listing.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: !listing.isActive }),
      });
      const json = await response.json().catch(() => null);
      if (!response.ok) throw new Error(json?.error || "Couldn't update this listing.");
      await refreshListings(listingItem.productId);
    } catch (error) {
      setListingError(error instanceof Error ? error.message : "Couldn't update this listing.");
    } finally {
      listingOperationRef.current = false;
      setListingAction(null);
    }
  };

  const handlePhotoSelection = (file?: File) => {
    setFormError(null);
    if (!file) {
      setPhotoFile(null);
      return;
    }
    const validation = validateInventoryPhoto(file);
    if ("error" in validation) {
      setFormError(validation.error);
      setPhotoFile(null);
      return;
    }
    setPhotoFile(file);
  };

  const handleUpdatePhotoSelection = (file?: File) => {
    setUpdatePhotoError(null);
    if (!file) {
      setUpdatePhotoFile(null);
      return;
    }
    const validation = validateInventoryPhoto(file);
    if ("error" in validation) {
      setUpdatePhotoError(validation.error);
      setUpdatePhotoFile(null);
      return;
    }
    setUpdatePhotoFile(file);
  };

  const handleSave = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true);
    setFormError(null);
    setPageMessage(null);
    try {
      const isExistingProduct = Boolean(editing?.productId);
      const selectedPhoto = photoFile;
      if (!isExistingProduct && !selectedPhoto) {
        setFormError("Upload an item photo before adding this item.");
        setSaving(false);
        return;
      }

      const uploadedImagePayload = selectedPhoto
        ? await uploadInventoryPhoto(selectedPhoto, editing?.productId ?? undefined)
        : undefined;

      const moneyToCents = (value: string) => value.trim() === "" ? null : Math.round(Number(value) * 100);
      const prices = canManagePrices ? {
        ebayPriceCents: moneyToCents(priceForm.ebayPrice),
        unitCostCents: moneyToCents(priceForm.unitCost),
      } : {};
      const response = await workflowFetch(isExistingProduct ? `/api/inventory/items/${editing!.productId}` : "/api/inventory", {
        method: isExistingProduct ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(isExistingProduct
          ? { name: form.name, description: form.description, ...prices }
          : {
              ...form,
              ...prices,
              initialQuantity: Number(initialQuantity),
              image: uploadedImagePayload,
              ...(initialListing.ebayAccountId ? { listing: initialListing } : {}),
            }),
      });
      const json = await response.json().catch(() => null);
      if (!response.ok) throw new Error(json?.error || "Couldn't save this item. Try again.");

      if (isExistingProduct && canViewAccounts && initialListing.ebayAccountId && editing?.productId) {
        await workflowFetch(`/api/inventory/items/${editing.productId}/listings`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ebayAccountId: initialListing.ebayAccountId,
            ebayItemId: initialListing.ebayItemId.trim() || undefined,
            isActive: true,
          }),
        });
      }

      if (isExistingProduct && uploadedImagePayload && editing?.productId) {
        try {
          await commitInventoryItemPhoto(editing.productId, uploadedImagePayload);
        } catch (photoErr) {
          void loadInventory();
          throw photoErr;
        }
      }

      setDialogOpen(false);
      setPhotoFile(null);
      setPageMessage({
        type: "success",
        text: isExistingProduct
          ? uploadedImagePayload
            ? "Item details and photo saved."
            : "Item details saved."
          : "Item added to the catalog.",
      });
      await loadInventory();
      window.dispatchEvent(new Event("sidebar:alerts-updated"));
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "Couldn't save this item. Try again.");
    } finally {
      setSaving(false);
    }
  };

  const handlePhotoUpdateSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!photoItem?.productId || updatingPhoto) return;
    if (!updatePhotoFile) {
      setUpdatePhotoError("Choose a JPG, PNG, or WebP image.");
      return;
    }
    setUpdatingPhoto(true);
    setUpdatePhotoError(null);
    setPageMessage(null);
    try {
      const uploaded = await uploadInventoryPhoto(updatePhotoFile, photoItem.productId);
      await commitInventoryItemPhoto(photoItem.productId, uploaded);
      const updatedItemName = photoItem.name;
      setPhotoItem(null);
      setUpdatePhotoFile(null);
      setPageMessage({ type: "success", text: `Photo saved for ${updatedItemName}.` });
      await loadInventory();
    } catch (error) {
      setUpdatePhotoError(error instanceof Error ? error.message : "Couldn't save this photo. Try again.");
    } finally {
      setUpdatingPhoto(false);
    }
  };

  return (
    <AppShell>
      <div className="mx-auto flex w-full max-w-[1680px] flex-col gap-6">
        <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div className="space-y-1">
            <h1 className="type-page-title">Inventory</h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canCreateShipment && selectedSkus.length > 0 && (
              <>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setSelectedSkus([])}
                >
                  {`Clear (${selectedSkus.length})`}
                </Button>
                <Button
                  type="button"
                  onClick={() => openBulkShipmentDialog()}
                  className="gap-2"
                >
                  <Send aria-hidden="true" className="size-4" />
                  {`Create bulk shipment (${selectedSkus.length})`}
                </Button>
              </>
            )}
            {canCreateShipment && selectedSkus.length === 0 && (
              <Button
                type="button"
                variant="outline"
                onClick={() => openBulkShipmentDialog([])}
                className="gap-2"
              >
                <Send aria-hidden="true" className="size-4" />
                Bulk shipment
              </Button>
            )}
            <Button asChild variant="outline" className="gap-2">
              <Link href="/inventory/mark-ids">
                <Tag aria-hidden="true" className="size-4" />
                Mark item IDs
                <PendingActionDot
                  count={!loadError && loadState.status === "ready" ? itemsNeedingIdMarking.length : pendingCounts["/inventory/mark-ids"]}
                  label="items needing item ID marking"
                />
              </Link>
            </Button>
            <Button asChild variant="outline" className="gap-2">
              <Link href="/inventory/incoming">
                <Package aria-hidden="true" className="size-4" />
                Incoming stock
                <PendingActionDot count={pendingCounts["/inventory/incoming"]} label="incoming shipments to check in" />
              </Link>
            </Button>
            {canViewShipments && (pendingCounts["inventory:shipments"] ?? 0) > 0 && (
              <Button asChild variant="outline" className="gap-2"><Link href="/shipping">
                <Send aria-hidden="true" className="size-4" /> Shipments
                <PendingActionDot count={pendingCounts["inventory:shipments"]} label="shipment actions" />
              </Link></Button>
            )}
            {canManage && (
              <Button onClick={() => openCreateDialog()} className="gap-2">
                <Plus aria-hidden="true" className="size-4" /> Add item
              </Button>
            )}
          </div>
        </header>

        <section aria-label="Inventory summary" className="grid gap-3 sm:grid-cols-3">
          <Card><CardContent className="flex items-center gap-4 p-4 sm:p-5">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Boxes aria-hidden="true" className="size-5" /></span>
            <div className="min-w-0"><p className="type-caption text-muted-foreground">Tracked items</p><p className="type-metric-value">{normalItems.length}</p></div>
          </CardContent></Card>
          <Card><CardContent className="flex items-center gap-4 p-4 sm:p-5">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted text-foreground"><Package aria-hidden="true" className="size-5" /></span>
            <div className="min-w-0"><p className="type-caption text-muted-foreground">Units on hand</p><p className="type-metric-value">{totalOnHand}</p></div>
          </CardContent></Card>
          <Card><CardContent className="flex items-center gap-4 p-4 sm:p-5">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-success/10 text-success"><Package aria-hidden="true" className="size-5" /></span>
            <div className="min-w-0"><p className="type-caption text-muted-foreground">Available to sell</p><p className="type-metric-value">{totalAvailable}</p></div>
          </CardContent></Card>
        </section>

        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center w-full lg:max-w-xl">
            <div className="relative flex-1">
              <Search aria-hidden="true" className="absolute left-3 top-3 size-4 text-muted-foreground" />
              <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Item, SKU, or eBay account" aria-label="Search inventory" className="pl-9" />
            </div>
            {canViewAccounts && createAccounts.length > 0 && (
              <div className="w-full sm:w-56">
                <SearchableSelect
                  aria-label="Filter inventory by eBay account"
                  value={accountFilter}
                  onChange={(val) => setAccountFilter(val)}
                  placeholder="Filter by account"
                  searchPlaceholder="Search accounts..."
                  options={[
                    { value: "ALL", label: "All eBay accounts" },
                    ...createAccounts.map((account) => ({
                      value: account.id,
                      label: account.accountName,
                      subLabel: account.accountCode,
                    })),
                  ]}
                />
              </div>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex flex-wrap items-center gap-1 rounded-lg border bg-card p-1" aria-label="Filter inventory">
              {([
                ["AVAILABLE", `Available (${normalItems.filter((item) => item.available > 0).length})`],
                ["HELD", `Held (${heldItems})`],
                ["SUPPLIER_RETURN", `Supplier return (${supplierReturnCount})`],
                ["DISPOSAL", `Disposal (${disposalCount})`],
                ["OUT", `Out of stock (${normalItems.filter((item) => item.onHand === 0).length})`],
              ] as [ViewFilter, string][]).map(([filter, label]) => (
                <Button
                  key={filter}
                  type="button"
                  size="sm"
                  variant={viewFilter === filter ? "secondary" : "ghost"}
                  aria-pressed={viewFilter === filter}
                  className={viewFilter === filter ? "font-semibold" : "text-muted-foreground"}
                  onClick={() => setViewFilter(filter)}
                >
                  {label}
                </Button>
              ))}
            </div>
            <ColumnVisibilityMenu
              columns={inventoryColumns}
              isVisible={isVisible}
              onToggle={toggleColumn}
              onReset={resetColumns}
              hiddenCount={hiddenCount}
              isCustomized={isCustomized}
              className="h-9"
            />
          </div>
        </div>

        {pageMessage && (
          <p
            role={pageMessage.type === "error" ? "alert" : "status"}
            className={`flex items-center gap-2 rounded-lg border px-4 py-3 text-sm ${
              pageMessage.type === "error"
                ? "border-destructive/30 bg-destructive/5 text-destructive"
                : "border-border bg-muted/40 text-foreground"
            }`}
          >
            {pageMessage.type === "error" ? <AlertTriangle aria-hidden="true" className="size-4 shrink-0" /> : <CheckCircle2 aria-hidden="true" className="size-4 shrink-0 text-success" />}
            {pageMessage.text}
          </p>
        )}

        {loading ? (
          <section aria-label="Inventory items">
            <Card className="overflow-hidden">
              <Table caption="Inventory items loading">
                <TableHeader>
                  <TableRow>
                    {canCreateShipment && <TableHead className="w-[2.75rem]" />}
                    <TableHead>Item</TableHead>
                    {isVisible("stock") && <TableHead className="w-[8rem] text-right">Stock</TableHead>}
                    {isVisible("price") && <TableHead className="w-[7rem]">Price</TableHead>}
                    {isVisible("listings") && <TableHead className="w-[13rem]">eBay listings</TableHead>}
                    {isVisible("status") && <TableHead className="w-[10.5rem]">Status</TableHead>}
                    {(canManage || canCreateShipment) && <TableHead className="w-[9rem] text-right">Actions</TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  <TableSkeletonRows columns={inventoryColumnCount} rows={6} label="Loading inventory" />
                </TableBody>
              </Table>
            </Card>
          </section>
        ) : loadError ? (
          <Card><CardContent className="flex flex-col items-center gap-3 p-10 text-center">
            <p role="alert" className="text-sm text-destructive">{loadError}</p>
            <Button variant="outline" onClick={loadInventory}>Try again</Button>
          </CardContent></Card>
        ) : filteredItems.length === 0 ? (
          <Card><CardContent className="flex flex-col items-center gap-3 p-12 text-center">
            <span className="flex size-12 items-center justify-center rounded-2xl bg-muted text-muted-foreground"><Boxes className="size-6" aria-hidden="true" /></span>
            <p className="font-medium">{items.length ? "No items match this view." : "No inventory items recorded yet."}</p>
            {!items.length && canManage && <Button onClick={() => openCreateDialog()}><Plus className="mr-2 size-4" aria-hidden="true" />Add your first item</Button>}
          </CardContent></Card>
        ) : (
          <section aria-label="Inventory items">
            <Card className="overflow-hidden">
              <Table caption="Inventory items">
                <TableHeader>
                  <TableRow>
                    {canCreateShipment && (
                      <TableHead className="w-[2.75rem]">
                        <Checkbox
                          aria-label="Select all available items"
                          disabled={selectableVisibleSkus.length === 0}
                          checked={allVisibleSelected}
                          indeterminate={someVisibleSelected && !allVisibleSelected}
                          onChange={(event) => {
                            if (event.target.checked) {
                              setSelectedSkus((current) => [...new Set([...current, ...selectableVisibleSkus])]);
                            } else {
                              const visibleSet = new Set(selectableVisibleSkus);
                              setSelectedSkus((current) => current.filter((sku) => !visibleSet.has(sku)));
                            }
                          }}
                        />
                      </TableHead>
                    )}
                    <TableHead>Item</TableHead>
                    {isVisible("stock") && <TableHead className="w-[8rem] text-right">Stock</TableHead>}
                    {isVisible("price") && <TableHead className="w-[7rem]">Price</TableHead>}
                    {isVisible("listings") && <TableHead className="w-[13rem]">eBay listings</TableHead>}
                    {isVisible("status") && <TableHead className="w-[10.5rem]">Status</TableHead>}
                    {(canManage || canCreateShipment) && <TableHead className="w-[9rem] text-right">Actions</TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {pageItems.map((item) => {
                    const status = stockStatusDisplay[getItemStatus(item)];
                    const isSelected = selectedSkus.includes(item.sku);

                    return (
                      <TableRow key={item.sku} data-state={isSelected ? "selected" : undefined}>
                        {canCreateShipment && (
                          <TableCell>
                            <Checkbox
                              aria-label={`Select ${item.name} for bulk shipment`}
                              checked={isSelected}
                              disabled={item.available <= 0}
                              onChange={(event) => {
                                setSelectedSkus((current) =>
                                  event.target.checked
                                    ? [...new Set([...current, item.sku])]
                                    : current.filter((sku) => sku !== item.sku)
                                );
                              }}
                            />
                          </TableCell>
                        )}
                        <TableCell>
                          <div className="flex min-w-0 items-center gap-3">
                            <div className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-muted/50">
                              {item.imageUrl ? (
                                <button
                                  type="button"
                                  onClick={() => setPreviewItem(item)}
                                  title={`Preview photo of ${item.name}`}
                                  className="group relative flex size-full items-center justify-center overflow-hidden focus:outline-none focus:ring-2 focus:ring-primary"
                                >
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img
                                    src={item.imageUrl}
                                    alt={item.name}
                                    width={40}
                                    height={40}
                                    loading="lazy"
                                    decoding="async"
                                    className="size-full object-cover transition-transform group-hover:scale-110"
                                  />
                                  <div className="absolute inset-0 flex items-center justify-center bg-black/30 opacity-0 transition-opacity group-hover:opacity-100">
                                    <Eye className="size-3.5 text-white" aria-hidden="true" />
                                  </div>
                                </button>
                              ) : canManage ? (
                                <button
                                  type="button"
                                  onClick={() => openPhotoDialog(item)}
                                  title={item.productId ? `Add photo for ${item.name}` : `Add details and photo for ${item.name}`}
                                  aria-label={item.productId ? `Add photo for ${item.name}` : `Add details and photo for ${item.name}`}
                                  className="flex size-full items-center justify-center text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                                >
                                  <Package aria-hidden="true" className="size-4" />
                                </button>
                              ) : (
                                <Package aria-hidden="true" className="size-4 text-muted-foreground" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <p className="truncate font-medium text-foreground" title={[item.name, item.description].filter(Boolean).join(" — ")}>{item.name}</p>
                              <p className="mt-0.5 truncate font-mono text-xs text-muted-foreground">{item.sku}</p>
                            </div>
                          </div>
                        </TableCell>
                        {isVisible("stock") && (
                          <TableCell
                            className="text-right"
                            title={`${item.available} available · ${item.onHand} on hand · ${item.allocated} allocated`}
                          >
                            <p className="font-medium tabular-nums">{item.available} available</p>
                            <p className="mt-0.5 text-xs tabular-nums text-muted-foreground">of {item.onHand} on hand</p>
                          </TableCell>
                        )}
                        {isVisible("price") && (
                          <TableCell className="text-sm tabular-nums">
                            <p className="font-medium">{item.ebayPriceCents == null ? "—" : formatCurrency(item.ebayPriceCents / 100)}</p>
                            {canViewCosts && <p className="mt-0.5 text-xs text-muted-foreground">Cost {item.unitCostCents == null ? "—" : formatCurrency(item.unitCostCents / 100)}</p>}
                          </TableCell>
                        )}
                        {isVisible("listings") && (
                          <TableCell>
                            {item.listings.length > 0 && (
                              <ul className="space-y-1 text-sm">
                                {item.listings.map((listing) => (
                                  <li key={listing.id} className="break-words">
                                    {listing.accountName}
                                    {listing.ebayItemId && <span className="ml-1 font-mono text-xs text-muted-foreground">{listing.ebayItemId}</span>}
                                    {!listing.isActive && <span className="ml-1 text-xs text-muted-foreground">Inactive</span>}
                                  </li>
                                ))}
                              </ul>
                            )}
                            {canManage && canViewAccounts && item.productId ? (
                              <Button type="button" size="sm" variant="ghost" className="h-auto px-0 py-1 text-primary" onClick={() => void openListingsDialog(item)}>
                                {item.listings.length ? "Manage listings" : "Add listing"}
                              </Button>
                            ) : item.listings.length === 0 ? (
                              <span className="text-sm text-muted-foreground">—</span>
                            ) : null}
                          </TableCell>
                        )}
                        {isVisible("status") && (
                          <TableCell>
                            <Badge variant={status.variant} className="gap-1.5 whitespace-nowrap">
                              <status.Icon aria-hidden="true" className="size-3.5" />
                              {status.label}
                            </Badge>
                          </TableCell>
                        )}
                        {canManage && (
                          <TableCell className="text-right">
                            {item.productId ? (
                              <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                  <Button size="sm" variant="outline" className="gap-1.5">
                                    <MoreHorizontal aria-hidden="true" className="size-4" />
                                    Manage
                                  </Button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end" className="w-56">
                                  <DropdownMenuLabel className="truncate text-xs font-medium text-muted-foreground">
                                    {item.name}
                                  </DropdownMenuLabel>
                                  <DropdownMenuSeparator />
                                  <DropdownMenuItem onSelect={() => openCreateDialog(item)}>
                                    <Pencil aria-hidden="true" className="size-4 text-muted-foreground" />
                                    Edit details
                                  </DropdownMenuItem>
                                  <DropdownMenuItem onSelect={() => void openReceiptDialog(item)}>
                                    <Plus aria-hidden="true" className="size-4 text-muted-foreground" />
                                    Receive stock
                                  </DropdownMenuItem>
                                  <DropdownMenuItem onSelect={() => void openAdjustDialog(item)}>
                                    <PackageMinus aria-hidden="true" className="size-4 text-muted-foreground" />
                                    Stock out
                                  </DropdownMenuItem>
                                  {canCreateShipment && item.available > 0 && (
                                    <DropdownMenuItem onSelect={() => openBulkShipmentDialog([item])}>
                                      <Send aria-hidden="true" className="size-4 text-muted-foreground" />
                                      Create shipment
                                    </DropdownMenuItem>
                                  )}
                                  <DropdownMenuSeparator />
                                  <DropdownMenuItem onSelect={() => openPhotoDialog(item)}>
                                    {item.imageUrl
                                      ? <Upload aria-hidden="true" className="size-4 text-muted-foreground" />
                                      : <ImagePlus aria-hidden="true" className="size-4 text-muted-foreground" />}
                                    {item.imageUrl ? "Change photo" : "Add photo"}
                                  </DropdownMenuItem>
                                  {isAdmin && (
                                    <>
                                      <DropdownMenuSeparator />
                                      <DropdownMenuItem
                                        className="text-destructive focus:bg-destructive/10 focus:text-destructive gap-2"
                                        onSelect={() => {
                                          setDeleteItemError(null);
                                          setDeleteItem(item);
                                        }}
                                      >
                                        <Trash2 aria-hidden="true" className="size-4" />
                                        Delete item
                                      </DropdownMenuItem>
                                    </>
                                  )}
                                </DropdownMenuContent>
                              </DropdownMenu>
                            ) : (
                              <Button size="sm" variant="outline" onClick={() => openCreateDialog(item)}>
                                <Pencil aria-hidden="true" className="mr-1.5 size-3.5" />
                                Add details
                              </Button>
                            )}
                          </TableCell>
                        )}
                        {!canManage && canCreateShipment && (
                          <TableCell className="text-right">
                            {item.available > 0 ? (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => openBulkShipmentDialog([item])}
                                className="gap-1.5"
                              >
                                <Send aria-hidden="true" className="size-3.5" />
                                Ship
                              </Button>
                            ) : (
                              <span className="text-xs text-muted-foreground">—</span>
                            )}
                          </TableCell>
                        )}
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
              <TablePagination
                page={page}
                totalPages={totalPages}
                total={paginatedTotal}
                pageSize={pageSize}
                noun="items"
                onPageChange={setPage}
                loading={loading || Boolean(loadError)}
              />
            </Card>
          </section>
        )}

      </div>

      <Dialog open={dialogOpen} onOpenChange={(open) => { if (!saving) setDialogOpen(open); }}>
        <DialogContent aria-describedby={undefined} className="max-h-[90vh] overflow-y-auto">
          <form onSubmit={handleSave}>
            <DialogHeader>
              <DialogTitle>{editing?.productId ? "Edit inventory item" : editing ? "Add item details" : "Add inventory item"}</DialogTitle>
            </DialogHeader>
            <div className="space-y-4 py-4">
              <label className="block space-y-1.5 text-sm font-medium">
                Item ID
                <Input value={form.sku} onChange={(event) => setForm((current) => ({ ...current, sku: event.target.value }))} required disabled={Boolean(editing)} maxLength={120} autoComplete="off" />
                {editing && <span className="block text-xs font-normal text-muted-foreground">Item ID is tied to stock and can&apos;t be changed here.</span>}
              </label>
              <label className="block space-y-1.5 text-sm font-medium">
                Item name
                <Input value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} required maxLength={200} autoComplete="off" />
              </label>
              {!editing?.productId && (
                <label className="block space-y-1.5 text-sm font-medium">
                  Initial stock quantity
                  <Input
                    type="number"
                    min="0"
                    max="100000"
                    step="1"
                    value={initialQuantity}
                    onChange={(event) => setInitialQuantity(event.target.value)}
                    required
                  />
                </label>
              )}
              <label className="block space-y-1.5 text-sm font-medium">
                Description <span className="font-normal text-muted-foreground">(optional)</span>
                <Textarea value={form.description} onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))} rows={3} maxLength={2000} />
              </label>
              {canViewAccounts && (
                <div className="space-y-1.5">
                  <label htmlFor="inventory-listing-account" className="block text-sm font-medium">
                    Listed on <span className="font-normal text-muted-foreground">(optional)</span>
                  </label>
                  <SearchableSelect
                    id="inventory-listing-account"
                    aria-label="Listed on eBay account"
                    value={initialListing.ebayAccountId}
                    onChange={(ebayAccountId) => setInitialListing({ ebayAccountId, ebayItemId: "" })}
                    disabled={createAccountsStatus !== "ready" || createAccounts.length === 0}
                    placeholder={createAccountsStatus === "loading" ? "Loading accounts…" : "Select an eBay account"}
                    options={[
                      { value: "", label: "Not listed" },
                      ...createAccounts.map((account) => ({
                        value: account.id,
                        label: account.accountName,
                        subLabel: account.accountCode,
                      })),
                    ]}
                  />
                  {createAccountsStatus === "error" && <p role="alert" className="text-sm text-destructive">Couldn&apos;t load eBay accounts.</p>}
                  {createAccountsStatus === "ready" && createAccounts.length === 0 && <p className="text-sm text-muted-foreground">No active eBay accounts.</p>}
                  {initialListing.ebayAccountId && (
                    <label className="block space-y-1.5 text-sm font-medium">
                      eBay item number <span className="font-normal text-muted-foreground">(optional)</span>
                      <Input maxLength={100} value={initialListing.ebayItemId} onChange={(event) =>
                        setInitialListing((current) => ({ ...current, ebayItemId: event.target.value }))
                      } />
                    </label>
                  )}
                </div>
              )}
              {canManagePrices && <div className="grid gap-3 sm:grid-cols-2">
                <label className="block space-y-1.5 text-sm font-medium">
                  eBay unit price (USD)
                  <Input type="number" inputMode="decimal" min="0" step="0.01" value={priceForm.ebayPrice} onChange={(event) => setPriceForm((current) => ({ ...current, ebayPrice: event.target.value }))} placeholder="0.00" />
                </label>
                <label className="block space-y-1.5 text-sm font-medium">
                  Unit cost (USD)
                  <Input type="number" inputMode="decimal" min="0" step="0.01" value={priceForm.unitCost} onChange={(event) => setPriceForm((current) => ({ ...current, unitCost: event.target.value }))} placeholder="0.00" />
                </label>
              </div>}
              <div className="space-y-1.5">
                <span className="block text-sm font-medium">
                  Item photo{" "}
                  {editing?.productId ? (
                    <span className="font-normal text-muted-foreground">(optional)</span>
                  ) : (
                    "*"
                  )}
                </span>
                <InventoryPhotoDropzone
                  file={photoFile}
                  currentImageUrl={editing?.imageUrl}
                  inputAriaLabel="Choose item photo"
                  removeAriaLabel="Remove selected photo"
                  placeholderText={editing?.imageUrl ? "Choose a replacement photo" : "Choose an item photo"}
                  previewAlt={photoFile ? "Preview of the selected item photo" : `Current photo of ${editing?.name || "item"}`}
                  disabled={saving}
                  onSelect={handlePhotoSelection}
                  onRemove={() => setPhotoFile(null)}
                />
              </div>
              {formError && <p role="alert" className="text-sm text-destructive">{formError}</p>}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDialogOpen(false)} disabled={saving}>Cancel</Button>
              <Button type="submit" isPending={saving}>{editing?.productId ? "Save changes" : editing ? "Save item details" : "Add item"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <Dialog open={Boolean(receiptItem)} onOpenChange={(open) => { if (!open && !receiptSaving) setReceiptItem(null); }}>
        <DialogContent>
          <form onSubmit={handleReceiveStock}>
            <DialogHeader>
              <DialogTitle>Receive stock</DialogTitle>
              <DialogDescription>{receiptItem ? `${receiptItem.sku} · ${receiptItem.name}` : ""}</DialogDescription>
            </DialogHeader>
            <div className="space-y-4 py-4">
              <label className="block space-y-1.5 text-sm font-medium">
                Quantity
                <Input type="number" min="1" max="100000" step="1" value={receiptForm.quantity} onChange={(event) => setReceiptForm((current) => ({ ...current, quantity: event.target.value }))} required />
              </label>
              <label className="block space-y-1.5 text-sm font-medium">
                Reason
                <Input value={receiptForm.reason} onChange={(event) => setReceiptForm((current) => ({ ...current, reason: event.target.value }))} minLength={5} maxLength={500} required />
              </label>
              <label className="block space-y-1.5 text-sm font-medium">
                Notes <span className="font-normal text-muted-foreground">(optional)</span>
                <Textarea value={receiptForm.notes} onChange={(event) => setReceiptForm((current) => ({ ...current, notes: event.target.value }))} rows={2} maxLength={1000} />
              </label>
              {receiptError && <p role="alert" className="text-sm text-destructive">{receiptError}</p>}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setReceiptItem(null)} disabled={receiptSaving}>Cancel</Button>
              <Button type="submit" isPending={receiptSaving}>Receive stock</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <Dialog open={Boolean(adjustItem)} onOpenChange={(open) => { if (!open && !adjustSaving) setAdjustItem(null); }}>
        <DialogContent>
          <form onSubmit={handleAdjustStock}>
            <DialogHeader>
              <DialogTitle>Stock out</DialogTitle>
              <DialogDescription>{adjustItem ? `${adjustItem.sku} · ${adjustItem.name}` : ""}</DialogDescription>
            </DialogHeader>
            <div className="space-y-4 py-4">
              <label className="block space-y-1.5 text-sm font-medium">
                Quantity
                <Input
                  type="number"
                  min="1"
                  max={Math.max(1, adjustItem?.available ?? 1)}
                  step="1"
                  value={adjustForm.quantity}
                  onChange={(event) => setAdjustForm((current) => ({ ...current, quantity: event.target.value }))}
                  required
                />
              </label>
              <label className="block space-y-1.5 text-sm font-medium">
                Reason
                <Input
                  value={adjustForm.reason}
                  onChange={(event) => setAdjustForm((current) => ({ ...current, reason: event.target.value }))}
                  minLength={5}
                  maxLength={500}
                  required
                />
              </label>
              <label className="block space-y-1.5 text-sm font-medium">
                Notes <span className="font-normal text-muted-foreground">(optional)</span>
                <Textarea
                  value={adjustForm.notes}
                  onChange={(event) => setAdjustForm((current) => ({ ...current, notes: event.target.value }))}
                  rows={2}
                  maxLength={1000}
                />
              </label>
              <p className="text-xs text-muted-foreground">
                {adjustItem?.available ?? 0} available now. Removed units leave sellable stock and stay in the audit trail.
              </p>
              {adjustError && <p role="alert" className="text-sm text-destructive">{adjustError}</p>}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAdjustItem(null)} disabled={adjustSaving}>Cancel</Button>
              <Button type="submit" variant="destructive" isPending={adjustSaving}>
                Remove stock
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <Dialog open={Boolean(listingItem)} onOpenChange={(open) => {
        if (!open && !listingOperationRef.current) {
          listingRequestId.current += 1;
          setListingItem(null);
        }
      }}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>eBay listings</DialogTitle>
            <DialogDescription>{listingItem ? `${listingItem.sku} · ${listingItem.name}` : ""}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            {listingsLoading ? (
              <p className="text-sm text-muted-foreground">Loading listings...</p>
            ) : listings.length === 0 ? (
              !listingError && <p className="text-sm text-muted-foreground">No listings on this item yet.</p>
            ) : (
              <ul className="space-y-2">
                {listings.map((listing) => (
                  <li key={listing.id} className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2 text-sm">
                    <div className="min-w-0">
                      <p className="truncate font-medium">{listing.accountName} <span className="font-normal text-muted-foreground">({listing.accountCode})</span></p>
                      <p className="truncate text-xs text-muted-foreground">
                        {listing.ebayItemId || "No item ID"} · {listing.listedPriceCents == null ? "No price" : formatCurrency(listing.listedPriceCents / 100)}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <Badge variant={listing.isActive ? "default" : "secondary"}>{listing.isActive ? "Active" : "Inactive"}</Badge>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => handleToggleListing(listing)}
                        isPending={listingAction?.id === listing.id && listingAction.kind === "toggle"}
                        disabled={listingSaving || (listingAction !== null && !(listingAction.id === listing.id && listingAction.kind === "toggle"))}
                      >
                        {listing.isActive ? "Deactivate" : "Activate"}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => handleDeleteListing(listing)}
                        isPending={listingAction?.id === listing.id && listingAction.kind === "delete"}
                        disabled={listingSaving || (listingAction !== null && !(listingAction.id === listing.id && listingAction.kind === "delete"))}
                        aria-label={`Remove listing for ${listing.accountName}`}
                      >
                        Remove
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {listingError && <p role="alert" className="text-sm text-destructive">{listingError}</p>}
            {!listingsLoading && <form onSubmit={handleSaveListing} className="space-y-3 border-t border-border pt-4">
              <p className="text-sm font-medium">Add or update a listing</p>
              {listingAccounts.length === 0 ? (
                !listingError && <p role="status" className="text-sm text-muted-foreground">No active eBay account available.</p>
              ) : (
                <>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <label className="block text-sm font-medium">eBay account</label>
                      <SearchableSelect
                        value={listingForm.ebayAccountId}
                        onChange={(val) => setListingForm((current) => ({ ...current, ebayAccountId: val }))}
                        required
                        placeholder="Select eBay account"
                        searchPlaceholder="Search accounts..."
                        options={listingAccounts.map((account) => ({
                          value: account.id,
                          label: account.accountName,
                          subLabel: account.accountCode,
                        }))}
                      />
                    </div>
                    <label className="block space-y-1.5 text-sm font-medium">
                      eBay item ID <span className="font-normal text-muted-foreground">(optional)</span>
                      <Input value={listingForm.ebayItemId} onChange={(event) => setListingForm((current) => ({ ...current, ebayItemId: event.target.value }))} maxLength={100} />
                    </label>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block space-y-1.5 text-sm font-medium">
                      Listed price (USD) <span className="font-normal text-muted-foreground">(optional)</span>
                      <Input type="number" min="0" step="0.01" value={listingForm.listedPriceUsd} onChange={(event) => setListingForm((current) => ({ ...current, listedPriceUsd: event.target.value }))} disabled={!canManagePrices} placeholder={canManagePrices ? "" : "No price permission"} />
                    </label>
                    <label className="flex items-center gap-2 pt-6 text-sm font-medium">
                      <Checkbox checked={listingForm.isActive} onChange={(event) => setListingForm((current) => ({ ...current, isActive: event.target.checked }))} />
                      Active listing
                    </label>
                  </div>
                  <div className="flex justify-end">
                    <Button type="submit" isPending={listingSaving} disabled={!listingForm.ebayAccountId || listingAction !== null}>Save listing</Button>
                  </div>
                </>
              )}
            </form>}
          </div>
        </DialogContent>
      </Dialog>

      {/* Delete Item Confirmation Dialog */}
      <Dialog open={!!deleteItem} onOpenChange={(open) => { if (!open) setDeleteItem(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete inventory item</DialogTitle>
            <DialogDescription>
              Are you sure you want to permanently delete &quot;{deleteItem?.name}&quot; ({deleteItem?.sku})? All product details, listings, and stock records will be removed. This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          {deleteItemError && (
            <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
              {deleteItemError}
            </p>
          )}
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => setDeleteItem(null)} disabled={deletingItem}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={handleDeleteItem}
              isPending={deletingItem}
              loadingText="Deleting…"
            >
              Delete item
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Bulk Order Shipment Dialog */}
      <Dialog open={bulkShipmentOpen} onOpenChange={(open) => { if (!bulkSubmitting) setBulkShipmentOpen(open); }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Create bulk shipment</DialogTitle>
            <DialogDescription>
              Select items and quantities for one customer order.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleBulkShipmentSubmit} className="space-y-4">
            {bulkError && (
              <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
                {bulkError}
              </p>
            )}

            <div className="space-y-2">
              <span className="block text-sm font-medium">Items ({bulkLines.length})</span>
              {bulkLines.length === 0 ? (
                <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">
                  Add available inventory items below.
                </p>
              ) : (
                <div className="divide-y rounded-lg border">
                  {bulkLines.map((line) => (
                    <div key={line.sku} className="flex flex-wrap items-center justify-between gap-3 p-3">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-foreground">{line.name}</p>
                        <p className="text-xs font-mono text-muted-foreground">
                          {line.sku} · {line.available} available
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <label htmlFor={`bulk-qty-${line.sku}`} className="text-xs text-muted-foreground">
                          Qty
                        </label>
                        <Input
                          id={`bulk-qty-${line.sku}`}
                          type="number"
                          min={1}
                          max={line.available}
                          value={line.quantity}
                          onChange={(event) => {
                            const nextQty = Math.max(1, Number(event.target.value) || 1);
                            setBulkLines((current) =>
                              current.map((entry) =>
                                entry.sku === line.sku ? { ...entry, quantity: nextQty } : entry
                              )
                            );
                          }}
                          className="h-8 w-20 text-right tabular-nums"
                          required
                        />
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            setBulkLines((current) => current.filter((entry) => entry.sku !== line.sku))
                          }
                          aria-label={`Remove ${line.sku}`}
                        >
                          <X className="size-4" aria-hidden="true" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex gap-2 pt-1">
                <div className="flex-1">
                  <SearchableSelect
                    aria-label="Add inventory item to bulk shipment"
                    value={bulkAddSku}
                    onChange={(sku) => {
                      const found = items.find((item) => item.sku === sku && item.available > 0);
                      if (!found) return;
                      setBulkLines((current) =>
                        current.some((entry) => entry.sku === found.sku)
                          ? current
                          : [...current, { sku: found.sku, name: found.name, available: found.available, quantity: 1 }]
                      );
                      setBulkAddSku("");
                    }}
                    placeholder="Add another item…"
                    searchPlaceholder="Search item name or SKU..."
                    options={items
                      .filter((item) => item.available > 0 && !bulkLines.some((line) => line.sku === item.sku))
                      .map((item) => ({
                        value: item.sku,
                        label: `${item.name} (${item.available} available)`,
                        subLabel: item.sku,
                      }))}
                  />
                </div>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <label htmlFor="bulk-ebay-account" className="text-sm font-medium">eBay account</label>
                <SearchableSelect
                  id="bulk-ebay-account"
                  aria-label="eBay account"
                  value={bulkEbayAccountId}
                  onChange={(value) => setBulkEbayAccountId(value)}
                  placeholder="Select eBay account"
                  searchPlaceholder="Search accounts..."
                  options={createAccounts.map((account) => ({
                    value: account.id,
                    label: account.accountName,
                    subLabel: account.accountCode,
                  }))}
                />
              </div>
              <div className="grid gap-1.5">
                <label htmlFor="bulk-order-id" className="text-sm font-medium">eBay order #</label>
                <Input
                  id="bulk-order-id"
                  value={bulkOrderId}
                  onChange={(event) => setBulkOrderId(event.target.value)}
                  placeholder="Optional order number"
                />
              </div>
              <div className="grid gap-1.5 sm:col-span-2">
                <label htmlFor="bulk-customer-name" className="text-sm font-medium">Customer name *</label>
                <Input
                  id="bulk-customer-name"
                  value={bulkCustomerName}
                  onChange={(event) => setBulkCustomerName(event.target.value)}
                  required
                />
              </div>
              <div className="grid gap-1.5">
                <label htmlFor="bulk-carrier" className="text-sm font-medium">
                  {bulkTrackingNumber.trim() ? (
                    "Delivery company *"
                  ) : (
                    <>
                      Delivery company <span className="font-normal text-muted-foreground">(optional)</span>
                    </>
                  )}
                </label>
                <SearchableSelect
                  id="bulk-carrier"
                  aria-label="Delivery company"
                  value={bulkCarrier}
                  onChange={(value) => setBulkCarrier(value)}
                  required={Boolean(bulkTrackingNumber.trim())}
                  placeholder="Select delivery company"
                  options={[
                    { value: "USPS", label: "USPS" },
                    { value: "UPS", label: "UPS" },
                    { value: "FEDEX", label: "FedEx" },
                    { value: "DHL", label: "DHL" },
                    { value: "OTHER", label: "Other" },
                  ]}
                />
              </div>
              <div className="grid gap-1.5">
                <label htmlFor="bulk-tracking-number" className="text-sm font-medium">
                  Tracking number <span className="font-normal text-muted-foreground">(optional)</span>
                </label>
                <Input
                  id="bulk-tracking-number"
                  value={bulkTrackingNumber}
                  onChange={(event) => setBulkTrackingNumber(event.target.value)}
                  placeholder="Optional tracking number"
                  className="font-mono"
                />
              </div>
              <div className="grid gap-1.5 sm:col-span-2">
                <label htmlFor="bulk-street" className="text-sm font-medium">
                  Shipping address <span className="font-normal text-muted-foreground">(optional)</span>
                </label>
                <Input
                  id="bulk-street"
                  placeholder="Street address"
                  value={bulkStreet1}
                  onChange={(event) => setBulkStreet1(event.target.value)}
                />
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <Input
                    placeholder="City"
                    value={bulkCity}
                    onChange={(event) => setBulkCity(event.target.value)}
                  />
                  <Input
                    placeholder="State"
                    value={bulkState}
                    onChange={(event) => setBulkState(event.target.value)}
                  />
                  <Input
                    placeholder="Postal code"
                    value={bulkPostalCode}
                    onChange={(event) => setBulkPostalCode(event.target.value)}
                  />
                  <Input
                    placeholder="Country"
                    value={bulkCountry}
                    onChange={(event) => setBulkCountry(event.target.value)}
                  />
                </div>
              </div>
              <div className="grid gap-1.5 sm:col-span-2">
                <label htmlFor="bulk-notes" className="text-sm font-medium">
                  Notes <span className="font-normal text-muted-foreground">(optional)</span>
                </label>
                <Textarea
                  id="bulk-notes"
                  rows={2}
                  value={bulkNotes}
                  onChange={(event) => setBulkNotes(event.target.value)}
                />
              </div>
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setBulkShipmentOpen(false)}
                disabled={bulkSubmitting}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={bulkSubmitting || bulkLines.length === 0}
                isPending={bulkSubmitting}
                loadingText="Creating shipment…"
              >
                <Send className="mr-1.5 size-4" aria-hidden="true" />
                Create shipment
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(photoItem)} onOpenChange={(open) => {
        if (!open && !updatingPhoto) {
          setPhotoItem(null);
          setUpdatePhotoFile(null);
          setUpdatePhotoError(null);
        }
      }}>
        <DialogContent className="sm:max-w-md">
          <form onSubmit={handlePhotoUpdateSubmit}>
            <DialogHeader>
              <DialogTitle>{photoItem?.imageUrl ? "Update item photo" : "Add item photo"}</DialogTitle>
              <DialogDescription>{photoItem ? `${photoItem.sku} · ${photoItem.name}` : ""}</DialogDescription>
            </DialogHeader>
            <div className="space-y-4 py-4">
              <InventoryPhotoDropzone
                file={updatePhotoFile}
                currentImageUrl={photoItem?.imageUrl}
                inputAriaLabel="Choose replacement item photo"
                removeAriaLabel="Remove selected replacement photo"
                placeholderText={photoItem?.imageUrl ? "Choose a replacement photo" : "Choose an item photo"}
                previewAlt={updatePhotoFile ? "Preview of the new item photo" : `Current photo of ${photoItem?.name || "item"}`}
                previewBoxClass="size-16"
                previewPx={64}
                disabled={updatingPhoto}
                onSelect={handleUpdatePhotoSelection}
                onRemove={() => setUpdatePhotoFile(null)}
              />
              {updatePhotoError && <p role="alert" className="text-sm text-destructive">{updatePhotoError}</p>}
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={updatingPhoto}
                onClick={() => {
                  setPhotoItem(null);
                  setUpdatePhotoFile(null);
                  setUpdatePhotoError(null);
                }}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={!updatePhotoFile || updatingPhoto}
                isPending={updatingPhoto}
                loadingText="Saving…"
              >
                Save photo
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <DocumentPreviewModal
        file={
          previewItem?.imageUrl
            ? {
                url: previewItem.imageUrl,
                fileName: previewItem.imageFileName || `${previewItem.name} (${previewItem.sku})`,
                mimeType: previewItem.imageMimeType ?? undefined,
                fileSizeBytes: previewItem.imageSizeBytes ?? undefined,
                category: "INVENTORY_ITEM",
              }
            : null
        }
        isOpen={Boolean(previewItem?.imageUrl)}
        onClose={() => setPreviewItem(null)}
        onUpdatePhoto={
          canManage && previewItem?.productId
            ? () => {
                const target = previewItem;
                setPreviewItem(null);
                openPhotoDialog(target);
              }
            : undefined
        }
        updatePhotoLabel={previewItem?.imageUrl ? "Change photo" : "Add photo"}
      />
    </AppShell>
  );
}
