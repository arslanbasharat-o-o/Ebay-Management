"use client";

import * as React from "react";
import { AppShell } from "@/components/layout/AppShell";
import { useUserPermission } from "@/components/layout/RoleContext";
import { getResourceLoadError, type ResourceLoadState } from "@/lib/ui/resource-state";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { ContentSkeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from "@/components/ui/table";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Building2, Mail, MapPin, Pencil, Phone, Plus, Search } from "lucide-react";
import { toast } from "sonner";
import {
  ColumnVisibilityMenu,
  TablePagination,
  useClientPagination,
  useTableColumns,
  type TableColumnDef,
} from "@/components/ui/table-controls";

const SUPPLIER_COLUMNS: readonly TableColumnDef[] = [
  { id: "supplier", label: "Supplier", required: true },
  { id: "contact", label: "Contact" },
  { id: "address", label: "Address" },
  { id: "notes", label: "Return notes" },
  { id: "returns", label: "Approved returns" },
  { id: "status", label: "Status" },
];

interface Supplier {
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
}

type SupplierForm = Omit<Supplier, "id" | "totalReturns" | "totalUnitsReturned">;

const EMPTY_FORM: SupplierForm = {
  vendorName: "",
  vendorCode: "",
  contactPerson: "",
  contactEmail: "",
  contactPhone: "",
  address: "",
  rmaPolicyNotes: "",
  isActive: true,
};

