"use client";

import { workflowFetch } from "@/lib/ui/use-workflow-alerts";

import * as React from "react";
import Link from "next/link";
import { AppShell } from "@/components/layout/AppShell";
import { useUserPermission } from "@/components/layout/RoleContext";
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
import { SearchableSelect } from "@/components/ui/searchable-select";
import {
  FileBarChart2,
  Download,
  Printer,
  Filter,
  FileSpreadsheet,
  Search,
  TrendingUp,
  Package,
  RotateCcw,
  Building2,
  Clock,
  Users,
  Bell,
  AlertTriangle,
  ExternalLink,
  ShieldAlert,
} from "lucide-react";
import type { ReportColumn } from "@/lib/reports/builder";
import type { ReportsAnalyticsData } from "@/lib/reports/analytics";
import type { StaleInventoryItem, StaleInventorySummary } from "@/lib/inventory/stale-inventory-monitor";
import type { UserActivityRecord, UserActivitySummary } from "@/lib/reports/user-activity";
import { ReportsTrendChart } from "@/components/reports/ReportsTrendChart";
import { ReportsDonutChart } from "@/components/reports/ReportsDonutChart";
import {
  TablePagination,
  useClientPagination,
} from "@/components/ui/table-controls";
import { DateRangePicker } from "@/components/ui/date-range-picker";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { formatReportValue } from "@/lib/ui/display-labels";
import { getResourceLoadError, type ResourceLoadState } from "@/lib/ui/resource-state";
import { cn } from "@/lib/utils";
import { Skeleton, TableSkeletonRows } from "@/components/ui/skeleton";
import { useStickyState } from "@/lib/ui/use-sticky-state";
import { toast } from "sonner";

interface ReportItem {
  id: string;
  title: string;
  category: "RMA" | "INVENTORY" | "SHIPPING" | "DISPOSITION" | "GOVERNANCE";
  columns: ReportColumn[];
}

const REPORT_CATEGORIES: { id: ReportItem["category"]; label: string }[] = [
  { id: "RMA", label: "Returns" },
  { id: "DISPOSITION", label: "Item checks and processing" },
  { id: "INVENTORY", label: "Stock" },
  { id: "SHIPPING", label: "Shipping" },
  { id: "GOVERNANCE", label: "Issues and team activity" },
];

const DEFAULT_REPORT_ITEMS: ReportItem[] = [
  // Returns
  { id: "rma-master", title: "Returns overview", category: "RMA", columns: [] },
  { id: "account-summary", title: "Returns by eBay account", category: "RMA", columns: [] },
  { id: "monthly-trend", title: "Monthly returns", category: "RMA", columns: [] },
  { id: "sku-returns", title: "Returns by product & listing prices", category: "RMA", columns: [] },
  { id: "return-reasons", title: "Return reasons", category: "RMA", columns: [] },
  { id: "aging-report", title: "Returns and items on hold", category: "RMA", columns: [] },
  // Item checks and processing
  { id: "item-performance", title: "Item check results", category: "DISPOSITION", columns: [] },
  { id: "disposition-summary", title: "Item processing", category: "DISPOSITION", columns: [] },
  { id: "restock-log", title: "Items returned to stock", category: "DISPOSITION", columns: [] },
  { id: "scrap-log", title: "Items approved for disposal", category: "DISPOSITION", columns: [] },
  { id: "vendor-returns", title: "Returns to suppliers", category: "DISPOSITION", columns: [] },
  { id: "vendor-credits", title: "Supplier credits", category: "DISPOSITION", columns: [] },
  { id: "relisting-log", title: "Items listed again on eBay", category: "DISPOSITION", columns: [] },
  // Stock
  { id: "current-balances", title: "Current stock", category: "INVENTORY", columns: [] },
  { id: "movement-ledger", title: "Stock changes", category: "INVENTORY", columns: [] },
  // Shipping
  { id: "dispatch-log", title: "Shipments sent", category: "SHIPPING", columns: [] },
  { id: "shipment-history", title: "Shipment history", category: "SHIPPING", columns: [] },
  // Issues and team activity
  { id: "discrepancies", title: "Items that need attention", category: "GOVERNANCE", columns: [] },
  { id: "workload-report", title: "Team activity", category: "GOVERNANCE", columns: [] },
];

