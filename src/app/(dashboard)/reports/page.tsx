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
  { id: "RMA", label: "Returns and RMAs" },
  { id: "DISPOSITION", label: "Inspection and disposition" },
  { id: "INVENTORY", label: "Inventory and stock" },
  { id: "SHIPPING", label: "Outbound shipping" },
  { id: "GOVERNANCE", label: "Discrepancies and workload" },
];

const DEFAULT_REPORT_ITEMS: ReportItem[] = [
  // Returns and RMAs
  { id: "rma-master", title: "Returns overview", description: "All RMA intake and return lifecycle events", category: "RMA", columns: [] },
  { id: "account-summary", title: "Returns by account", description: "Aggregated return metrics broken down by eBay account", category: "RMA", columns: [] },
  { id: "monthly-trend", title: "Monthly activity", description: "Return volume, resolution, and disposition trends by month", category: "RMA", columns: [] },
  { id: "sku-returns", title: "Returns by SKU", description: "Top returned items and SKU-level defect frequency", category: "RMA", columns: [] },
  { id: "return-reasons", title: "Return reasons", description: "Customer-reported and technician-verified defect breakdown", category: "RMA", columns: [] },
  { id: "aging-report", title: "Return and quarantine age", description: "Inventory age and duration in quarantine hold bays", category: "RMA", columns: [] },
  // Inspection and disposition
  { id: "item-performance", title: "Results by item", description: "Inspection pass rates and test result distribution", category: "DISPOSITION", columns: [] },
  { id: "disposition-summary", title: "Disposition by destination", description: "Units routed to Restock, Relist, Scrap, or Vendor Return", category: "DISPOSITION", columns: [] },
  { id: "restock-log", title: "Restock activity", description: "Items approved and returned to active inventory", category: "DISPOSITION", columns: [] },
  { id: "scrap-log", title: "Disposal approvals", description: "Items condemned and routed for scrap or recycling", category: "DISPOSITION", columns: [] },
  { id: "vendor-returns", title: "Vendor returns log", description: "Defective units flagged for supplier return or RTV", category: "DISPOSITION", columns: [] },
  { id: "vendor-credits", title: "Vendor credits", description: "Credit memo status for units returned to vendors", category: "DISPOSITION", columns: [] },
  { id: "relisting-log", title: "eBay relisting activity", description: "Refurbished or restocked items relisted on eBay", category: "DISPOSITION", columns: [] },
  // Inventory
  { id: "movement-ledger", title: "Inventory movements", description: "Chronological warehouse inventory ledger", category: "INVENTORY", columns: [] },
  { id: "current-balances", title: "Current stock", description: "On-hand SKU quantities by warehouse location", category: "INVENTORY", columns: [] },
  // Shipping
  { id: "dispatch-log", title: "Outbound shipments", description: "Carrier dispatches and manifest records", category: "SHIPPING", columns: [] },
  { id: "shipment-history", title: "Shipment history", description: "Historical record of outbound orders and replacements", category: "SHIPPING", columns: [] },
  // Governance
  { id: "discrepancies", title: "Warehouse discrepancies", description: "Missing, damaged, or uncataloged physical intake discrepancies", category: "GOVERNANCE", columns: [] },
  { id: "workload-report", title: "Team workload", description: "Operator throughput across intake, inspection, and packing", category: "GOVERNANCE", columns: [] },
];

function formatReportLabel(value: string) {
  return value
    .toLowerCase()
    .replace(/^./, (letter) => letter.toUpperCase())
    .replace(/\brmas?\b/gi, (match) => match.toLowerCase().endsWith("s") ? "RMAs" : "RMA")
    .replace(/\bskus?\b/gi, (match) => match.toLowerCase().endsWith("s") ? "SKUs" : "SKU")
    .replace(/\bids?\b/gi, (match) => match.toLowerCase().endsWith("s") ? "IDs" : "ID")
    .replace(/\bebay\b/gi, "eBay")
    .replace(/\byyyy-mm\b/gi, "YYYY-MM");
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
                <span>Export CSV</span>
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
                <span>Export Excel</span>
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
          <h2 className="text-xl font-medium">{formatReportLabel(selectedDef?.title || "Operational report")}</h2>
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
                <span className="hidden sm:inline text-[11px] font-medium text-muted-foreground mr-1">Presets:</span>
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
                  Report type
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
                {selectedDef ? formatReportLabel(selectedDef.title) : "Operational report"}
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
                  <span>{running ? "Running report…" : "Run report"}</span>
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
              {reportData.length} {reportData.length === 1 ? "record" : "records"}
            </span>
          </CardHeader>
          <CardContent className="p-0">
            {running ? (
              <div className="flex flex-col items-center justify-center p-12 text-sm text-muted-foreground">
                <RefreshCw className="h-5 w-5 animate-spin text-primary mb-2" />
                <p>Generating report…</p>
              </div>
            ) : reportError ? (
              <div role="alert" className="p-12 text-center text-sm text-destructive">
                <p>{reportError}</p>
              </div>
            ) : reportData.length === 0 ? (
              <div className="p-12 text-center text-sm text-muted-foreground">
                <FileBarChart2 className="h-8 w-8 mx-auto mb-2 opacity-40 text-muted-foreground" />
                <p>No records match the selected filters.</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader className="bg-muted/30">
                    <TableRow>
                      {reportColumns.map((col) => (
                        <TableHead key={col.key} className="whitespace-nowrap px-4 py-3 text-xs font-semibold text-muted-foreground">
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
                              : String(val);

                          return (
                            <TableCell
                              key={col.key}
                              className={cn(
                                "whitespace-nowrap px-4 py-3 text-sm",
                                typeof val === "number" && "font-mono tabular-nums font-medium text-foreground"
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
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}