export default function SuppliersPage() {
  const canManageSuppliers = useUserPermission(PERMISSIONS.VENDOR_MANAGE);
  const [suppliers, setSuppliers] = React.useState<Supplier[]>([]);
  const [loadState, setLoadState] = React.useState<ResourceLoadState>({ status: "loading" });
  const [search, setSearch] = React.useState("");
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editingSupplier, setEditingSupplier] = React.useState<Supplier | null>(null);
  const [form, setForm] = React.useState<SupplierForm>(EMPTY_FORM);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const loadError = getResourceLoadError(loadState);

  const fetchSuppliers = React.useCallback(async () => {
    try {
      setLoadState({ status: "loading" });
      const response = await fetch("/api/vendors");
      const json = await response.json().catch(() => null);
      if (!response.ok) throw new Error(json?.error || "Couldn't load suppliers. Try again.");
      setSuppliers(Array.isArray(json?.vendors) ? json.vendors : []);
      setLoadState({ status: "ready" });
    } catch (error) {
      console.error("Failed to load suppliers:", error);
      setLoadState({
        status: "unavailable",
        message: error instanceof Error ? error.message : "Couldn't load suppliers. Try again.",
      });
    }
  }, []);

  React.useEffect(() => {
    void fetchSuppliers();
  }, [fetchSuppliers]);

  const openCreateDialog = () => {
    setEditingSupplier(null);
    setForm(EMPTY_FORM);
    setFormError(null);
    setDialogOpen(true);
  };

  const openEditDialog = (supplier: Supplier) => {
    setEditingSupplier(supplier);
    setForm({
      vendorName: supplier.vendorName,
      vendorCode: supplier.vendorCode,
      contactPerson: supplier.contactPerson,
      contactEmail: supplier.contactEmail,
      contactPhone: supplier.contactPhone,
      address: supplier.address,
      rmaPolicyNotes: supplier.rmaPolicyNotes || "",
      isActive: supplier.isActive,
    });
    setFormError(null);
    setDialogOpen(true);
  };

  const updateField = <K extends keyof SupplierForm>(field: K, value: SupplierForm[K]) => {
    setForm((current) => ({ ...current, [field]: value }));
  };

  const handleSave = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);
    setSaving(true);
    try {
      const response = await fetch(editingSupplier ? `/api/vendors/${editingSupplier.id}` : "/api/vendors", {
        method: editingSupplier ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const json = await response.json().catch(() => null);
      if (!response.ok) throw new Error(json?.error || "Couldn't save this supplier. Try again.");
      setDialogOpen(false);
      toast.success(editingSupplier ? "Supplier updated." : "Supplier added.");
      await fetchSuppliers();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Couldn't save this supplier. Try again.";
      setFormError(message);
    } finally {
      setSaving(false);
    }
  };

  const searchTerm = search.trim().toLocaleLowerCase();
  const filteredSuppliers = suppliers.filter((supplier) =>
    [supplier.vendorName, supplier.vendorCode, supplier.contactPerson, supplier.contactEmail, supplier.contactPhone]
      .some((value) => value.toLocaleLowerCase().includes(searchTerm))
  );
  const {
    columns: supplierColumns,
    isVisible,
    toggleColumn,
    resetColumns,
    hiddenCount,
    isCustomized,
  } = useTableColumns("vendors.columns.v1", SUPPLIER_COLUMNS);
  const {
    page,
    setPage,
    pageSize,
    total,
    totalPages,
    pageItems,
  } = useClientPagination(filteredSuppliers, searchTerm, 25);

  return (
    <AppShell>
      <div className="mx-auto flex w-full max-w-[1680px] flex-col gap-5">
        <div className="flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-center">
          <h1 className="type-page-title">Suppliers</h1>
          {canManageSuppliers && (
            <Button onClick={openCreateDialog} className="w-full gap-2 sm:w-auto">
              <Plus aria-hidden="true" className="h-4 w-4" />
              Add supplier
            </Button>
          )}
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full sm:max-w-sm">
            <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              aria-label="Search suppliers"
              placeholder="Name, code, or contact"
              className="h-9 pl-9"
            />
          </div>
          <ColumnVisibilityMenu
            columns={supplierColumns}
            isVisible={isVisible}
            onToggle={toggleColumn}
            onReset={resetColumns}
            hiddenCount={hiddenCount}
            isCustomized={isCustomized}
            className="h-9 self-start sm:self-auto"
          />
        </div>

        <Card>
          <CardContent className="p-0">
            {loadState.status === "loading" ? (
              <ContentSkeleton rows={5} label="Loading suppliers" className="p-6" />
            ) : loadError ? (
              <div className="flex flex-col items-center gap-3 p-8 text-center">
                <p role="alert" className="text-sm text-destructive">{loadError}</p>
                <Button variant="outline" size="sm" onClick={() => void fetchSuppliers()}>Try again</Button>
              </div>
            ) : filteredSuppliers.length === 0 ? (
              <div className="p-10 text-center text-sm text-muted-foreground">
                {searchTerm ? "No suppliers match your search." : "No suppliers added."}
              </div>
            ) : (
              <>
              <Table caption="Supplier directory">
                <TableHeader>
                  <TableRow>
                    <TableHead>Supplier</TableHead>
                    {isVisible("contact") && <TableHead>Contact</TableHead>}
                    {isVisible("address") && <TableHead>Address</TableHead>}
                    {isVisible("notes") && <TableHead>Return notes</TableHead>}
                    {isVisible("returns") && <TableHead className="text-right">Approved returns</TableHead>}
                    {isVisible("status") && <TableHead>Status</TableHead>}
                    {canManageSuppliers && <TableHead className="text-right">Actions</TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {pageItems.map((supplier) => (
                    <TableRow key={supplier.id}>
                      <TableCell className="min-w-44">
                        <div className="flex items-start gap-2.5">
                          <Building2 aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                          <div className="min-w-0">
                            <p className="font-medium text-foreground">{supplier.vendorName}</p>
                            <p className="mt-1 font-mono text-xs tabular-nums text-muted-foreground">{supplier.vendorCode}</p>
                          </div>
                        </div>
                      </TableCell>
                      {isVisible("contact") && (
                        <TableCell className="min-w-52">
                          <div className="space-y-1 text-sm">
                            <p className="font-medium">{supplier.contactPerson}</p>
                            <a className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground" href={`mailto:${supplier.contactEmail}`}>
                              <Mail aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                              <span className="break-all">{supplier.contactEmail}</span>
                            </a>
                            <a className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground" href={`tel:${supplier.contactPhone}`}>
                              <Phone aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                              {supplier.contactPhone}
                            </a>
                          </div>
                        </TableCell>
                      )}
                      {isVisible("address") && (
                        <TableCell className="min-w-48 max-w-64">
                          <span className="flex items-start gap-1.5 text-sm text-muted-foreground">
                            <MapPin aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                            <span className="whitespace-normal">{supplier.address}</span>
                          </span>
                        </TableCell>
                      )}
                      {isVisible("notes") && (
                        <TableCell className="min-w-40 max-w-64 whitespace-normal text-sm text-muted-foreground">
                          {supplier.rmaPolicyNotes || "—"}
                        </TableCell>
                      )}
                      {isVisible("returns") && (
                        <TableCell className="text-right tabular-nums">
                          <span className="font-medium">{supplier.totalReturns}</span>
                          <span className="block text-xs text-muted-foreground">{supplier.totalUnitsReturned} items</span>
                        </TableCell>
                      )}
                      {isVisible("status") && (
                        <TableCell>
                          <Badge variant={supplier.isActive ? "success" : "outline"} className="font-normal">
                            {supplier.isActive ? "Active" : "Inactive"}
                          </Badge>
                        </TableCell>
                      )}
                      {canManageSuppliers && (
                        <TableCell className="text-right">
                          <Button
                            variant="outline"
                            size="sm"
                            className="gap-1.5"
                            onClick={() => openEditDialog(supplier)}
                            aria-label={`Edit ${supplier.vendorName}`}
                          >
                            <Pencil aria-hidden="true" className="h-3.5 w-3.5" />
                            Edit
                          </Button>
                        </TableCell>
                      )}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <TablePagination
                page={page}
                totalPages={totalPages}
                total={total}
                pageSize={pageSize}
                noun="suppliers"
                onPageChange={setPage}
              />
              </>
            )}
          </CardContent>
        </Card>
      </div>

      {canManageSuppliers && (
        <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle>{editingSupplier ? "Edit supplier" : "Add supplier"}</DialogTitle>
            </DialogHeader>
            <form onSubmit={handleSave} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="space-y-1.5 text-sm font-medium" htmlFor="supplier-name">
                  Supplier name
                  <Input id="supplier-name" value={form.vendorName} onChange={(event) => updateField("vendorName", event.target.value)} required maxLength={120} />
                </label>
                <label className="space-y-1.5 text-sm font-medium" htmlFor="supplier-code">
                  Supplier code
                  <Input id="supplier-code" value={form.vendorCode} onChange={(event) => updateField("vendorCode", event.target.value)} required maxLength={40} />
                </label>
                <label className="space-y-1.5 text-sm font-medium" htmlFor="supplier-contact">
                  Contact name
                  <Input id="supplier-contact" value={form.contactPerson} onChange={(event) => updateField("contactPerson", event.target.value)} required maxLength={120} />
                </label>
                <label className="space-y-1.5 text-sm font-medium" htmlFor="supplier-email">
                  Email
                  <Input id="supplier-email" type="email" value={form.contactEmail} onChange={(event) => updateField("contactEmail", event.target.value)} required maxLength={254} />
                </label>
                <label className="space-y-1.5 text-sm font-medium" htmlFor="supplier-phone">
                  Phone
                  <Input id="supplier-phone" type="tel" value={form.contactPhone} onChange={(event) => updateField("contactPhone", event.target.value)} required maxLength={40} />
                </label>
                <label className="space-y-1.5 text-sm font-medium" htmlFor="supplier-address">
                  Address
                  <Input id="supplier-address" value={form.address} onChange={(event) => updateField("address", event.target.value)} required maxLength={500} />
                </label>
                <label className="space-y-1.5 text-sm font-medium sm:col-span-2" htmlFor="supplier-rma-notes">
                  Return notes
                  <Textarea
                    id="supplier-rma-notes"
                    value={form.rmaPolicyNotes || ""}
                    onChange={(event) => updateField("rmaPolicyNotes", event.target.value)}
                    maxLength={2000}
                    rows={3}
                  />
                </label>
              </div>
              {editingSupplier && (
                <label className="flex items-center gap-2 text-sm font-medium" htmlFor="supplier-active">
                  <Checkbox
                    id="supplier-active"
                    checked={form.isActive}
                    onChange={(event) => updateField("isActive", event.target.checked)}
                  />
                  Active
                </label>
              )}
              {formError && <p role="alert" className="text-sm text-destructive">{formError}</p>}
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setDialogOpen(false)} disabled={saving}>Cancel</Button>
                <Button type="submit" isPending={saving} loadingText="Saving…">
                  {editingSupplier ? "Save changes" : "Add supplier"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </AppShell>
  );
}
