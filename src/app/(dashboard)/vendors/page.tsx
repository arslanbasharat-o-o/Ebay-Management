"use client";

import * as React from "react";
import { AppShell } from "@/components/layout/AppShell";
import { useUserRole } from "@/components/layout/RoleContext";
import { getResourceLoadError, type ResourceLoadState } from "@/lib/ui/resource-state";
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
import { Building2, Plus, Mail, Phone, Search } from "lucide-react";
import { hasPermission } from "@/lib/rbac/permissions";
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
  const role = useUserRole();
  const canManageVendors = role ? hasPermission(role, PERMISSIONS.VENDOR_MANAGE) : false;
  const [vendors, setVendors] = React.useState<Vendor[]>([]);
  const [loadState, setLoadState] = React.useState<ResourceLoadState>({ status: "loading" });
  const loading = loadState.status === "loading";
  const loadError = getResourceLoadError(loadState);
  const [search, setSearch] = React.useState("");
  const [openModal, setOpenModal] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [createError, setCreateError] = React.useState<string | null>(null);

  const [form, setForm] = React.useState({
    vendorName: "",
    vendorCode: "",
    contactPerson: "",
    contactEmail: "",
    contactPhone: "",
    address: "",
    rmaPolicyNotes: "",
  });

  const fetchVendors = React.useCallback(async () => {
    try {
      setLoadState({ status: "loading" });
      const res = await fetch("/api/vendors");
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || "We couldn't load vendors. Please try again.");
      setVendors(Array.isArray(data?.vendors) ? data.vendors : []);
      setLoadState({ status: "ready" });
    } catch (e) {
      console.error("Failed to load vendors:", e);
      setLoadState({
        status: "unavailable",
        message: e instanceof Error ? e.message : "We couldn't load vendors. Please try again.",
      });
    }
  }, []);

  React.useEffect(() => {
    fetchVendors();
  }, [fetchVendors]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/vendors", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || "We couldn't add the vendor. Please try again.");
      setOpenModal(false);
      setForm({
        vendorName: "",
        vendorCode: "",
        contactPerson: "",
        contactEmail: "",
        contactPhone: "",
        address: "",
        rmaPolicyNotes: "",
      });
      fetchVendors();
    } catch (e) {
      console.error("Failed to create vendor:", e);
      setCreateError(e instanceof Error ? e.message : "We couldn't add the vendor. Please try again.");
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
            <h1 className="text-3xl font-medium tracking-tight">Vendors</h1>
          </div>
          {canManageVendors && (
            <Button onClick={() => setOpenModal(true)} className="flex items-center gap-2">
              <Plus className="h-4 w-4" />
              <span>Add vendor</span>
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
              aria-label="Search vendors"
              placeholder="Search by vendor name, code, or contact"
              className="pl-9 h-9"
            />
          </div>
        </div>

        {/* Vendors Table */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base font-medium">
              Vendors <span className="ml-1 font-mono text-sm font-normal text-muted-foreground">{filtered.length}</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {loading ? (
              <div className="p-8 text-center text-sm text-muted-foreground">
                Loading vendors…
              </div>
            ) : loadError ? (
              <div className="flex flex-col items-center gap-3 p-8 text-center">
                <p role="alert" className="text-sm text-destructive">{loadError}</p>
                <Button variant="outline" size="sm" onClick={fetchVendors}>Try again</Button>
              </div>
            ) : filtered.length === 0 ? (
              <div className="p-12 text-center text-sm text-muted-foreground">
                <Building2 className="h-8 w-8 mx-auto mb-2 opacity-50" />
                <p>{search ? "No vendors match your search." : "No vendors added."}</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Vendor name</TableHead>
                      <TableHead>Code</TableHead>
                      <TableHead>Contact person</TableHead>
                      <TableHead>Contact details</TableHead>
                      <TableHead>Return policy</TableHead>
                      <TableHead className="text-right">Returns filed</TableHead>
                      <TableHead className="text-right">Units returned</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filtered.map((v) => (
                      <TableRow key={v.id} className="hover:bg-muted/40">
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
                        <TableCell className="text-right font-medium tabular-nums">
                          {v.totalReturns}
                        </TableCell>
                        <TableCell className="text-right font-medium tabular-nums">
                          {v.totalUnitsReturned} units
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Add Vendor Modal */}
        <Dialog open={openModal} onOpenChange={setOpenModal}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Add vendor</DialogTitle>
            </DialogHeader>
            <form onSubmit={handleCreate} className="space-y-4">
              {createError && <p role="alert" className="rounded border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">{createError}</p>}
              <div>
                <label htmlFor="vendor-name" className="mb-1 block text-sm font-medium">Vendor name</label>
                <Input
                  id="vendor-name"
                  required
                  value={form.vendorName}
                  onChange={(e) => setForm({ ...form, vendorName: e.target.value })}
                />
              </div>
              <div>
                <label htmlFor="vendor-code" className="mb-1 block text-sm font-medium">Vendor code</label>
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
                <label htmlFor="vendor-rma-policy" className="mb-1 block text-sm font-medium">Return policy notes (optional)</label>
                <Input
                  id="vendor-rma-policy"
                  value={form.rmaPolicyNotes}
                  onChange={(e) => setForm({ ...form, rmaPolicyNotes: e.target.value })}
                />
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setOpenModal(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={submitting}>
                  {submitting ? "Saving…" : "Save vendor"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </div>
    </AppShell>
  );
}
