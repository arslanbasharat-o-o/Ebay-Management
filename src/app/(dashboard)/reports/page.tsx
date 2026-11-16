"use client";

import * as React from "react";
import { AppShell } from "@/components/layout/AppShell";
import { useUserPermission, useUserRole } from "@/components/layout/RoleContext";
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
import { SearchableSelect } from "@/components/ui/searchable-select";
import {
  FileBarChart2,
  Download,
  Printer,
  Filter,
  FileSpreadsheet,
} from "lucide-react";
import type { ReportColumn } from "@/lib/reports/builder";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { formatReportValue } from "@/lib/ui/display-labels";
import { getResourceLoadError, type ResourceLoadState } from "@/lib/ui/resource-state";
import { cn } from "@/lib/utils";
import { TableSkeletonRows } from "@/components/ui/skeleton";
import { useStickyState } from "@/lib/ui/use-sticky-state";

interface ReportItem {
  id: string;
  title: string;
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
  { id: "rma-master", title: "Returns overview", category: "RMA", columns: [] },
  { id: "account-summary", title: "Returns by eBay account", category: "RMA", columns: [] },
  { id: "monthly-trend", title: "Monthly returns", category: "RMA", columns: [] },
  { id: "sku-returns", title: "Returns by product", category: "RMA", columns: [] },
  { id: "return-reasons", title: "Return reasons", category: "RMA", columns: [] },
  { id: "aging-report", title: "Returns and items on hold", category: "RMA", columns: [] },
  // Item checks and next steps
  { id: "item-performance", title: "Item check results", category: "DISPOSITION", columns: [] },
  { id: "disposition-summary", title: "Next steps for items", category: "DISPOSITION", columns: [] },
  { id: "restock-log", title: "Items returned to stock", category: "DISPOSITION", columns: [] },
  { id: "scrap-log", title: "Items approved for disposal", category: "DISPOSITION", columns: [] },
  { id: "vendor-returns", title: "Returns to suppliers", category: "DISPOSITION", columns: [] },
  { id: "vendor-credits", title: "Supplier credits", category: "DISPOSITION", columns: [] },
  { id: "relisting-log", title: "Items listed again on eBay", category: "DISPOSITION", columns: [] },
  // Stock
  { id: "movement-ledger", title: "Stock changes", category: "INVENTORY", columns: [] },
  { id: "current-balances", title: "Current stock", category: "INVENTORY", columns: [] },
  // Shipping
  { id: "dispatch-log", title: "Shipments sent", category: "SHIPPING", columns: [] },
  { id: "shipment-history", title: "Shipment history", category: "SHIPPING", columns: [] },
  // Issues and team activity
  { id: "discrepancies", title: "Items that need attention", category: "GOVERNANCE", columns: [] },
  { id: "workload-report", title: "Team activity", category: "GOVERNANCE", columns: [] },
];

function formatReportLabel(value: string) {
  return value.replace(/^./, (letter) => letter.toUpperCase()).replace(/\bebay\b/gi, "eBay");
}

