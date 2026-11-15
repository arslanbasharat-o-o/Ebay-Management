"use client";

import * as React from "react";
import { AppShell } from "@/components/layout/AppShell";
import { useUserPermission } from "@/components/layout/RoleContext";
import { getResourceLoadError, type ResourceLoadState } from "@/lib/ui/resource-state";
import { ContentSkeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Building2, Plus, Mail, Phone, Search, Pencil } from "lucide-react";
import { PERMISSIONS } from "@/lib/rbac/roles";

interface Vendor {
  id: string;
  vendorName: string;
  vendorCode: string;
  contactPerson: string;
  contactEmail: string;
  contactPhone: string;
  address: string;
  rmaPolicyNotes: string | null;
  isActive: boolean;
  totalReturns: number;
  totalUnitsReturned: number;
  createdAt: string;
}

export default function VendorsPage() {
  const canManageVendors = useUserPermission(PERMISSIONS.VENDOR_MANAGE);
  const [vendors, setVendors] = React.useState<Vendor[]>([]);
  const [loadState, setLoadState] = React.useState<ResourceLoadState>({ status: "loading" });
  const loading = loadState.status === "loading";
  const loadError = getResourceLoadError(loadState);
  const [search, setSearch] = React.useState("");
  const [openModal, setOpenModal] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [createError, setCreateError] = React.useState<string | null>(null);
  const [editingVendor, setEditingVendor] = React.useState<Vendor | null>(null);

  const [form, setForm] = React.useState({
    vendorName: "",
    vendorCode: "",
    contactPerson: "",
    contactEmail: "",
    contactPhone: "",
    address: "",
    rmaPolicyNotes: "",
    isActive: true,
  });

  const fetchVendors = React.useCallback(async () => {
    try {
      setLoadState({ status: "loading" });
      const res = await fetch("/api/vendors");
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || "Couldn't load suppliers. Try again.");
      setVendors(Array.isArray(data?.vendors) ? data.vendors : []);
      setLoadState({ status: "ready" });
    } catch (e) {
      console.error("Failed to load vendors:", e);
      setLoadState({
        status: "unavailable",
        message: e instanceof Error ? e.message : "Couldn't load suppliers. Try again.",
      });
    }
  }, []);

  React.useEffect(() => {
    fetchVendors();
  }, [fetchVendors]);

  const openCreateDialog = () => {
    setEditingVendor(null);
    setForm({
      vendorName: "",
      vendorCode: "",
      contactPerson: "",
      contactEmail: "",
      contactPhone: "",
      address: "",
      rmaPolicyNotes: "",
      isActive: true,
    });
    setCreateError(null);
    setOpenModal(true);
  };

  const openEditDialog = (vendor: Vendor) => {
    setEditingVendor(vendor);
    setForm({
      vendorName: vendor.vendorName,
      vendorCode: vendor.vendorCode,
      contactPerson: vendor.contactPerson,
      contactEmail: vendor.contactEmail,
      contactPhone: vendor.contactPhone,
      address: vendor.address,
      rmaPolicyNotes: vendor.rmaPolicyNotes || "",
      isActive: vendor.isActive,
    });
    setCreateError(null);
    setOpenModal(true);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    setSubmitting(true);
    try {
      const res = await fetch(editingVendor ? `/api/vendors/${editingVendor.id}` : "/api/vendors", {
        method: editingVendor ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || "Couldn't add supplier. Try again.");
      setOpenModal(false);
      setEditingVendor(null);
      setForm({
        vendorName: "",
        vendorCode: "",
        contactPerson: "",
        contactEmail: "",
        contactPhone: "",
        address: "",
        rmaPolicyNotes: "",
        isActive: true,
      });
      await fetchVendors();
    } catch (e) {
      console.error("Failed to create vendor:", e);
      setCreateError(e instanceof Error ? e.message : "Couldn't add supplier. Try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const filtered = vendors.filter(
    (v) =>
      v.vendorName.toLowerCase().includes(search.toLowerCase()) ||
      v.vendorCode.toLowerCase().includes(search.toLowerCase()) ||
      v.contactPerson.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <AppShell>
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-6">
        <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <h1 className="type-page-title">Suppliers</h1>
          </div>
          {canManageVendors && (
            <Button onClick={openCreateDialog} className="flex items-center gap-2">
              <Plus className="h-4 w-4" />
              <span>Add supplier</span>
            </Button>
          )}
        </div>

        {/* Search Input */}
        <div className="flex items-center gap-2 max-w-sm">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search suppliers"
              placeholder="Supplier, code, or contact"
              className="pl-9 h-9"
            />
          </div>
        </div>

        {/* Vendors Table */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle>
              Suppliers <span className="ml-1 font-mono text-sm font-normal text-muted-foreground">{filtered.length}</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {loading ? (
              <ContentSkeleton rows={5} label="Loading suppliers" className="p-6" />
            ) : loadError ? (
              <div className="flex flex-col items-center gap-3 p-8 text-center">
                <p role="alert" className="text-sm text-destructive">{loadError}</p>
                <Button variant="outline" size="sm" onClick={fetchVendors}>Try again</Button>
              </div>
            ) : filtered.length === 0 ? (
              <div className="p-12 text-center text-sm text-muted-foreground">
                <Building2 className="h-8 w-8 mx-auto mb-2 opacity-50" />
                <p>{search ? "No suppliers match your search." : "No suppliers added."}</p>
              </div>
            ) : (
              <Table caption="Suppliers">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Supplier name</TableHead>
                      <TableHead>Supplier code</TableHead>
                      <TableHead>Contact person</TableHead>
                      <TableHead>Contact details</TableHead>
                      <TableHead>Return notes</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Returns made</TableHead>
                      <TableHead className="text-right">Items returned</TableHead>
                      {canManageVendors && <TableHead className="text-right">Actions</TableHead>}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filtered.map((v) => (
                      <TableRow key={v.id}>
                        <TableCell className="text-sm font-medium">
                          <div className="flex items-center gap-2">
                            <Building2 aria-hidden="true" className="h-4 w-4 text-muted-foreground" />
                            <span>{v.vendorName}</span>
                          </div>
                        </TableCell>
                        <TableCell className="font-mono text-xs tabular-nums">
                          {v.vendorCode}
                        </TableCell>
                        <TableCell className="text-sm">
                          {v.contactPerson}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          <div className="flex flex-col gap-1">
                            <span className="flex items-center gap-2">
                              <Mail aria-hidden="true" className="h-4 w-4 shrink-0" /> {v.contactEmail}
                            </span>
                            <span className="flex items-center gap-2">
                              <Phone aria-hidden="true" className="h-4 w-4 shrink-0" /> {v.contactPhone}
                            </span>
                          </div>
                        </TableCell>
                        <TableCell className="max-w-[240px] truncate text-xs text-muted-foreground">
                          {v.rmaPolicyNotes || "Not provided"}
                        </TableCell>
                        <TableCell>
                          {v.isActive ? (
                            <Badge variant="success" className="text-xs font-normal">Active</Badge>
                          ) : (
                            <Badge variant="outline" className="text-xs font-normal">Inactive</Badge>
                          )}
                        </TableCell>
                        <TableCell className="text-right font-medium tabular-nums">
                          {v.totalReturns}
                        </TableCell>
                        <TableCell className="text-right font-medium tabular-nums">
                          {v.totalUnitsReturned} items
                        </TableCell>
                        {canManageVendors && (
                          <TableCell className="text-right">
                            <Button
                              variant="outline"
                              size="sm"
                              className="gap-1.5"
                              onClick={() => openEditDialog(v)}
                              aria-label={`Edit ${v.vendorName}`}
                            >
                              <Pencil className="h-3.5 w-3.5" />
                              Edit
                            </Button>
                          </TableCell>
                        )}
                      </TableRow>
                    ))}
                  </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        {/* Add Vendor Modal */}
        <Dialog open={openModal} onOpenChange={(open) => { if (!submitting) setOpenModal(open); }}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>{editingVendor ? "Edit supplier" : "Add supplier"}</DialogTitle>
            </DialogHeader>
            <form onSubmit={handleCreate} className="space-y-4">
              {createError && <p role="alert" className="rounded border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">{createError}</p>}
              <div>
                <label htmlFor="vendor-name" className="mb-1 block text-sm font-medium">Supplier name</label>
                <Input
                  id="vendor-name"
                  required
                  value={form.vendorName}
                  onChange={(e) => setForm({ ...form, vendorName: e.target.value })}
                />
              </div>
              <div>
                <label htmlFor="vendor-code" className="mb-1 block text-sm font-medium">Supplier code</label>
                <Input
                  id="vendor-code"
                  required
                  value={form.vendorCode}
                  onChange={(e) => setForm({ ...form, vendorCode: e.target.value })}
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label htmlFor="vendor-contact-person" className="mb-1 block text-sm font-medium">Contact person</label>
                  <Input
                    id="vendor-contact-person"
                    required
                    value={form.contactPerson}
                    onChange={(e) => setForm({ ...form, contactPerson: e.target.value })}
                  />
                </div>
                <div>
                  <label htmlFor="vendor-contact-phone" className="mb-1 block text-sm font-medium">Contact phone</label>
                  <Input
                    id="vendor-contact-phone"
                    required
                    value={form.contactPhone}
                    onChange={(e) => setForm({ ...form, contactPhone: e.target.value })}
                  />
                </div>
              </div>
              <div>
                <label htmlFor="vendor-contact-email" className="mb-1 block text-sm font-medium">Contact email</label>
                <Input
                  id="vendor-contact-email"
                  required
                  type="email"
                  value={form.contactEmail}
                  onChange={(e) => setForm({ ...form, contactEmail: e.target.value })}
                />
              </div>
              <div>
                <label htmlFor="vendor-address" className="mb-1 block text-sm font-medium">Address</label>
                <Input
                  id="vendor-address"
                  required
                  value={form.address}
                  onChange={(e) => setForm({ ...form, address: e.target.value })}
                />
              </div>
              <div>
                <label htmlFor="vendor-rma-policy" className="mb-1 block text-sm font-medium">Return notes (optional)</label>
                <Input
                  id="vendor-rma-policy"
                  value={form.rmaPolicyNotes}
                  onChange={(e) => setForm({ ...form, rmaPolicyNotes: e.target.value })}
                />
              </div>
              {editingVendor && (
                <label className="flex items-center gap-2 text-sm font-medium">
                  <input
                    type="checkbox"
                    checked={form.isActive}
                    onChange={(event) => setForm((current) => ({ ...current, isActive: event.target.checked }))}
                    className="h-4 w-4 accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                  Supplier is active
                </label>
              )}
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setOpenModal(false)}>
                  Cancel
                </Button>
                <Button type="submit" loading={submitting}>
                  {submitting ? "Saving…" : editingVendor ? "Save changes" : "Save supplier"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </div>
    </AppShell>
  );
}
