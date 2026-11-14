"use client";

import React from "react";
import Link from "next/link";
import { AppShell } from "@/components/layout/AppShell";
import { authClient } from "@/lib/auth/auth-client";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
  Package,
  AlertCircle,
  Truck,
  Send,
  Boxes,
  Split,
  ExternalLink,
  ClipboardCheck,
  Building2,
  RefreshCw,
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

export function DashboardView({
  userRole,
  userEmail,
  assignedAccountsCount,
}: DashboardViewProps) {
  const router = useRouter();
  const [metrics, setMetrics] = React.useState<ManagementDashboardMetrics | null>(null);
  const [queues, setQueues] = React.useState<WorkQueuesData | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [dataUnavailable, setDataUnavailable] = React.useState(false);
  const [activeTab, setActiveTab] = React.useState<DashboardTab>("overview");

  const fetchDashboardData = React.useCallback(async () => {
    try {
      setLoading(true);
      setDataUnavailable(false);
      const res = await fetch("/api/dashboard");
      if (!res.ok) {
        setMetrics(null);
        setQueues(null);
        setDataUnavailable(true);
        return;
      }

      const json = await res.json();
      setMetrics(json.metrics || null);
      setQueues(json.queues || null);
    } catch (error) {
      console.error("Dashboard fetch error:", error);
      setMetrics(null);
      setQueues(null);
      setDataUnavailable(true);
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    fetchDashboardData();
  }, [fetchDashboardData]);

  // Set default tab based on user's role
  React.useEffect(() => {
    if (userRole === "EBAY_ACCOUNT_OPERATOR") setActiveTab("ebay");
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

  return (
    <AppShell
      userRole={userRole}
      userEmail={userEmail}
      assignedAccountsCount={assignedAccountsCount}
      onLogout={handleLogout}
    >
      <div className="space-y-6 max-w-7xl mx-auto">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Operations overview</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Returns, receiving, inspection, inventory, and shipping.
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={fetchDashboardData}
            disabled={loading}
            className="gap-1.5 text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </Button>
        </div>

        {dataUnavailable && (
          <div role="alert" className="flex items-center gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-sm text-amber-800 dark:text-amber-300">
            <AlertCircle aria-hidden="true" className="h-4 w-4 shrink-0" />
            <span>Dashboard data could not be loaded. Refresh to try again.</span>
          </div>
        )}

        {/* Dashboard metrics */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6 sm:gap-4">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
              <CardTitle className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                Active RMAs
              </CardTitle>
              <RotateCcw className="h-4 w-4 text-blue-500" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold" data-testid="kpi-active-rmas">
                {loading ? "…" : dataUnavailable ? "—" : metrics?.totalActiveRmas ?? 0}
              </div>
              <p className="text-[11px] text-muted-foreground mt-1">
                {userRole === "EBAY_ACCOUNT_OPERATOR"
                  ? `Across ${assignedAccountsCount} assigned account${assignedAccountsCount === 1 ? "" : "s"}`
                  : "Across all eBay accounts"}
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
              <CardTitle className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                Quarantine Stock
              </CardTitle>
              <Package className="h-4 w-4 text-amber-500" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold" data-testid="kpi-quarantine">
                {loading ? "…" : dataUnavailable ? "—" : `${metrics?.quarantineUnits ?? 0} units`}
              </div>
              <p className="text-[11px] text-muted-foreground mt-1">Awaiting physical inspection</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
              <CardTitle className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                Pending Dispositions
              </CardTitle>
              <AlertCircle className="h-4 w-4 text-rose-500" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold" data-testid="kpi-pending-disp">
                {loading ? "…" : dataUnavailable ? "—" : metrics?.pendingDispositions ?? 0}
              </div>
              <p className="text-[11px] text-muted-foreground mt-1">Requires supervisor/scrap sign-off</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
              <CardTitle className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                Available Stock
              </CardTitle>
              <Boxes className="h-4 w-4 text-emerald-500" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold" data-testid="kpi-available-stock">
                {loading ? "…" : dataUnavailable ? "—" : `${metrics?.availableStockUnits ?? 0} units`}
              </div>
              <p className="text-[11px] text-muted-foreground mt-1">Units ready for allocation</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
              <CardTitle className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                Dispatched Today
              </CardTitle>
              <Send className="h-4 w-4 text-purple-500" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold" data-testid="kpi-dispatched-today">
                {loading ? "…" : dataUnavailable ? "—" : metrics?.dispatchedToday ?? 0}
              </div>
              <p className="text-[11px] text-muted-foreground mt-1">Outbound orders departed</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
              <CardTitle className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                Intake Today
              </CardTitle>
              <Truck className="h-4 w-4 text-cyan-500" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold" data-testid="kpi-intake-today">
                {loading ? "…" : dataUnavailable ? "—" : metrics?.intakeToday ?? 0}
              </div>
              <p className="text-[11px] text-muted-foreground mt-1">Returns created today</p>
            </CardContent>
          </Card>
        </div>

        {/* Role Work Queue Navigation Tabs */}
        <div className="flex items-center gap-1.5 border-b pb-2 overflow-x-auto">
          {dashboardTabs.map((tab) => {
            const Icon = tab.icon;
            const isTabActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-2 px-3 py-2 rounded-md text-xs font-semibold transition-colors shrink-0 ${
                  isTabActive
                    ? "bg-primary text-primary-foreground shadow-sm"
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
          <div className="grid gap-6 md:grid-cols-2">
            {/* Recent Active RMAs */}
            <Card className="col-span-1">
              <CardHeader className="pb-3 flex flex-row items-center justify-between">
                <CardTitle className="text-sm font-semibold">Recent Active RMAs</CardTitle>
                <Link href="/rma">
                  <Button variant="ghost" size="sm" className="text-xs">
                    View All
                  </Button>
                </Link>
              </CardHeader>
              <CardContent className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>RMA Number</TableHead>
                      <TableHead>Account</TableHead>
                      <TableHead>Buyer</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(metrics?.recentActiveRmas || []).length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={5} className="text-center text-xs text-muted-foreground py-6">
                          No active returns currently in progress.
                        </TableCell>
                      </TableRow>
                    ) : (
                      metrics?.recentActiveRmas.map((r) => (
                        <TableRow key={r.id}>
                          <TableCell className="font-mono text-xs font-semibold">
                            {r.rmaNumber}
                          </TableCell>
                          <TableCell className="text-xs">{r.accountName || "N/A"}</TableCell>
                          <TableCell className="text-xs">{r.buyerUsername}</TableCell>
                          <TableCell>
                            <Badge variant="outline" className="text-[10px]">
                              {r.status}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-right">
                            <Link href={`/rma/${r.id}`}>
                              <Button variant="ghost" size="sm" className="h-7 px-2">
                                <ExternalLink className="h-3.5 w-3.5" />
                              </Button>
                            </Link>
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>

            {/* Account Return Distribution & Disposition Breakdown */}
            <div className="space-y-6 col-span-1">
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-semibold">Returns by eBay Seller Account</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="space-y-2">
                    {(metrics?.accountDistribution || []).map((acc) => (
                      <div key={acc.accountName} className="flex items-center justify-between text-xs">
                        <span className="font-medium">{acc.accountName}</span>
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold">{acc.count}</span>
                          <span className="text-[11px] text-muted-foreground">returns</span>
                        </div>
                      </div>
                    ))}
                    {(metrics?.accountDistribution || []).length === 0 && (
                      <p className="text-xs text-muted-foreground py-2">No account returns recorded yet.</p>
                    )}
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-semibold">Disposition Channel Split</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-3 gap-2 text-center">
                    {(metrics?.dispositionSplits || []).map((d) => (
                      <div key={d.channel} className="p-2 border rounded-md bg-muted/20">
                        <span className="text-[10px] uppercase font-mono text-muted-foreground block">
                          {d.channel}
                        </span>
                        <span className="text-base font-bold">{d.totalUnits}</span>
                        <span className="text-[10px] text-muted-foreground block">units</span>
                      </div>
                    ))}
                    {(metrics?.dispositionSplits || []).length === 0 && (
                      <p className="text-xs text-muted-foreground col-span-3 py-2">
                        No dispositions recorded yet.
                      </p>
                    )}
                  </div>
                </CardContent>
              </Card>
            </div>
          </div>
        )}

        {/* TAB 2: eBay Operator Work Queue */}
        {activeTab === "ebay" && (
          <div className="space-y-6">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-semibold">
                  Draft Returns Needing Review ({queues?.ebayOperator?.draftRmas?.length || 0})
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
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
                          <Link href={`/rma/${r.id}`}>
                            <Button size="sm" variant="outline" className="text-xs h-7">
                              Review & Accept
                            </Button>
                          </Link>
                        </TableCell>
                      </TableRow>
                    ))}
                    {(queues?.ebayOperator?.draftRmas || []).length === 0 && (
                      <TableRow>
                        <TableCell colSpan={5} className="text-center text-xs text-muted-foreground py-4">
                          No draft returns awaiting review.
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-semibold">
                  In-Transit Returns Awaiting Delivery ({queues?.ebayOperator?.inTransitRmas?.length || 0})
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>RMA #</TableHead>
                      <TableHead>Account</TableHead>
                      <TableHead>Carrier & Tracking</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(queues?.ebayOperator?.inTransitRmas || []).map((r: any) => (
                      <TableRow key={r.id}>
                        <TableCell className="font-mono text-xs font-semibold">{r.rmaNumber}</TableCell>
                        <TableCell className="text-xs">{r.accountName}</TableCell>
                        <TableCell className="text-xs font-mono">{r.carrier} - {r.trackingNumber || "N/A"}</TableCell>
                        <TableCell><Badge variant="outline" className="text-[10px]">{r.status}</Badge></TableCell>
                        <TableCell className="text-right">
                          <Link href={`/rma/${r.id}`}>
                            <Button size="sm" variant="ghost" className="text-xs h-7">Track</Button>
                          </Link>
                        </TableCell>
                      </TableRow>
                    ))}
                    {(queues?.ebayOperator?.inTransitRmas || []).length === 0 && (
                      <TableRow>
                        <TableCell colSpan={5} className="text-center text-xs text-muted-foreground py-4">
                          No returns currently in transit.
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </div>
        )}

        {/* TAB 3: Receiving Dock Work Queue */}
        {activeTab === "receiving" && (
          <div className="space-y-6">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-semibold">
                  Expected Inbound Packages ({queues?.receiving?.expectedInbound?.length || 0})
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>RMA #</TableHead>
                      <TableHead>Account</TableHead>
                      <TableHead>Carrier / Tracking</TableHead>
                      <TableHead className="text-right">Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(queues?.receiving?.expectedInbound || []).map((r: any) => (
                      <TableRow key={r.id}>
                        <TableCell className="font-mono text-xs font-semibold">{r.rmaNumber}</TableCell>
                        <TableCell className="text-xs">{r.accountName}</TableCell>
                        <TableCell className="font-mono text-xs">{r.carrier} - {r.trackingNumber || "N/A"}</TableCell>
                        <TableCell className="text-right">
                          <Link href={`/receiving/${r.id}`}>
                            <Button size="sm" className="text-xs h-7">Receive Dock Intake</Button>
                          </Link>
                        </TableCell>
                      </TableRow>
                    ))}
                    {(queues?.receiving?.expectedInbound || []).length === 0 && (
                      <TableRow>
                        <TableCell colSpan={4} className="text-center text-xs text-muted-foreground py-4">
                          No pending packages expected today.
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-semibold">
                  Dock Discrepancies Requiring Investigation ({queues?.receiving?.discrepantPackages?.length || 0})
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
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
                        <TableCell><Badge variant="destructive" className="text-[10px]">{d.discrepancyType}</Badge></TableCell>
                        <TableCell className="text-xs text-muted-foreground">{d.notes || "None"}</TableCell>
                      </TableRow>
                    ))}
                    {(queues?.receiving?.discrepantPackages || []).length === 0 && (
                      <TableRow>
                        <TableCell colSpan={5} className="text-center text-xs text-muted-foreground py-4">
                          Zero discrepancy items logged.
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </div>
        )}

        {/* TAB 4: Inspector Work Queue */}
        {activeTab === "inspector" && (
          <div className="space-y-6">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-semibold">
                  Quarantine Units Ready for Inspection ({queues?.inspector?.readyForInspection?.length || 0})
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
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
                        <TableCell><Badge variant="outline" className="text-[10px]">{r.status}</Badge></TableCell>
                        <TableCell className="text-right">
                          <Link href={`/inspection/${r.id}`}>
                            <Button size="sm" className="text-xs h-7">Start Checklist</Button>
                          </Link>
                        </TableCell>
                      </TableRow>
                    ))}
                    {(queues?.inspector?.readyForInspection || []).length === 0 && (
                      <TableRow>
                        <TableCell colSpan={4} className="text-center text-xs text-muted-foreground py-4">
                          Inspection queue is currently clear!
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </div>
        )}

        {/* TAB 5: Inventory Controller Work Queue */}
        {activeTab === "inventory" && (
          <div className="space-y-6">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-semibold">
                  Approved Restock Awaiting Bin Put-Away ({queues?.inventoryController?.approvedRestock?.length || 0})
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Item ID</TableHead>
                      <TableHead>Quantity</TableHead>
                      <TableHead>Grade</TableHead>
                      <TableHead className="text-right">Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(queues?.inventoryController?.approvedRestock || []).map((i: any) => (
                      <TableRow key={i.id}>
                        <TableCell className="font-mono text-xs font-semibold">{i.id.slice(0, 8)}</TableCell>
                        <TableCell className="text-xs font-bold">{i.quantity} units</TableCell>
                        <TableCell><Badge variant="secondary" className="text-[10px]">{i.conditionGrade || "STD"}</Badge></TableCell>
                        <TableCell className="text-right">
                          <Link href="/inventory">
                            <Button size="sm" variant="outline" className="text-xs h-7">Bin Put-Away</Button>
                          </Link>
                        </TableCell>
                      </TableRow>
                    ))}
                    {(queues?.inventoryController?.approvedRestock || []).length === 0 && (
                      <TableRow>
                        <TableCell colSpan={4} className="text-center text-xs text-muted-foreground py-4">
                          No restock put-away backlog.
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-semibold">
                  Scrap Units Staged for Destruction ({queues?.inventoryController?.scrapPending?.length || 0})
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Item ID</TableHead>
                      <TableHead>Quantity</TableHead>
                      <TableHead>Scrap Reason</TableHead>
                      <TableHead className="text-right">Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(queues?.inventoryController?.scrapPending || []).map((s: any) => (
                      <TableRow key={s.id}>
                        <TableCell className="font-mono text-xs font-semibold">{s.id.slice(0, 8)}</TableCell>
                        <TableCell className="text-xs font-bold text-rose-600">{s.quantity} units</TableCell>
                        <TableCell className="text-xs">{s.scrapReason || "Unspecified"}</TableCell>
                        <TableCell className="text-right">
                          <Link href={`/disposition/${s.approvalId}`}>
                            <Button size="sm" variant="outline" className="text-xs h-7">View Approval</Button>
                          </Link>
                        </TableCell>
                      </TableRow>
                    ))}
                    {(queues?.inventoryController?.scrapPending || []).length === 0 && (
                      <TableRow>
                        <TableCell colSpan={4} className="text-center text-xs text-muted-foreground py-4">
                          Zero scrap items pending destruction.
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </div>
        )}

        {/* TAB 6: Shipping Operator Work Queue */}
        {activeTab === "shipping" && (
          <div className="space-y-6">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-semibold">
                  Open Outbound Shipment Orders ({queues?.shippingOperator?.openShipments?.length || 0})
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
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
                        <TableCell><Badge variant="outline" className="text-[10px]">{s.status}</Badge></TableCell>
                        <TableCell className="text-right">
                          <Link href={`/shipping/${s.id}`}>
                            <Button size="sm" className="text-xs h-7">Start Pick Wave</Button>
                          </Link>
                        </TableCell>
                      </TableRow>
                    ))}
                    {(queues?.shippingOperator?.openShipments || []).length === 0 && (
                      <TableRow>
                        <TableCell colSpan={5} className="text-center text-xs text-muted-foreground py-4">
                          No open shipments awaiting picking.
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-semibold">
                  Packed Shipments Ready for Carrier Dispatch ({queues?.shippingOperator?.readyForDispatch?.length || 0})
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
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
                        <TableCell className="font-mono text-xs">{s.carrier} - {s.trackingNumber || "N/A"}</TableCell>
                        <TableCell className="text-right">
                          <Link href={`/shipping/${s.id}`}>
                            <Button size="sm" variant="success" className="text-xs h-7">Confirm Dispatch</Button>
                          </Link>
                        </TableCell>
                      </TableRow>
                    ))}
                    {(queues?.shippingOperator?.readyForDispatch || []).length === 0 && (
                      <TableRow>
                        <TableCell colSpan={4} className="text-center text-xs text-muted-foreground py-4">
                          No shipments staged for dispatch pickup.
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </div>
        )}
      </div>
    </AppShell>
  );
}