export default function ReportsPage() {
  const role = useUserRole();
  const canExportReports = useUserPermission(PERMISSIONS.REPORT_EXPORT);
  const [reports, setReports] = React.useState<ReportItem[]>([]);
  const [selectedReportId, setSelectedReportId] = useStickyState("reports.reportId", "rma-master");
  const [reportData, setReportData] = React.useState<Record<string, any>[]>([]);
  const [reportColumns, setReportColumns] = React.useState<ReportColumn[]>([]);
  const [reportRunState, setReportRunState] = React.useState<ResourceLoadState>({ status: "idle" });
  const running = reportRunState.status === "loading";
  const reportError = getResourceLoadError(reportRunState);
  const reportRequestId = React.useRef(0);

  // Filters
  const [startDate, setStartDate] = useStickyState("reports.startDate", "");
  const [endDate, setEndDate] = useStickyState("reports.endDate", "");
  const [accountId, setAccountId] = useStickyState("reports.accountId", "");
  const [accounts, setAccounts] = React.useState<Array<{ id: string; accountName: string }>>([]);
  // Rendered after mount so the print header timestamp can't mismatch the server HTML.
  const [printTimestamp, setPrintTimestamp] = React.useState<string | null>(null);

  React.useEffect(() => {
    setPrintTimestamp(new Date().toLocaleString());
  }, []);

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

  React.useEffect(() => {
    if (selectedReportId) {
      handleRunReport(selectedReportId);
    }
  }, [selectedReportId, handleRunReport]);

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
      <div className="mx-auto w-full max-w-[1680px] space-y-6 print:max-w-none print:p-0">
        {/* Header Actions */}
        <div className="flex flex-wrap items-center justify-between gap-4 print:hidden">
          <h1 className="type-page-title">Reports</h1>
          <div className="flex flex-wrap items-center gap-2">
            {canExportReports && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handleExport("csv")}
                disabled={reportData.length === 0 || running}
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
                disabled={reportData.length === 0 || running}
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
              disabled={reportData.length === 0 || running}
              data-testid="print-report-button"
              className="h-9 gap-2 rounded-lg text-xs font-medium shadow-xs"
            >
              <Printer className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
              <span>Print report</span>
            </Button>
          </div>
        </div>

        {/* Print Header */}
        <div className="hidden print:block mb-4 border-b pb-2">
            <h2 className="type-section-title">{formatReportLabel(selectedDef?.title || "Report")}</h2>
          <p className="text-xs text-muted-foreground">
            Created {printTimestamp}
          </p>
        </div>

        {/* Controls & Filter Panel */}
        <Card className="relative z-20 rounded-2xl border border-border/70 bg-card shadow-xs print:hidden">
          <CardHeader className="rounded-t-2xl border-b border-border/60 bg-muted/20 px-5 py-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-foreground">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary/10 text-primary ring-1 ring-primary/20">
                  <Filter className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
                <span>Choose a report</span>
              </CardTitle>
              {/* Quick Presets */}
              <div className="flex items-center gap-1 text-xs text-muted-foreground">
                <span className="hidden sm:inline text-xs font-medium text-muted-foreground mr-1">Date range:</span>
                <Button
                  type="button"
                  onClick={() => handleDatePreset("today")}
                  variant="ghost"
                  size="sm"
                  className="h-auto rounded-md px-2 py-0.5 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  Today
                </Button>
                <Button
                  type="button"
                  onClick={() => handleDatePreset("7d")}
                  variant="ghost"
                  size="sm"
                  className="h-auto rounded-md px-2 py-0.5 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  7 days
                </Button>
                <Button
                  type="button"
                  onClick={() => handleDatePreset("30d")}
                  variant="ghost"
                  size="sm"
                  className="h-auto rounded-md px-2 py-0.5 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  30 days
                </Button>
                {(startDate || endDate || (accountId && accountId !== "ALL")) && (
                  <Button
                    type="button"
                    onClick={handleResetFilters}
                    variant="ghost"
                    size="sm"
                    className="ml-1 h-auto rounded-md px-2 py-0.5 text-xs font-medium text-destructive hover:bg-destructive/10"
                  >
                    Reset
                  </Button>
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
                <SearchableSelect
                  data-testid="report-select-trigger"
                  aria-label="Report"
                  value={selectedReportId}
                  onChange={(val) => setSelectedReportId(val)}
                  placeholder="Select a report"
                  searchPlaceholder="Search reports..."
                  options={availableReports.map((item) => ({
                    value: item.id,
                    label: formatReportLabel(item.title),
                    description: REPORT_CATEGORIES.find((cat) => cat.id === item.category)?.label,
                  }))}
                />
              </div>

              {/* Account Selection */}
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-muted-foreground">
                  eBay account
                </label>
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
                  className="w-full rounded-lg border-input bg-background px-3"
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
                  className="w-full rounded-lg border-input bg-background px-3"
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
                  isPending={running}
                  data-testid="run-report-button"
              className="gap-2 px-4"
                >
                  Run report
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Report Results Table */}
        <Card className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-xs print:border-none print:shadow-none">
          <CardHeader className="flex flex-row items-center justify-between border-b border-border/60 bg-muted/20 px-5 py-3.5 print:hidden">
            <CardTitle className="text-foreground">
              {formatReportLabel(selectedDef?.title || "Report preview")}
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
                      : Array.from({ length: 5 }, (_, i) => ({ key: String(i), label: `Column ${i + 1}` }))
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
              <div role="alert" className="flex flex-col items-center gap-3 p-12 text-center text-sm text-destructive">
                <p>{reportError}</p>
                <Button variant="outline" size="sm" onClick={() => handleRunReport()} isPending={running}>
                  Try again
                </Button>
              </div>
            ) : reportData.length === 0 ? (
              <div className="p-12 text-center text-sm text-muted-foreground">
                <FileBarChart2 className="h-8 w-8 mx-auto mb-2 opacity-40 text-muted-foreground" aria-hidden="true" />
                <p>No results for these filters. Change your date range or report type, then run report again.</p>
              </div>
            ) : (
              <Table caption="Report results">
                  <TableHeader>
                    <TableRow>
                      {reportColumns.map((col) => (
                        <TableHead
                          key={col.key}
                          className={cn(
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
                      <TableRow key={idx}>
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
