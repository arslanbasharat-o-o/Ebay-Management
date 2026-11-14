"use client";

import * as React from "react";
import { AppShell } from "@/components/layout/AppShell";
import { useUserRole } from "@/components/layout/RoleContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  FileBarChart2,
  Download,
  Printer,
  Filter,
  RefreshCw,
  FileSpreadsheet,
} from "lucide-react";
import type { ReportColumn } from "@/lib/reports/builder";
import { hasPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { formatReportValue } from "@/lib/ui/display-labels";
import { getResourceLoadError, type ResourceLoadState } from "@/lib/ui/resource-state";
import { cn } from "@/lib/utils";

interface ReportItem {
  id: string;
  title: string;
  description: string;
  category: "RMA" | "INVENTORY" | "SHIPPING" | "DISPOSITION" | "GOVERNANCE";
  columns: ReportColumn[];
}

const REPORT_CATEGORIES: { id: ReportItem["category"]; label: string }[] = [
  { id: "RMA", label: "Returns" },
  { id: "DISPOSITION", label: "Item checks and next steps" },
  { id: "INVENTORY", label: "Stock" },
  { id: "SHIPPING", label: "Shipping" },
  { id: "GOVERNANCE", label: "Issues and team activity" },
];

const DEFAULT_REPORT_ITEMS: ReportItem[] = [
  // Returns
  { id: "rma-master", title: "Returns overview", description: "Return status, eBay account, tracking, and items", category: "RMA", columns: [] },
  { id: "account-summary", title: "Returns by eBay account", description: "Compare return totals across eBay accounts", category: "RMA", columns: [] },
  { id: "monthly-trend", title: "Monthly returns", description: "Returns opened, completed, and canceled each month", category: "RMA", columns: [] },
  { id: "sku-returns", title: "Returns by product", description: "Products returned most often", category: "RMA", columns: [] },
  { id: "return-reasons", title: "Return reasons", description: "Reasons customers gave for returning items", category: "RMA", columns: [] },
  { id: "aging-report", title: "Returns and items on hold", description: "How long returns and held items have been waiting", category: "RMA", columns: [] },
  // Item checks and next steps
  { id: "item-performance", title: "Item check results", description: "Items that passed or failed their checks", category: "DISPOSITION", columns: [] },
  { id: "disposition-summary", title: "Next steps for items", description: "Items sent back to stock, listed again, repaired, returned, or set aside", category: "DISPOSITION", columns: [] },
  { id: "restock-log", title: "Items returned to stock", description: "Items approved and returned to available stock", category: "DISPOSITION", columns: [] },
  { id: "scrap-log", title: "Items approved for disposal", description: "Items approved to be discarded or recycled", category: "DISPOSITION", columns: [] },
  { id: "vendor-returns", title: "Returns to suppliers", description: "Items sent back to suppliers", category: "DISPOSITION", columns: [] },
  { id: "vendor-credits", title: "Supplier credits", description: "Credits due for items returned to suppliers", category: "DISPOSITION", columns: [] },
  { id: "relisting-log", title: "Items listed again on eBay", description: "Items listed again for sale on eBay", category: "DISPOSITION", columns: [] },
  // Stock
  { id: "movement-ledger", title: "Stock changes", description: "Items moved between warehouse areas", category: "INVENTORY", columns: [] },
  { id: "current-balances", title: "Current stock", description: "Items on hand and available in each warehouse area", category: "INVENTORY", columns: [] },
  // Shipping
  { id: "dispatch-log", title: "Shipments sent", description: "Shipments, delivery companies, tracking numbers, and dates", category: "SHIPPING", columns: [] },
  { id: "shipment-history", title: "Shipment history", description: "Orders and replacement shipments over time", category: "SHIPPING", columns: [] },
  // Issues and team activity
  { id: "discrepancies", title: "Items that need attention", description: "Items missing, damaged, or not listed in the system", category: "GOVERNANCE", columns: [] },
  { id: "workload-report", title: "Team activity", description: "Returns and shipments handled by each team member", category: "GOVERNANCE", columns: [] },
];

function formatReportLabel(value: string) {
  return value.replace(/^./, (letter) => letter.toUpperCase()).replace(/\bebay\b/gi, "eBay");
}

export default function ReportsPage() {
  const role = useUserRole();
  const canExportReports = role ? hasPermission(role, PERMISSIONS.REPORT_EXPORT) : false;
  const [reports, setReports] = React.useState<ReportItem[]>([]);
  const [selectedReportId, setSelectedReportId] = React.useState<string>("rma-master");
  const [reportData, setReportData] = React.useState<Record<string, any>[]>([]);
  const [reportColumns, setReportColumns] = React.useState<ReportColumn[]>([]);
  const [reportRunState, setReportRunState] = React.useState<ResourceLoadState>({ status: "idle" });
  const running = reportRunState.status === "loading";
  const reportError = getResourceLoadError(reportRunState);
  const reportRequestId = React.useRef(0);

  // Filters
  const [startDate, setStartDate] = React.useState("");
  const [endDate, setEndDate] = React.useState("");
  const [accountId, setAccountId] = React.useState("");
  const [accounts, setAccounts] = React.useState<Array<{ id: string; accountName: string }>>([]);

  // Fetch report definitions on mount
  React.useEffect(() => {
    async function loadReportsAndAccounts() {
      try {
        const [repRes, accRes] = await Promise.all([
          fetch("/api/reports"),
          fetch("/api/accounts"),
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

        const res = await fetch(`/api/reports/${rId}?${params.toString()}`);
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
            message: err?.error || "We couldn't run this report. Please try again.",
          });
        }
      } catch (e) {
        console.error("Report execution error:", e);
        if (currentRequestId !== reportRequestId.current) return;
        setReportData([]);
        setReportColumns([]);
        setReportRunState({
          status: "unavailable",
          message: "We couldn't run this report. Check your connection and try again.",
        });
      }
    },
    [selectedReportId, startDate, endDate, accountId]
  );

  React.useEffect(() => {
    if (selectedReportId) {
      handleRunReport(selectedReportId);
    }
  }, [selectedReportId, handleRunReport]);

  const handleDatePreset = (preset: "today" | "7d" | "30d") => {
    const today = new Date();
    const toStr = today.toISOString().split("T")[0] ?? "";
    let s = "";
    let e = "";
    if (preset === "today") {
      s = toStr;
      e = toStr;
    } else if (preset === "7d") {
      const past = new Date();
      past.setDate(today.getDate() - 7);
      s = past.toISOString().split("T")[0] ?? "";
      e = toStr;
    } else if (preset === "30d") {
      const past = new Date();
      past.setDate(today.getDate() - 30);
      s = past.toISOString().split("T")[0] ?? "";
      e = toStr;
    }
    setStartDate(s);
    setEndDate(e);
    handleRunReport(selectedReportId, s, e, accountId);
  };

  const handleResetFilters = () => {
    setStartDate("");
    setEndDate("");
    setAccountId("");
    handleRunReport(selectedReportId, "", "", "");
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

  return (
    <AppShell>
      <div className="mx-auto w-full max-w-7xl space-y-6 print:max-w-none print:p-0">
        {/* Header Actions */}
        <div className="flex flex-wrap items-center justify-between gap-4 print:hidden">
          <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">Reports</h1>
          <div className="flex flex-wrap items-center gap-2">
            {canExportReports && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handleExport("csv")}
                disabled={reportData.length === 0 || running}
                data-testid="export-csv-button"
                className="h-9 gap-2 rounded-lg text-xs font-medium shadow-xs transition-colors hover:bg-accent disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5 text-muted-foreground" />
                <span>Download CSV</span>
              </Button>
            )}
            {canExportReports && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handleExport("xlsx")}
                disabled={reportData.length === 0 || running}
                data-testid="export-excel-button"
                className="h-9 gap-2 rounded-lg text-xs font-medium shadow-xs transition-colors hover:bg-accent disabled:opacity-50"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>Download Excel</span>
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handlePrint}
              disabled={reportData.length === 0 || running}
              data-testid="print-report-button"
              className="h-9 gap-2 rounded-lg text-xs font-medium shadow-xs transition-colors hover:bg-accent disabled:opacity-50"
            >
              <Printer className="h-3.5 w-3.5 text-muted-foreground" />
              <span>Print report</span>
            </Button>
          </div>
        </div>

        {/* Print Header */}
        <div className="hidden print:block mb-4 border-b pb-2">
            <h2 className="text-xl font-medium">{formatReportLabel(selectedDef?.title || "Report")}</h2>
          <p className="text-xs text-muted-foreground">
            eBay Management · Created {new Date().toLocaleString()}
          </p>
        </div>

        {/* Controls & Filter Panel */}
        <Card className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-xs print:hidden">
          <CardHeader className="border-b border-border/60 bg-muted/20 px-5 py-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-blue-500/10 text-blue-600 dark:text-blue-400 ring-1 ring-blue-500/20">
                  <Filter className="h-3.5 w-3.5" />
                </span>
                <span>Choose a report</span>
              </CardTitle>
              {/* Quick Presets */}
              <div className="flex items-center gap-1 text-xs text-muted-foreground">
                <span className="hidden sm:inline text-[11px] font-medium text-muted-foreground mr-1">Date range:</span>
                <button
                  type="button"
                  onClick={() => handleDatePreset("today")}
                  className="rounded-md px-2 py-0.5 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                >
                  Today
                </button>
                <button
                  type="button"
                  onClick={() => handleDatePreset("7d")}
                  className="rounded-md px-2 py-0.5 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                >
                  7 days
                </button>
                <button
                  type="button"
                  onClick={() => handleDatePreset("30d")}
                  className="rounded-md px-2 py-0.5 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                >
                  30 days
                </button>
                {(startDate || endDate || (accountId && accountId !== "ALL")) && (
                  <button
                    type="button"
                    onClick={handleResetFilters}
                    className="ml-1 rounded-md px-2 py-0.5 text-xs font-medium text-destructive hover:bg-destructive/10 transition-colors"
                  >
                    Reset
                  </button>
                )}
              </div>
            </div>
          </CardHeader>
          <CardContent className="p-5 space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {/* Report Selection */}
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-muted-foreground">
                  Report
                </label>
                <Select value={selectedReportId} onValueChange={(val) => setSelectedReportId(val)}>
                  <SelectTrigger className="h-9 w-full bg-background text-xs font-medium" data-testid="report-select-trigger">
                    <SelectValue placeholder="Select a report" />
                  </SelectTrigger>
                  <SelectContent className="max-h-80">
                    {REPORT_CATEGORIES.map((cat) => {
                      const items = availableReports.filter((r) => r.category === cat.id);
                      if (items.length === 0) return null;
                      return (
                        <SelectGroup key={cat.id}>
                          <SelectLabel>{cat.label}</SelectLabel>
                          {items.map((item) => (
                            <SelectItem key={item.id} value={item.id}>
                              {formatReportLabel(item.title)}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      );
                    })}
                  </SelectContent>
                </Select>
              </div>

              {/* Account Selection */}
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-muted-foreground">
                  eBay account
                </label>
                <Select value={accountId || "ALL"} onValueChange={(val) => setAccountId(val === "ALL" ? "" : val)}>
                  <SelectTrigger className="h-9 w-full bg-background text-xs" data-testid="account-select-trigger">
                    <SelectValue placeholder="All eBay accounts" />
                  </SelectTrigger>
                  <SelectContent className="max-h-80">
                    <SelectItem value="ALL">All eBay accounts</SelectItem>
                    {accounts.map((acc) => (
                      <SelectItem key={acc.id} value={acc.id}>
                        {acc.accountName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* Start Date */}
              <div className="space-y-1.5">
                <label htmlFor="report-start-date" className="block text-xs font-medium text-muted-foreground">
                  From date
                </label>
                <Input
                  id="report-start-date"
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="h-9 w-full rounded-lg border-input bg-background px-3 text-xs shadow-xs focus-visible:ring-primary"
                />
              </div>

              {/* End Date */}
              <div className="space-y-1.5">
                <label htmlFor="report-end-date" className="block text-xs font-medium text-muted-foreground">
                  To date
                </label>
                <Input
                  id="report-end-date"
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="h-9 w-full rounded-lg border-input bg-background px-3 text-xs shadow-xs focus-visible:ring-primary"
                />
              </div>
            </div>

            {/* Action Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-3">
              <span className="text-xs text-muted-foreground">
                {selectedDef ? formatReportLabel(selectedDef.title) : "Report"}
              </span>

              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  onClick={() => handleRunReport()}
                  disabled={running}
                  data-testid="run-report-button"
                  className="h-9 gap-2 rounded-lg bg-blue-600 px-4 text-xs font-medium text-white shadow-xs hover:bg-blue-700 active:scale-[0.98] disabled:opacity-50"
                >
                  <RefreshCw className={cn("h-3.5 w-3.5", running && "animate-spin")} />
                  <span>{running ? "Loading results…" : "Show report"}</span>
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Report Results Table */}
        <Card className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-xs print:border-none print:shadow-none">
          <CardHeader className="flex flex-row items-center justify-between border-b border-border/60 bg-muted/20 px-5 py-3.5 print:hidden">
            <CardTitle className="text-sm font-semibold text-foreground">
              {formatReportLabel(selectedDef?.title || "Report preview")}
            </CardTitle>
            <span className="rounded-md border border-border/60 bg-background px-2.5 py-0.5 font-mono text-xs font-medium tabular-nums text-muted-foreground shadow-2xs">
              {reportData.length} {reportData.length === 1 ? "row" : "rows"}
            </span>
          </CardHeader>
          <CardContent className="p-0">
            {running ? (
              <div className="flex flex-col items-center justify-center p-12 text-sm text-muted-foreground">
                <RefreshCw className="h-5 w-5 animate-spin text-primary mb-2" />
                <p>Loading results…</p>
              </div>
            ) : reportError ? (
              <div role="alert" className="p-12 text-center text-sm text-destructive">
                <p>{reportError}</p>
              </div>
            ) : reportData.length === 0 ? (
              <div className="p-12 text-center text-sm text-muted-foreground">
                <FileBarChart2 className="h-8 w-8 mx-auto mb-2 opacity-40 text-muted-foreground" />
                <p>Nothing matches these filters.</p>
              </div>
            ) : (
              <Table caption="Report results">
                  <TableHeader className="bg-muted/30">
                    <TableRow>
                      {reportColumns.map((col) => (
                        <TableHead
                          key={col.key}
                          className={cn(
                            "whitespace-nowrap px-4 py-3 text-xs font-semibold text-muted-foreground",
                            typeof reportData[0]?.[col.key] === "number" && "text-right"
                          )}
                        >
                          {formatReportLabel(col.label)}
                        </TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {reportData.map((row, idx) => (
                      <TableRow key={idx} className="transition-colors hover:bg-muted/40">
                        {reportColumns.map((col) => {
                          const val = row[col.key];
                          const displayVal =
                            val instanceof Date
                              ? val.toLocaleString()
                              : val === null || val === undefined
                              ? "—"
                              : typeof val === "boolean"
                              ? val
                                ? "Yes"
                                : "No"
                              : String(formatReportValue(col.key, val));

                          return (
                            <TableCell
                              key={col.key}
                              className={cn(
                                "whitespace-nowrap px-4 py-3 text-sm",
                                typeof val === "number" && "text-right font-mono tabular-nums font-medium text-foreground"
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
            )}
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}
