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
import { Plus, Store, Search } from "lucide-react";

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
  const [accounts, setAccounts] = React.useState<EbayAccount[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [search, setSearch] = React.useState("");
  const [openModal, setOpenModal] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);

  // New account form state
  const [form, setForm] = React.useState({
    accountName: "",
    accountCode: "",
    sellerUsername: "",
    notes: "",
  });

  const fetchAccounts = React.useCallback(async () => {
    try {
      setLoading(true);
      const res = await fetch("/api/accounts");
      if (res.ok) {
        const data = await res.json();
        setAccounts(data.accounts || []);
      }
    } catch (e) {
      console.error("Failed to load accounts:", e);
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    fetchAccounts();
  }, [fetchAccounts]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await fetch("/api/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      if (res.ok) {
        setOpenModal(false);
        setForm({ accountName: "", accountCode: "", sellerUsername: "", notes: "" });
        fetchAccounts();
      } else {
        const err = await res.json();
        alert(err.error || "Failed to create account");
      }
    } catch (e) {
      console.error("Failed to create account:", e);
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
      <div className="flex flex-col gap-6 max-w-6xl mx-auto">
        <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">eBay Accounts</h1>
            <p className="text-sm text-muted-foreground mt-1">
              Multi-account eBay seller identities, returns tracking, and assigned operator scopes.
            </p>
          </div>
          <Button onClick={() => setOpenModal(true)} className="flex items-center gap-1.5">
            <Plus className="h-4 w-4" />
            <span>Add eBay Account</span>
          </Button>
        </div>

        {/* Search Input */}
        <div className="flex items-center gap-2 max-w-sm">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search eBay accounts"
              placeholder="Filter by account name, code, or username..."
              className="pl-9 h-9"
            />
          </div>
        </div>

        {/* Accounts Table */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base font-semibold">
              eBay Accounts ({filtered.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {loading ? (
              <div className="p-8 text-center text-sm text-muted-foreground">
                Loading accounts...
              </div>
            ) : filtered.length === 0 ? (
              <div className="p-12 text-center">
                <Store className="h-8 w-8 text-muted-foreground mx-auto mb-2 opacity-50" />
                <p className="font-medium text-sm">No accounts found</p>
                <p className="text-xs text-muted-foreground mt-1">
                  No eBay accounts match your query or you are not assigned to any accounts.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Account Name</TableHead>
                      <TableHead>Code</TableHead>
                      <TableHead>Seller Username</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Active RMAs</TableHead>
                      <TableHead className="text-right">Completed</TableHead>
                      <TableHead className="text-right">Total RMAs</TableHead>
                      <TableHead className="text-right">Assigned Operators</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filtered.map((acc) => (
                      <TableRow key={acc.id} className="hover:bg-muted/40">
                        <TableCell className="font-semibold text-sm">
                          <div className="flex items-center gap-2">
                            <Store className="h-4 w-4 text-primary" />
                            <span>{acc.accountName}</span>
                          </div>
                        </TableCell>
                        <TableCell className="font-mono text-xs font-semibold">
                          {acc.accountCode}
                        </TableCell>
                        <TableCell className="text-sm font-mono text-muted-foreground">
                          @{acc.sellerUsername}
                        </TableCell>
                        <TableCell>
                          {acc.isActive ? (
                            <Badge variant="success" className="text-[10px]">
                              ACTIVE
                            </Badge>
                          ) : (
                            <Badge variant="outline" className="text-[10px]">
                              INACTIVE
                            </Badge>
                          )}
                        </TableCell>
                        <TableCell className="text-right font-semibold">
                          {acc.activeRmas > 0 ? (
                            <span className="text-blue-600 dark:text-blue-400 font-bold">
                              {acc.activeRmas}
                            </span>
                          ) : (
                            0
                          )}
                        </TableCell>
                        <TableCell className="text-right text-muted-foreground">
                          {acc.completedRmas}
                        </TableCell>
                        <TableCell className="text-right font-medium">
                          {acc.totalRmas}
                        </TableCell>
                        <TableCell className="text-right">
                          <Badge variant="secondary" className="text-[10px]">
                            {acc.operatorCount} Users
                          </Badge>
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
              <DialogTitle>Add New eBay Seller Account</DialogTitle>
            </DialogHeader>
            <form onSubmit={handleCreate} className="space-y-4">
              <div>
                <label htmlFor="account-name" className="mb-1 block text-xs font-medium">Account Name</label>
                <Input
                  id="account-name"
                  required
                  placeholder="e.g. TX Parts Direct"
                  value={form.accountName}
                  onChange={(e) => setForm({ ...form, accountName: e.target.value })}
                />
              </div>
              <div>
                <label htmlFor="account-code" className="mb-1 block text-xs font-medium">Account Code</label>
                <Input
                  id="account-code"
                  required
                  placeholder="e.g. TXP-DIR"
                  value={form.accountCode}
                  onChange={(e) => setForm({ ...form, accountCode: e.target.value })}
                />
              </div>
              <div>
                <label htmlFor="seller-username" className="mb-1 block text-xs font-medium">eBay Seller Username</label>
                <Input
                  id="seller-username"
                  required
                  placeholder="e.g. txparts_direct"
                  value={form.sellerUsername}
                  onChange={(e) => setForm({ ...form, sellerUsername: e.target.value })}
                />
              </div>
              <div>
                <label htmlFor="account-notes" className="mb-1 block text-xs font-medium">Notes (Optional)</label>
                <Input
                  id="account-notes"
                  placeholder="Internal account notes"
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                />
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setOpenModal(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={submitting}>
                  {submitting ? "Creating..." : "Create Account"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </div>
    </AppShell>
  );
}
