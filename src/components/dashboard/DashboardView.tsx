"use client";

import React from "react";
import Link from "next/link";
import { AppShell } from "@/components/layout/AppShell";
import { authClient } from "@/lib/auth/auth-client";
import type { ResourceLoadState } from "@/lib/ui/resource-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { RmaStatusBadge } from "@/components/rma/RmaStatusBadge";
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from "@/components/ui/table";
import {
  Shield,
  RotateCcw,
  AlertCircle,
  Truck,
  Send,
  Boxes,
  ExternalLink,
  ClipboardCheck,
  RefreshCw,
  TrendingUp,
} from "lucide-react";
import { useRouter } from "next/navigation";
import type { ManagementDashboardMetrics, WorkQueuesData } from "@/lib/dashboard/service";

interface DashboardViewProps {
  userRole: string;
  userEmail: string;
  assignedAccountsCount: number;
}

const dashboardTabs = [
  { id: "overview", label: "Overview", icon: Shield },
  { id: "ebay", label: "eBay queue", icon: RotateCcw },
  { id: "receiving", label: "Receiving", icon: Truck },
  { id: "inspector", label: "Inspection", icon: ClipboardCheck },
  { id: "inventory", label: "Inventory", icon: Boxes },
  { id: "shipping", label: "Shipping", icon: Send },
] as const;

type DashboardTab = (typeof dashboardTabs)[number]["id"];

const ROLE_DASHBOARD_TABS: Record<string, DashboardTab> = {
  EBAY_Account_OPERATOR: "ebay",
  RECEIVING_OPERATOR: "receiving",
  INSPECTOR: "inspector",
  INVENTORY_CONTROLLER: "inventory",
  SHIPPING_OPERATOR: "shipping",
};

const ALL_DASHBOARD_TABS_ROLES = new Set([
  "SUPER_ADMIN",
  "OPERATIONS_MANAGER",
  "VIEWER_AUDITOR",
]);

