"use client";

import * as React from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { workflowFetch } from "@/lib/ui/use-workflow-alerts";

export interface SupplierRecord {
  id: string;
  vendorName: string;
  vendorCode: string;
  contactPerson: string;
  contactEmail: string;
  contactPhone: string;
  address: string;
  rmaPolicyNotes: string | null;
  isActive: boolean;
}

export type SupplierFormValues = Omit<SupplierRecord, "id">;

const EMPTY_FORM: SupplierFormValues = {
  vendorName: "",
  vendorCode: "",
  contactPerson: "",
  contactEmail: "",
  contactPhone: "",
  address: "",
  rmaPolicyNotes: "",
  isActive: true,
};

interface SupplierFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editingSupplier?: SupplierRecord | null;
  initialVendorName?: string;
  onSaved?: (supplier: SupplierRecord) => void | Promise<void>;
}

export function SupplierFormDialog({
  open,
  onOpenChange,
  editingSupplier = null,
  initialVendorName = "",
  onSaved,
}: SupplierFormDialogProps) {
  const [form, setForm] = React.useState<SupplierFormValues>(EMPTY_FORM);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setFormError(null);
    if (editingSupplier) {
      setForm({
        vendorName: editingSupplier.vendorName,
        vendorCode: editingSupplier.vendorCode,
        contactPerson: editingSupplier.contactPerson,
        contactEmail: editingSupplier.contactEmail,
        contactPhone: editingSupplier.contactPhone,
        address: editingSupplier.address,
        rmaPolicyNotes: editingSupplier.rmaPolicyNotes || "",
        isActive: editingSupplier.isActive,
      });
    } else {
      setForm({
        ...EMPTY_FORM,
        vendorName: initialVendorName.trim(),
      });
    }
  }, [open, editingSupplier, initialVendorName]);

  const updateField = <K extends keyof SupplierFormValues>(field: K, value: SupplierFormValues[K]) => {
    setForm((current) => ({ ...current, [field]: value }));
  };

  const handleSave = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) return;
    setFormError(null);
    setSaving(true);
    try {
      const response = await workflowFetch(
        editingSupplier ? `/api/vendors/${editingSupplier.id}` : "/api/vendors",
        {
          method: editingSupplier ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(form),
        }
      );
      const json = await response.json().catch(() => null);
      if (!response.ok || !json?.vendor) {
        throw new Error(json?.error || "Couldn't save this supplier. Try again.");
      }
      toast.success(editingSupplier ? "Supplier updated." : "Supplier added.");
      await onSaved?.(json.vendor as SupplierRecord);
      onOpenChange(false);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Couldn't save this supplier. Try again.";
      setFormError(message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => { if (!saving) onOpenChange(nextOpen); }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{editingSupplier ? "Edit supplier" : "Add supplier"}</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="space-y-1.5 text-sm font-medium" htmlFor="supplier-dialog-name">
              Supplier name
              <Input
                id="supplier-dialog-name"
                value={form.vendorName}
                onChange={(event) => updateField("vendorName", event.target.value)}
                required
                maxLength={120}
              />
            </label>
            <label className="space-y-1.5 text-sm font-medium" htmlFor="supplier-dialog-code">
              Supplier code
              <Input
                id="supplier-dialog-code"
                value={form.vendorCode}
                onChange={(event) => updateField("vendorCode", event.target.value)}
                required
                maxLength={40}
              />
            </label>
            <label className="space-y-1.5 text-sm font-medium" htmlFor="supplier-dialog-contact">
              Contact name
              <Input
                id="supplier-dialog-contact"
                value={form.contactPerson}
                onChange={(event) => updateField("contactPerson", event.target.value)}
                required
                maxLength={120}
              />
            </label>
            <label className="space-y-1.5 text-sm font-medium" htmlFor="supplier-dialog-email">
              Email
              <Input
                id="supplier-dialog-email"
                type="email"
                value={form.contactEmail}
                onChange={(event) => updateField("contactEmail", event.target.value)}
                required
                maxLength={254}
              />
            </label>
            <label className="space-y-1.5 text-sm font-medium" htmlFor="supplier-dialog-phone">
              Phone
              <Input
                id="supplier-dialog-phone"
                type="tel"
                value={form.contactPhone}
                onChange={(event) => updateField("contactPhone", event.target.value)}
                required
                maxLength={40}
              />
            </label>
            <label className="space-y-1.5 text-sm font-medium" htmlFor="supplier-dialog-address">
              Address
              <Input
                id="supplier-dialog-address"
                value={form.address}
                onChange={(event) => updateField("address", event.target.value)}
                required
                maxLength={500}
              />
            </label>
            <label className="space-y-1.5 text-sm font-medium sm:col-span-2" htmlFor="supplier-dialog-rma-notes">
              Return notes
              <Textarea
                id="supplier-dialog-rma-notes"
                value={form.rmaPolicyNotes || ""}
                onChange={(event) => updateField("rmaPolicyNotes", event.target.value)}
                maxLength={2000}
                rows={3}
              />
            </label>
          </div>
          {editingSupplier && (
            <label className="flex items-center gap-2 text-sm font-medium" htmlFor="supplier-dialog-active">
              <Checkbox
                id="supplier-dialog-active"
                checked={form.isActive}
                onChange={(event) => updateField("isActive", event.target.checked)}
              />
              Active
            </label>
          )}
          {formError && <p role="alert" className="text-sm text-destructive">{formError}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" isPending={saving} loadingText="Saving…">
              {editingSupplier ? "Save changes" : "Add supplier"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
