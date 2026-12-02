"use client";

import { workflowFetch } from "@/lib/ui/use-workflow-alerts";

import * as React from "react";
import { AppShell } from "@/components/layout/AppShell";
import { useHasFullAccessRole, useUserPermission } from "@/components/layout/RoleContext";
import { getResourceLoadError, type ResourceLoadState } from "@/lib/ui/resource-state";
import { TableSkeletonRows } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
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
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Plus, Store, Search, Pencil, Trash2 } from "lucide-react";
import { PERMISSIONS } from "@/lib/rbac/roles";
import {
  ColumnVisibilityMenu,
  TablePagination,
  useClientPagination,
  useTableColumns,
  type TableColumnDef,
} from "@/components/ui/table-controls";

const ACCOUNT_COLUMNS: readonly TableColumnDef[] = [
  { id: "accountName", label: "Account name", required: true },
  { id: "code", label: "Code" },
  { id: "username", label: "eBay username" },
  { id: "status", label: "Status" },
  { id: "openReturns", label: "Open returns" },
  { id: "completedReturns", label: "Completed" },
  { id: "totalReturns", label: "Total returns" },
  { id: "teamMembers", label: "Team members" },
];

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
  const isAdmin = useHasFullAccessRole();
  const canManageAccounts = useUserPermission(PERMISSIONS.EBAY_ACCOUNT_MANAGE);
  const [accounts, setAccounts] = React.useState<EbayAccount[]>([]);
  const [loadState, setLoadState] = React.useState<ResourceLoadState>({ status: "loading" });
  const loading = loadState.status === "loading";
  const loadError = getResourceLoadError(loadState);
  const [search, setSearch] = React.useState("");
  const [openModal, setOpenModal] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [createError, setCreateError] = React.useState<string | null>(null);
  const [editingAccount, setEditingAccount] = React.useState<EbayAccount | null>(null);
  const [deleteAccount, setDeleteAccount] = React.useState<EbayAccount | null>(null);
  const [deletingAccount, setDeletingAccount] = React.useState(false);
  const [deleteError, setDeleteError] = React.useState<string | null>(null);
  const [forceDelete, setForceDelete] = React.useState(false);

  const handleDeleteAccount = async () => {
    if (!deleteAccount) return;
    try {
      setDeletingAccount(true);
      setDeleteError(null);
      const url = `/api/accounts/${deleteAccount.id}${forceDelete ? "?force=true" : ""}`;
      const res = await workflowFetch(url, { method: "DELETE" });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        if (data?.hasLinkedRecords) {
          setDeleteError(`${data.error} Check below to confirm force delete.`);
          return;
        }
        throw new Error(data?.error || "Failed to delete this eBay account.");
      }
      setDeleteAccount(null);
      setForceDelete(false);
      await fetchAccounts();
    } catch (err: unknown) {
      setDeleteError(err instanceof Error ? err.message : "Failed to delete this eBay account.");
    } finally {
      setDeletingAccount(false);
    }
  };

  // New account form state
  const [form, setForm] = React.useState({
    accountName: "",
    accountCode: "",
    sellerUsername: "",
    notes: "",
    isActive: true,
  });

  const fetchAccounts = React.useCallback(async () => {
    try {
      setLoadState({ status: "loading" });
      const res = await workflowFetch("/api/accounts");
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || "Couldn't load eBay accounts. Try again.");
      setAccounts(Array.isArray(data?.accounts) ? data.accounts : []);
      setLoadState({ status: "ready" });
    } catch (e) {
      console.error("Failed to load accounts:", e);
      setLoadState({
        status: "unavailable",
        message: e instanceof Error ? e.message : "Couldn't load eBay accounts. Try again.",
      });
    }
  }, []);

  React.useEffect(() => {
    fetchAccounts();
  }, [fetchAccounts]);

  const openCreateDialog = () => {
    setEditingAccount(null);
    setForm({ accountName: "", accountCode: "", sellerUsername: "", notes: "", isActive: true });
    setCreateError(null);
    setOpenModal(true);
  };

  const openEditDialog = (account: EbayAccount) => {
    setEditingAccount(account);
    setForm({
      accountName: account.accountName,
      accountCode: account.accountCode,
      sellerUsername: account.sellerUsername,
      notes: account.notes || "",
      isActive: account.isActive,
    });
    setCreateError(null);
    setOpenModal(true);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    setSubmitting(true);
    try {
      const res = await workflowFetch(editingAccount ? `/api/accounts/${editingAccount.id}` : "/api/accounts", {
        method: editingAccount ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || "Couldn't add the eBay account. Try again.");
      setOpenModal(false);
      setEditingAccount(null);
      setForm({ accountName: "", accountCode: "", sellerUsername: "", notes: "", isActive: true });
      await fetchAccounts();
    } catch (e) {
      console.error("Failed to create account:", e);
      setCreateError(e instanceof Error ? e.message : "Couldn't add the eBay account. Try again.");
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
  const {
    columns: accountColumns,
    isVisible,
    toggleColumn,
    resetColumns,
    hiddenCount,
    isCustomized,
  } = useTableColumns("accounts.columns.v1", ACCOUNT_COLUMNS);
  const {
    page,
    setPage,
    pageSize,
    total,
    totalPages,
    pageItems,
  } = useClientPagination(filtered, search, 25);

  return (
    <AppShell>
      <div className="mx-auto flex w-full max-w-[1680px] flex-col gap-6">
        <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <h1 className="type-page-title">eBay accounts</h1>
          </div>
          {canManageAccounts && (
            <Button onClick={openCreateDialog} className="flex items-center gap-2">
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Add eBay account</span>
            </Button>
          )}
        </div>

        {/* Search Input */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full sm:max-w-sm">
            <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" aria-hidden="true" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search eBay accounts"
              placeholder="Account name, code, or username"
              className="pl-9"
            />
          </div>
          <ColumnVisibilityMenu
            columns={accountColumns}
            isVisible={isVisible}
            onToggle={toggleColumn}
            onReset={resetColumns}
            hiddenCount={hiddenCount}
            isCustomized={isCustomized}
            className="h-9 self-start sm:self-auto"
          />
        </div>

        {/* Accounts Table */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle>
              eBay accounts <span className="ml-1 font-mono text-sm font-normal text-muted-foreground">{filtered.length}</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {loading ? (
              <Table caption="eBay accounts loading">
                <TableHeader>
                  <TableRow>
                    <TableHead>Account name</TableHead>
                    <TableHead>Code</TableHead>
                    <TableHead>Seller username</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Returns</TableHead>
                    <TableHead className="text-right">Created</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  <TableSkeletonRows columns={6} rows={5} label="Loading eBay accounts" />
                </TableBody>
              </Table>
            ) : loadError ? (
              <div className="flex flex-col items-center gap-3 p-8 text-center">
                <p role="alert" className="text-sm text-destructive">{loadError}</p>
                <Button variant="outline" size="sm" onClick={fetchAccounts}>Try again</Button>
              </div>
            ) : filtered.length === 0 ? (
              <div className="p-12 text-center text-sm text-muted-foreground">
                <Store className="h-8 w-8 mx-auto mb-2 opacity-50" aria-hidden="true" />
                <p>{search ? "No eBay accounts match your search." : "No eBay accounts added."}</p>
              </div>
            ) : (
              <>
              <Table caption="eBay accounts">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Account name</TableHead>
                      {isVisible("code") && <TableHead>Code</TableHead>}
                      {isVisible("username") && <TableHead>eBay username</TableHead>}
                      {isVisible("status") && <TableHead>Status</TableHead>}
                      {isVisible("openReturns") && <TableHead className="text-right">Open returns</TableHead>}
                      {isVisible("completedReturns") && <TableHead className="text-right">Completed</TableHead>}
                      {isVisible("totalReturns") && <TableHead className="text-right">Total returns</TableHead>}
                      {isVisible("teamMembers") && <TableHead className="text-right">Team members</TableHead>}
                      {canManageAccounts && <TableHead className="text-right">Actions</TableHead>}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {pageItems.map((acc) => (
                      <TableRow key={acc.id}>
                        <TableCell className="text-sm font-medium">
                          <div className="flex items-center gap-2">
                            <Store aria-hidden="true" className="h-4 w-4 text-muted-foreground" />
                            <span>{acc.accountName}</span>
                          </div>
                        </TableCell>
                        {isVisible("code") && (
                          <TableCell className="font-mono text-xs tabular-nums">
                            {acc.accountCode}
                          </TableCell>
                        )}
                        {isVisible("username") && (
                          <TableCell className="text-sm font-mono text-muted-foreground">
                            @{acc.sellerUsername}
                          </TableCell>
                        )}
                        {isVisible("status") && (
                          <TableCell>
                            {acc.isActive ? (
                              <Badge variant="success">Active</Badge>
                            ) : (
                              <span className="inline-flex items-center text-xs font-medium text-muted-foreground">
                                Inactive
                              </span>
                            )}
                          </TableCell>
                        )}
                        {isVisible("openReturns") && (
                          <TableCell className="text-right font-medium tabular-nums">
                            {acc.activeRmas > 0 ? (
                              <span className="font-medium tabular-nums">
                                {acc.activeRmas}
                              </span>
                            ) : (
                              0
                            )}
                          </TableCell>
                        )}
                        {isVisible("completedReturns") && (
                          <TableCell className="text-right tabular-nums text-muted-foreground">
                            {acc.completedRmas}
                          </TableCell>
                        )}
                        {isVisible("totalReturns") && (
                          <TableCell className="text-right font-medium tabular-nums">
                            {acc.totalRmas}
                          </TableCell>
                        )}
                        {isVisible("teamMembers") && (
                          <TableCell className="text-right">
                            <span className="text-sm tabular-nums text-muted-foreground">{acc.operatorCount}</span>
                          </TableCell>
                        )}
                        {canManageAccounts && (
                          <TableCell className="text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              <Button
                                variant="outline"
                                size="sm"
                                className="gap-1.5"
                                onClick={() => openEditDialog(acc)}
                                aria-label={`Edit ${acc.accountName}`}
                              >
                                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                                Edit
                              </Button>
                              {isAdmin && (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className="text-destructive hover:bg-destructive/10 hover:text-destructive border-destructive/30 px-2"
                                  onClick={() => {
                                    setDeleteAccount(acc);
                                    setDeleteError(null);
                                    setForceDelete(false);
                                  }}
                                  aria-label={`Delete ${acc.accountName}`}
                                >
                                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                </Button>
                              )}
                            </div>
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
                noun="accounts"
                onPageChange={setPage}
              />
              </>
            )}
          </CardContent>
        </Card>

        {/* Add Account Modal */}
        <Dialog open={openModal} onOpenChange={(open) => { if (!submitting) setOpenModal(open); }}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>{editingAccount ? "Edit eBay account" : "Add an eBay account"}</DialogTitle>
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
                <label htmlFor="seller-username" className="mb-1 block text-sm font-medium">eBay username</label>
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
              {editingAccount && (
                <label className="flex items-center gap-2 text-sm font-medium">
                  <Checkbox
                    checked={form.isActive}
                    onChange={(event) => setForm((current) => ({ ...current, isActive: event.target.checked }))}
                  />
                  Account is active
                </label>
              )}
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setOpenModal(false)}>
                  Cancel
                </Button>
                <Button type="submit" isPending={submitting} loadingText="Saving…">
                  {editingAccount ? "Save changes" : "Create account"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
        {/* Delete Account Dialog */}
        <Dialog open={!!deleteAccount} onOpenChange={(open) => { if (!open) setDeleteAccount(null); }}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Delete eBay account</DialogTitle>
              <DialogDescription>
                Are you sure you want to permanently delete &quot;{deleteAccount?.accountName}&quot; ({deleteAccount?.accountCode})?
              </DialogDescription>
            </DialogHeader>
            {deleteAccount && deleteAccount.totalRmas > 0 && (
              <div className="rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-600 dark:text-amber-400">
                This account currently has {deleteAccount.totalRmas} return record(s).
              </div>
            )}
            {deleteError && (
              <div className="space-y-3">
                <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
                  {deleteError}
                </p>
                {deleteAccount && deleteAccount.totalRmas > 0 && (
                  <label className="flex items-center gap-2 text-sm font-medium text-destructive cursor-pointer">
                    <Checkbox
                      checked={forceDelete}
                      onChange={(e) => setForceDelete(e.target.checked)}
                    />
                    I understand: force delete this account and its associated test returns
                  </label>
                )}
              </div>
            )}
            <DialogFooter className="gap-2">
              <Button type="button" variant="outline" onClick={() => setDeleteAccount(null)} disabled={deletingAccount}>
                Cancel
              </Button>
              <Button
                type="button"
                variant="destructive"
                onClick={handleDeleteAccount}
                isPending={deletingAccount}
                loadingText="Deleting…"
              >
                Delete account
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </AppShell>
  );
}
