"use client";

import * as React from "react";
import { AppShell } from "@/components/layout/AppShell";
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
  const [vendors, setVendors] = React.useState<Vendor[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [search, setSearch] = React.useState("");
  const [openModal, setOpenModal] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);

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
      setLoading(true);
      const res = await fetch("/api/vendors");
      if (res.ok) {
        const data = await res.json();
        setVendors(data.vendors || []);
      }
    } catch (e) {
      console.error("Failed to load vendors:", e);
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    fetchVendors();
  }, [fetchVendors]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await fetch("/api/vendors", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      if (res.ok) {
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
      } else {
        const err = await res.json();
        alert(err.error || "Failed to create vendor");
      }
    } catch (e) {
      console.error("Failed to create vendor:", e);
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
      <div className="flex flex-col gap-6 max-w-6xl mx-auto">
        <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Vendors</h1>
            <p className="text-sm text-muted-foreground mt-1">
              Supplier RMA policies, contact details, and linked return transaction history.
            </p>
          </div>
          <Button onClick={() => setOpenModal(true)} className="flex items-center gap-1.5">
            <Plus className="h-4 w-4" />
            <span>Add Supplier</span>
          </Button>
        </div>

        {/* Search Input */}
        <div className="flex items-center gap-2 max-w-sm">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search vendors"
              placeholder="Search vendor name, code, contact..."
              className="pl-9 h-9"
            />
          </div>
        </div>

        {/* Vendors Table */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base font-semibold">
              Vendors ({filtered.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {loading ? (
              <div className="p-8 text-center text-sm text-muted-foreground">
                Loading suppliers...
              </div>
            ) : filtered.length === 0 ? (
              <div className="p-12 text-center">
                <Building2 className="h-8 w-8 text-muted-foreground mx-auto mb-2 opacity-50" />
                <p className="font-medium text-sm">No suppliers found</p>
                <p className="text-xs text-muted-foreground mt-1">
                  Add a supplier above to track vendor RMAs, warranties, and credit recovery.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Vendor Name</TableHead>
                      <TableHead>Code</TableHead>
                      <TableHead>Contact Person</TableHead>
                      <TableHead>Contact Info</TableHead>
                      <TableHead>RMA Policy Terms</TableHead>
                      <TableHead className="text-right">Returns Filed</TableHead>
                      <TableHead className="text-right">Units Returned</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filtered.map((v) => (
                      <TableRow key={v.id} className="hover:bg-muted/40">
                        <TableCell className="font-semibold text-sm">
                          <div className="flex items-center gap-2">
                            <Building2 className="h-4 w-4 text-primary" />
                            <span>{v.vendorName}</span>
                          </div>
                        </TableCell>
                        <TableCell className="font-mono text-xs font-semibold">
                          {v.vendorCode}
                        </TableCell>
                        <TableCell className="text-sm">
                          {v.contactPerson}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          <div className="flex flex-col gap-0.5">
                            <span className="flex items-center gap-1">
                              <Mail className="h-3 w-3" /> {v.contactEmail}
                            </span>
                            <span className="flex items-center gap-1">
                              <Phone className="h-3 w-3" /> {v.contactPhone}
                            </span>
                          </div>
                        </TableCell>
                        <TableCell className="text-xs max-w-[200px] truncate text-muted-foreground">
                          {v.rmaPolicyNotes || "Not provided"}
                        </TableCell>
                        <TableCell className="text-right font-semibold">
                          {v.totalReturns}
                        </TableCell>
                        <TableCell className="text-right font-medium">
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
              <DialogTitle>Add New External Vendor</DialogTitle>
            </DialogHeader>
            <form onSubmit={handleCreate} className="space-y-4">
              <div>
                <label htmlFor="vendor-name" className="mb-1 block text-xs font-medium">Vendor / Supplier Name</label>
                <Input
                  id="vendor-name"
                  required
                  placeholder="e.g. Shenzhen Opto-Tech Co."
                  value={form.vendorName}
                  onChange={(e) => setForm({ ...form, vendorName: e.target.value })}
                />
              </div>
              <div>
                <label htmlFor="vendor-code" className="mb-1 block text-xs font-medium">Vendor Code</label>
                <Input
                  id="vendor-code"
                  required
                  placeholder="e.g. VND-SZ-OPTO"
                  value={form.vendorCode}
                  onChange={(e) => setForm({ ...form, vendorCode: e.target.value })}
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label htmlFor="vendor-contact-person" className="mb-1 block text-xs font-medium">Contact Person</label>
                  <Input
                    id="vendor-contact-person"
                    required
                    placeholder="e.g. John Zhang"
                    value={form.contactPerson}
                    onChange={(e) => setForm({ ...form, contactPerson: e.target.value })}
                  />
                </div>
                <div>
                  <label htmlFor="vendor-contact-phone" className="mb-1 block text-xs font-medium">Contact Phone</label>
                  <Input
                    id="vendor-contact-phone"
                    required
                    placeholder="+1 (555) 019-2834"
                    value={form.contactPhone}
                    onChange={(e) => setForm({ ...form, contactPhone: e.target.value })}
                  />
                </div>
              </div>
              <div>
                <label htmlFor="vendor-contact-email" className="mb-1 block text-xs font-medium">Contact Email</label>
                <Input
                  id="vendor-contact-email"
                  required
                  type="email"
                  placeholder="rma@supplier.com"
                  value={form.contactEmail}
                  onChange={(e) => setForm({ ...form, contactEmail: e.target.value })}
                />
              </div>
              <div>
                <label htmlFor="vendor-address" className="mb-1 block text-xs font-medium">Address</label>
                <Input
                  id="vendor-address"
                  required
                  placeholder="Street, City, Postal Code, Country"
                  value={form.address}
                  onChange={(e) => setForm({ ...form, address: e.target.value })}
                />
              </div>
              <div>
                <label htmlFor="vendor-rma-policy" className="mb-1 block text-xs font-medium">RMA Policy Notes (Optional)</label>
                <Input
                  id="vendor-rma-policy"
                  placeholder="e.g. 90-day warranty, 15% restocking fee on non-defects"
                  value={form.rmaPolicyNotes}
                  onChange={(e) => setForm({ ...form, rmaPolicyNotes: e.target.value })}
                />
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setOpenModal(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={submitting}>
                  {submitting ? "Saving..." : "Save Vendor"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </div>
    </AppShell>
  );
}