function formatStatus(status: string) {
  const label = status.replace(/_/g, " ").toLowerCase();
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export function DashboardView({
  userRole,
  userEmail,
  assignedAccountsCount,
}: DashboardViewProps) {
  const router = useRouter();
  const [metrics, setMetrics] = React.useState<ManagementDashboardMetrics | null>(null);
  const [queues, setQueues] = React.useState<WorkQueuesData | null>(null);
  const [loadState, setLoadState] = React.useState<ResourceLoadState>({ status: "loading" });
  const loading = loadState.status === "loading";
  const dataUnavailable = loadState.status === "unavailable" || loadState.status === "restricted";
  const [activeTab, setActiveTab] = React.useState<DashboardTab>("overview");
  const canViewAllDashboardTabs = ALL_DASHBOARD_TABS_ROLES.has(userRole);
  const visibleDashboardTabs = dashboardTabs.filter(
    (tab) => tab.id === "overview" || canViewAllDashboardTabs || ROLE_DASHBOARD_TABS[userRole] === tab.id
  );
  const canViewDispositionMetrics = [
    "SUPER_ADMIN",
    "OPERATIONS_MANAGER",
    "EBAY_Account_OPERATOR",
    "INSPECTOR",
    "VIEWER_AUDITOR",
  ].includes(userRole);
  const canViewShippingMetrics = [
    "SUPER_ADMIN",
    "OPERATIONS_MANAGER",
    "EBAY_Account_OPERATOR",
    "SHIPPING_OPERATOR",
    "VIEWER_AUDITOR",
  ].includes(userRole);
  const canCreateRma = ["SUPER_ADMIN", "OPERATIONS_MANAGER", "EBAY_Account_OPERATOR"].includes(userRole);

  const fetchDashboardData = React.useCallback(async () => {
    try {
      setLoadState({ status: "loading" });
      const res = await fetch("/api/dashboard");
      if (!res.ok) throw new Error("Dashboard request failed.");

      const json = await res.json();
      setMetrics(json.metrics || null);
      setQueues(json.queues || null);
      setLoadState({ status: "ready" });
    } catch (error) {
      console.error("Dashboard fetch error:", error);
      setMetrics(null);
      setQueues(null);
      setLoadState({ status: "unavailable" });
    }
  }, []);

  React.useEffect(() => {
    fetchDashboardData();
  }, [fetchDashboardData]);

  // Set default tab based on user's role
  React.useEffect(() => {
    if (userRole === "EBAY_Account_OPERATOR") setActiveTab("ebay");
    else if (userRole === "RECEIVING_OPERATOR") setActiveTab("receiving");
    else if (userRole === "INSPECTOR") setActiveTab("inspector");
    else if (userRole === "INVENTORY_CONTROLLER") setActiveTab("inventory");
    else if (userRole === "SHIPPING_OPERATOR") setActiveTab("shipping");
    else setActiveTab("overview");
  }, [userRole]);

  const handleLogout = async () => {
    try {
      await authClient.signOut();
    } catch (e) {
      console.warn("Logout error:", e);
    }
    router.push("/login");
  };

  const accountReturnMax = Math.max(1, ...(metrics?.accountDistribution || []).map((account) => account.count));

  return (
    <AppShell
      userRole={userRole}
      userEmail={userEmail}
      assignedAccountsCount={assignedAccountsCount}
      onLogout={handleLogout}
    >
      <div className="mx-auto w-full max-w-7xl space-y-6">
        {/* Header row */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-3xl font-medium tracking-tight text-foreground">
              Operations overview
            </h1>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={fetchDashboardData}
            disabled={loading}
            className="gap-2 rounded-lg text-sm shadow-xs transition-colors hover:bg-muted"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </Button>
        </div>

        {dataUnavailable && (
          <div role="alert" className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-300">
            <AlertCircle aria-hidden="true" className="h-4 w-4 shrink-0" />
            <span>We couldn't load the dashboard. Try refreshing the page.</span>
          </div>
        )}

        {/* Unified Operations Metrics & Warehouse Flow (No disconnected tiles) */}
        <div className="overflow-hidden rounded-2xl border border-border/70 bg-card/60 shadow-xs backdrop-blur-sm transition-all">
          {/* Top 4 KPI Metrics in a unified row */}
          <div className={`grid grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-border/60 ${canViewDispositionMetrics ? "lg:grid-cols-4" : "lg:grid-cols-3"}`}>
            {/* Metric 1: Active RMAs */}
            <div className="group relative p-5 transition-colors hover:bg-blue-500/[0.03]">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Active RMAs</span>
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-blue-500/10 text-blue-600 ring-1 ring-blue-500/20 dark:text-blue-400">
                  <RotateCcw className="h-3.5 w-3.5" />
                </span>
              </div>
              <div className="mt-3 text-3xl font-bold tabular-nums text-foreground tracking-tight" data-testid="kpi-active-rmas">
                {loading ? "…" : dataUnavailable ? "—" : metrics?.totalActiveRmas ?? 0}
              </div>
            </div>

            {/* Metric 2: Quarantine stock */}
            <div className="group relative p-5 transition-colors hover:bg-amber-500/[0.03]">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Quarantine stock</span>
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-500/10 text-amber-600 ring-1 ring-amber-500/20 dark:text-amber-400">
                  <AlertCircle className="h-3.5 w-3.5" />
                </span>
              </div>
              <div className="mt-3 text-3xl font-bold tabular-nums text-foreground tracking-tight" data-testid="kpi-quarantine">
                {loading ? "…" : dataUnavailable ? "—" : <>{metrics?.quarantineUnits ?? 0} <span className="text-base font-normal text-muted-foreground">units</span></>}
              </div>
            </div>

            {/* Metric 3: Pending dispositions */}
            {canViewDispositionMetrics && (
              <div className="group relative p-5 transition-colors hover:bg-purple-500/[0.03]">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Pending dispositions</span>
                  <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-purple-500/10 text-purple-600 ring-1 ring-purple-500/20 dark:text-purple-400">
                    <ClipboardCheck className="h-3.5 w-3.5" />
                  </span>
                </div>
                <div className="mt-3 text-3xl font-bold tabular-nums text-foreground tracking-tight" data-testid="kpi-pending-disp">
                  {loading ? "…" : dataUnavailable ? "—" : metrics?.pendingDispositions ?? 0}
                </div>
              </div>
            )}

            {/* Metric 4: Available stock */}
            <div className="group relative p-5 transition-colors hover:bg-emerald-500/[0.03]">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Available stock</span>
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-600 ring-1 ring-emerald-500/20 dark:text-emerald-400">
                  <Boxes className="h-3.5 w-3.5" />
                </span>
              </div>
              <div className="mt-3 text-3xl font-bold tabular-nums text-foreground tracking-tight" data-testid="kpi-available-stock">
                {loading ? "…" : dataUnavailable ? "—" : <>{metrics?.availableStockUnits ?? 0} <span className="text-base font-normal text-muted-foreground">units</span></>}
              </div>
            </div>
          </div>

          {/* Connected Warehouse Activity Strip */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 bg-muted/20 px-5 py-3">
            <span className="text-xs font-medium text-foreground">Today&apos;s Warehouse Activity</span>
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="flex items-center gap-2 rounded-lg bg-blue-500/10 px-3 py-1 text-xs font-medium text-blue-700 dark:text-blue-300 ring-1 ring-blue-500/20">
                <Truck className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                <span className="font-semibold tabular-nums" data-testid="kpi-intake-today">
                  {loading ? "…" : dataUnavailable ? "—" : metrics?.intakeToday ?? 0}
                </span>
                <span>New returns</span>
              </div>
              {canViewShippingMetrics && (
                <div className="flex items-center gap-2 rounded-lg bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-300 ring-1 ring-emerald-500/20">
                  <Send className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span className="font-semibold tabular-nums" data-testid="kpi-dispatched-today">
                    {loading ? "…" : dataUnavailable ? "—" : metrics?.dispatchedToday ?? 0}
                  </span>
                  <span>Dispatched</span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Role Work Queue Navigation Tabs */}
        <div className="flex items-center gap-1.5 border-b pb-2 overflow-x-auto">
          {visibleDashboardTabs.map((tab) => {
            const Icon = tab.icon;
            const isTabActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                aria-pressed={isTabActive}
                className={`flex shrink-0 items-center gap-2 rounded-lg px-3.5 py-1.5 text-xs font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  isTabActive
                    ? "bg-primary text-primary-foreground shadow-xs"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* TAB 1: Consolidated Overview */}
        {activeTab === "overview" && (
          <div className="tab-content-enter grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.5fr)_minmax(20rem,1fr)]">
            {/* Recent Active RMAs Section */}
            <div className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-xs">
              <div className="flex items-center justify-between border-b border-border/60 px-5 py-3.5">
                <h2 className="text-sm font-semibold text-foreground">Recent returns</h2>
                <Button asChild variant="ghost" size="sm" className="h-8 gap-1 text-xs text-muted-foreground hover:text-foreground">
                  <Link href="/rma">
                    <span>View all</span>
                    <ExternalLink className="h-3 w-3" />
                  </Link>
                </Button>
              </div>
              <div className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="text-xs">RMA number</TableHead>
                      <TableHead className="text-xs">Account</TableHead>
                      <TableHead className="text-xs">Buyer</TableHead>
                      <TableHead className="text-xs">Status</TableHead>
                      <TableHead className="text-right text-xs">Open</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(metrics?.recentActiveRmas || []).length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={5} className="py-12 text-center">
                          <div className="flex flex-col items-center gap-2">
                            <span className="flex h-10 w-10 items-center justify-center rounded-full bg-blue-500/10 text-blue-600">
                              <RotateCcw aria-hidden="true" className="h-5 w-5" />
                            </span>
                            <p className="text-sm text-muted-foreground">No active returns</p>
                            {canCreateRma && (
                              <Button asChild variant="outline" size="sm" className="mt-2 rounded-lg text-xs">
                                <Link href="/rma/new">Create a return</Link>
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    ) : (
                      metrics?.recentActiveRmas.map((r) => (
                        <TableRow key={r.id} className="transition-colors hover:bg-muted/40">
                          <TableCell className="font-mono text-xs font-semibold text-foreground">
                            {r.rmaNumber}
                          </TableCell>
                          <TableCell className="text-xs font-medium text-muted-foreground">{r.accountName || "Not available"}</TableCell>
                          <TableCell className="text-xs text-muted-foreground">{r.buyerUsername}</TableCell>
                          <TableCell>
                            <RmaStatusBadge status={r.status} />
                          </TableCell>
                          <TableCell className="text-right">
                            <Button asChild variant="ghost" size="sm" className="h-8 w-8 p-0 rounded-lg text-muted-foreground hover:text-foreground">
                              <Link href={`/rma/${r.id}`} aria-label={`Open return ${r.rmaNumber}`}>
                                <ExternalLink className="h-4 w-4" />
                              </Link>
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
            </div>

            {/* Account Return Distribution & Disposition Breakdown */}
            <div className="space-y-6">
              {/* Returns by eBay seller account */}
              <div className="overflow-hidden rounded-2xl border border-border/70 bg-card p-5 shadow-xs">
                <div className="pb-4">
                  <h2 className="text-sm font-semibold text-foreground">Returns by eBay seller account</h2>
                </div>
                <div>
                  {(metrics?.accountDistribution || []).length === 0 ? (
                    <p className="py-4 text-center text-xs text-muted-foreground">Account activity will show here once returns come in.</p>
                  ) : (
                    <div className="space-y-3.5">
                      {(metrics?.accountDistribution || []).map((acc) => (
                        <div key={acc.accountName} className="space-y-1.5">
                          <div className="flex items-baseline justify-between gap-3 text-xs">
                            <span className="truncate font-medium text-foreground">{acc.accountName}</span>
                            <span className="shrink-0 rounded-md bg-muted/70 px-2 py-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
                              {acc.count} {acc.count === 1 ? "return" : "returns"}
                            </span>
                          </div>
                          <div className="h-2 overflow-hidden rounded-full bg-muted/60">
                            <div
                              className="h-full w-full origin-left rounded-full bg-gradient-to-r from-blue-600 via-indigo-600 to-sky-500 transition-transform duration-500"
                              style={{ transform: `scaleX(${Math.max(0.04, acc.count / accountReturnMax)})` }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Disposition Channel Split */}
              {canViewDispositionMetrics && (
                <div className="overflow-hidden rounded-2xl border border-border/70 bg-card p-5 shadow-xs">
                  <div className="pb-4">
                    <h2 className="text-sm font-semibold text-foreground">Disposition by destination</h2>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                    {(metrics?.dispositionSplits || []).map((d) => {
                      const channel = d.channel.toUpperCase();
                      const isScrap = channel.includes("SCRAP");
                      const isReturn = channel.includes("RETURN");
                      const isRestock = channel.includes("RESTOCK");

                      const colorClasses = isScrap
                        ? "bg-red-500/10 text-red-700 dark:text-red-300 border-red-500/20"
                        : isReturn
                          ? "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/20"
                          : isRestock
                            ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/20"
                            : "bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-500/20";

                      return (
                        <div key={d.channel} className={`rounded-xl border p-3 transition-colors ${colorClasses}`}>
                          <span className="block text-xs font-medium truncate">
                            {formatStatus(d.channel)}
                          </span>
                          <span className="mt-2 block text-2xl font-bold tabular-nums text-foreground">{d.totalUnits}</span>
                          <span className="text-[11px] opacity-75">{d.totalUnits === 1 ? "unit" : "units"}</span>
                        </div>
                      );
                    })}
                    {(metrics?.dispositionSplits || []).length === 0 && (
                      <p className="col-span-full py-4 text-center text-xs text-muted-foreground">
                        Totals will show here once inspections are approved.
                      </p>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: eBay Operator Work Queue */}
        {activeTab === "ebay" && (
          <div className="tab-content-enter space-y-6">
            <div className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-xs">
              <div className="border-b border-border/60 px-5 py-3.5">
                <h2 className="text-sm font-semibold text-foreground">
                  Draft returns to review ({queues?.ebayOperator?.draftRmas?.length || 0})
                </h2>
              </div>
              <div className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>RMA #</TableHead>
                      <TableHead>Account</TableHead>
                      <TableHead>Buyer</TableHead>
                      <TableHead>Reason</TableHead>
                      <TableHead className="text-right">Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(queues?.ebayOperator?.draftRmas || []).map((r: any) => (
                      <TableRow key={r.id}>
                        <TableCell className="font-mono text-xs font-semibold">{r.rmaNumber}</TableCell>
                        <TableCell className="text-xs">{r.accountName}</TableCell>
                        <TableCell className="text-xs">{r.buyerUsername}</TableCell>
                        <TableCell className="text-xs">{r.reasonCategory}</TableCell>
                        <TableCell className="text-right">
                          <Button asChild size="sm" variant="outline" className="h-8 rounded-lg text-xs">
                            <Link href={`/rma/${r.id}`}>Review return</Link>
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                    {(queues?.ebayOperator?.draftRmas || []).length === 0 && (
                      <TableRow>
                        <TableCell colSpan={5} className="py-6 text-center text-xs text-muted-foreground">
                          No draft returns need review right now.
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </div>
            </div>

            <div className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-xs">
              <div className="border-b border-border/60 px-5 py-3.5">
                <h2 className="text-sm font-semibold text-foreground">
                  Returns on the way back ({queues?.ebayOperator?.inTransitRmas?.length || 0})
                </h2>
              </div>
              <div className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>RMA #</TableHead>
                      <TableHead>Account</TableHead>
                      <TableHead>Carrier and tracking</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(queues?.ebayOperator?.inTransitRmas || []).map((r: any) => (
                      <TableRow key={r.id}>
                        <TableCell className="font-mono text-xs font-semibold">{r.rmaNumber}</TableCell>
                        <TableCell className="text-xs">{r.accountName}</TableCell>
                        <TableCell className="font-mono text-xs">{r.carrier} - {r.trackingNumber || "Not available"}</TableCell>
                        <TableCell>
                          <RmaStatusBadge status={r.status} />
                        </TableCell>
                        <TableCell className="text-right">
                          <Button asChild size="sm" variant="ghost" className="h-8 rounded-lg text-xs">
                            <Link href={`/rma/${r.id}`}>View return</Link>
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                    {(queues?.ebayOperator?.inTransitRmas || []).length === 0 && (
                      <TableRow>
                        <TableCell colSpan={5} className="py-6 text-center text-xs text-muted-foreground">
                          No returns are on the way right now.
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: Receiving Dock Work Queue */}
        {activeTab === "receiving" && (
          <div className="tab-content-enter space-y-6">
            <div className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-xs">
              <div className="border-b border-border/60 px-5 py-3.5">
                <h2 className="text-sm font-semibold text-foreground">
                  Packages expected ({queues?.receiving?.expectedInbound?.length || 0})
                </h2>
              </div>
              <div className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>RMA #</TableHead>
                      <TableHead>Account</TableHead>
                      <TableHead>Carrier and tracking</TableHead>
                      <TableHead className="text-right">Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(queues?.receiving?.expectedInbound || []).map((r: any) => (
                      <TableRow key={r.id}>
                        <TableCell className="font-mono text-xs font-semibold">{r.rmaNumber}</TableCell>
                        <TableCell className="text-xs">{r.accountName}</TableCell>
                        <TableCell className="font-mono text-xs">{r.carrier} - {r.trackingNumber || "Not available"}</TableCell>
                        <TableCell className="text-right">
                          <Button asChild size="sm" className="h-8 rounded-lg text-xs">
                            <Link href={`/receiving/${r.id}`}>Receive package</Link>
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                    {(queues?.receiving?.expectedInbound || []).length === 0 && (
                      <TableRow>
                        <TableCell colSpan={4} className="py-6 text-center text-xs text-muted-foreground">
                          No packages are waiting to be received.
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </div>
            </div>

            <div className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-xs">
              <div className="border-b border-border/60 px-5 py-3.5">
                <h2 className="text-sm font-semibold text-foreground">
                  Receiving issues to review ({queues?.receiving?.discrepantPackages?.length || 0})
                </h2>
              </div>
              <div className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>SKU</TableHead>
                      <TableHead>Expected</TableHead>
                      <TableHead>Received</TableHead>
                      <TableHead>Discrepancy</TableHead>
                      <TableHead>Notes</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(queues?.receiving?.discrepantPackages || []).map((d: any) => (
                      <TableRow key={d.id}>
                        <TableCell className="font-mono text-xs font-semibold">{d.sku}</TableCell>
                        <TableCell className="text-xs">{d.expectedQuantity}</TableCell>
                        <TableCell className="text-xs">{d.receivedQuantity}</TableCell>
                        <TableCell>
                          <Badge variant="destructive" className="rounded-md text-xs font-medium">
                            {formatStatus(d.discrepancyType)}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">{d.notes || "None"}</TableCell>
                      </TableRow>
                    ))}
                    {(queues?.receiving?.discrepantPackages || []).length === 0 && (
                      <TableRow>
                        <TableCell colSpan={5} className="py-6 text-center text-xs text-muted-foreground">
                          No receiving issues to review.
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </div>
            </div>
          </div>
        )}

        {/* TAB 4: Inspector Work Queue */}
        {activeTab === "inspector" && (
          <div className="tab-content-enter space-y-6">
            <div className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-xs">
              <div className="border-b border-border/60 px-5 py-3.5">
                <h2 className="text-sm font-semibold text-foreground">
                  Returns ready to inspect ({queues?.inspector?.readyForInspection?.length || 0})
                </h2>
              </div>
              <div className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>RMA #</TableHead>
                      <TableHead>Account</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(queues?.inspector?.readyForInspection || []).map((r: any) => (
                      <TableRow key={r.id}>
                        <TableCell className="font-mono text-xs font-semibold">{r.rmaNumber}</TableCell>
                        <TableCell className="text-xs">{r.accountName}</TableCell>
                        <TableCell>
                          <RmaStatusBadge status={r.status} />
                        </TableCell>
                        <TableCell className="text-right">
                          <Button asChild size="sm" className="h-8 rounded-lg text-xs">
                            <Link href={`/inspection/${r.id}`}>Start inspection</Link>
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                    {(queues?.inspector?.readyForInspection || []).length === 0 && (
                      <TableRow>
                        <TableCell colSpan={4} className="py-6 text-center text-xs text-muted-foreground">
                          No returns are waiting for inspection.
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </div>
            </div>
          </div>
        )}

        {/* TAB 5: Inventory Controller Work Queue */}
        {activeTab === "inventory" && (
          <div className="tab-content-enter space-y-6">
            <div className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-xs">
              <div className="border-b border-border/60 px-5 py-3.5">
                <h2 className="text-sm font-semibold text-foreground">
                  Approved items waiting to be restocked ({queues?.inventoryController?.approvedRestock?.length || 0})
                </h2>
              </div>
              <div className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Item ID</TableHead>
                      <TableHead>Quantity</TableHead>
                      <TableHead>Grade</TableHead>
                      <TableHead>Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(queues?.inventoryController?.approvedRestock || []).map((i: any) => (
                      <TableRow key={i.id}>
                        <TableCell className="font-mono text-xs font-semibold">{i.id.slice(0, 8)}</TableCell>
                        <TableCell className="text-sm font-medium tabular-nums">{i.quantity} units</TableCell>
                        <TableCell>
                          <Badge variant="secondary" className="rounded-md text-xs font-normal">
                            {i.conditionGrade || "STD"}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          Waiting for stock update
                        </TableCell>
                      </TableRow>
                    ))}
                    {(queues?.inventoryController?.approvedRestock || []).length === 0 && (
                      <TableRow>
                        <TableCell colSpan={4} className="py-6 text-center text-xs text-muted-foreground">
                          No approved items are waiting to be restocked.
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </div>
            </div>

            <div className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-xs">
              <div className="border-b border-border/60 px-5 py-3.5">
                <h2 className="text-sm font-semibold text-foreground">
                  Items marked for disposal ({queues?.inventoryController?.scrapPending?.length || 0})
                </h2>
              </div>
              <div className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Item ID</TableHead>
                      <TableHead>Quantity</TableHead>
                      <TableHead>Reason for disposal</TableHead>
                      <TableHead className="text-right">Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(queues?.inventoryController?.scrapPending || []).map((s: any) => (
                      <TableRow key={s.id}>
                        <TableCell className="font-mono text-xs font-semibold">{s.id.slice(0, 8)}</TableCell>
                        <TableCell className="text-sm font-medium tabular-nums text-destructive">{s.quantity} units</TableCell>
                        <TableCell className="text-xs">{s.scrapReason || "Unspecified"}</TableCell>
                        <TableCell className="text-right">
                          <Button asChild size="sm" variant="outline" className="h-8 rounded-lg text-xs">
                            <Link href={`/disposition/${s.approvalId}`}>Review disposition</Link>
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                    {(queues?.inventoryController?.scrapPending || []).length === 0 && (
                      <TableRow>
                        <TableCell colSpan={4} className="py-6 text-center text-xs text-muted-foreground">
                          No items are waiting for disposal.
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </div>
            </div>
          </div>
        )}

        {/* TAB 6: Shipping Operator Work Queue */}
        {activeTab === "shipping" && (
          <div className="tab-content-enter space-y-6">
            <div className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-xs">
              <div className="border-b border-border/60 px-5 py-3.5">
                <h2 className="text-sm font-semibold text-foreground">
                  Shipments to prepare ({queues?.shippingOperator?.openShipments?.length || 0})
                </h2>
              </div>
              <div className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Shipment #</TableHead>
                      <TableHead>Customer</TableHead>
                      <TableHead>Carrier</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(queues?.shippingOperator?.openShipments || []).map((s: any) => (
                      <TableRow key={s.id}>
                        <TableCell className="font-mono text-xs font-semibold">{s.shipmentNumber}</TableCell>
                        <TableCell className="text-xs">{s.customerName}</TableCell>
                        <TableCell className="text-xs">{s.carrier || "Standard"}</TableCell>
                        <TableCell>
                          <RmaStatusBadge status={s.status} />
                        </TableCell>
                        <TableCell className="text-right">
                          <Button asChild size="sm" className="h-8 rounded-lg text-xs">
                            <Link href={`/shipping/${s.id}`}>Start picking</Link>
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                    {(queues?.shippingOperator?.openShipments || []).length === 0 && (
                      <TableRow>
                        <TableCell colSpan={5} className="py-6 text-center text-xs text-muted-foreground">
                          No shipments are waiting to be picked.
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </div>
            </div>

            <div className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-xs">
              <div className="border-b border-border/60 px-5 py-3.5">
                <h2 className="text-sm font-semibold text-foreground">
                  Packed shipments ready to ship ({queues?.shippingOperator?.readyForDispatch?.length || 0})
                </h2>
              </div>
              <div className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Shipment #</TableHead>
                      <TableHead>Customer</TableHead>
                      <TableHead>Carrier & Tracking</TableHead>
                      <TableHead className="text-right">Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(queues?.shippingOperator?.readyForDispatch || []).map((s: any) => (
                      <TableRow key={s.id}>
                        <TableCell className="font-mono text-xs font-semibold">{s.shipmentNumber}</TableCell>
                        <TableCell className="text-xs">{s.customerName}</TableCell>
                        <TableCell className="font-mono text-xs">{s.carrier} - {s.trackingNumber || "Not available"}</TableCell>
                        <TableCell className="text-right">
                          <Button asChild size="sm" variant="success" className="h-8 rounded-lg text-xs">
                            <Link href={`/shipping/${s.id}`}>Open shipment</Link>
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                    {(queues?.shippingOperator?.readyForDispatch || []).length === 0 && (
                      <TableRow>
                        <TableCell colSpan={4} className="py-6 text-center text-xs text-muted-foreground">
                          No shipments are ready to hand off to a carrier.
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </div>
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}
