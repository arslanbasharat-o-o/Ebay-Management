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
import { ContentSkeleton } from "@/components/ui/skeleton";
import { getResourceLoadError, type ResourceLoadState } from "@/lib/ui/resource-state";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { formatCurrency } from "@/lib/utils";
import {
  AlertTriangle,
  Boxes,
  CheckCircle2,
  ImagePlus,
  MapPin,
  Package,
  PackageX,
  Pencil,
  Plus,
  Search,
  Upload,
  X,
} from "lucide-react";

type StockLocation = {
  locationId: string;
  code: string;
  name: string;
  locationType: string;
  state: string;
  quantity: number;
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
  stateTotals: Record<string, number>;
  locations: StockLocation[];
};

type AvailableArea = { id: string; code: string; name: string; locationType: string };

type ViewFilter = "ALL" | "AVAILABLE" | "HELD" | "OUT";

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

const allowedPhotoTypes = new Set(["image/jpeg", "image/png", "image/webp"]);
const maxPhotoSize = 25 * 1024 * 1024;

export default function InventoryPage() {
  const canManage = useUserPermission(PERMISSIONS.INVENTORY_ADJUST);
  const canManagePrices = useUserPermission(PERMISSIONS.INVENTORY_PRICE_MANAGE);
  const canViewCosts = useUserPermission(PERMISSIONS.INVENTORY_COST_VIEW);
  const [items, setItems] = React.useState<InventoryItem[]>([]);
  const [loadState, setLoadState] = React.useState<ResourceLoadState>({ status: "loading" });
  const [search, setSearch] = React.useState("");
  const [viewFilter, setViewFilter] = React.useState<ViewFilter>("ALL");
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<InventoryItem | null>(null);
  const [form, setForm] = React.useState({ sku: "", name: "", description: "" });
  const [priceForm, setPriceForm] = React.useState({ ebayPrice: "", unitCost: "" });
  const [photoFile, setPhotoFile] = React.useState<File | null>(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [uploadingSku, setUploadingSku] = React.useState<string | null>(null);
  const [receiptItem, setReceiptItem] = React.useState<InventoryItem | null>(null);
  const [receiptAreas, setReceiptAreas] = React.useState<AvailableArea[]>([]);
  const [receiptForm, setReceiptForm] = React.useState({ quantity: "1", locationId: "", reason: "New warehouse stock intake", notes: "" });
  const [receiptSaving, setReceiptSaving] = React.useState(false);
  const [receiptError, setReceiptError] = React.useState<string | null>(null);
  const [pageMessage, setPageMessage] = React.useState<{ type: "success" | "error"; text: string } | null>(null);
  const fileInputRefs = React.useRef<Record<string, HTMLInputElement | null>>({});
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

  const filteredItems = items.filter((item) => {
    const query = search.trim().toLowerCase();
    const matchesSearch = !query ||
      item.name.toLowerCase().includes(query) ||
      item.sku.toLowerCase().includes(query) ||
      item.description?.toLowerCase().includes(query) ||
      item.locations.some((location) => location.name.toLowerCase().includes(query) || location.code.toLowerCase().includes(query));
    const matchesView =
      viewFilter === "ALL" ||
      (viewFilter === "AVAILABLE" && item.available > 0) ||
      (viewFilter === "HELD" && item.onHand > item.available) ||
      (viewFilter === "OUT" && item.onHand === 0);
    return matchesSearch && matchesView;
  });

  const openCreateDialog = (item?: InventoryItem) => {
    setEditing(item || null);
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

  const openReceiptDialog = async (item: InventoryItem) => {
    setReceiptItem(item);
    setReceiptError(null);
    setReceiptAreas([]);
    setReceiptForm({ quantity: "1", locationId: "", reason: "New warehouse stock intake", notes: "" });
    try {
      const response = await fetch("/api/locations?type=AVAILABLE_STOCK");
      const json = await response.json().catch(() => null);
      if (!response.ok) throw new Error(json?.error || "Couldn't load available stock areas.");
      const areas = Array.isArray(json?.locations) ? json.locations as AvailableArea[] : [];
      setReceiptAreas(areas);
      setReceiptForm((current) => ({ ...current, locationId: areas[0]?.id || "" }));
    } catch (error) {
      setReceiptError(error instanceof Error ? error.message : "Couldn't load available stock areas.");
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
          : { ...form, ...prices }),
      });
      const json = await response.json().catch(() => null);
      if (!response.ok) throw new Error(json?.error || "Couldn't save this item. Try again.");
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
        headers: { "Content-Type": mimeType },
        body: file,
      });
      if (!uploadResponse.ok) throw new Error("The photo couldn't be uploaded. Try again.");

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
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-6">
        <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <h1 className="type-page-title">Inventory</h1>
          </div>
          {canManage && (
            <Button onClick={() => openCreateDialog()} className="flex items-center gap-2">
              <Plus className="size-4" /> Add item
            </Button>
          )}
        </header>

        <section aria-label="Inventory summary" className="grid gap-3 sm:grid-cols-3">
          <Card><CardContent className="flex items-center gap-4 p-5">
            <span className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary"><Boxes className="size-5" /></span>
            <div><p className="text-sm text-muted-foreground">Tracked items</p><p className="text-2xl font-semibold tabular-nums">{items.length}</p></div>
          </CardContent></Card>
          <Card><CardContent className="flex items-center gap-4 p-5">
            <span className="flex size-10 items-center justify-center rounded-xl bg-muted text-foreground"><Package className="size-5" /></span>
            <div><p className="text-sm text-muted-foreground">On hand</p><p className="text-2xl font-semibold tabular-nums">{totalOnHand}</p></div>
          </CardContent></Card>
          <Card><CardContent className="flex items-center gap-4 p-5">
            <span className="flex size-10 items-center justify-center rounded-xl bg-success/10 text-success"><Package className="size-5" /></span>
            <div><p className="text-sm text-muted-foreground">Available stock</p><p className="text-2xl font-semibold tabular-nums">{totalAvailable}</p></div>
          </CardContent></Card>
        </section>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full sm:max-w-sm">
            <Search aria-hidden="true" className="absolute left-3 top-2.5 size-4 text-muted-foreground" />
          <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Item or SKU" aria-label="Search inventory" className="pl-9" />
          </div>
          <div className="flex flex-wrap gap-2" aria-label="Filter inventory">
            {([
              ["ALL", `All items (${items.length})`],
              ["AVAILABLE", `Available (${items.filter((item) => item.available > 0).length})`],
              ["HELD", `Held (${heldItems})`],
              ["OUT", `Out of stock (${items.filter((item) => item.onHand === 0).length})`],
            ] as [ViewFilter, string][]).map(([filter, label]) => (
              <Button key={filter} type="button" size="sm" variant={viewFilter === filter ? "secondary" : "ghost"} aria-pressed={viewFilter === filter} onClick={() => setViewFilter(filter)}>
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
          <ContentSkeleton rows={6} label="Loading inventory" />
        ) : loadError ? (
          <Card><CardContent className="flex flex-col items-center gap-3 p-10 text-center">
            <p role="alert" className="text-sm text-destructive">{loadError}</p>
            <Button variant="outline" onClick={loadInventory}>Try again</Button>
          </CardContent></Card>
        ) : filteredItems.length === 0 ? (
          <Card><CardContent className="flex flex-col items-center gap-3 p-12 text-center">
            <span className="flex size-12 items-center justify-center rounded-2xl bg-muted text-muted-foreground"><Boxes className="size-6" /></span>
            <div>
              <h2 className="font-semibold">{items.length ? "No items match this view" : "No inventory items yet"}</h2>
              <p className="mt-1 max-w-md text-sm text-muted-foreground">
                {items.length ? "Change your search or filters." : "Items appear here after you add or check them in."}
              </p>
            </div>
            {!items.length && canManage && <Button onClick={() => openCreateDialog()}><Plus className="mr-2 size-4" />Add your first item</Button>}
          </CardContent></Card>
        ) : (
          <section aria-label="Inventory items">
            <Card className="overflow-hidden">
              <Table caption="Inventory items" className="min-w-[88rem]">
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-[21rem]">Item</TableHead>
                    <TableHead className="w-[13rem]">SKU</TableHead>
                    <TableHead className="w-24 text-right">On hand</TableHead>
                    <TableHead className="w-24 text-right">Available</TableHead>
                    <TableHead className="w-24 text-right">Allocated</TableHead>
                    <TableHead className="w-[18rem]">Location</TableHead>
                    <TableHead className="w-36">Price</TableHead>
                    <TableHead className="w-36">Status</TableHead>
                    {canManage && <TableHead className="w-[17rem] text-right">Actions</TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredItems.map((item) => {
                    const status = item.available > 0
                      ? { label: "In stock", variant: "success" as const, Icon: CheckCircle2 }
                      : item.onHand > 0
                        ? { label: "Held", variant: "warning" as const, Icon: AlertTriangle }
                        : { label: "Out of stock", variant: "outline" as const, Icon: PackageX };
                    const primaryLocation = item.locations[0];

                    return (
                      <TableRow key={item.sku}>
                        <TableCell>
                          <div className="flex min-w-0 items-center gap-3">
                            <div className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-muted/50">
                              {item.imageUrl ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img src={item.imageUrl} alt="" width={48} height={48} loading="lazy" className="h-full w-full object-cover" />
                              ) : (
                                <Package aria-hidden="true" className="size-5 text-muted-foreground" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <p className="truncate font-medium text-foreground" title={item.name}>{item.name}</p>
                              {item.description && (
                                <p className="mt-0.5 truncate text-xs text-muted-foreground" title={item.description || undefined}>
                                  {item.description}
                                </p>
                              )}
                            </div>
                          </div>
                        </TableCell>
                        <TableCell className="font-mono text-xs text-muted-foreground">{item.sku}</TableCell>
                        <TableCell className="text-right font-medium tabular-nums">{item.onHand}</TableCell>
                        <TableCell className="text-right font-medium tabular-nums">{item.available}</TableCell>
                        <TableCell className="text-right font-medium tabular-nums">{item.allocated}</TableCell>
                        <TableCell>
                          {primaryLocation ? (
                            <div className="min-w-0" title={item.locations.map((location) => `${location.name} · ${stateLabels[location.state] || location.state} · ${location.quantity}`).join("; ")}>
                              <p className="flex items-center gap-1.5 truncate text-sm">
                                <MapPin aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
                                <span className="truncate">{primaryLocation.name}</span>
                              </p>
                              <p className="mt-0.5 pl-5 text-xs text-muted-foreground">
                                {stateLabels[primaryLocation.state] || primaryLocation.state} · {primaryLocation.quantity} units · {primaryLocation.locationType.replaceAll("_", " ").toLowerCase()}
                                {item.locations.length > 1 ? ` · +${item.locations.length - 1} more` : ""}
                              </p>
                            </div>
                          ) : (
                            <span className="text-sm text-muted-foreground">No visible stock locations</span>
                          )}
                        </TableCell>
                        <TableCell className="text-sm tabular-nums">
                          <p>{item.ebayPriceCents == null ? "—" : formatCurrency(item.ebayPriceCents / 100)}</p>
                          {canViewCosts && <p className="mt-0.5 text-xs text-muted-foreground">Cost {item.unitCostCents == null ? "—" : formatCurrency(item.unitCostCents / 100)}</p>}
                        </TableCell>
                        <TableCell>
                          <Badge variant={status.variant} className="gap-1.5 whitespace-nowrap">
                            <status.Icon aria-hidden="true" className="size-3.5" />
                            {status.label}
                          </Badge>
                        </TableCell>
                        {canManage && (
                          <TableCell>
                            <div className="flex flex-wrap justify-end gap-2">
                              <Button size="sm" variant="outline" onClick={() => openCreateDialog(item)}>
                                <Pencil aria-hidden="true" className="mr-1.5 size-3.5" />
                                {item.productId ? "Edit details" : "Add details"}
                              </Button>
                              {item.productId && <Button size="sm" variant="outline" onClick={() => void openReceiptDialog(item)}><Plus aria-hidden="true" className="mr-1.5 size-3.5" />Receive stock</Button>}
                              {item.productId && (
                                <label className="inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-input px-3 text-sm font-medium transition-colors hover:bg-accent focus-within:outline-none focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-70">
                                  {uploadingSku === item.sku
                                    ? <span aria-hidden="true" className="size-3.5 animate-spin rounded-full border-2 border-current border-r-transparent" />
                                    : item.imageUrl ? <Upload aria-hidden="true" className="size-3.5" /> : <ImagePlus aria-hidden="true" className="size-3.5" />}
                                  {uploadingSku === item.sku ? "Uploading…" : item.imageUrl ? "Change photo" : "Add photo"}
                                  <input
                                    ref={(element) => { fileInputRefs.current[item.sku] = element; }}
                                    type="file"
                                    accept="image/jpeg,image/png,image/webp"
                                    aria-label={`${item.imageUrl ? "Change" : "Add"} photo for ${item.name}`}
                                    className="sr-only"
                                    disabled={uploadingSku === item.sku}
                                    onChange={(event) => {
                                      void handleImage(item, event.target.files?.[0]);
                                      event.target.value = "";
                                    }}
                                  />
                                </label>
                              )}
                            </div>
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
        <DialogContent>
          <form onSubmit={handleSave}>
            <DialogHeader>
              <DialogTitle>{editing?.productId ? "Edit inventory item" : editing ? "Add item details" : "Add inventory item"}</DialogTitle>
              <DialogDescription>
                {editing?.productId
                  ? "Update item details, prices, or photo."
                  : "Add an item to the catalog before receiving stock."}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4 py-4">
              <label className="block space-y-1.5 text-sm font-medium">
                SKU
                <Input value={form.sku} onChange={(event) => setForm((current) => ({ ...current, sku: event.target.value }))} required disabled={Boolean(editing)} maxLength={120} autoComplete="off" />
                {editing && <span className="block text-xs font-normal text-muted-foreground">SKU is tied to stock and can&apos;t be changed here.</span>}
              </label>
              <label className="block space-y-1.5 text-sm font-medium">
                Item name
                <Input value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} required maxLength={200} autoComplete="off" />
              </label>
              <label className="block space-y-1.5 text-sm font-medium">
                Description <span className="font-normal text-muted-foreground">(optional)</span>
                <textarea value={form.description} onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))} rows={3} maxLength={2000} className="flex w-full rounded-lg border border-input bg-background px-3 py-2 text-sm transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2" />
              </label>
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
              <Button type="submit" loading={saving}>{editing?.productId ? "Save changes" : editing ? "Save item details" : "Add item"}</Button>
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
                Available stock area
                <select className="flex h-10 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm" value={receiptForm.locationId} onChange={(event) => setReceiptForm((current) => ({ ...current, locationId: event.target.value }))} required disabled={receiptAreas.length === 0}>
                  <option value="" disabled>Select an area</option>
                  {receiptAreas.map((area) => <option key={area.id} value={area.id}>{area.code} — {area.name}</option>)}
                </select>
              </label>
              <label className="block space-y-1.5 text-sm font-medium">
                Reason
                <Input value={receiptForm.reason} onChange={(event) => setReceiptForm((current) => ({ ...current, reason: event.target.value }))} minLength={5} maxLength={500} required />
              </label>
              <label className="block space-y-1.5 text-sm font-medium">
                Notes <span className="font-normal text-muted-foreground">(optional)</span>
                <textarea value={receiptForm.notes} onChange={(event) => setReceiptForm((current) => ({ ...current, notes: event.target.value }))} rows={2} maxLength={1000} className="flex w-full rounded-lg border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2" />
              </label>
              {receiptError && <p role="alert" className="text-sm text-destructive">{receiptError}</p>}
              {receiptAreas.length === 0 && !receiptError && <p role="status" className="text-sm text-muted-foreground">No available stock area found.</p>}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setReceiptItem(null)} disabled={receiptSaving}>Cancel</Button>
              <Button type="submit" loading={receiptSaving} disabled={!receiptAreas.length}>Receive stock</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