const countFormat = new Intl.NumberFormat();
const currencyFormat = new Intl.NumberFormat(undefined, {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

function formatMoney(cents: number | undefined | null) {
  if (cents == null) return "—";
  return currencyFormat.format(cents / 100);
}

function formatReportLabel(value: string) {
  return value.replace(/^./, (letter) => letter.toUpperCase()).replace(/\bebay\b/gi, "eBay");
}

function isCurrencyKey(key: string) {
  const k = key.toLowerCase();
  return (
    k.includes("price") ||
    k.includes("cost") ||
    k.includes("value") ||
    k.includes("cents") ||
    k.includes("amount") ||
    k.includes("refund") ||
    k.includes("credit") ||
    k.includes("deduction")
  );
}

export default function ReportsPage() {
  const canExportReports = useUserPermission(PERMISSIONS.REPORT_EXPORT);

  // Tab View Mode
  const [activeTab, setActiveTab] = useStickyState<"overview" | "stale" | "users">(
    "reports.activeTab",
    "overview"
  );

  // Catalog Reports state
  const [reports, setReports] = React.useState<ReportItem[]>([]);
  const [selectedReportId, setSelectedReportId] = useStickyState("reports.reportId", "rma-master");
  const [reportData, setReportData] = React.useState<Record<string, any>[]>([]);
  const [reportColumns, setReportColumns] = React.useState<ReportColumn[]>([]);
  const [reportRunState, setReportRunState] = React.useState<ResourceLoadState>({ status: "idle" });
  const running = reportRunState.status === "loading";
  const reportError = getResourceLoadError(reportRunState);
  const reportRequestId = React.useRef(0);

  // Executive Analytics data
  const [analytics, setAnalytics] = React.useState<ReportsAnalyticsData | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = React.useState(true);

  // Global Filters
  const [search, setSearch] = useStickyState("reports.search", "");
  const [startDate, setStartDate] = useStickyState("reports.startDate", "");
  const [endDate, setEndDate] = useStickyState("reports.endDate", "");
  const [accountId, setAccountId] = useStickyState("reports.accountId", "");
  const [destination, setDestination] = useStickyState("reports.destination", "ALL");
  const [accounts, setAccounts] = React.useState<Array<{ id: string; accountName: string }>>([]);
  const [printTimestamp, setPrintTimestamp] = React.useState<string | null>(null);

  // Stale Inventory State (10/15 days unsold)
  const [staleItems, setStaleItems] = React.useState<StaleInventoryItem[]>([]);
  const [staleSummary, setStaleSummary] = React.useState<StaleInventorySummary | null>(null);
  const [staleLoading, setStaleLoading] = React.useState(false);
  const [staleTier, setStaleTier] = React.useState<"ALL" | "WARNING_10" | "CRITICAL_15">("ALL");
  const [staleAccountId, setStaleAccountId] = React.useState("ALL");
  const [staleSearch, setStaleSearch] = React.useState("");
  const [dispatchingAlerts, setDispatchingAlerts] = React.useState(false);

  // User Performance Report State
  const [userRecords, setUserRecords] = React.useState<UserActivityRecord[]>([]);
  const [userSummary, setUserSummary] = React.useState<UserActivitySummary | null>(null);
  const [usersLoading, setUsersLoading] = React.useState(false);
  const [userRoleFilter, setUserRoleFilter] = React.useState("ALL");
  const [userAccountId, setUserAccountId] = React.useState("ALL");
  const [userSearch, setUserSearch] = React.useState("");
  const reportPagination = useClientPagination(
    reportData,
    `${selectedReportId}|${search}|${startDate}|${endDate}|${accountId}|${destination}|${reportData.length}`,
    25
  );
  const stalePagination = useClientPagination(
    staleItems,
    `${staleTier}|${staleAccountId}|${staleSearch}|${staleItems.length}`,
    25
  );
  const userPagination = useClientPagination(
    userRecords,
    `${userRoleFilter}|${userAccountId}|${userSearch}|${userRecords.length}`,
    25
  );

  React.useEffect(() => {
    setPrintTimestamp(new Date().toLocaleString());
  }, []);

  // Fetch report definitions & accounts on mount
  React.useEffect(() => {
    async function loadReportsAndAccounts() {
      try {
        const [repRes, accRes] = await Promise.all([
          workflowFetch("/api/reports"),
          workflowFetch("/api/accounts"),
        ]);
        if (repRes.ok) {
          const json = await repRes.json();
          if (Array.isArray(json.reports) && json.reports.length > 0) {
            setReports(json.reports);
          }
        }
        if (accRes.ok) {
          const accJson = await accRes.json();
          setAccounts(accJson.accounts || []);
        }
      } catch (e) {
        console.error("Failed to load reports metadata:", e);
      }
    }
    loadReportsAndAccounts();
  }, []);

  // Fetch executive analytics summary
  const fetchAnalytics = React.useCallback(async (
    sDate = startDate,
    eDate = endDate,
    accId = accountId,
    dest = destination,
    q = search
  ) => {
    try {
      setAnalyticsLoading(true);
      const params = new URLSearchParams();
      if (sDate) params.set("startDate", sDate);
      if (eDate) params.set("endDate", eDate);
      if (accId && accId !== "ALL") params.set("accountId", accId);
      if (dest && dest !== "ALL") params.set("destination", dest);
      if (q?.trim()) params.set("search", q.trim());

      const res = await workflowFetch(`/api/reports/analytics?${params.toString()}`);
      if (res.ok) {
        const json = await res.json();
        setAnalytics(json.analytics || null);
      }
    } catch (e) {
      console.error("Failed to load reports analytics:", e);
    } finally {
      setAnalyticsLoading(false);
    }
  }, [startDate, endDate, accountId, destination, search]);

  // Execute specific report table data
  const handleRunReport = React.useCallback(
    async (
      rId = selectedReportId,
      sDate = startDate,
      eDate = endDate,
      accId = accountId
    ) => {
      const currentRequestId = ++reportRequestId.current;
      try {
        setReportRunState({ status: "loading" });
        const params = new URLSearchParams();
        if (sDate) params.set("startDate", sDate);
        if (eDate) params.set("endDate", eDate);
        if (accId && accId !== "ALL") params.set("accountId", accId);
        params.set("limit", "100");

        const res = await workflowFetch(`/api/reports/${rId}?${params.toString()}`);
        if (res.ok) {
          const json = await res.json();
          if (currentRequestId !== reportRequestId.current) return;
          setReportData(json.data || []);
          setReportColumns(json.definition?.columns || []);
          setReportRunState({ status: "ready" });
        } else {
          const err = await res.json().catch(() => null);
          if (currentRequestId !== reportRequestId.current) return;
          setReportData([]);
          setReportColumns([]);
          setReportRunState({
            status: "unavailable",
            message: err?.error || "Couldn't run this report. Try again.",
          });
        }
      } catch (e) {
        console.error("Report execution error:", e);
        if (currentRequestId !== reportRequestId.current) return;
        setReportData([]);
        setReportColumns([]);
        setReportRunState({
          status: "unavailable",
          message: "Couldn't run this report. Check your connection and try again.",
        });
      }
    },
    [selectedReportId, startDate, endDate, accountId]
  );

  // Fetch Stale Inventory Monitor data
  const fetchStaleInventory = React.useCallback(async (
    tier = staleTier,
    accId = staleAccountId,
    q = staleSearch
  ) => {
    try {
      setStaleLoading(true);
      const params = new URLSearchParams();
      params.set("thresholdDays", "10");
      if (tier && tier !== "ALL") params.set("tier", tier);
      if (accId && accId !== "ALL") params.set("accountId", accId);
      if (q?.trim()) params.set("search", q.trim());

      const res = await workflowFetch(`/api/reports/stale-inventory?${params.toString()}`);
      if (res.ok) {
        const json = await res.json();
        setStaleItems(json.staleItems || []);
        setStaleSummary(json.summary || null);
      }
    } catch (e) {
      console.error("Failed to load stale inventory:", e);
    } finally {
      setStaleLoading(false);
    }
  }, [staleTier, staleAccountId, staleSearch]);

  // Fetch User Activity Report data
  const fetchUserActivity = React.useCallback(async (
    roleFilter = userRoleFilter,
    accId = userAccountId,
    q = userSearch
  ) => {
    try {
      setUsersLoading(true);
      const params = new URLSearchParams();
      if (roleFilter && roleFilter !== "ALL") params.set("role", roleFilter);
      if (accId && accId !== "ALL") params.set("accountId", accId);
      if (q?.trim()) params.set("search", q.trim());

      const res = await workflowFetch(`/api/reports/user-activity?${params.toString()}`);
      if (res.ok) {
        const json = await res.json();
        setUserRecords(json.users || []);
        setUserSummary(json.summary || null);
      }
    } catch (e) {
      console.error("Failed to load user activity:", e);
    } finally {
      setUsersLoading(false);
    }
  }, [userRoleFilter, userAccountId, userSearch]);

  // Dispatch stale inventory alerts
  const handleDispatchStaleAlerts = async (threshold = 10) => {
    try {
      setDispatchingAlerts(true);
      const res = await workflowFetch("/api/reports/stale-inventory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          thresholdDays: threshold,
          accountId: staleAccountId !== "ALL" ? staleAccountId : undefined,
        }),
      });
      const json = await res.json();
      if (res.ok && json.success) {
        toast.success(json.message);
        window.dispatchEvent(new Event("notifications:updated"));
      } else {
        toast.error(json.error || "Failed to dispatch unsold inventory alerts.");
      }
    } catch (e) {
      toast.error("Failed to dispatch alerts. Try again.");
    } finally {
      setDispatchingAlerts(false);
    }
  };

  React.useEffect(() => {
    fetchAnalytics();
    if (selectedReportId) {
      handleRunReport(selectedReportId);
    }
  }, [selectedReportId, fetchAnalytics, handleRunReport]);

  React.useEffect(() => {
    if (activeTab === "stale") {
      fetchStaleInventory();
    } else if (activeTab === "users") {
      fetchUserActivity();
    }
  }, [activeTab, fetchStaleInventory, fetchUserActivity]);

  const toLocalDateString = (date: Date) => {
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${date.getFullYear()}-${month}-${day}`;
  };

  const handleDatePreset = (preset: "today" | "7d" | "30d") => {
    const today = new Date();
    const toStr = toLocalDateString(today);
    let s = "";
    let e = "";
    if (preset === "today") {
      s = toStr;
      e = toStr;
    } else if (preset === "7d") {
      const past = new Date();
      past.setDate(today.getDate() - 7);
      s = toLocalDateString(past);
      e = toStr;
    } else if (preset === "30d") {
      const past = new Date();
      past.setDate(today.getDate() - 30);
      s = toLocalDateString(past);
      e = toStr;
    }
    setStartDate(s);
    setEndDate(e);
    fetchAnalytics(s, e, accountId, destination, search);
    handleRunReport(selectedReportId, s, e, accountId);
  };

  const handleResetFilters = () => {
    setSearch("");
    setStartDate("");
    setEndDate("");
    setAccountId("");
    setDestination("ALL");
    fetchAnalytics("", "", "", "ALL", "");
    handleRunReport(selectedReportId, "", "", "");
  };

  const handleApplyFilters = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    fetchAnalytics(startDate, endDate, accountId, destination, search);
    handleRunReport(selectedReportId, startDate, endDate, accountId);
  };

  const handleExport = (format: "csv" | "xlsx") => {
    const params = new URLSearchParams();
    params.set("format", format);
    if (startDate) params.set("startDate", startDate);
    if (endDate) params.set("endDate", endDate);
    if (accountId && accountId !== "ALL") params.set("accountId", accountId);

    window.open(`/api/reports/${selectedReportId}/export?${params.toString()}`, "_blank");
  };

  const handlePrint = () => {
    window.print();
  };

  const availableReports = reports.length > 0 ? reports : DEFAULT_REPORT_ITEMS;
  const selectedDef = availableReports.find((r) => r.id === selectedReportId);

  // Compute Donut Data
  const accountDonutData = React.useMemo(() => {
    if (!analytics?.accountBreakdown || analytics.accountBreakdown.length === 0) return [];
    return analytics.accountBreakdown.map((a) => ({
      id: a.accountId,
      label: a.accountName,
      value: a.totalValueCents,
      displayValue: formatMoney(a.totalValueCents),
      share: a.share,
      color: a.color,
    }));
  }, [analytics]);

  const dispositionDonutData = React.useMemo(() => {
    if (!analytics?.dispositionBreakdown || analytics.dispositionBreakdown.length === 0) return [];
    return analytics.dispositionBreakdown.map((d) => ({
      id: d.channel,
      label: d.label,
      value: d.units,
      displayValue: `${countFormat.format(d.units)} units`,
      share: d.share,
      color: d.color,
    }));
  }, [analytics]);

  // Max value for top returned items proportional bars
  const maxTopItemValue = React.useMemo(() => {
    if (!analytics?.topReturnedItems || analytics.topReturnedItems.length === 0) return 1;
    return Math.max(1, ...analytics.topReturnedItems.map((item) => item.totalValueCents));
  }, [analytics]);

  return (
    <AppShell>
      <div className="mx-auto w-full max-w-[1680px] space-y-6 print:max-w-none print:p-0">
        {/* Top Header Actions */}
        <div className="flex flex-wrap items-center justify-between gap-4 print:hidden">
          <h1 className="type-page-title">Reports</h1>
          <div className="flex flex-wrap items-center gap-2">
            {canExportReports && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handleExport("csv")}
                disabled={reportData.length === 0 || running || activeTab !== "overview"}
                data-testid="export-csv-button"
                className="h-9 gap-2 rounded-lg text-xs font-medium shadow-xs"
              >
                <Download className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                <span>Download CSV</span>
              </Button>
            )}
            {canExportReports && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handleExport("xlsx")}
                disabled={reportData.length === 0 || running || activeTab !== "overview"}
                data-testid="export-excel-button"
                className="h-9 gap-2 rounded-lg text-xs font-medium shadow-xs"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 text-success" aria-hidden="true" />
                <span>Download Excel</span>
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handlePrint}
              disabled={reportData.length === 0 || running || activeTab !== "overview"}
              data-testid="print-report-button"
              className="h-9 gap-2 rounded-lg text-xs font-medium shadow-xs"
            >
              <Printer className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
              <span>Print report</span>
            </Button>
          </div>
        </div>

        {/* Top Navigation Tabs */}
        <div className="flex items-center gap-2 border-b border-border/60 pb-2 print:hidden">
          <Button
            type="button"
            aria-pressed={activeTab === "overview"}
            onClick={() => setActiveTab("overview")}
            variant="ghost"
            className={cn(
              "motion-tab h-8 gap-2 rounded-md px-3 text-xs font-medium",
              activeTab === "overview"
                ? "bg-accent text-accent-foreground font-semibold"
                : "text-muted-foreground hover:bg-muted"
            )}
          >
            <TrendingUp className="size-3.5" aria-hidden="true" />
            <span>Overview &amp; catalog</span>
          </Button>

          <Button
            type="button"
            aria-pressed={activeTab === "stale"}
            onClick={() => setActiveTab("stale")}
            variant="ghost"
            className={cn(
              "motion-tab h-8 gap-2 rounded-md px-3 text-xs font-medium",
              activeTab === "stale"
                ? "bg-accent text-accent-foreground font-semibold"
                : "text-muted-foreground hover:bg-muted"
            )}
          >
            <Clock className="size-3.5" aria-hidden="true" />
            <span>Unsold inventory (10/15 days)</span>
            {staleSummary && staleSummary.totalStaleItems > 0 && (
              <Badge variant="secondary" className="h-5 px-1.5 text-[10px] tabular-nums">
                {staleSummary.totalStaleItems}
              </Badge>
            )}
          </Button>

          <Button
            type="button"
            aria-pressed={activeTab === "users"}
            onClick={() => setActiveTab("users")}
            variant="ghost"
            className={cn(
              "motion-tab h-8 gap-2 rounded-md px-3 text-xs font-medium",
              activeTab === "users"
                ? "bg-accent text-accent-foreground font-semibold"
                : "text-muted-foreground hover:bg-muted"
            )}
          >
            <Users className="size-3.5" aria-hidden="true" />
            <span>User performance report</span>
            {userSummary && userSummary.totalTeamMembers > 0 && (
              <Badge variant="secondary" className="h-5 px-1.5 text-[10px] tabular-nums">
                {userSummary.totalTeamMembers}
              </Badge>
            )}
          </Button>
        </div>

        {/* Print Header */}
        <div className="hidden print:block mb-4 border-b pb-2">
          <h2 className="type-section-title">{formatReportLabel(selectedDef?.title || "Report")}</h2>
          <p className="text-xs text-muted-foreground">Created {printTimestamp}</p>
        </div>

        {/* =========================================================================
            TAB 1: OVERVIEW & CATALOG (Executive Dashboard + 19 Catalog Reports)
            ========================================================================= */}
        {activeTab === "overview" && (
          <div className="space-y-6">
            {/* Filter Bar */}
            <Card className="rounded-2xl border border-border/70 bg-card shadow-xs print:hidden">
              <form onSubmit={handleApplyFilters}>
                <div className="p-3.5 sm:p-4 space-y-3">
                  {/* Row 1: Search & Dropdown Filters */}
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                    <div className="relative">
                      <Search
                        className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground"
                        aria-hidden="true"
                      />
                      <Input
                        placeholder="Search by SKU, item, or order..."
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        className="pl-9 text-xs"
                      />
                    </div>

                    <div>
                      <SearchableSelect
                        data-testid="report-select-trigger"
                        aria-label="Report"
                        value={selectedReportId}
                        onChange={(val) => setSelectedReportId(val)}
                        placeholder="Choose report"
                        searchPlaceholder="Search reports..."
                        options={availableReports.map((item) => ({
                          value: item.id,
                          label: formatReportLabel(item.title),
                          description: REPORT_CATEGORIES.find((cat) => cat.id === item.category)?.label,
                        }))}
                      />
                    </div>

                    <div>
                      <SearchableSelect
                        data-testid="account-select-trigger"
                        aria-label="eBay account"
                        value={accountId || "ALL"}
                        onChange={(val) => setAccountId(val === "ALL" ? "" : val)}
                        placeholder="All eBay accounts"
                        searchPlaceholder="Search accounts..."
                        options={[
                          { value: "ALL", label: "All eBay accounts" },
                          ...accounts.map((acc) => ({
                            value: acc.id,
                            label: acc.accountName,
                          })),
                        ]}
                      />
                    </div>

                    <div>
                      <SearchableSelect
                        aria-label="Destination"
                        value={destination}
                        onChange={(val) => setDestination(val)}
                        placeholder="All destinations"
                        options={[
                          { value: "ALL", label: "All destinations" },
                          { value: "WAREHOUSE", label: "Warehouse standard" },
                          { value: "SUPPLIER", label: "Supplier direct" },
                          { value: "DISPOSED", label: "Disposed write-off" },
                        ]}
                      />
                    </div>
                  </div>

                  {/* Row 2: Date Presets & Custom Date Pickers */}
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-medium text-muted-foreground">Date range:</span>
                      <Button
                        type="button"
                        onClick={() => handleDatePreset("today")}
                        variant="ghost"
                        size="sm"
                        className="h-7 rounded-md px-2.5 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
                      >
                        Today
                      </Button>
                      <Button
                        type="button"
                        onClick={() => handleDatePreset("7d")}
                        variant="ghost"
                        size="sm"
                        className="h-7 rounded-md px-2.5 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
                      >
                        7 days
                      </Button>
                      <Button
                        type="button"
                        onClick={() => handleDatePreset("30d")}
                        variant="ghost"
                        size="sm"
                        className="h-7 rounded-md px-2.5 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
                      >
                        30 days
                      </Button>
                      {(startDate || endDate || (accountId && accountId !== "ALL") || destination !== "ALL" || search) && (
                        <Button
                          type="button"
                          onClick={handleResetFilters}
                          variant="ghost"
                          size="sm"
                          className="h-7 rounded-md px-2 text-xs font-medium text-destructive hover:bg-destructive/10"
                        >
                          Reset
                        </Button>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <input type="hidden" id="report-from-date" aria-label="From date" value={startDate} readOnly />
                      <input type="hidden" id="report-to-date" aria-label="To date" value={endDate} readOnly />
                      <div className="w-64 sm:w-72">
                        <DateRangePicker
                          startDate={startDate}
                          endDate={endDate}
                          onChange={(s, e) => {
                            setStartDate(s);
                            setEndDate(e);
                          }}
                          onClear={() => {
                            setStartDate("");
                            setEndDate("");
                          }}
                          placeholder="All dates (click to filter)"
                        />
                      </div>
                      <Button
                        type="submit"
                        size="sm"
                        data-testid="run-report-button"
                        className="h-9 gap-1.5 px-3.5 text-xs"
                      >
                        <Filter className="h-3 w-3" aria-hidden="true" />
                        <span>Run report</span>
                      </Button>
                    </div>
                  </div>
                </div>
              </form>
            </Card>

            {/* Executive Summary Row (KPI Cards adhering to AGENTS.md: no filler descriptions) */}
            <section
              aria-label="Report summary metrics"
              className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-4 2xl:grid-cols-7"
            >
              <Card className="min-w-0 rounded-xl border border-border/60 bg-card p-3.5 sm:p-4 shadow-xs">
                <h2 className="type-caption truncate text-muted-foreground">Inventory valuation</h2>
                <div className="type-metric-value mt-2 truncate tabular-nums text-foreground">
                  {analyticsLoading ? (
                    <Skeleton className="h-7 w-24" />
                  ) : (
                    formatMoney(analytics?.summary.totalInventoryValuationCents)
                  )}
                </div>
              </Card>

              <Card className="min-w-0 rounded-xl border border-border/60 bg-card p-3.5 sm:p-4 shadow-xs">
                <h2 className="type-caption truncate text-muted-foreground">Total returns</h2>
                <div className="type-metric-value mt-2 truncate tabular-nums text-foreground">
                  {analyticsLoading ? (
                    <Skeleton className="h-7 w-16" />
                  ) : (
                    countFormat.format(analytics?.summary.totalReturnsCount ?? 0)
                  )}
                </div>
              </Card>

              <Card className="min-w-0 rounded-xl border border-border/60 bg-card p-3.5 sm:p-4 shadow-xs">
                <h2 className="type-caption truncate text-muted-foreground">Returns total value</h2>
                <div className="type-metric-value mt-2 truncate tabular-nums text-foreground">
                  {analyticsLoading ? (
                    <Skeleton className="h-7 w-24" />
                  ) : (
                    formatMoney(analytics?.summary.totalReturnsValueCents)
                  )}
                </div>
              </Card>

              <Card className="min-w-0 rounded-xl border border-border/60 bg-card p-3.5 sm:p-4 shadow-xs">
                <h2 className="type-caption truncate text-muted-foreground">Restocked recovery</h2>
                <div className="type-metric-value mt-2 truncate tabular-nums text-foreground">
                  {analyticsLoading ? (
                    <Skeleton className="h-7 w-24" />
                  ) : (
                    formatMoney(analytics?.summary.restockedRecoveryCents)
                  )}
                </div>
              </Card>

              <Card className="min-w-0 rounded-xl border border-border/60 bg-card p-3.5 sm:p-4 shadow-xs">
                <h2 className="type-caption truncate text-muted-foreground">Supplier credits</h2>
                <div className="type-metric-value mt-2 truncate tabular-nums text-foreground">
                  {analyticsLoading ? (
                    <Skeleton className="h-7 w-24" />
                  ) : (
                    formatMoney(analytics?.summary.supplierCreditsCents)
                  )}
                </div>
              </Card>

              <Card className="min-w-0 rounded-xl border border-border/60 bg-card p-3.5 sm:p-4 shadow-xs">
                <h2 className="type-caption truncate text-muted-foreground">Scrap &amp; write-off loss</h2>
                <div className="type-metric-value mt-2 truncate tabular-nums text-foreground">
                  {analyticsLoading ? (
                    <Skeleton className="h-7 w-24" />
                  ) : (
                    formatMoney(analytics?.summary.scrapLossCents)
                  )}
                </div>
              </Card>

              <Card className="min-w-0 rounded-xl border border-border/60 bg-card p-3.5 sm:p-4 shadow-xs">
                <h2 className="type-caption truncate text-muted-foreground">Stock units</h2>
                <div className="type-metric-value mt-2 truncate tabular-nums text-foreground">
                  {analyticsLoading ? (
                    <Skeleton className="h-7 w-16" />
                  ) : (
                    countFormat.format(analytics?.summary.totalStockUnits ?? 0)
                  )}
                </div>
              </Card>
            </section>

            {/* Timeline Trend Chart */}
            <ReportsTrendChart data={analytics?.trendOverTime || []} />

            {/* Breakdown Donut Charts Grid */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <ReportsDonutChart
                title="Returns by eBay account"
                data={accountDonutData}
                centerLabel="Total Value"
                centerValue={formatMoney(analytics?.summary.totalReturnsValueCents)}
                emptyText="No returns recorded for these filters."
              />

              <ReportsDonutChart
                title="Processing &amp; recovery channels"
                data={dispositionDonutData}
                centerLabel="Total Units"
                centerValue={countFormat.format(dispositionDonutData.reduce((sum, d) => sum + d.value, 0))}
                emptyText="No items processed for these filters."
              />
            </div>

            {/* Bottom Analytic Cards Grid */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {/* Card 1: Top Returned Products & Listing Prices */}
              <Card className="flex flex-col rounded-xl border border-border/60 bg-card p-4 sm:p-5 shadow-xs">
                <div className="mb-4 flex items-center justify-between">
                  <h2 className="type-card-title text-foreground font-semibold">Top returned items &amp; listing prices</h2>
                </div>

                {!analytics?.topReturnedItems || analytics.topReturnedItems.length === 0 ? (
                  <div className="flex flex-1 items-center justify-center py-8">
                    <p className="text-sm text-muted-foreground">No return items found for these filters.</p>
                  </div>
                ) : (
                  <ul className="space-y-3.5 divide-y divide-border/40">
                    {analytics.topReturnedItems.map((item, idx) => {
                      const percent = Math.min(
                        100,
                        Math.round((item.totalValueCents / maxTopItemValue) * 100)
                      );
                      return (
                        <li key={`${item.sku}-${idx}`} className="pt-3 first:pt-0">
                          <div className="flex items-center justify-between gap-3 text-xs">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-accent/60 font-mono text-xs font-semibold text-muted-foreground">
                                {idx + 1}
                              </span>
                              <span className="truncate font-medium text-foreground" title={item.title}>
                                {item.title}
                              </span>
                              <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                                {item.sku}
                              </span>
                            </div>
                            <div className="shrink-0 font-semibold tabular-nums text-foreground">
                              {formatMoney(item.totalValueCents)}
                            </div>
                          </div>

                          {/* Bar & Details Row */}
                          <div className="mt-1.5 flex items-center gap-3">
                            <div className="h-2 flex-1 rounded-full bg-accent/40 overflow-hidden">
                              <div
                                className="h-full rounded-full bg-primary transition-all duration-300"
                                style={{ width: `${percent}%` }}
                              />
                            </div>
                            <div className="flex shrink-0 items-center gap-2 text-[11px] text-muted-foreground">
                              <span>Listing: {formatMoney(item.ebayPriceCents)}</span>
                              <span>•</span>
                              <span className="tabular-nums">{item.returnCount} returns</span>
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </Card>

              {/* Card 2: Financial & Operational Allocation */}
              <Card className="flex flex-col rounded-xl border border-border/60 bg-card p-4 sm:p-5 shadow-xs">
                <div className="mb-4 flex items-center justify-between">
                  <h2 className="type-card-title text-foreground font-semibold">Financial recovery &amp; loss allocation</h2>
                </div>

                <div className="flex-1 space-y-4">
                  {/* Proportional Split Bar */}
                  <div>
                    <div className="mb-1.5 flex items-center justify-between text-xs text-muted-foreground">
                      <span>Recovery allocation</span>
                      <span className="font-semibold text-foreground">
                        Recovery rate: {analytics?.summary.recoveryRatePercent ?? 0}%
                      </span>
                    </div>
                    <div className="flex h-3 w-full overflow-hidden rounded-full bg-muted/40">
                      <div
                        title="Restocked recovery"
                        className="h-full bg-success transition-all duration-300"
                        style={{
                          width: `${
                            analytics?.summary.totalReturnsValueCents
                              ? (analytics.summary.restockedRecoveryCents /
                                  analytics.summary.totalReturnsValueCents) *
                                100
                              : 0
                          }%`,
                        }}
                      />
                      <div
                        title="Supplier credits"
                        className="h-full bg-warning transition-all duration-300"
                        style={{
                          width: `${
                            analytics?.summary.totalReturnsValueCents
                              ? (analytics.summary.supplierCreditsCents /
                                  analytics.summary.totalReturnsValueCents) *
                                100
                              : 0
                          }%`,
                        }}
                      />
                      <div
                        title="Scrap loss"
                        className="h-full bg-destructive transition-all duration-300"
                        style={{
                          width: `${
                            analytics?.summary.totalReturnsValueCents
                              ? (analytics.summary.scrapLossCents /
                                  analytics.summary.totalReturnsValueCents) *
                                100
                              : 0
                          }%`,
                        }}
                      />
                    </div>
                  </div>

                  {/* Financial Metrics Summary Rows */}
                  <div className="divide-y divide-border/60 text-sm">
                    <div className="flex items-center justify-between py-2">
                      <div className="flex items-center gap-2">
                        <span className="h-2.5 w-2.5 rounded-full bg-success" />
                        <span className="text-muted-foreground">Restocked to inventory</span>
                      </div>
                      <span className="font-semibold tabular-nums text-foreground">
                        {formatMoney(analytics?.summary.restockedRecoveryCents)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between py-2">
                      <div className="flex items-center gap-2">
                        <span className="h-2.5 w-2.5 rounded-full bg-warning" />
                        <span className="text-muted-foreground">Supplier refunds &amp; claims</span>
                      </div>
                      <span className="font-semibold tabular-nums text-foreground">
                        {formatMoney(analytics?.summary.supplierCreditsCents)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between py-2">
                      <div className="flex items-center gap-2">
                        <span className="h-2.5 w-2.5 rounded-full bg-destructive" />
                        <span className="text-muted-foreground">Scrapped &amp; write-off loss</span>
                      </div>
                      <span className="font-semibold tabular-nums text-foreground">
                        {formatMoney(analytics?.summary.scrapLossCents)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between py-2">
                      <div className="flex items-center gap-2">
                        <span className="h-2.5 w-2.5 rounded-full bg-primary" />
                        <span className="text-muted-foreground">Active in-stock valuation</span>
                      </div>
                      <span className="font-semibold tabular-nums text-foreground">
                        {formatMoney(analytics?.summary.totalInventoryValuationCents)}
                      </span>
                    </div>
                  </div>
                </div>
              </Card>
            </div>

            {/* Detailed Report Explorer & Tabular Data Table */}
            <Card className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-xs print:border-none print:shadow-none">
              <CardHeader className="flex flex-row items-center justify-between border-b border-border/60 bg-muted/20 px-5 py-3.5 print:hidden">
                <CardTitle className="text-foreground">
                  {formatReportLabel(selectedDef?.title || "Report data")}
                </CardTitle>
                <span className="rounded-md border border-border/60 bg-background px-2.5 py-0.5 font-mono text-xs font-medium tabular-nums text-muted-foreground shadow-2xs">
                  {reportData.length} {reportData.length === 1 ? "row" : "rows"}
                </span>
              </CardHeader>
              <CardContent className="p-0">
                {running ? (
                  <Table caption="Report results loading">
                    <TableHeader>
                      <TableRow>
                        {(reportColumns.length > 0
                          ? reportColumns
                          : Array.from({ length: 5 }, (_, i) => ({
                              key: String(i),
                              label: `Column ${i + 1}`,
                            }))
                        ).map((col) => (
                          <TableHead key={col.key}>{formatReportLabel(col.label)}</TableHead>
                        ))}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      <TableSkeletonRows
                        columns={Math.max(3, reportColumns.length || 5)}
                        rows={6}
                        label="Loading report results"
                      />
                    </TableBody>
                  </Table>
                ) : reportError ? (
                  <div
                    role="alert"
                    className="flex flex-col items-center gap-3 p-12 text-center text-sm text-destructive"
                  >
                    <p>{reportError}</p>
                    <Button variant="outline" size="sm" onClick={() => handleRunReport()} isPending={running}>
                      Try again
                    </Button>
                  </div>
                ) : reportData.length === 0 ? (
                  <div className="p-12 text-center text-sm text-muted-foreground">
                    <FileBarChart2
                      className="h-8 w-8 mx-auto mb-2 opacity-40 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <p>No results for these filters. Change your date range or report type, then run report again.</p>
                  </div>
                ) : (
                  <>
                  <Table caption="Report results">
                    <TableHeader>
                      <TableRow>
                        {reportColumns.map((col) => (
                          <TableHead
                            key={col.key}
                            className={cn(
                              (typeof reportData[0]?.[col.key] === "number" || isCurrencyKey(col.key)) &&
                                "text-right"
                            )}
                          >
                            {formatReportLabel(col.label)}
                          </TableHead>
                        ))}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {reportPagination.pageItems.map((row, idx) => (
                        <TableRow key={idx}>
                          {reportColumns.map((col) => {
                            const val = row[col.key];
                            let displayVal: string;

                            if (val instanceof Date) {
                              displayVal = val.toLocaleString();
                            } else if (val === null || val === undefined) {
                              displayVal = "—";
                            } else if (typeof val === "boolean") {
                              displayVal = val ? "Yes" : "No";
                            } else if (typeof val === "number" && isCurrencyKey(col.key)) {
                              displayVal = formatMoney(val);
                            } else if (typeof val === "number") {
                              displayVal = countFormat.format(val);
                            } else {
                              displayVal = String(formatReportValue(col.key, val));
                            }

                            return (
                              <TableCell
                                key={col.key}
                                className={cn(
                                  (typeof val === "number" || isCurrencyKey(col.key)) &&
                                    "text-right font-mono tabular-nums font-medium text-foreground"
                                )}
                              >
                                {displayVal}
                              </TableCell>
                            );
                          })}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                  <TablePagination
                    page={reportPagination.page}
                    totalPages={reportPagination.totalPages}
                    total={reportPagination.total}
                    pageSize={reportPagination.pageSize}
                    noun="rows"
                    onPageChange={reportPagination.setPage}
                  />
                  </>
                )}
              </CardContent>
            </Card>
          </div>
        )}

        {/* =========================================================================
            TAB 2: UNSOLD INVENTORY MONITOR (10/15 Days Without Order Across 15 Accounts)
            ========================================================================= */}
        {activeTab === "stale" && (
          <div className="space-y-6">
            {/* KPI Summary Cards */}
            <section
              aria-label="Unsold inventory summary metrics"
              className="grid grid-cols-2 gap-3 sm:grid-cols-2 lg:grid-cols-4"
            >
              <Card className="min-w-0 rounded-xl border border-border/60 bg-card p-3.5 sm:p-4 shadow-xs">
                <div className="flex items-center justify-between">
                  <h2 className="type-caption truncate text-muted-foreground">10+ days unsold</h2>
                  <Clock className="size-4 text-muted-foreground" aria-hidden="true" />
                </div>
                <div className="type-metric-value mt-2 truncate tabular-nums text-foreground">
                  {staleLoading ? (
                    <Skeleton className="h-7 w-16" />
                  ) : (
                    countFormat.format(staleSummary?.stale10DaysCount ?? 0)
                  )}
                </div>
              </Card>

              <Card className="min-w-0 rounded-xl border border-border/60 bg-card p-3.5 sm:p-4 shadow-xs">
                <div className="flex items-center justify-between">
                  <h2 className="type-caption truncate text-muted-foreground">15+ days unsold (Critical)</h2>
                  <AlertTriangle className="size-4 text-muted-foreground" aria-hidden="true" />
                </div>
                <div className="type-metric-value mt-2 truncate tabular-nums text-foreground">
                  {staleLoading ? (
                    <Skeleton className="h-7 w-16" />
                  ) : (
                    countFormat.format(staleSummary?.stale15DaysCount ?? 0)
                  )}
                </div>
              </Card>

              <Card className="min-w-0 rounded-xl border border-border/60 bg-card p-3.5 sm:p-4 shadow-xs">
                <div className="flex items-center justify-between">
                  <h2 className="type-caption truncate text-muted-foreground">Capital tied up</h2>
                  <Package className="size-4 text-primary" aria-hidden="true" />
                </div>
                <div className="type-metric-value mt-2 truncate tabular-nums text-foreground">
                  {staleLoading ? (
                    <Skeleton className="h-7 w-24" />
                  ) : (
                    formatMoney(staleSummary?.totalValuationTiedUpCents)
                  )}
                </div>
              </Card>

              <Card className="min-w-0 rounded-xl border border-border/60 bg-card p-3.5 sm:p-4 shadow-xs">
                <div className="flex items-center justify-between">
                  <h2 className="type-caption truncate text-muted-foreground">Affected eBay accounts</h2>
                  <Building2 className="size-4 text-muted-foreground" aria-hidden="true" />
                </div>
                <div className="type-metric-value mt-2 truncate tabular-nums text-foreground">
                  {staleLoading ? (
                    <Skeleton className="h-7 w-16" />
                  ) : (
                    countFormat.format(staleSummary?.affectedAccountsCount ?? 0)
                  )}
                </div>
              </Card>
            </section>

            {/* Controls & Filter Bar */}
            <Card className="rounded-2xl border border-border/70 bg-card shadow-xs">
              <div className="p-3.5 sm:p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[280px]">
                  <div className="relative min-w-[220px] flex-1">
                    <Search
                      className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <Input
                      placeholder="Search by SKU, product, or account..."
                      value={staleSearch}
                      onChange={(e) => {
                        setStaleSearch(e.target.value);
                        fetchStaleInventory(staleTier, staleAccountId, e.target.value);
                      }}
                      className="pl-9 text-xs"
                    />
                  </div>

                  <div className="w-56">
                    <SearchableSelect
                      aria-label="eBay account filter"
                      value={staleAccountId}
                      onChange={(val) => {
                        setStaleAccountId(val);
                        fetchStaleInventory(staleTier, val, staleSearch);
                      }}
                      placeholder="All eBay accounts"
                      options={[
                        { value: "ALL", label: "All eBay accounts" },
                        ...accounts.map((acc) => ({
                          value: acc.id,
                          label: acc.accountName,
                        })),
                      ]}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center rounded-lg border border-border/60 p-0.5 bg-muted/40">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setStaleTier("ALL");
                        fetchStaleInventory("ALL", staleAccountId, staleSearch);
                      }}
                      className={cn(
                        "h-7 rounded-md px-2.5 text-xs font-medium",
                        staleTier === "ALL"
                          ? "bg-background text-foreground shadow-2xs font-semibold"
                          : "text-muted-foreground"
                      )}
                    >
                      All (10+ days)
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setStaleTier("WARNING_10");
                        fetchStaleInventory("WARNING_10", staleAccountId, staleSearch);
                      }}
                      className={cn(
                        "h-7 rounded-md px-2.5 text-xs font-medium",
                        staleTier === "WARNING_10"
                          ? "bg-background text-foreground shadow-2xs font-semibold"
                          : "text-muted-foreground"
                      )}
                    >
                      10-14 days
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setStaleTier("CRITICAL_15");
                        fetchStaleInventory("CRITICAL_15", staleAccountId, staleSearch);
                      }}
                      className={cn(
                        "h-7 rounded-md px-2.5 text-xs font-medium",
                        staleTier === "CRITICAL_15"
                          ? "bg-background text-foreground shadow-2xs font-semibold"
                          : "text-muted-foreground"
                      )}
                    >
                      15+ days
                    </Button>
                  </div>

                  <Button
                    type="button"
                    size="sm"
                    onClick={() => handleDispatchStaleAlerts(10)}
                    disabled={dispatchingAlerts || staleItems.length === 0}
                    isPending={dispatchingAlerts}
                    loadingText="Sending alerts…"
                    className="h-8 gap-1.5 px-3 text-xs"
                  >
                    <Bell className="size-3.5" aria-hidden="true" />
                    <span>Dispatch unsold alerts</span>
                  </Button>
                </div>
              </div>
            </Card>

            {/* Unsold Items Table */}
            <Card className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-xs">
              <CardHeader className="flex flex-row items-center justify-between border-b border-border/60 bg-muted/20 px-5 py-3.5">
                <CardTitle className="text-foreground">Unsold inventory items</CardTitle>
                <span className="rounded-md border border-border/60 bg-background px-2.5 py-0.5 font-mono text-xs font-medium tabular-nums text-muted-foreground shadow-2xs">
                  {staleItems.length} {staleItems.length === 1 ? "item" : "items"}
                </span>
              </CardHeader>
              <CardContent className="p-0">
                {staleLoading ? (
                  <div className="p-6">
                    <TableSkeletonRows columns={7} rows={6} label="Loading unsold inventory" />
                  </div>
                ) : staleItems.length === 0 ? (
                  <div className="p-12 text-center text-sm text-muted-foreground">
                    <Clock className="h-8 w-8 mx-auto mb-2 opacity-40 text-muted-foreground" aria-hidden="true" />
                    <p>No unsold items found for these filters.</p>
                  </div>
                ) : (
                  <>
                  <Table caption="Unsold items list">
                    <TableHeader>
                      <TableRow>
                        <TableHead>SKU</TableHead>
                        <TableHead>Product title</TableHead>
                        <TableHead>eBay account</TableHead>
                        <TableHead className="text-center">Days without order</TableHead>
                        <TableHead className="text-right">Listed price</TableHead>
                        <TableHead className="text-right">Stock on hand</TableHead>
                        <TableHead className="text-right">Capital tied up</TableHead>
                        <TableHead>Last order</TableHead>
                        <TableHead className="text-right">Action</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {stalePagination.pageItems.map((item) => (
                        <TableRow key={`${item.listingId}-${item.sku}`}>
                          <TableCell className="font-mono text-xs font-semibold text-foreground">
                            <Link
                              href={`/inventory?search=${encodeURIComponent(item.sku)}`}
                              className="hover:underline flex items-center gap-1 text-primary"
                            >
                              <span>{item.sku}</span>
                              <ExternalLink className="size-3 opacity-60" aria-hidden="true" />
                            </Link>
                          </TableCell>
                          <TableCell className="max-w-[260px] truncate text-xs" title={item.title}>
                            {item.title}
                          </TableCell>
                          <TableCell className="text-xs">
                            <span className="font-medium text-foreground">{item.accountName}</span>
                            <span className="ml-1 text-[11px] text-muted-foreground">({item.accountCode})</span>
                          </TableCell>
                          <TableCell className="text-center">
                            {item.tier === "CRITICAL_15_DAYS" ? (
                              <Badge variant="destructive" className="tabular-nums">
                                {item.daysWithoutOrder} days
                              </Badge>
                            ) : (
                              <Badge variant="warning" className="tabular-nums">
                                {item.daysWithoutOrder} days
                              </Badge>
                            )}
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs tabular-nums text-foreground">
                            {formatMoney(item.listedPriceCents)}
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs tabular-nums text-foreground">
                            {countFormat.format(item.quantityOnHand)}
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs font-semibold tabular-nums text-foreground">
                            {formatMoney(item.totalValuationCents)}
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                            {item.lastOrderAt ? new Date(item.lastOrderAt).toLocaleDateString() : "Never ordered"}
                          </TableCell>
                          <TableCell className="text-right">
                            <Button
                              asChild
                              variant="ghost"
                              size="sm"
                              className="h-7 text-xs text-primary hover:text-primary"
                            >
                              <Link href={`/inventory?search=${encodeURIComponent(item.sku)}`}>
                                View in stock
                              </Link>
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                  <TablePagination
                    page={stalePagination.page}
                    totalPages={stalePagination.totalPages}
                    total={stalePagination.total}
                    pageSize={stalePagination.pageSize}
                    noun="items"
                    onPageChange={stalePagination.setPage}
                  />
                  </>
                )}
              </CardContent>
            </Card>
          </div>
        )}

        {/* =========================================================================
            TAB 3: USER PERFORMANCE REPORT (Workload & Team Activity Across Accounts)
            ========================================================================= */}
        {activeTab === "users" && (
          <div className="space-y-6">
            {/* KPI Summary Cards */}
            <section
              aria-label="User activity summary metrics"
              className="grid grid-cols-2 gap-3 sm:grid-cols-2 lg:grid-cols-4"
            >
              <Card className="min-w-0 rounded-xl border border-border/60 bg-card p-3.5 sm:p-4 shadow-xs">
                <div className="flex items-center justify-between">
                  <h2 className="type-caption truncate text-muted-foreground">Active team members</h2>
                  <Users className="size-4 text-primary" aria-hidden="true" />
                </div>
                <div className="type-metric-value mt-2 truncate tabular-nums text-foreground">
                  {usersLoading ? (
                    <Skeleton className="h-7 w-16" />
                  ) : (
                    countFormat.format(userSummary?.activeMembers ?? 0)
                  )}
                </div>
              </Card>

              <Card className="min-w-0 rounded-xl border border-border/60 bg-card p-3.5 sm:p-4 shadow-xs">
                <div className="flex items-center justify-between">
                  <h2 className="type-caption truncate text-muted-foreground">Returns handled</h2>
                  <RotateCcw className="size-4 text-muted-foreground" aria-hidden="true" />
                </div>
                <div className="type-metric-value mt-2 truncate tabular-nums text-foreground">
                  {usersLoading ? (
                    <Skeleton className="h-7 w-16" />
                  ) : (
                    countFormat.format(userSummary?.totalRMAsHandled ?? 0)
                  )}
                </div>
              </Card>

              <Card className="min-w-0 rounded-xl border border-border/60 bg-card p-3.5 sm:p-4 shadow-xs">
                <div className="flex items-center justify-between">
                  <h2 className="type-caption truncate text-muted-foreground">Inspections completed</h2>
                  <ShieldAlert className="size-4 text-muted-foreground" aria-hidden="true" />
                </div>
                <div className="type-metric-value mt-2 truncate tabular-nums text-foreground">
                  {usersLoading ? (
                    <Skeleton className="h-7 w-16" />
                  ) : (
                    countFormat.format(userSummary?.totalInspections ?? 0)
                  )}
                </div>
              </Card>

              <Card className="min-w-0 rounded-xl border border-border/60 bg-card p-3.5 sm:p-4 shadow-xs">
                <div className="flex items-center justify-between">
                  <h2 className="type-caption truncate text-muted-foreground">Shipments dispatched</h2>
                  <Package className="size-4 text-primary" aria-hidden="true" />
                </div>
                <div className="type-metric-value mt-2 truncate tabular-nums text-foreground">
                  {usersLoading ? (
                    <Skeleton className="h-7 w-16" />
                  ) : (
                    countFormat.format(userSummary?.totalShipments ?? 0)
                  )}
                </div>
              </Card>
            </section>

            {/* Controls Bar */}
            <Card className="rounded-2xl border border-border/70 bg-card shadow-xs">
              <div className="p-3.5 sm:p-4 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <div className="relative">
                  <Search
                    className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <Input
                    placeholder="Search by team member or email..."
                    value={userSearch}
                    onChange={(e) => {
                      setUserSearch(e.target.value);
                      fetchUserActivity(userRoleFilter, userAccountId, e.target.value);
                    }}
                    className="pl-9 text-xs"
                  />
                </div>

                <div>
                  <SearchableSelect
                    aria-label="Role filter"
                    value={userRoleFilter}
                    onChange={(val) => {
                      setUserRoleFilter(val);
                      fetchUserActivity(val, userAccountId, userSearch);
                    }}
                    placeholder="All roles"
                    options={[
                      { value: "ALL", label: "All roles" },
                      { value: "DEVELOPER", label: "Developer" },
                      { value: "ADMIN", label: "Admin" },
                      { value: "MANAGER", label: "Manager" },
                      { value: "WAREHOUSE_STAFF", label: "Warehouse Staff" },
                      { value: "EBAY_STAFF", label: "eBay Staff" },
                      { value: "VIEW_ONLY", label: "View Only" },
                    ]}
                  />
                </div>

                <div>
                  <SearchableSelect
                    aria-label="eBay account filter"
                    value={userAccountId}
                    onChange={(val) => {
                      setUserAccountId(val);
                      fetchUserActivity(userRoleFilter, val, userSearch);
                    }}
                    placeholder="All eBay accounts"
                    options={[
                      { value: "ALL", label: "All eBay accounts" },
                      ...accounts.map((acc) => ({
                        value: acc.id,
                        label: acc.accountName,
                      })),
                    ]}
                  />
                </div>
              </div>
            </Card>

            {/* Team Performance Table */}
            <Card className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-xs">
              <CardHeader className="flex flex-row items-center justify-between border-b border-border/60 bg-muted/20 px-5 py-3.5">
                <CardTitle className="text-foreground">Team activity &amp; performance</CardTitle>
                <span className="rounded-md border border-border/60 bg-background px-2.5 py-0.5 font-mono text-xs font-medium tabular-nums text-muted-foreground shadow-2xs">
                  {userRecords.length} {userRecords.length === 1 ? "member" : "members"}
                </span>
              </CardHeader>
              <CardContent className="p-0">
                {usersLoading ? (
                  <div className="p-6">
                    <TableSkeletonRows columns={8} rows={5} label="Loading team activity" />
                  </div>
                ) : userRecords.length === 0 ? (
                  <div className="p-12 text-center text-sm text-muted-foreground">
                    <Users className="h-8 w-8 mx-auto mb-2 opacity-40 text-muted-foreground" aria-hidden="true" />
                    <p>No team members match your search.</p>
                  </div>
                ) : (
                  <>
                  <Table caption="Team workload activity">
                    <TableHeader>
                      <TableRow>
                        <TableHead>Team member</TableHead>
                        <TableHead>Role</TableHead>
                        <TableHead>Assigned eBay accounts</TableHead>
                        <TableHead className="text-right">RMAs handled</TableHead>
                        <TableHead className="text-right">Check-ins</TableHead>
                        <TableHead className="text-right">Inspections</TableHead>
                        <TableHead className="text-right">Shipments</TableHead>
                        <TableHead className="text-right">Total workload</TableHead>
                        <TableHead>Last active</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {userPagination.pageItems.map((u) => (
                        <TableRow key={u.userId}>
                          <TableCell>
                            <div>
                              <p className="font-semibold text-foreground text-xs">{u.name}</p>
                              <p className="text-[11px] text-muted-foreground">{u.email}</p>
                            </div>
                          </TableCell>
                          <TableCell>
                            <Badge variant="outline" className="text-[10px] font-mono">
                              {u.role}
                            </Badge>
                          </TableCell>
                          <TableCell className="max-w-[200px]">
                            {u.assignedAccountNames.length === 0 ? (
                              <span className="text-xs text-muted-foreground">All accounts</span>
                            ) : (
                              <div className="flex flex-wrap gap-1">
                                {u.assignedAccountNames.slice(0, 2).map((accName) => (
                                  <Badge key={accName} variant="secondary" className="text-[10px]">
                                    {accName}
                                  </Badge>
                                ))}
                                {u.assignedAccountNames.length > 2 && (
                                  <Badge variant="secondary" className="text-[10px]">
                                    +{u.assignedAccountNames.length - 2} more
                                  </Badge>
                                )}
                              </div>
                            )}
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs tabular-nums text-foreground">
                            {countFormat.format(u.rmaIntakeCount)}
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs tabular-nums text-foreground">
                            {countFormat.format(u.receivingCount)}
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs tabular-nums text-foreground">
                            {countFormat.format(u.inspectionsCount)}
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs tabular-nums text-foreground">
                            {countFormat.format(u.shipmentsCount)}
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs font-semibold tabular-nums text-foreground">
                            {countFormat.format(u.totalWorkloadCount)}
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                            {u.lastActiveAt ? new Date(u.lastActiveAt).toLocaleString() : "—"}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                  <TablePagination
                    page={userPagination.page}
                    totalPages={userPagination.totalPages}
                    total={userPagination.total}
                    pageSize={userPagination.pageSize}
                    noun="team members"
                    onPageChange={userPagination.setPage}
                  />
                  </>
                )}
              </CardContent>
            </Card>
          </div>
        )}
      </div>
    </AppShell>
  );
}
