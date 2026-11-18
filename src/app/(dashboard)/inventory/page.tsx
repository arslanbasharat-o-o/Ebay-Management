"use client";

import * as React from "react";
import { AppShell } from "@/components/layout/AppShell";
import { useUserPermission } from "@/components/layout/RoleContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
import { getInventoryStockStatus, type InventoryStockStatus } from "@/lib/inventory/status";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { formatCurrency } from "@/lib/utils";
import {
  AlertTriangle,
  ArrowRightLeft,
  Boxes,
  CheckCircle2,
  ImagePlus,
  LoaderCircle,
  MapPin,
  MoreHorizontal,
  Package,
  PackageMinus,
  PackageX,
  Pencil,
  Plus,
  Search,
  Upload,
  X,
  Eye,
} from "lucide-react";
import { DocumentPreviewModal, type DocumentPreviewFile } from "@/components/ui/document-preview-modal";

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
};

type InventoryItem = {
  sku: string;
  productId: string | null;
  name: string;
  description: string | null;
  ebayPriceCents: number | null;
  unitCostCents: number | null;
  imageUrl: string | null;
  onHand: number;
  allocated: number;
  available: number;
  returnedQuantity: number;
  scrappedQuantity: number;
  stateTotals: Record<string, number>;
  locations: StockLocation[];
  listings: InventoryListing[];
};

type AccountOption = { id: string; accountName: string; accountCode: string; isActive: boolean };

type AvailableArea = { id: string; code: string; name: string; locationType: string };

type ViewFilter = "ALL" | "AVAILABLE" | "HELD" | "SUPPLIER_RETURN" | "DISPOSAL" | "OUT";

const stateLabels: Record<string, string> = {
  AVAILABLE: "Available stock",
  QUARANTINE: "Quarantine",
  RESERVED_FOR_LISTING: "Reserved for listing",
  RESERVED_FOR_SHIPMENT: "Reserved for shipment",
  REPAIR_HOLD: "Repair hold",
  VENDOR_RETURN_PENDING: "Supplier return",
  SCRAP_PENDING: "Pending disposal",
  SCRAPPED: "Disposed",
  SHIPPED: "Shipped",
};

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

const allowedPhotoTypes = new Set(["image/jpeg", "image/png", "image/webp"]);
const maxPhotoSize = 25 * 1024 * 1024;

async function fetchActiveAccounts(signal?: AbortSignal): Promise<AccountOption[]> {
  const response = await fetch("/api/accounts", { signal });
  if (!response.ok) throw new Error("Couldn't load eBay accounts.");
  const { accounts } = await response.json() as { accounts: AccountOption[] };
  return accounts.filter((account) => account.isActive);
}

