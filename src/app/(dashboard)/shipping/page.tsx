"use client";

import * as React from "react";
import Link from "next/link";
import { AppShell } from "@/components/layout/AppShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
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
  RefreshCw,
  Plus,
  ArrowRight,
  Truck,
  CheckCircle2,
  Clock,
  AlertTriangle,
  XCircle,
  Box,
} from "lucide-react";

interface EbayAccountOption {
  id: string;
  accountName: string;
  accountCode: string;
  isActive: boolean;
}

export default function ShippingListPage() {
  const [shipments, setShipments] = React.useState<any[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [search, setSearch] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState<string>("ALL");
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
  const [accountListAvailable, setAccountListAvailable] = React.useState(false);
  const [accountsUnavailable, setAccountsUnavailable] = React.useState(false);
  const [itemSku, setItemSku] = React.useState("");
  const [itemQty, setItemQty] = React.useState(1);
  const [carrier, setCarrier] = React.useState<string>("USPS");
  const [creating, setCreating] = React.useState(false);
  const [createError, setCreateError] = React.useState<string | null>(null);

  const fetchShipments = React.useCallback(async () => {
    try {
      setLoading(true);
      setLoadError(null);
      const params = new URLSearchParams();
      if (statusFilter !== "ALL") params.set("status", statusFilter);
      if (search.trim()) params.set("search", search.trim());

      const res = await fetch(`/api/shipping?${params.toString()}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Could not load shipments.");
      setShipments(json.data || []);
    } catch (e) {
      console.error("Failed to load shipments:", e);
      setLoadError(e instanceof Error ? e.message : "Could not load shipments.");
    } finally {
      setLoading(false);
    }
  }, [statusFilter, search]);

  React.useEffect(() => {
    fetchShipments();
  }, [fetchShipments]);

  React.useEffect(() => {
    let mounted = true;

    void fetch("/api/accounts")
      .then((response) => {
        if (response.status === 403) return null;
        if (!response.ok) throw new Error("Could not load eBay accounts");
        return response.json();
      })
      .then((data: { accounts?: EbayAccountOption[] } | null) => {
        if (!mounted || !data) return;
        setAccountListAvailable(true);
        setAccounts((data.accounts || []).filter((account) => account.isActive));
      })
      .catch(() => {
        if (mounted) setAccountsUnavailable(true);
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
        throw new Error(data.error || "Failed to create shipment");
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
      setCreateError(err.message || "Failed to create shipment");
    } finally {
      setCreating(false);
    }
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case "PENDING":
        return <Badge variant="warning">PENDING (RESERVED)</Badge>;
      case "PICKING":
        return <Badge variant="info">PICKING (100% PICKED)</Badge>;
      case "PARTIALLY_PICKED":
        return <Badge variant="warning">PARTIALLY PICKED</Badge>;
      case "PACKED":
        return <Badge variant="default" className="bg-purple-600 text-white">PACKED</Badge>;
      case "DISPATCHED":
        return <Badge variant="success">DISPATCHED</Badge>;
      case "CANCELLED":
        return <Badge variant="destructive">CANCELLED</Badge>;
      default:
        return <Badge variant="outline">{status}</Badge>;
    }
  };

  return (
    <AppShell>
      <div className="flex flex-col gap-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
              <Truck className="h-6 w-6 text-primary" />
              Shipping
            </h1>
            <p className="text-sm text-muted-foreground">
              Create shipments, pick and pack items, then record carrier and tracking details.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={fetchShipments} disabled={loading}>
              <RefreshCw className={`h-4 w-4 mr-1 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </Button>
            <Button size="sm" onClick={() => setShowCreateModal(true)}>
              <Plus className="h-4 w-4 mr-1" />
              New Shipment
            </Button>
          </div>
        </div>

        {/* Filters & Search */}
        <Card>
          <CardContent className="p-4 flex flex-col md:flex-row items-center justify-between gap-4">
            <div className="relative w-full md:w-80">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Search shipment, tracking, customer..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-9 h-9"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
              {[
                { label: "All", val: "ALL" },
                { label: "Pending", val: "PENDING" },
                { label: "Partially Picked", val: "PARTIALLY_PICKED" },
                { label: "Picking", val: "PICKING" },
                { label: "Packed", val: "PACKED" },
                { label: "Dispatched", val: "DISPATCHED" },
                { label: "Cancelled", val: "CANCELLED" },
              ].map((tab) => (
                <Button
                  key={tab.val}
                  variant={statusFilter === tab.val ? "default" : "outline"}
                  size="sm"
                  onClick={() => setStatusFilter(tab.val)}
                  className="text-xs h-8"
                >
                  {tab.label}
                </Button>
              ))}
            </div>
          </CardContent>
        </Card>

        {loadError && (
          <div role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
            {loadError}
          </div>
        )}

        {/* Shipments Table */}
        <Card>
          <CardHeader className="py-4">
            <CardTitle className="text-base flex items-center justify-between">
              <span>Shipments ({shipments.length})</span>
            </CardTitle>
          </CardHeader>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Shipment Number</TableHead>
                <TableHead>Customer & Destination</TableHead>
                <TableHead>Line Items</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Carrier & Tracking</TableHead>
                <TableHead>Created</TableHead>
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={7} className="text-center py-12 text-muted-foreground">
                    <RefreshCw className="h-6 w-6 animate-spin mx-auto mb-2" />
                    Loading shipments...
                  </TableCell>
                </TableRow>
              ) : shipments.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="text-center py-12 text-muted-foreground">
                    <Box className="h-8 w-8 mx-auto mb-2 text-muted-foreground/50" />
                    No shipments found matching the selected filter.
                  </TableCell>
                </TableRow>
              ) : (
                shipments.map((shp) => {
                  const totalReq = shp.items?.reduce((acc: number, i: any) => acc + i.requestedQuantity, 0) || 0;
                  const totalPick = shp.items?.reduce((acc: number, i: any) => acc + i.pickedQuantity, 0) || 0;
                  const isFullyPicked = totalPick >= totalReq;

                  return (
                    <TableRow key={shp.id} className="hover:bg-muted/50">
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
                          {shp.items?.length || 0} line(s) • {totalPick}/{totalReq} units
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
                              <span className="text-muted-foreground">Awaiting tracking</span>
                            )}
                          </div>
                        ) : (
                          <span className="text-xs text-muted-foreground">Unassigned</span>
                        )}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {new Date(shp.createdAt).toLocaleDateString()}
                      </TableCell>
                      <TableCell className="text-right">
                        <Link href={`/shipping/${shp.id}`}>
                          <Button size="sm" variant={shp.status === "DISPATCHED" ? "outline" : "default"}>
                            {shp.status === "PENDING" || shp.status === "PARTIALLY_PICKED"
                              ? "Pick items"
                              : shp.status === "PICKING"
                              ? "Pack"
                              : shp.status === "PACKED"
                              ? "Dispatch"
                              : "View"}
                            <ArrowRight className="h-3.5 w-3.5 ml-1" />
                          </Button>
                        </Link>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </Card>

        {/* Modal: Create Shipment Order */}
        {showCreateModal && (
          <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
              <Card className="w-full max-w-lg shadow-xl">
              <CardHeader>
                <CardTitle className="text-lg flex items-center gap-2">
                  <Package className="h-5 w-5 text-primary" />
                  Create shipment
                </CardTitle>
              </CardHeader>
              <form onSubmit={handleCreateShipment}>
                <CardContent className="space-y-4">
                  {createError && (
                    <div className="p-3 text-xs bg-destructive/15 text-destructive rounded-md flex items-center gap-2">
                      <AlertTriangle className="h-4 w-4 shrink-0" />
                      {createError}
                    </div>
                  )}

                  {accountListAvailable && (
                    <div>
                      <label htmlFor="shipmentEbayAccount" className="text-xs font-semibold mb-1 block">
                        eBay seller account
                      </label>
                      <select
                        id="shipmentEbayAccount"
                        value={ebayAccountId}
                        onChange={(event) => setEbayAccountId(event.target.value)}
                        className="w-full h-9 px-3 rounded-md border text-sm bg-background"
                      >
                        <option value="">Not linked to an eBay account</option>
                        {accounts.map((account) => (
                          <option key={account.id} value={account.id}>
                            {account.accountName} ({account.accountCode})
                          </option>
                        ))}
                      </select>
                      {accounts.length === 0 && (
                        <p className="mt-1 text-xs text-muted-foreground">No active eBay accounts are available.</p>
                      )}
                    </div>
                  )}
                  {accountsUnavailable && (
                    <p role="alert" className="text-xs text-destructive">
                      Could not load eBay accounts. Refresh before creating an eBay-linked shipment.
                    </p>
                  )}

                  <div>
                    <label htmlFor="externalOrderId" className="text-xs font-semibold mb-1 block">
                      eBay order ID
                    </label>
                    <Input
                      id="externalOrderId"
                      value={externalOrderId}
                      onChange={(event) => setExternalOrderId(event.target.value)}
                      placeholder="Enter the order ID when applicable"
                    />
                  </div>

                  <div>
                    <label className="text-xs font-semibold mb-1 block">Customer Name *</label>
                    <Input
                      placeholder="Jane Doe"
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      required
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="col-span-2">
                      <label className="text-xs font-semibold mb-1 block">Street Address *</label>
                      <Input
                        placeholder="123 Commerce Blvd"
                        value={street1}
                        onChange={(e) => setStreet1(e.target.value)}
                        required
                      />
                    </div>
                    <div>
                      <label className="text-xs font-semibold mb-1 block">City *</label>
                      <Input
                        placeholder="Austin"
                        value={city}
                        onChange={(e) => setCity(e.target.value)}
                        required
                      />
                    </div>
                    <div>
                      <label className="text-xs font-semibold mb-1 block">State *</label>
                      <Input
                        placeholder="TX"
                        value={state}
                        onChange={(e) => setState(e.target.value)}
                        required
                      />
                    </div>
                    <div>
                      <label className="text-xs font-semibold mb-1 block">Postal Code *</label>
                      <Input
                        placeholder="78701"
                        value={postalCode}
                        onChange={(e) => setPostalCode(e.target.value)}
                        required
                      />
                    </div>
                    <div>
                      <label className="text-xs font-semibold mb-1 block">Carrier</label>
                      <select
                        value={carrier}
                        onChange={(e) => setCarrier(e.target.value)}
                        className="w-full h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                      >
                        <option value="USPS">USPS</option>
                        <option value="UPS">UPS</option>
                        <option value="FEDEX">FEDEX</option>
                        <option value="DHL">DHL</option>
                        <option value="OTHER">OTHER</option>
                      </select>
                    </div>
                  </div>

                  <div className="p-3 border rounded-md bg-muted/30 space-y-3">
                    <div className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
                      Item and quantity
                    </div>
                    <div className="grid grid-cols-3 gap-3">
                      <div className="col-span-2">
                        <label className="text-xs font-semibold mb-1 block">Product SKU *</label>
                        <Input
                          placeholder="e.g. IPH-14P-OLED"
                          value={itemSku}
                          onChange={(e) => setItemSku(e.target.value)}
                          required
                        />
                      </div>
                      <div>
                        <label className="text-xs font-semibold mb-1 block">Quantity *</label>
                        <Input
                          type="number"
                          min="1"
                          value={itemQty}
                          onChange={(e) => setItemQty(parseInt(e.target.value, 10) || 1)}
                          required
                        />
                      </div>
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      Creating the shipment reserves available stock. You must pick the requested units before packing.
                    </p>
                  </div>
                </CardContent>

                <div className="p-4 border-t flex justify-end gap-2 bg-muted/10">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setShowCreateModal(false)}
                    disabled={creating}
                  >
                    Cancel
                  </Button>
                  <Button type="submit" disabled={creating}>
                    {creating ? (
                      <>
                        <RefreshCw className="h-4 w-4 mr-1 animate-spin" />
                        Reserving Stock...
                      </>
                    ) : (
                      "Create & Reserve"
                    )}
                  </Button>
                </div>
              </form>
            </Card>
          </div>
        )}
      </div>
    </AppShell>
  );
}
