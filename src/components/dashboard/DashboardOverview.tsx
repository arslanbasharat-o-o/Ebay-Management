"use client";

import Link from "next/link";
import {
  ArrowUpRight,
  ChevronRight,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { BarChart } from "@/components/ui/bar-chart";
import { ItemsToCheckRings } from "@/components/dashboard/ItemsToCheckRings";
import { NextStepsDotGraph } from "@/components/dashboard/NextStepsDotGraph";
import { RmaStatusBadge } from "@/components/rma/RmaStatusBadge";
import { ContentSkeleton, Skeleton, TableSkeletonRows } from "@/components/ui/skeleton";
import { formatDisplayValue } from "@/lib/ui/display-labels";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { ManagementDashboardMetrics, WorkQueuesData } from "@/lib/dashboard/service";

interface DashboardOverviewProps {
  metrics: ManagementDashboardMetrics | null;
  queues: WorkQueuesData | null;
  loading: boolean;
  dataUnavailable: boolean;
  canViewDispositionMetrics: boolean;
  canViewShippingMetrics: boolean;
  canViewInspectionQueue: boolean;
  canViewSupplierReturns?: boolean;
  canCreateRma?: boolean;
}

const countFormat = new Intl.NumberFormat();
const shareFormat = new Intl.NumberFormat(undefined, {
  style: "percent",
  maximumFractionDigits: 1,
});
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

const dispositionColors: Record<string, string> = {
  RESTOCK: "var(--ops-chart-green)",
  RELIST: "var(--primary)",
  RETURN_TO_VENDOR: "var(--ops-chart-violet)",
  REPAIR: "var(--ops-chart-cyan)",
  SCRAP: "var(--destructive)",
  HOLD: "var(--ops-chart-amber)",
};

function formatDateTime(value: Date | string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function MetricCard({
  label,
  value,
  testId,
  href,
  featured = false,
  loading = false,
}: {
  label: string;
  value: string | number;
  testId: string;
  href?: string;
  featured?: boolean;
  loading?: boolean;
}) {
  const card = (
    <article
      className={`dashboard-panel dashboard-metric min-w-0 flex flex-col justify-between rounded-xl border p-3.5 sm:p-4 ${featured ? "dashboard-metric-featured" : ""} ${href ? "transition-colors hover:border-primary/40 hover:bg-accent/30" : ""}`}
    >
      <h2 className="type-caption truncate leading-tight text-muted-foreground" title={label}>{label}</h2>
      <div className={`type-metric-value mt-2.5 truncate tabular-nums ${featured ? "text-primary" : "text-foreground"}`} data-testid={testId}>
        {loading ? (
          <Skeleton className="skeleton-group mt-1 h-7 w-16" />
        ) : (
          value
        )}
      </div>
    </article>
  );
  return href ? (
    <Link href={href} aria-label={`${label}: ${loading ? "loading" : value}`} className="block rounded-xl outline-none focus:outline-none focus-visible:outline-none">
      {card}
    </Link>
  ) : card;
}

export function DashboardOverview({
  metrics,
  queues,
  loading,
  dataUnavailable,
  canViewDispositionMetrics,
  canViewShippingMetrics,
  canViewInspectionQueue,
  canViewSupplierReturns = true,
  canCreateRma = false,
}: DashboardOverviewProps) {
  const displayCount = (value: number | undefined) =>
    dataUnavailable ? "—" : countFormat.format(value ?? 0);
  const metricCards: Array<{
    label: string;
    value: string;
    testId: string;
    href: string;
    featured?: boolean;
    show: boolean;
  }> = [
    {
      label: "Open returns",
      value: displayCount(metrics?.totalActiveRmas),
      testId: "kpi-active-rmas",
      href: "/rma",
      featured: true,
      show: true,
    },
    {
      label: "Items on hold",
      value: displayCount(metrics?.quarantineUnits),
      testId: "kpi-quarantine",
      href: "/inventory",
      show: true,
    },
    {
      label: "Warehouse processing",
      value: displayCount(metrics?.pendingDispositions),
      testId: "kpi-pending-disp",
      href: "/disposition",
      show: canViewDispositionMetrics,
    },
    {
      label: "Supplier pending",
      value: displayCount(metrics?.supplierReturnsSummary?.totalPending),
      testId: "kpi-supplier-pending",
      href: "/supplier-returns",
      show: Boolean(canViewSupplierReturns),
    },
    {
      label: "Available items",
      value: displayCount(metrics?.availableStockUnits),
      testId: "kpi-available-stock",
      href: "/inventory",
      show: true,
    },
    {
      label: "Returns today",
      value: displayCount(metrics?.intakeToday),
      testId: "kpi-intake-today",
      href: "/rma",
      show: true,
    },
    {
      label: "Shipped today",
      value: displayCount(metrics?.dispatchedToday),
      testId: "kpi-dispatched-today",
      href: "/shipping",
      show: canViewShippingMetrics,
    },
    {
      label: "Completed today",
      value: displayCount(metrics?.completedToday),
      testId: "kpi-completed-today",
      href: "/rma?status=COMPLETED",
      show: true,
    },
  ].filter((card) => card.show);

  const accounts = metrics?.accountDistribution ?? [];
  const maxAccountReturns = Math.max(1, ...accounts.map((account) => account.count));
  const dispositions = [...(metrics?.dispositionSplits ?? [])].sort((a, b) => b.totalUnits - a.totalUnits);
  const dispositionTotal = dispositions.reduce((sum, item) => sum + item.totalUnits, 0);
  const panelCount = 1 + Number(canViewInspectionQueue) + Number(canViewDispositionMetrics) + Number(canViewSupplierReturns);
  const panelColumns = panelCount === 4
    ? "md:grid-cols-2 2xl:grid-cols-4"
    : panelCount === 3
    ? "md:grid-cols-2 lg:grid-cols-3"
    : panelCount === 2 ? "md:grid-cols-2" : "";
  const inspectionQueue = canViewInspectionQueue ? queues?.inspector?.readyForInspection ?? [] : [];
  const recentReturns = metrics?.recentActiveRmas ?? [];

  return (
    <div className="space-y-5">
      <section aria-label="Return, stock, and shipping summary" className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-4">
        {metricCards.filter((card) => card.show).map((card) => (
          <MetricCard
            key={card.testId}
            label={card.label}
            value={card.value}
            testId={card.testId}
            href={card.href}
            featured={card.featured}
            loading={loading}
          />
        ))}
      </section>

      <section className={`grid min-w-0 grid-cols-1 items-stretch gap-4 ${panelColumns}`}>
        <article className="dashboard-panel dashboard-chart-panel flex h-full min-w-0 flex-col rounded-2xl p-4 sm:p-5">
          <div className="mb-4 flex items-center justify-between gap-3">
            <h2 className="type-card-title">Returns by eBay account</h2>
          </div>
          <div className="flex-1">
            {loading ? (
              <div className="space-y-3 py-2" role="status" aria-busy="true">
                <span className="sr-only">Loading returns by eBay account</span>
                {[80, 55, 40, 25].map((width, idx) => (
                  <div key={idx} className="flex items-center gap-3">
                    <Skeleton className="h-3.5 w-24 shrink-0" />
                    <div className="flex-1">
                      <Skeleton className="h-6 rounded-md" style={{ width: `${width}%` }} />
                    </div>
                    <Skeleton className="h-3.5 w-7 shrink-0" />
                  </div>
                ))}
              </div>
            ) : accounts.length === 0 ? (
              <p className="py-2 text-sm text-muted-foreground">{dataUnavailable ? "Return totals unavailable." : "No returns to show."}</p>
            ) : (
              <BarChart
                orientation="horizontal"
                data={accounts.map((a) => a.count)}
                labels={accounts.map((a) => a.accountName)}
                name="Returns"
                showValues={true}
                color="hsl(var(--primary))"
                radius={4}
              />
            )}
          </div>
        </article>

        {canViewInspectionQueue && (
          <article className="dashboard-panel flex h-full min-w-0 flex-col rounded-2xl p-4 sm:p-5">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className="type-card-title">Warehouse intake</h2>
              <Link href="/receiving" aria-label="Open warehouse intake" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-primary transition-colors hover:bg-accent hover:text-accent-foreground focus:outline-none focus-visible:outline-none">
                <ArrowUpRight aria-hidden="true" className="h-4 w-4" />
              </Link>
            </div>
            <div className="flex-1">
              {loading ? (
                <div className="flex flex-1 items-center justify-center py-4" role="status" aria-busy="true">
                  <span className="sr-only">Loading warehouse intake queue</span>
                  <div className="relative flex size-44 items-center justify-center rounded-full border-8 border-muted/60">
                    <div className="flex size-32 items-center justify-center rounded-full border-8 border-muted/50">
                      <div className="flex size-20 items-center justify-center rounded-full border-8 border-muted/40">
                        <div className="flex flex-col items-center justify-center">
                          <Skeleton className="h-6 w-10" />
                          <Skeleton className="mt-1 h-2.5 w-12" />
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              ) : dataUnavailable && inspectionQueue.length === 0 ? (
                <p className="py-2 text-sm text-muted-foreground">Warehouse intake queue unavailable.</p>
              ) : inspectionQueue.length === 0 ? (
                <p className="py-2 text-sm text-muted-foreground">No warehouse items waiting for intake.</p>
              ) : (
                <ItemsToCheckRings queue={inspectionQueue} />
              )}
            </div>
          </article>
        )}

        {canViewDispositionMetrics && (
          <article className="dashboard-panel dashboard-chart-panel flex h-full min-w-0 flex-col rounded-2xl p-4 sm:p-5">
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 className="type-card-title">Warehouse processing</h2>
              <Link href="/disposition" className="rounded-md text-xs font-medium text-primary hover:underline focus:outline-none focus-visible:outline-none">
                View processing
              </Link>
            </div>
            <div className="flex-1">
              {loading ? (
                <div className="space-y-3.5 py-1" role="status" aria-busy="true">
                  <span className="sr-only">Loading warehouse processing totals</span>
                  <div className="grid grid-cols-12 gap-1 py-1">
                    {Array.from({ length: 48 }, (_, i) => (
                      <Skeleton key={i} className="aspect-square w-full rounded-xs opacity-70" />
                    ))}
                  </div>
                  <Skeleton className="h-2.5 w-full rounded-full" />
                  <div className="divide-y divide-border/60">
                    {Array.from({ length: 3 }, (_, i) => (
                      <div key={i} className="flex items-center justify-between gap-3 py-1.5">
                        <div className="flex items-center gap-2">
                          <Skeleton className="h-2 w-2 rounded-xs shrink-0" />
                          <Skeleton className="h-3.5 w-24" />
                        </div>
                        <div className="flex items-center gap-3">
                          <Skeleton className="h-3.5 w-8" />
                          <Skeleton className="h-3 w-10" />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : dispositionTotal === 0 ? (
                <p className="py-2 text-sm text-muted-foreground">{dataUnavailable ? "Processing totals unavailable." : "No items in warehouse processing."}</p>
              ) : (
                <>
                  <NextStepsDotGraph
                    dispositions={dispositions}
                    totalUnits={dispositionTotal}
                    dispositionColors={dispositionColors}
                    className="mb-3"
                  />
                  <ul className="divide-y divide-border/60">
                    {dispositions.map((item) => (
                      <li key={item.channel} className="grid grid-cols-[auto_minmax(0,1fr)_auto_3.5rem] items-baseline gap-2 py-1.5 text-sm">
                        <span
                          aria-hidden="true"
                          className="h-2 w-2 self-center rounded-sm"
                          style={{ backgroundColor: `hsl(${dispositionColors[item.channel] ?? "var(--muted-foreground)"})` }}
                        />
                        <span className="break-words text-muted-foreground">
                          {item.channel === "RESTOCK" ? "Previously restocked" : formatDisplayValue(item.channel)}
                        </span>
                        <span className="font-semibold tabular-nums">{countFormat.format(item.totalUnits)}</span>
                        <span className="text-right text-xs tabular-nums text-muted-foreground">{shareFormat.format(item.totalUnits / dispositionTotal)}</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          </article>
        )}

        {canViewSupplierReturns && (
          <article className="dashboard-panel dashboard-chart-panel flex h-full min-w-0 flex-col rounded-2xl p-4 sm:p-5">
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 className="type-card-title">Supplier returns</h2>
              <Link
                href="/supplier-returns"
                className="rounded-md text-xs font-medium text-primary hover:underline focus:outline-none focus-visible:outline-none"
              >
                View supplier returns
              </Link>
            </div>
            <div className="flex-1">
              {loading ? (
                <div className="space-y-3 py-1" role="status" aria-busy="true">
                  <span className="sr-only">Loading supplier returns</span>
                  <div className="grid grid-cols-2 gap-2">
                    <Skeleton className="h-14 rounded-lg" />
                    <Skeleton className="h-14 rounded-lg" />
                  </div>
                  <div className="divide-y divide-border/60 pt-2">
                    {Array.from({ length: 3 }, (_, i) => (
                      <div key={i} className="flex items-center justify-between gap-3 py-2">
                        <Skeleton className="h-3.5 w-24" />
                        <Skeleton className="h-5 w-16 rounded-md" />
                      </div>
                    ))}
                  </div>
                </div>
              ) : !metrics?.supplierReturnsSummary || (metrics.supplierReturnsSummary.pendingCount === 0 && (metrics.supplierReturnsSummary.recent?.length ?? 0) === 0) ? (
                <p className="py-2 text-sm text-muted-foreground">{dataUnavailable ? "Supplier return totals unavailable." : "No supplier returns pending."}</p>
              ) : (
                <div className="flex flex-col gap-3">
                  <div className="grid grid-cols-2 gap-2">
                    <div className="rounded-lg border border-border/60 bg-accent/20 p-2.5">
                      <div className="text-xs text-muted-foreground">Pending claims</div>
                      <div className="mt-1 text-lg font-semibold tabular-nums text-foreground">
                        {countFormat.format(metrics.supplierReturnsSummary.pendingCount)}
                      </div>
                    </div>
                    <div className="rounded-lg border border-border/60 bg-accent/20 p-2.5">
                      <div className="text-xs text-muted-foreground">Expected credit</div>
                      <div className="mt-1 text-lg font-semibold tabular-nums text-foreground">
                        {formatMoney(metrics.supplierReturnsSummary.totalExpectedCents)}
                      </div>
                    </div>
                  </div>

                  <ul className="divide-y divide-border/60 text-sm">
                    {(metrics.supplierReturnsSummary.recent || []).slice(0, 4).map((claim) => (
                      <li key={claim.id} className="flex items-center justify-between gap-2 py-2">
                        <div className="min-w-0">
                          <Link
                            href="/supplier-returns"
                            className="truncate font-medium text-foreground hover:text-primary hover:underline"
                          >
                            Order #{claim.orderId}
                          </Link>
                          <div className="truncate text-xs text-muted-foreground">{claim.vendorName}</div>
                        </div>
                        <div className="shrink-0 text-right">
                          <Badge
                            variant={
                              claim.status === "PENDING"
                                ? "warning"
                                : claim.status.startsWith("APPROVED") || claim.status === "REPLACEMENT"
                                ? "success"
                                : "destructive"
                            }
                          >
                            {claim.status === "PENDING"
                              ? "Pending"
                              : claim.status.startsWith("APPROVED")
                              ? "Approved"
                              : claim.status === "REPLACEMENT"
                              ? "Replacement"
                              : "Rejected"}
                          </Badge>
                          <div className="mt-0.5 font-mono text-xs tabular-nums text-muted-foreground">
                            {formatMoney(claim.expectedRefundCents)}
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </article>
        )}
      </section>

      <section className="dashboard-panel min-w-0 overflow-hidden rounded-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-border/80 px-4 py-3.5 sm:px-5">
          <h2 className="type-card-title">Recent returns</h2>
          <Button asChild variant="ghost" size="sm" className="h-8 gap-1 px-2 text-xs text-primary hover:underline">
            <Link href="/rma">
              View all
              <ArrowUpRight aria-hidden="true" className="h-3.5 w-3.5" />
            </Link>
          </Button>
        </div>

        <div className="space-y-2 p-3 sm:hidden">
          {loading ? (
            <div className="space-y-2 p-1" role="status" aria-busy="true">
              <span className="sr-only">Loading recent returns</span>
              {Array.from({ length: 3 }, (_, idx) => (
                <article key={idx} className="rounded-xl border border-border/80 bg-background/50 p-3 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <Skeleton className="h-4 w-28" />
                    <Skeleton className="h-5 w-20 rounded-full" />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Skeleton className="h-3 w-12" />
                      <Skeleton className="h-3.5 w-24" />
                    </div>
                    <div className="space-y-1">
                      <Skeleton className="h-3 w-12" />
                      <Skeleton className="h-3.5 w-24" />
                    </div>
                  </div>
                  <Skeleton className="h-3 w-28" />
                </article>
              ))}
            </div>
          ) : recentReturns.length === 0 ? (
            <div className="px-2 py-7 text-center">
              <p className="text-sm text-muted-foreground">No open returns. Create a return to begin tracking parcels.</p>
              {canCreateRma && (
                <Button asChild variant="outline" size="sm" className="mt-3">
                  <Link href="/rma/new">Create return</Link>
                </Button>
              )}
            </div>
          ) : recentReturns.map((item) => (
            <article key={item.id} className="rounded-xl border border-border/80 bg-background/50 p-3">
              <div className="flex min-w-0 items-center justify-between gap-2">
                <Link href={`/rma/${item.id}`} className="truncate text-xs font-semibold text-primary hover:underline focus:outline-none focus-visible:outline-none">
                  {item.orderId ? `Order #${item.orderId}` : "Return"}
                </Link>
                <RmaStatusBadge status={item.status} />
              </div>
              <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                <div className="min-w-0">
                  <span className="block text-xs text-muted-foreground">Account</span>
                  <span className="block truncate text-foreground">{item.accountName || "Not available"}</span>
                </div>
                <div className="min-w-0">
                  <span className="block text-xs text-muted-foreground">Buyer</span>
                  <span className="block truncate text-foreground">{item.buyerUsername}</span>
                </div>
                <div className="col-span-2 text-xs text-muted-foreground">{formatDateTime(item.createdAt)}</div>
              </div>
            </article>
          ))}
        </div>

        <div className="hidden sm:block">
          <Table caption="Recent returns" className="min-w-[48rem]">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>eBay order</TableHead>
                <TableHead>Account</TableHead>
                <TableHead>Buyer</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Opened</TableHead>
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableSkeletonRows columns={6} rows={5} label="Loading recent returns" />
              ) : recentReturns.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="py-10 text-center">
                    <p className="text-sm text-muted-foreground">No open returns. Create a return to begin tracking parcels.</p>
                    {canCreateRma && (
                      <Button asChild variant="outline" size="sm" className="mt-3">
                        <Link href="/rma/new">Create return</Link>
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ) : recentReturns.map((item) => (
                <TableRow key={item.id}>
                  <TableCell className="whitespace-nowrap font-medium text-xs text-primary">{item.orderId ? `Order #${item.orderId}` : "Return"}</TableCell>
                  <TableCell className="max-w-48 truncate text-xs">{item.accountName || "Not available"}</TableCell>
                  <TableCell className="max-w-40 truncate text-xs">{item.buyerUsername}</TableCell>
                  <TableCell><RmaStatusBadge status={item.status} /></TableCell>
                  <TableCell className="whitespace-nowrap text-xs text-muted-foreground">{formatDateTime(item.createdAt)}</TableCell>
                  <TableCell className="text-right">
                    <Button asChild variant="ghost" size="sm" className="h-8 gap-1 px-2 text-xs">
                      <Link href={`/rma/${item.id}`} aria-label={`Open return for order ${item.orderId || item.rmaNumber}`}>
                        Open
                        <ChevronRight aria-hidden="true" className="h-3.5 w-3.5" />
                      </Link>
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </section>
    </div>
  );
}
