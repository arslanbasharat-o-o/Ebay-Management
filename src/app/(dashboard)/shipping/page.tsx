"use client";

import * as React from "react";
import Link from "next/link";
import { AppShell } from "@/components/layout/AppShell";
import { getResourceLoadError, type ResourceLoadState } from "@/lib/ui/resource-state";
import { TableSkeletonRows } from "@/components/ui/skeleton";
import { formatDisplayValue } from "@/lib/ui/display-labels";
import { useUserPermission, useUserRole } from "@/components/layout/RoleContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from "@/components/ui/table";
import {
  Package,
  Search,
  Plus,
  ArrowRight,
  Truck,
  CheckCircle2,
  Clock,
  AlertTriangle,
  XCircle,
  Box,
} from "lucide-react";
import { PERMISSIONS } from "@/lib/rbac/roles";

interface EbayAccountOption {
  id: string;
  accountName: string;
  accountCode: string;
  isActive: boolean;
}

export default function ShippingListPage() {
  const role = useUserRole();
  const canCreateShipment = useUserPermission(PERMISSIONS.SHIPPING_CREATE_ORDER);
  const [shipments, setShipments] = React.useState<any[]>([]);
  const [loadState, setLoadState] = React.useState<ResourceLoadState>({ status: "loading" });
  const loading = loadState.status === "loading";
  const loadError = getResourceLoadError(loadState);
  const [search, setSearch] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState<string>("ALL");
  const hasActiveFilters = Boolean(search.trim()) || statusFilter !== "ALL";
  const [showCreateModal, setShowCreateModal] = React.useState(false);

  // Form states for Create Shipment Modal
  const [customerName, setCustomerName] = React.useState("");
  const [street1, setStreet1] = React.useState("");
  const [city, setCity] = React.useState("");
  const [state, setState] = React.useState("");
  const [postalCode, setPostalCode] = React.useState("");
  const [country, setCountry] = React.useState("US");
  const [externalOrderId, setExternalOrderId] = React.useState("");
  const [ebayAccountId, setEbayAccountId] = React.useState("");
  const [accounts, setAccounts] = React.useState<EbayAccountOption[]>([]);
  const [accountListState, setAccountListState] = React.useState<ResourceLoadState>({ status: "loading" });
  const accountListAvailable = accountListState.status === "ready";
  const accountsUnavailable = accountListState.status === "unavailable" || accountListState.status === "restricted";
  const [itemSku, setItemSku] = React.useState("");
  const [itemQty, setItemQty] = React.useState(1);
  const [carrier, setCarrier] = React.useState<string>("USPS");
  const [creating, setCreating] = React.useState(false);
  const [createError, setCreateError] = React.useState<string | null>(null);
  const requestId = React.useRef(0);

  const fetchShipments = React.useCallback(async () => {
    const currentRequestId = ++requestId.current;
    try {
      setLoadState({ status: "loading" });
      const params = new URLSearchParams();
      if (statusFilter !== "ALL") params.set("status", statusFilter);
      if (search.trim()) params.set("search", search.trim());

      const res = await fetch(`/api/shipping?${params.toString()}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Couldn't load shipments. Try again.");
      if (currentRequestId !== requestId.current) return;
      setShipments(json.data || []);
      setLoadState({ status: "ready" });
    } catch (e) {
      if (currentRequestId !== requestId.current) return;
      console.error("Failed to load shipments:", e);
      setLoadState({
        status: "unavailable",
        message: e instanceof Error ? e.message : "Couldn't load shipments. Try again.",
      });
    }
  }, [statusFilter, search]);

  React.useEffect(() => {
    fetchShipments();
    return () => {
      requestId.current += 1;
    };
  }, [fetchShipments]);

  React.useEffect(() => {
    let mounted = true;

    void fetch("/api/accounts")
      .then((response) => {
        if (response.status === 403) {
          if (mounted) setAccountListState({ status: "restricted" });
          return null;
        }
        if (!response.ok) throw new Error("Couldn't load eBay accounts. Try again.");
        return response.json();
      })
      .then((data: { accounts?: EbayAccountOption[] } | null) => {
        if (!mounted || !data) return;
        setAccounts((data.accounts || []).filter((account) => account.isActive));
          setAccountListState({ status: "ready" });
      })
      .catch(() => {
        if (mounted) setAccountListState({ status: "unavailable" });
      });

    return () => {
      mounted = false;
    };
  }, []);

  const handleCreateShipment = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    setCreating(true);

    try {
      const res = await fetch("/api/shipping", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ebayAccountId: ebayAccountId || undefined,
          externalOrderId: externalOrderId.trim() || undefined,
          customerName,
          shippingAddress: {
            street1,
            city,
            state,
            postalCode,
            country,
          },
          carrier,
          items: [
            {
              sku: itemSku.trim(),
              quantity: itemQty,
            },
          ],
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Couldn't create the shipment. Try again.");
      }

      setShowCreateModal(false);
      setCustomerName("");
      setStreet1("");
      setCity("");
      setState("");
      setPostalCode("");
      setExternalOrderId("");
      setEbayAccountId("");
      setItemSku("");
      setItemQty(1);
      fetchShipments();
    } catch (err: any) {
      setCreateError(err.message || "Couldn't create the shipment. Try again.");
    } finally {
      setCreating(false);
    }
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case "PENDING":
        return <Badge variant="outline" className="border-border bg-muted text-muted-foreground">Waiting to be gathered</Badge>;
      case "PICKING":
        return <Badge variant="info">Being gathered</Badge>;
      case "PARTIALLY_PICKED":
        return <Badge variant="warning">Some items gathered</Badge>;
      case "PACKED":
        return <Badge variant="info">Packed</Badge>;
      case "DISPATCHED":
        return <Badge variant="success">Shipped</Badge>;
      case "CANCELLED":
        return <Badge variant="destructive">Canceled</Badge>;
      default:
        return <Badge variant="outline">{formatDisplayValue(status)}</Badge>;
    }
  };

  return (
    <AppShell>
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div>
            <h1 className="type-page-title flex items-center gap-2">
              Shipping
            </h1>
          </div>
          {canCreateShipment && (
            <Button size="sm" onClick={() => setShowCreateModal(true)}>
              <Plus className="h-4 w-4 mr-1" />
              New shipment
            </Button>
          )}
        </div>

        {/* Filters & Search */}
        <Card>
          <CardContent className="p-4 flex flex-col md:flex-row items-center justify-between gap-4">
            <div className="relative w-full md:w-80">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Search by shipment number, tracking, or customer"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-9 h-9"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
              {[
                { label: "All", val: "ALL" },
                { label: "Waiting to be gathered", val: "PENDING" },
                { label: "Some items gathered", val: "PARTIALLY_PICKED" },
                { label: "Being gathered", val: "PICKING" },
                { label: "Packed", val: "PACKED" },
                { label: "Shipped", val: "DISPATCHED" },
                { label: "Canceled", val: "CANCELLED" },
              ].map((tab) => (
                <Button
                  key={tab.val}
                  variant={statusFilter === tab.val ? "default" : "outline"}
                  size="sm"
                  onClick={() => setStatusFilter(tab.val)}
                  aria-pressed={statusFilter === tab.val}
                  className="motion-tab h-9 text-sm"
                >
                  {tab.label}
                </Button>
              ))}
            </div>
          </CardContent>
        </Card>

        {/* Shipments Table */}
        <Card>
          <CardHeader className="py-4">
            <CardTitle className="flex items-center justify-between">
              <span>Shipments ({shipments.length})</span>
            </CardTitle>
          </CardHeader>
          {loadError ? (
            <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
              <p role="alert" className="text-sm text-destructive">{loadError}</p>
              <Button type="button" variant="outline" size="sm" onClick={fetchShipments}>
                Try again
              </Button>
            </CardContent>
          ) : !loading && shipments.length === 0 ? (
            <CardContent className="flex flex-col items-center gap-3 py-10 text-center sm:py-12">
              <Box aria-hidden="true" className="h-8 w-8 text-muted-foreground/50" />
              <div className="space-y-1">
                <h2 className="font-medium text-foreground">
                  {hasActiveFilters ? "No shipments match these filters." : "No shipments yet."}
                </h2>
              </div>
              {hasActiveFilters ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setSearch("");
                    setStatusFilter("ALL");
                  }}
                >
                  Clear filters
                </Button>
              ) : canCreateShipment ? (
                <Button type="button" size="sm" onClick={() => setShowCreateModal(true)}>
                  <Plus aria-hidden="true" className="mr-1 h-4 w-4" />
                  Create shipment
                </Button>
              ) : null}
            </CardContent>
          ) : (
          <Table caption="Shipments">
            <TableHeader>
              <TableRow>
                <TableHead>Shipment number</TableHead>
                <TableHead>Customer and destination</TableHead>
                <TableHead>Items</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Delivery company and tracking</TableHead>
                <TableHead>Date created</TableHead>
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableSkeletonRows columns={7} label="Loading shipments" />
              ) : (
                shipments.map((shp) => {
                  const totalReq = shp.items?.reduce((acc: number, i: any) => acc + i.requestedQuantity, 0) || 0;
                  const totalPick = shp.items?.reduce((acc: number, i: any) => acc + i.pickedQuantity, 0) || 0;
                  const isFullyPicked = totalPick >= totalReq;

                  return (
                    <TableRow key={shp.id}>
                      <TableCell className="font-mono font-semibold text-primary">
                        <Link href={`/shipping/${shp.id}`} className="hover:underline flex items-center gap-1.5">
                          <Package className="h-4 w-4" />
                          {shp.shipmentNumber}
                        </Link>
                      </TableCell>
                      <TableCell>
                        <div className="font-medium text-sm">{shp.customerName}</div>
                        <div className="text-xs text-muted-foreground">
                          {shp.shippingAddress?.city}, {shp.shippingAddress?.state}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="text-xs font-medium">
                          {shp.items?.length || 0} items • {totalPick}/{totalReq} gathered
                        </div>
                        <div className="text-xs text-muted-foreground truncate max-w-[200px]">
                          {shp.items?.map((i: any) => `${i.sku} (${i.pickedQuantity}/${i.requestedQuantity})`).join(", ")}
                        </div>
                      </TableCell>
                      <TableCell>{getStatusBadge(shp.status)}</TableCell>
                      <TableCell>
                        {shp.carrier ? (
                          <div className="text-xs">
                            <span className="font-semibold">{shp.carrier}:</span>{" "}
                            {shp.trackingNumber ? (
                              <span className="font-mono">{shp.trackingNumber}</span>
                            ) : (
                              <span className="text-muted-foreground">No tracking number</span>
                            )}
                          </div>
                        ) : (
                          <span className="text-xs text-muted-foreground">No delivery company selected</span>
                        )}
                      </TableCell>
                      <TableCell className="text-xs tabular-nums text-muted-foreground">
                        {new Date(shp.createdAt).toLocaleDateString()}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button asChild size="sm" variant={shp.status === "DISPATCHED" ? "outline" : "default"}>
                          <Link href={`/shipping/${shp.id}`}>
                            {shp.status === "PENDING" || shp.status === "PARTIALLY_PICKED"
                              ? "Gather items"
                              : shp.status === "PICKING"
                              ? "Pack"
                              : shp.status === "PACKED"
                              ? "Mark as shipped"
                              : "View"}
                            <ArrowRight className="h-3.5 w-3.5 ml-1" />
                          </Link>
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
          )}
        </Card>

        {/* Modal: Create Shipment Order */}
        <Dialog
          open={showCreateModal}
          onOpenChange={(open) => {
            if (!creating) setShowCreateModal(open);
          }}
        >
          <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto p-0 sm:max-w-lg">
            <DialogHeader className="px-6 pt-6">
                <DialogTitle className="flex items-center gap-2">
                  <Package className="h-5 w-5 text-primary" />
                  New shipment
                </DialogTitle>
            </DialogHeader>
              <form onSubmit={handleCreateShipment}>
                <div className="space-y-4 px-6 py-5">
                  {createError && (
                    <div className="flex items-center gap-2 rounded-md bg-destructive/10 p-3 text-sm text-destructive">
                      <AlertTriangle className="h-4 w-4 shrink-0" />
                      {createError}
                    </div>
                  )}

                  {accountListAvailable && (
                    <div>
                      <label htmlFor="shipmentEbayAccount" className="mb-1 block text-sm font-medium">
                        eBay account
                      </label>
                      <select
                        id="shipmentEbayAccount"
                        value={ebayAccountId}
                        onChange={(event) => setEbayAccountId(event.target.value)}
                        className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <option value="">No eBay account selected</option>
                        {accounts.map((account) => (
                          <option key={account.id} value={account.id}>
                            {account.accountName} ({account.accountCode})
                          </option>
                        ))}
                      </select>
                      {accounts.length === 0 && (
                        <p className="mt-1 text-sm text-muted-foreground">No active eBay accounts are available.</p>
                      )}
                    </div>
                  )}
                  {accountsUnavailable && (
                    <p role="alert" className="text-sm text-destructive">
                      Couldn&apos;t load eBay accounts. Reload the page before linking an account to this shipment.
                    </p>
                  )}

                  <div>
                    <label htmlFor="externalOrderId" className="mb-1 block text-sm font-medium">
                      eBay order number
                    </label>
                    <Input
                      id="externalOrderId"
                      value={externalOrderId}
                      onChange={(event) => setExternalOrderId(event.target.value)}
                    />
                  </div>

                  <div>
                      <label htmlFor="customer-name" className="mb-1 block text-sm font-medium">Customer name *</label>
                    <Input
                      id="customer-name"
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      required
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="col-span-2">
                      <label htmlFor="street-address" className="mb-1 block text-sm font-medium">Street address *</label>
                      <Input
                        id="street-address"
                        value={street1}
                        onChange={(e) => setStreet1(e.target.value)}
                        required
                      />
                    </div>
                    <div>
                      <label htmlFor="city" className="mb-1 block text-sm font-medium">City *</label>
                      <Input
                        id="city"
                        value={city}
                        onChange={(e) => setCity(e.target.value)}
                        required
                      />
                    </div>
                    <div>
                      <label htmlFor="state" className="mb-1 block text-sm font-medium">State *</label>
                      <Input
                        id="state"
                        value={state}
                        onChange={(e) => setState(e.target.value)}
                        required
                      />
                    </div>
                    <div>
                      <label htmlFor="postal-code" className="mb-1 block text-sm font-medium">Postal code *</label>
                      <Input
                        id="postal-code"
                        value={postalCode}
                        onChange={(e) => setPostalCode(e.target.value)}
                        required
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-sm font-medium">Delivery company</label>
                      <select
                        value={carrier}
                        onChange={(e) => setCarrier(e.target.value)}
                        className="h-10 w-full rounded-md border border-input bg-background px-3 py-1 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <option value="USPS">USPS</option>
                        <option value="UPS">UPS</option>
                        <option value="FEDEX">FedEx</option>
                        <option value="DHL">DHL</option>
                        <option value="OTHER">Other</option>
                      </select>
                    </div>
                  </div>

                <div className="space-y-3 rounded-lg border border-border bg-muted/20 p-4">
                    <div className="text-sm font-medium text-muted-foreground">
                      Item details
                    </div>
                    <div className="grid grid-cols-3 gap-3">
                      <div className="col-span-2">
                        <label htmlFor="product-sku" className="mb-1 block text-sm font-medium">Item code *</label>
                        <Input
                          id="product-sku"
                          value={itemSku}
                          onChange={(e) => setItemSku(e.target.value)}
                          required
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-sm font-medium">Number of items *</label>
                        <Input
                          type="number"
                          min="1"
                          value={itemQty}
                          onChange={(e) => setItemQty(parseInt(e.target.value, 10) || 1)}
                          required
                        />
                      </div>
                    </div>
                    <p className="text-sm text-muted-foreground">
                      Items are set aside when you create the shipment. Gather every item before packing.
                    </p>
                  </div>
                </div>

                <DialogFooter className="gap-2 border-t bg-muted/10 p-4 sm:space-x-0">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setShowCreateModal(false)}
                    disabled={creating}
                  >
                    Cancel
                  </Button>
                  <Button type="submit" loading={creating} loadingText="Setting items aside…">
                    Create shipment
                  </Button>
                </DialogFooter>
              </form>
          </DialogContent>
        </Dialog>
      </div>
    </AppShell>
  );
}