export default function InventoryPage() {
  const canManage = useUserPermission(PERMISSIONS.INVENTORY_ADJUST);
  const canViewAccounts = useUserPermission(PERMISSIONS.EBAY_ACCOUNT_VIEW);
  const canManagePrices = useUserPermission(PERMISSIONS.INVENTORY_PRICE_MANAGE);
  const canViewCosts = useUserPermission(PERMISSIONS.INVENTORY_COST_VIEW);
  const [items, setItems] = React.useState<InventoryItem[]>([]);
  const [loadState, setLoadState] = React.useState<ResourceLoadState>({ status: "loading" });
  const [search, setSearch] = useStickyState("inventory.search", "");
  const [viewFilter, setViewFilter] = useStickyState<ViewFilter>("inventory.viewFilter", "ALL");
  const [accountFilter, setAccountFilter] = useStickyState<string>("inventory.accountFilter", "ALL");
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<InventoryItem | null>(null);
  const [form, setForm] = React.useState({ sku: "", name: "", description: "" });
  const [initialListing, setInitialListing] = React.useState({ ebayAccountId: "", ebayItemId: "" });
  const [createAccounts, setCreateAccounts] = React.useState<AccountOption[]>([]);
  const [createAccountsStatus, setCreateAccountsStatus] = React.useState<"loading" | "ready" | "error">("loading");
  const [priceForm, setPriceForm] = React.useState({ ebayPrice: "", unitCost: "" });
  const [photoFile, setPhotoFile] = React.useState<File | null>(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [uploadingSku, setUploadingSku] = React.useState<string | null>(null);
  const [receiptItem, setReceiptItem] = React.useState<InventoryItem | null>(null);
  const [receiptAreas, setReceiptAreas] = React.useState<AvailableArea[]>([]);
  const [receiptAreasLoading, setReceiptAreasLoading] = React.useState(false);
  const [receiptForm, setReceiptForm] = React.useState({ quantity: "1", locationId: "", reason: "New warehouse stock intake", notes: "" });
  const [receiptSaving, setReceiptSaving] = React.useState(false);
  const [receiptError, setReceiptError] = React.useState<string | null>(null);
  const [adjustItem, setAdjustItem] = React.useState<InventoryItem | null>(null);
  const [adjustMode, setAdjustMode] = React.useState<"REMOVE" | "MOVE">("REMOVE");
  const [adjustAreas, setAdjustAreas] = React.useState<AvailableArea[]>([]);
  const [adjustAreasLoading, setAdjustAreasLoading] = React.useState(false);
  const [adjustForm, setAdjustForm] = React.useState({ quantity: "1", sourceLocationId: "", destinationLocationId: "", reason: "", notes: "" });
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
  const fileInputRefs = React.useRef<Record<string, HTMLInputElement | null>>({});
  const [previewFile, setPreviewFile] = React.useState<DocumentPreviewFile | null>(null);
  const loadError = getResourceLoadError(loadState);
  const loading = loadState.status === "loading";

  const loadInventory = React.useCallback(async () => {
    try {
      setLoadState({ status: "loading" });
      const response = await fetch("/api/inventory");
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

  React.useEffect(() => {
    if (!photoFile) {
      setPhotoPreviewUrl(null);
      return;
    }
    const previewUrl = URL.createObjectURL(photoFile);
    setPhotoPreviewUrl(previewUrl);
    return () => URL.revokeObjectURL(previewUrl);
  }, [photoFile]);

  const totalOnHand = items.reduce((total, item) => total + item.onHand, 0);
  const totalAvailable = items.reduce((total, item) => total + item.available, 0);
  const heldItems = items.filter((item) => item.onHand > item.available).length;
  const supplierReturnCount = items.filter((item) => {
    const status = getInventoryStockStatus(item);
    return status === "RETURN_TO_SUPPLIER" || status === "RETURNED_TO_SUPPLIER";
  }).length;
  const disposalCount = items.filter((item) => {
    const status = getInventoryStockStatus(item);
    return status === "PENDING_DISPOSAL" || status === "SCRAPPED";
  }).length;

  const filteredItems = items.filter((item) => {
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
    const status = getInventoryStockStatus(item);
    const matchesView =
      viewFilter === "ALL" ||
      (viewFilter === "AVAILABLE" && item.available > 0) ||
      (viewFilter === "HELD" && item.onHand > item.available) ||
      (viewFilter === "SUPPLIER_RETURN" && (status === "RETURN_TO_SUPPLIER" || status === "RETURNED_TO_SUPPLIER")) ||
      (viewFilter === "DISPOSAL" && (status === "PENDING_DISPOSAL" || status === "SCRAPPED")) ||
      (viewFilter === "OUT" && item.onHand === 0);
    const matchesAccount =
      accountFilter === "ALL" ||
      item.listings.some((listing) => listing.ebayAccountId === accountFilter && listing.isActive);
    return matchesSearch && matchesView && matchesAccount;
  });

  const openCreateDialog = (item?: InventoryItem) => {
    setEditing(item || null);
    const existingListing = item?.listings.find((l) => l.isActive) || item?.listings[0];
    setInitialListing({
      ebayAccountId: existingListing?.ebayAccountId || "",
      ebayItemId: existingListing?.ebayItemId || "",
    });
    setForm({ sku: item?.sku || "", name: item?.name || "", description: item?.description || "" });
    setPriceForm({
      ebayPrice: item?.ebayPriceCents == null ? "" : (item.ebayPriceCents / 100).toFixed(2),
      unitCost: item?.unitCostCents == null ? "" : (item.unitCostCents / 100).toFixed(2),
    });
    setPhotoFile(null);
    setFormError(null);
    setPageMessage(null);
    setDialogOpen(true);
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

  const fetchAvailableAreas = async () => {
    const response = await fetch("/api/locations?type=AVAILABLE_STOCK");
    const json = await response.json().catch(() => null);
    if (!response.ok) throw new Error(json?.error || "Couldn't load available stock areas.");
    return Array.isArray(json?.locations) ? json.locations as AvailableArea[] : [];
  };

  const openReceiptDialog = async (item: InventoryItem) => {
    setReceiptItem(item);
    setReceiptError(null);
    setReceiptAreas([]);
    setReceiptForm({ quantity: "1", locationId: "", reason: "New warehouse stock intake", notes: "" });
    setReceiptAreasLoading(true);
    try {
      const areas = await fetchAvailableAreas();
      setReceiptAreas(areas);
      setReceiptForm((current) => ({ ...current, locationId: areas[0]?.id || "" }));
    } catch (error) {
      setReceiptError(error instanceof Error ? error.message : "Couldn't load available stock areas.");
    } finally {
      setReceiptAreasLoading(false);
    }
  };

  const openAdjustDialog = async (item: InventoryItem, mode: "REMOVE" | "MOVE") => {
    setAdjustItem(item);
    setAdjustMode(mode);
    setAdjustError(null);
    setAdjustAreas([]);
    setAdjustForm({
      quantity: "1",
      sourceLocationId: item.locations.find((location) => location.state === "AVAILABLE")?.locationId || "",
      destinationLocationId: "",
      reason: mode === "REMOVE" ? "Stock written off" : "Warehouse transfer",
      notes: "",
    });
    setAdjustAreasLoading(true);
    try {
      const areas = await fetchAvailableAreas();
      setAdjustAreas(areas);
      setAdjustForm((current) => {
        // Only available-stock areas are valid sources; fall back when the item's area is elsewhere.
        const sourceLocationId = areas.some((area) => area.id === current.sourceLocationId)
          ? current.sourceLocationId
          : areas[0]?.id || "";
        return {
          ...current,
          sourceLocationId,
          destinationLocationId: areas.find((area) => area.id !== sourceLocationId)?.id || "",
        };
      });
    } catch (error) {
      setAdjustError(error instanceof Error ? error.message : "Couldn't load available stock areas.");
    } finally {
      setAdjustAreasLoading(false);
    }
  };

  const handleAdjustStock = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!adjustItem) return;
    setAdjustSaving(true);
    setAdjustError(null);
    try {
      const response = await fetch("/api/inventory/adjustments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sku: adjustItem.sku,
          mode: adjustMode,
          quantity: Number(adjustForm.quantity),
          sourceLocationId: adjustForm.sourceLocationId,
          destinationLocationId: adjustMode === "MOVE" ? adjustForm.destinationLocationId : null,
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
        text: adjustMode === "REMOVE"
          ? `${adjustForm.quantity} × ${adjustItem.sku} removed from available stock.`
          : `${adjustForm.quantity} × ${adjustItem.sku} moved to ${adjustAreas.find((area) => area.id === adjustForm.destinationLocationId)?.name || "the new area"}.`,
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
      const response = await fetch("/api/inventory/receipts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sku: receiptItem.sku,
          quantity: Number(receiptForm.quantity),
          locationId: receiptForm.locationId,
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
    const response = await fetch(`/api/inventory/items/${productId}/listings`);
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
  };

  const handleSaveListing = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!listingItem?.productId || !listingForm.ebayAccountId || listingOperationRef.current) return;
    listingOperationRef.current = true;
    setListingSaving(true);
    setListingError(null);
    try {
      const response = await fetch(`/api/inventory/items/${listingItem.productId}/listings`, {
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
      const response = await fetch(`/api/inventory/items/${listingItem.productId}/listings/${listing.id}`, { method: "DELETE" });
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
      const response = await fetch(`/api/inventory/items/${listingItem.productId}/listings/${listing.id}`, {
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
    if (!allowedPhotoTypes.has(file.type)) {
      setFormError("Choose a JPG, PNG, or WebP image.");
      setPhotoFile(null);
      return;
    }
    if (file.size > maxPhotoSize) {
      setFormError("Choose an image smaller than 25 MB.");
      setPhotoFile(null);
      return;
    }
    setPhotoFile(file);
  };

  const handleSave = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true);
    setFormError(null);
    setPageMessage(null);
    try {
      const isExistingProduct = Boolean(editing?.productId);
      const moneyToCents = (value: string) => value.trim() === "" ? null : Math.round(Number(value) * 100);
      const prices = canManagePrices ? {
        ebayPriceCents: moneyToCents(priceForm.ebayPrice),
        unitCostCents: moneyToCents(priceForm.unitCost),
      } : {};
      const response = await fetch(isExistingProduct ? `/api/inventory/items/${editing!.productId}` : "/api/inventory", {
        method: isExistingProduct ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(isExistingProduct
          ? { name: form.name, description: form.description, ...prices }
          : { ...form, ...prices, ...(initialListing.ebayAccountId ? { listing: initialListing } : {}) }),
      });
      const json = await response.json().catch(() => null);
      if (!response.ok) throw new Error(json?.error || "Couldn't save this item. Try again.");

      if (isExistingProduct && canViewAccounts && initialListing.ebayAccountId && editing?.productId) {
        await fetch(`/api/inventory/items/${editing.productId}/listings`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ebayAccountId: initialListing.ebayAccountId,
            ebayItemId: initialListing.ebayItemId.trim() || undefined,
            isActive: true,
          }),
        });
      }
      const savedProductId = editing?.productId || json?.data?.id || null;
      const savedItem = {
        productId: savedProductId,
        sku: json?.data?.sku || form.sku.trim(),
        name: json?.data?.name || form.name.trim(),
      };
      const selectedPhoto = photoFile;
      setDialogOpen(false);
      setPhotoFile(null);
      setPageMessage({
        type: "success",
        text: isExistingProduct ? "Item details saved." : "Item added to the catalog.",
      });
      await loadInventory();
      if (selectedPhoto && savedItem.productId) {
        await handleImage(savedItem, selectedPhoto);
      }
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "Couldn't save this item. Try again.");
    } finally {
      setSaving(false);
    }
  };

  const handleImage = async (item: Pick<InventoryItem, "sku" | "name" | "productId">, file?: File) => {
    if (!file || !item.productId) return;
    setPageMessage(null);
    if (!allowedPhotoTypes.has(file.type)) {
      setPageMessage({ type: "error", text: "Choose a JPG, PNG, or WebP image." });
      return;
    }
    if (file.size > maxPhotoSize) {
      setPageMessage({ type: "error", text: "Choose an image smaller than 25 MB." });
      return;
    }
    setUploadingSku(item.sku);
    try {
      const mimeType = file.type;
      const presignResponse = await fetch("/api/storage/presign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fileName: file.name,
          mimeType,
          fileSizeBytes: file.size,
          category: "OTHER",
          entityType: "INVENTORY_ITEM",
          entityId: item.productId,
        }),
      });
      const presign = await presignResponse.json().catch(() => null);
      if (!presignResponse.ok) throw new Error(presign?.error || "Couldn't prepare the photo upload.");

      const uploadResponse = await fetch(presign.data.uploadUrl, {
        method: "PUT",
        headers: presign.data.uploadHeaders || { "Content-Type": mimeType },
        body: file,
      });
      if (!uploadResponse.ok) throw new Error(`The photo couldn't be uploaded (storage returned ${uploadResponse.status}). Try again.`);

      const saveResponse = await fetch(`/api/inventory/items/${item.productId}/image`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fileName: file.name, fileKey: presign.data.fileKey, mimeType, fileSizeBytes: file.size }),
      });
      const saved = await saveResponse.json().catch(() => null);
      if (!saveResponse.ok) throw new Error(saved?.error || "Couldn't save this photo.");
      setPageMessage({ type: "success", text: `Photo saved for ${item.name}.` });
      await loadInventory();
    } catch (error) {
      setPageMessage({ type: "error", text: error instanceof Error ? error.message : "Couldn't save this photo. Try again." });
    } finally {
      setUploadingSku(null);
      const input = fileInputRefs.current[item.sku];
      if (input) input.value = "";
    }
  };

  return (
    <AppShell>
      <div className="mx-auto flex w-full max-w-[1680px] flex-col gap-6">
        <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div className="space-y-1">
            <h1 className="type-page-title">Inventory</h1>
          </div>
          {canManage && (
            <Button onClick={() => openCreateDialog()} className="gap-2">
              <Plus aria-hidden="true" className="size-4" /> Add item
            </Button>
          )}
        </header>

        <section aria-label="Inventory summary" className="grid gap-3 sm:grid-cols-3">
          <Card><CardContent className="flex items-center gap-4 p-4 sm:p-5">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Boxes aria-hidden="true" className="size-5" /></span>
            <div className="min-w-0"><p className="type-caption text-muted-foreground">Tracked items</p><p className="type-metric-value">{items.length}</p></div>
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
          <div className="inline-flex flex-wrap items-center gap-1 rounded-lg border bg-card p-1" aria-label="Filter inventory">
            {([
              ["ALL", `All (${items.length})`],
              ["AVAILABLE", `Available (${items.filter((item) => item.available > 0).length})`],
              ["HELD", `Held (${heldItems})`],
              ["SUPPLIER_RETURN", `Supplier return (${supplierReturnCount})`],
              ["DISPOSAL", `Disposal (${disposalCount})`],
              ["OUT", `Out of stock (${items.filter((item) => item.onHand === 0).length})`],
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
              <Table caption="Inventory items loading" className="min-w-[62rem] table-fixed">
                <TableHeader>
                  <TableRow>
                    <TableHead>Item</TableHead>
                    <TableHead className="w-[8rem] text-right">Stock</TableHead>
                    <TableHead className="w-[11rem]">Location</TableHead>
                    <TableHead className="w-[7rem]">Price</TableHead>
                    <TableHead className="w-[13rem]">eBay listings</TableHead>
                    <TableHead className="w-[10.5rem]">Status</TableHead>
                    {canManage && <TableHead className="w-[9rem] text-right">Actions</TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  <TableSkeletonRows columns={canManage ? 7 : 6} rows={6} label="Loading inventory" />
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
              <Table caption="Inventory items" className="min-w-[62rem] table-fixed">
                <TableHeader>
                  <TableRow>
                    <TableHead>Item</TableHead>
                    <TableHead className="w-[8rem] text-right">Stock</TableHead>
                    <TableHead className="w-[11rem]">Location</TableHead>
                    <TableHead className="w-[7rem]">Price</TableHead>
                    <TableHead className="w-[13rem]">eBay listings</TableHead>
                    <TableHead className="w-[10.5rem]">Status</TableHead>
                    {canManage && <TableHead className="w-[9rem] text-right">Actions</TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredItems.map((item) => {
                    const status = stockStatusDisplay[getInventoryStockStatus(item)];
                    const primaryLocation = item.locations[0];
                    const uploading = uploadingSku === item.sku;

                    return (
                      <TableRow key={item.sku}>
                        <TableCell>
                          <div className="flex min-w-0 items-center gap-3">
                            <div className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-muted/50">
                              {item.imageUrl ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPreviewFile({
                                      url: item.imageUrl!,
                                      fileName: `${item.name} (${item.sku})`,
                                      category: "INVENTORY_ITEM",
                                    })
                                  }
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
                        <TableCell
                          className="text-right"
                          title={`${item.available} available · ${item.onHand} on hand · ${item.allocated} allocated`}
                        >
                          <p className="font-medium tabular-nums">{item.available} available</p>
                          <p className="mt-0.5 text-xs tabular-nums text-muted-foreground">of {item.onHand} on hand</p>
                        </TableCell>
                        <TableCell>
                          {primaryLocation ? (
                            <div className="min-w-0" title={item.locations.map((location) => `${location.name} · ${stateLabels[location.state] || location.state} · ${location.quantity}`).join("; ")}>
                              <p className="flex items-center gap-1.5 truncate text-sm">
                                <MapPin aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
                                <span className="truncate">{primaryLocation.name}</span>
                              </p>
                              <p className="mt-0.5 pl-5 text-xs text-muted-foreground">
                                {primaryLocation.quantity} {primaryLocation.quantity === 1 ? "unit" : "units"}
                                {primaryLocation.state !== "AVAILABLE" ? ` · ${stateLabels[primaryLocation.state] || primaryLocation.state}` : ""}
                                {item.locations.length > 1 ? ` · +${item.locations.length - 1} more` : ""}
                              </p>
                            </div>
                          ) : (
                            <span className="text-sm text-muted-foreground">No visible stock locations</span>
                          )}
                        </TableCell>
                        <TableCell className="text-sm tabular-nums">
                          <p className="font-medium">{item.ebayPriceCents == null ? "—" : formatCurrency(item.ebayPriceCents / 100)}</p>
                          {canViewCosts && <p className="mt-0.5 text-xs text-muted-foreground">Cost {item.unitCostCents == null ? "—" : formatCurrency(item.unitCostCents / 100)}</p>}
                        </TableCell>
                        <TableCell>
                          {item.listings.length > 0 && (
                            <ul className="space-y-1 text-sm">
                              {item.listings.map((listing) => (
                                <li key={listing.id} className="break-words">
                                  {listing.accountName}
                                  {listing.ebayItemId && <span className="ml-1 text-xs text-muted-foreground">{listing.ebayItemId}</span>}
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
                        <TableCell>
                          <Badge variant={status.variant} className="gap-1.5 whitespace-nowrap">
                            <status.Icon aria-hidden="true" className="size-3.5" />
                            {status.label}
                          </Badge>
                        </TableCell>
                        {canManage && (
                          <TableCell className="text-right">
                            {item.productId ? (
                              <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                  <Button size="sm" variant="outline" className="gap-1.5" disabled={uploading}>
                                    {uploading
                                      ? <LoaderCircle aria-hidden="true" className="size-3.5 animate-spin" />
                                      : <MoreHorizontal aria-hidden="true" className="size-4" />}
                                    {uploading ? "Uploading…" : "Manage"}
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
                                  <DropdownMenuItem onSelect={() => void openAdjustDialog(item, "REMOVE")}>
                                    <PackageMinus aria-hidden="true" className="size-4 text-muted-foreground" />
                                    Stock out
                                  </DropdownMenuItem>
                                  <DropdownMenuItem onSelect={() => void openAdjustDialog(item, "MOVE")}>
                                    <ArrowRightLeft aria-hidden="true" className="size-4 text-muted-foreground" />
                                    Move stock
                                  </DropdownMenuItem>
                                  <DropdownMenuSeparator />
                                  <DropdownMenuItem onSelect={() => fileInputRefs.current[item.sku]?.click()}>
                                    {item.imageUrl
                                      ? <Upload aria-hidden="true" className="size-4 text-muted-foreground" />
                                      : <ImagePlus aria-hidden="true" className="size-4 text-muted-foreground" />}
                                    {item.imageUrl ? "Change photo" : "Add photo"}
                                  </DropdownMenuItem>
                                </DropdownMenuContent>
                              </DropdownMenu>
                            ) : (
                              <Button size="sm" variant="outline" onClick={() => openCreateDialog(item)}>
                                <Pencil aria-hidden="true" className="mr-1.5 size-3.5" />
                                Add details
                              </Button>
                            )}
                            <input
                              ref={(element) => { fileInputRefs.current[item.sku] = element; }}
                              type="file"
                              accept="image/jpeg,image/png,image/webp"
                              aria-label={`${item.imageUrl ? "Change" : "Add"} photo for ${item.name}`}
                              className="sr-only"
                              disabled={uploading}
                              onChange={(event) => {
                                void handleImage(item, event.target.files?.[0]);
                                event.target.value = "";
                              }}
                            />
                          </TableCell>
                        )}
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </Card>
          </section>
        )}

      </div>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent aria-describedby={undefined}>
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
              <label className="block space-y-1.5 text-sm font-medium">
                Description <span className="font-normal text-muted-foreground">(optional)</span>
                <textarea value={form.description} onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))} rows={3} maxLength={2000} className="flex w-full rounded-lg border border-input bg-background px-3 py-2 text-sm transition-colors placeholder:text-muted-foreground focus:outline-none focus-visible:outline-none focus:border-input focus-visible:border-input" />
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
                  Item photo <span className="font-normal text-muted-foreground">(optional)</span>
                </span>
                <div className="flex items-center gap-3">
                  <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-lg border border-dashed border-input bg-muted/20 p-3 transition-colors hover:bg-accent/30 focus-within:outline-none focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2">
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      aria-label="Choose item photo"
                      className="sr-only"
                      onChange={(event) => {
                        handlePhotoSelection(event.target.files?.[0]);
                        event.target.value = "";
                      }}
                    />
                    <div className="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-background">
                      {photoPreviewUrl || editing?.imageUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={photoPreviewUrl || editing?.imageUrl || ""} alt="Preview of the selected item photo" width={56} height={56} className="h-full w-full object-cover" />
                      ) : (
                        <ImagePlus aria-hidden="true" className="size-5 text-muted-foreground" />
                      )}
                    </div>
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">
                        {photoFile?.name || (editing?.imageUrl ? "Choose a replacement photo" : "Choose an item photo")}
                      </span>
                      <span className="mt-0.5 block text-xs font-normal text-muted-foreground">JPG, PNG, or WebP · up to 25 MB</span>
                    </span>
                  </label>
                  {photoFile && (
                    <Button type="button" variant="ghost" size="icon" aria-label="Remove selected photo" onClick={() => setPhotoFile(null)}>
                      <X aria-hidden="true" className="size-4" />
                    </Button>
                  )}
                </div>
              </div>
              {formError && <p role="alert" className="text-sm text-destructive">{formError}</p>}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button>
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
              <div className="space-y-1.5">
                <label className="block text-sm font-medium">Available stock area</label>
                <SearchableSelect
                  value={receiptForm.locationId}
                  onChange={(val) => setReceiptForm((current) => ({ ...current, locationId: val }))}
                  required
                  disabled={receiptAreas.length === 0}
                  placeholder={receiptAreasLoading ? "Loading areas..." : "Select an area"}
                  searchPlaceholder="Search stock areas..."
                  options={receiptAreas.map((area) => ({
                    value: area.id,
                    label: area.name,
                  }))}
                />
              </div>
              <label className="block space-y-1.5 text-sm font-medium">
                Reason
                <Input value={receiptForm.reason} onChange={(event) => setReceiptForm((current) => ({ ...current, reason: event.target.value }))} minLength={5} maxLength={500} required />
              </label>
              <label className="block space-y-1.5 text-sm font-medium">
                Notes <span className="font-normal text-muted-foreground">(optional)</span>
                <textarea value={receiptForm.notes} onChange={(event) => setReceiptForm((current) => ({ ...current, notes: event.target.value }))} rows={2} maxLength={1000} className="flex w-full rounded-lg border border-input bg-background px-3 py-2 text-sm focus:outline-none focus-visible:outline-none focus:border-input focus-visible:border-input" />
              </label>
              {receiptError && <p role="alert" className="text-sm text-destructive">{receiptError}</p>}
              {receiptAreas.length === 0 && !receiptAreasLoading && !receiptError && <p role="status" className="text-sm text-muted-foreground">No available stock area found.</p>}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setReceiptItem(null)} disabled={receiptSaving}>Cancel</Button>
              <Button type="submit" isPending={receiptSaving} disabled={!receiptAreas.length}>Receive stock</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <Dialog open={Boolean(adjustItem)} onOpenChange={(open) => { if (!open && !adjustSaving) setAdjustItem(null); }}>
        <DialogContent>
          <form onSubmit={handleAdjustStock}>
            <DialogHeader>
              <DialogTitle>{adjustMode === "REMOVE" ? "Stock out" : "Move stock"}</DialogTitle>
              <DialogDescription>{adjustItem ? `${adjustItem.sku} · ${adjustItem.name}` : ""}</DialogDescription>
            </DialogHeader>
            <div className="space-y-4 py-4">
              <div className="grid gap-3 sm:grid-cols-2">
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
                <div className="space-y-1.5">
                  <label className="block text-sm font-medium">From available area</label>
                  <SearchableSelect
                    value={adjustForm.sourceLocationId}
                    onChange={(val) => {
                      setAdjustForm((current) => ({
                        ...current,
                        sourceLocationId: val,
                        destinationLocationId: current.destinationLocationId === val ? "" : current.destinationLocationId,
                      }));
                    }}
                    required
                    disabled={adjustAreasLoading || adjustAreas.length === 0}
                    placeholder={adjustAreasLoading ? "Loading areas..." : "Select an area"}
                    searchPlaceholder="Search stock areas..."
                    options={adjustAreas.map((area) => ({
                      value: area.id,
                      label: area.name,
                    }))}
                  />
                </div>
              </div>
              {adjustMode === "MOVE" && (
                <div className="space-y-1.5">
                  <label className="block text-sm font-medium">To available area</label>
                  <SearchableSelect
                    value={adjustForm.destinationLocationId}
                    onChange={(val) => setAdjustForm((current) => ({ ...current, destinationLocationId: val }))}
                    required
                    disabled={adjustAreasLoading || adjustAreas.length < 2}
                    placeholder={adjustAreasLoading ? "Loading areas..." : "Select an area"}
                    searchPlaceholder="Search stock areas..."
                    options={adjustAreas
                      .filter((area) => area.id !== adjustForm.sourceLocationId)
                      .map((area) => ({
                        value: area.id,
                        label: area.name,
                      }))}
                  />
                </div>
              )}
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
                <textarea
                  value={adjustForm.notes}
                  onChange={(event) => setAdjustForm((current) => ({ ...current, notes: event.target.value }))}
                  rows={2}
                  maxLength={1000}
                  className="flex w-full rounded-lg border border-input bg-background px-3 py-2 text-sm focus:outline-none focus-visible:outline-none focus:border-input focus-visible:border-input"
                />
              </label>
              <p className="text-xs text-muted-foreground">
                {adjustMode === "REMOVE"
                  ? `${adjustItem?.available ?? 0} available now. Removed units leave sellable stock and stay in the audit trail.`
                  : `${adjustItem?.available ?? 0} available now. The units stay in stock at the destination area.`}
              </p>
              {adjustAreas.length === 0 && !adjustAreasLoading && !adjustError && (
                <p role="status" className="text-sm text-muted-foreground">No available stock area found.</p>
              )}
              {adjustError && <p role="alert" className="text-sm text-destructive">{adjustError}</p>}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAdjustItem(null)} disabled={adjustSaving}>Cancel</Button>
              <Button type="submit" variant={adjustMode === "REMOVE" ? "destructive" : "default"} isPending={adjustSaving} disabled={!adjustAreas.length}>
                {adjustMode === "REMOVE" ? "Remove stock" : "Move stock"}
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
                      <input type="checkbox" className="size-4 rounded border-input" checked={listingForm.isActive} onChange={(event) => setListingForm((current) => ({ ...current, isActive: event.target.checked }))} />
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

      <DocumentPreviewModal
        file={previewFile}
        isOpen={!!previewFile}
        onClose={() => setPreviewFile(null)}
      />
    </AppShell>
  );
}
