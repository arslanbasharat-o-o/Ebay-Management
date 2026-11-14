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
import { Plus, Store, Search } from "lucide-react";
import { hasPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";

interface EbayAccount {
  id: string;
  accountName: string;
  accountCode: string;
  sellerUsername: string;
  isActive: boolean;
  notes: string | null;
  totalRmas: number;
  activeRmas: number;
  completedRmas: number;
  operatorCount: number;
  createdAt: string;
}

export default function AccountsPage() {
  const role = useUserRole();
  const canManageAccounts = role ? hasPermission(role, PERMISSIONS.EBAY_ACCOUNT_MANAGE) : false;
  const [accounts, setAccounts] = React.useState<EbayAccount[]>([]);
  const [loadState, setLoadState] = React.useState<ResourceLoadState>({ status: "loading" });
  const loading = loadState.status === "loading";
  const loadError = getResourceLoadError(loadState);
  const [search, setSearch] = React.useState("");
  const [openModal, setOpenModal] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [createError, setCreateError] = React.useState<string | null>(null);

  // New account form state
  const [form, setForm] = React.useState({
    accountName: "",
    accountCode: "",
    sellerUsername: "",
    notes: "",
  });

  const fetchAccounts = React.useCallback(async () => {
    try {
      setLoadState({ status: "loading" });
      const res = await fetch("/api/accounts");
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || "We couldn't load eBay accounts. Please try again.");
      setAccounts(Array.isArray(data?.accounts) ? data.accounts : []);
      setLoadState({ status: "ready" });
    } catch (e) {
      console.error("Failed to load accounts:", e);
      setLoadState({
        status: "unavailable",
        message: e instanceof Error ? e.message : "We couldn't load eBay accounts. Please try again.",
      });
    }
  }, []);

  React.useEffect(() => {
    fetchAccounts();
  }, [fetchAccounts]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || "We couldn't add the eBay account. Please try again.");
      setOpenModal(false);
      setForm({ accountName: "", accountCode: "", sellerUsername: "", notes: "" });
      fetchAccounts();
    } catch (e) {
      console.error("Failed to create account:", e);
      setCreateError(e instanceof Error ? e.message : "We couldn't add the eBay account. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const filtered = accounts.filter(
    (a) =>
      a.accountName.toLowerCase().includes(search.toLowerCase()) ||
      a.accountCode.toLowerCase().includes(search.toLowerCase()) ||
      a.sellerUsername.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <AppShell>
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-6">
        <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <h1 className="text-3xl font-medium tracking-tight">eBay accounts</h1>
          </div>
          {canManageAccounts && (
            <Button onClick={() => setOpenModal(true)} className="flex items-center gap-2">
              <Plus className="h-4 w-4" />
              <span>Add eBay account</span>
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
              aria-label="Search eBay accounts"
              placeholder="Search by account name, code, or seller username"
              className="pl-9 h-9"
            />
          </div>
        </div>

        {/* Accounts Table */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base font-medium">
              eBay accounts <span className="ml-1 font-mono text-sm font-normal text-muted-foreground">{filtered.length}</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {loading ? (
              <div className="p-8 text-center text-sm text-muted-foreground">
                Loading accounts...
              </div>
            ) : loadError ? (
              <div className="flex flex-col items-center gap-3 p-8 text-center">
                <p role="alert" className="text-sm text-destructive">{loadError}</p>
                <Button variant="outline" size="sm" onClick={fetchAccounts}>Try again</Button>
              </div>
            ) : filtered.length === 0 ? (
              <div className="p-12 text-center text-sm text-muted-foreground">
                <Store className="h-8 w-8 mx-auto mb-2 opacity-50" />
                <p>{search ? "No eBay accounts match your search." : "No eBay accounts added."}</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Account name</TableHead>
                      <TableHead>Code</TableHead>
                      <TableHead>Seller username</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Active RMAs</TableHead>
                      <TableHead className="text-right">Completed</TableHead>
                      <TableHead className="text-right">Total RMAs</TableHead>
                      <TableHead className="text-right">Assigned operators</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filtered.map((acc) => (
                      <TableRow key={acc.id} className="hover:bg-muted/40">
                        <TableCell className="text-sm font-medium">
                          <div className="flex items-center gap-2">
                            <Store aria-hidden="true" className="h-4 w-4 text-muted-foreground" />
                            <span>{acc.accountName}</span>
                          </div>
                        </TableCell>
                        <TableCell className="font-mono text-xs tabular-nums">
                          {acc.accountCode}
                        </TableCell>
                        <TableCell className="text-sm font-mono text-muted-foreground">
                          @{acc.sellerUsername}
                        </TableCell>
                        <TableCell>
                          {acc.isActive ? (
                            <Badge variant="success" className="text-xs font-normal">
                              Active
                            </Badge>
                          ) : (
                            <Badge variant="outline" className="text-xs font-normal">
                              Inactive
                            </Badge>
                          )}
                        </TableCell>
                        <TableCell className="text-right font-medium tabular-nums">
                          {acc.activeRmas > 0 ? (
                            <span className="font-medium tabular-nums">
                              {acc.activeRmas}
                            </span>
                          ) : (
                            0
                          )}
                        </TableCell>
                        <TableCell className="text-right tabular-nums text-muted-foreground">
                          {acc.completedRmas}
                        </TableCell>
                        <TableCell className="text-right font-medium tabular-nums">
                          {acc.totalRmas}
                        </TableCell>
                        <TableCell className="text-right">
                          <span className="text-sm tabular-nums text-muted-foreground">{acc.operatorCount}</span>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Add Account Modal */}
        <Dialog open={openModal} onOpenChange={setOpenModal}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Add an eBay seller account</DialogTitle>
            </DialogHeader>
            <form onSubmit={handleCreate} className="space-y-4">
              {createError && <p role="alert" className="rounded border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">{createError}</p>}
              <div>
                <label htmlFor="account-name" className="mb-1 block text-sm font-medium">Account name</label>
                <Input
                  id="account-name"
                  required
                  value={form.accountName}
                  onChange={(e) => setForm({ ...form, accountName: e.target.value })}
                />
              </div>
              <div>
                <label htmlFor="account-code" className="mb-1 block text-sm font-medium">Account code</label>
                <Input
                  id="account-code"
                  required
                  value={form.accountCode}
                  onChange={(e) => setForm({ ...form, accountCode: e.target.value })}
                />
              </div>
              <div>
                <label htmlFor="seller-username" className="mb-1 block text-sm font-medium">eBay seller username</label>
                <Input
                  id="seller-username"
                  required
                  value={form.sellerUsername}
                  onChange={(e) => setForm({ ...form, sellerUsername: e.target.value })}
                />
              </div>
              <div>
                <label htmlFor="account-notes" className="mb-1 block text-sm font-medium">Notes (optional)</label>
                <Input
                  id="account-notes"
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                />
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setOpenModal(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={submitting}>
                  {submitting ? "Creating…" : "Create account"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </div>
    </AppShell>
  );
}
