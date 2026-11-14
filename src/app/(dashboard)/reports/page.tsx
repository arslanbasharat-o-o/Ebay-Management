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
import {
  FileBarChart2,
  Download,
  Printer,
  Calendar,
  Filter,
  RefreshCw,
  FileSpreadsheet,
} from "lucide-react";
import type { ReportColumn } from "@/lib/reports/builder";

interface ReportItem {
  id: string;
  title: string;
  description: string;
  category: "RMA" | "INVENTORY" | "SHIPPING" | "DISPOSITION" | "GOVERNANCE";
  columns: ReportColumn[];
}

export default function ReportsPage() {
  const [reports, setReports] = React.useState<ReportItem[]>([]);
  const [selectedReportId, setSelectedReportId] = React.useState<string>("rma-master");
  const [reportData, setReportData] = React.useState<Record<string, any>[]>([]);
  const [reportColumns, setReportColumns] = React.useState<ReportColumn[]>([]);
  const [loadingList, setLoadingList] = React.useState(true);
  const [running, setRunning] = React.useState(false);

  // Filters
  const [startDate, setStartDate] = React.useState("");
  const [endDate, setEndDate] = React.useState("");
  const [accountId, setAccountId] = React.useState("");
  const [accounts, setAccounts] = React.useState<Array<{ id: string; accountName: string }>>([]);

  // Fetch report definitions on mount
  React.useEffect(() => {
    async function loadReportsAndAccounts() {
      try {
        setLoadingList(true);
        const [repRes, accRes] = await Promise.all([
          fetch("/api/reports"),
          fetch("/api/accounts"),
        ]);
        if (repRes.ok) {
          const json = await repRes.json();
          setReports(json.reports || []);
        }
        if (accRes.ok) {
          const accJson = await accRes.json();
          setAccounts(accJson.accounts || []);
        }
      } catch (e) {
        console.error("Failed to load reports metadata:", e);
      } finally {
        setLoadingList(false);
      }
    }
    loadReportsAndAccounts();
  }, []);

  const handleRunReport = React.useCallback(
    async (rId = selectedReportId) => {
      try {
        setRunning(true);
        const params = new URLSearchParams();
        if (startDate) params.set("startDate", startDate);
        if (endDate) params.set("endDate", endDate);
        if (accountId) params.set("accountId", accountId);
        params.set("limit", "100");

        const res = await fetch(`/api/reports/${rId}?${params.toString()}`);
        if (res.ok) {
          const json = await res.json();
          setReportData(json.data || []);
          setReportColumns(json.definition?.columns || []);
        } else {
          const err = await res.json();
          alert(err.error || "Failed to run report");
        }
      } catch (e) {
        console.error("Report execution error:", e);
      } finally {
        setRunning(false);
      }
    },
    [selectedReportId, startDate, endDate, accountId]
  );

  React.useEffect(() => {
    if (selectedReportId) {
      handleRunReport(selectedReportId);
    }
  }, [selectedReportId, handleRunReport]);

  const handleExport = (format: "csv" | "xlsx") => {
    const params = new URLSearchParams();
    params.set("format", format);
    if (startDate) params.set("startDate", startDate);
    if (endDate) params.set("endDate", endDate);
    if (accountId) params.set("accountId", accountId);

    window.open(`/api/reports/${selectedReportId}/export?${params.toString()}`, "_blank");
  };

  const handlePrint = () => {
    window.print();
  };

  const selectedDef = reports.find((r) => r.id === selectedReportId);

  return (
    <AppShell>
      <div className="space-y-6 max-w-7xl mx-auto print:max-w-none print:p-0">
        {/* Header (Hidden in Print) */}
        <div className="flex items-center justify-between print:hidden">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Reports</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Review returns, receiving, inspection, inventory, and shipping.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => handleExport("csv")}
              className="flex items-center gap-1.5 text-xs"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export CSV</span>
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => handleExport("xlsx")}
              className="flex items-center gap-1.5 text-xs"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              <span>Export XLSX</span>
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={handlePrint}
              className="flex items-center gap-1.5 text-xs"
            >
              <Printer className="h-3.5 w-3.5" />
              <span>Print Layout</span>
            </Button>
          </div>
        </div>

        {/* Print Header */}
        <div className="hidden print:block mb-4 border-b pb-2">
          <h2 className="text-xl font-bold">{selectedDef?.title || "Operational Report"}</h2>
          <p className="text-xs text-muted-foreground">
            TX Parts • Created {new Date().toLocaleString()}
          </p>
        </div>

        {/* Controls & Filter Panel (Hidden in Print) */}
        <Card className="print:hidden">
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-semibold flex items-center gap-2">
              <Filter className="h-4 w-4 text-primary" />
              <span>Report filters</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              {/* Report Dropdown */}
              <div className="col-span-1 md:col-span-2">
                <label className="text-xs font-semibold block mb-1">Select Operational Report (19 Total)</label>
                <select
                  value={selectedReportId}
                  onChange={(e) => setSelectedReportId(e.target.value)}
                  className="w-full h-9 rounded-md border border-input bg-background px-3 text-xs font-medium focus:ring-1 focus:ring-ring"
                >
                  <optgroup label="RMA Lifecycle & Accounts">
                    <option value="rma-master">RMA Master Summary Report</option>
                    <option value="account-summary">Account Summary & Return Rates</option>
                    <option value="monthly-trend">Monthly Operations Volume Trend</option>
                    <option value="sku-returns">SKU Return Frequency & Volume</option>
                    <option value="return-reasons">Return Reasons Code Analysis</option>
                    <option value="aging-report">RMA & Quarantine Aging Report</option>
                    <option value="discrepancies">Warehouse Discrepancy & Variance Log</option>
                  </optgroup>
                  <optgroup label="Triage, Inspection & Disposition">
                    <option value="category-performance">Hardware Category Performance</option>
                    <option value="disposition-summary">Split Disposition Channel Distribution</option>
                    <option value="restock-log">Restock Execution Log</option>
                    <option value="scrap-log">Scrap Inventory & Approvals</option>
                    <option value="vendor-returns">Vendor Returns Log</option>
                    <option value="vendor-credits">Vendor Credits & Supplier Recovery</option>
                    <option value="relisting-log">eBay Channel Relisting Log</option>
                  </optgroup>
                  <optgroup label="Inventory Ledger & Fulfillment">
                    <option value="movement-ledger">Inventory Movement Ledger</option>
                    <option value="current-balances">Current Warehouse Stock Balances</option>
                    <option value="dispatch-log">Outbound Dispatch Log</option>
                    <option value="shipment-history">Shipment Fulfillment History</option>
                    <option value="workload-report">Operator Workload & Throughput</option>
                  </optgroup>
                </select>
              </div>

              {/* Date Filters */}
              <div>
                <label className="text-xs font-semibold block mb-1">Start Date</label>
                <Input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="h-9 text-xs"
                />
              </div>
              <div>
                <label className="text-xs font-semibold block mb-1">End Date</label>
                <Input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="h-9 text-xs"
                />
              </div>
            </div>

            {/* Additional Filter Row */}
            <div className="flex items-center justify-between gap-4 pt-1">
              <div className="flex items-center gap-3">
                {accounts.length > 0 && (
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-muted-foreground">eBay Account:</span>
                    <select
                      value={accountId}
                      onChange={(e) => setAccountId(e.target.value)}
                      className="h-8 rounded-md border border-input bg-background px-2 text-xs font-medium"
                    >
                      <option value="">All Assigned Accounts</option>
                      {accounts.map((acc) => (
                        <option key={acc.id} value={acc.id}>
                          {acc.accountName}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              <Button
                size="sm"
                onClick={() => handleRunReport()}
                disabled={running}
                className="flex items-center gap-1.5 text-xs h-8"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${running ? "animate-spin" : ""}`} />
                <span>Run Report</span>
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* Report Results Table */}
        <Card className="print:border-none print:shadow-none">
          <CardHeader className="pb-3 flex flex-row items-center justify-between print:hidden">
            <div>
              <CardTitle className="text-base font-semibold">
                {selectedDef?.title || "Report Preview"}
              </CardTitle>
              <p className="text-xs text-muted-foreground mt-0.5">
                {selectedDef?.description}
              </p>
            </div>
            <Badge variant="secondary" className="font-mono text-xs">
              {reportData.length} records
            </Badge>
          </CardHeader>
          <CardContent className="p-0">
            {running ? (
              <div className="p-12 text-center text-sm text-muted-foreground">
                Loading report data...
              </div>
            ) : reportData.length === 0 ? (
              <div className="p-12 text-center">
                <FileBarChart2 className="h-8 w-8 text-muted-foreground mx-auto mb-2 opacity-50" />
                <p className="font-medium text-sm">No records match the selected parameters</p>
                <p className="text-xs text-muted-foreground mt-1">
                  Try adjusting the date range or selecting a different report.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      {reportColumns.map((col) => (
                        <TableHead key={col.key} className="text-xs whitespace-nowrap font-bold">
                          {col.label}
                        </TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {reportData.map((row, idx) => (
                      <TableRow key={idx} className="hover:bg-muted/40">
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
                              className={`text-xs whitespace-nowrap ${
                                typeof val === "number" ? "font-mono font-medium" : ""
                              }`}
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
