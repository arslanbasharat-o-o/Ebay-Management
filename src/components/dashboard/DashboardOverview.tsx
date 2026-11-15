"use client";

import Link from "next/link";
import {
  ArrowUpRight,
  ChevronRight,
} from "lucide-react";
import { Button } from "@/components/ui/button";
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
  canCreateRma?: boolean;
}

const countFormat = new Intl.NumberFormat();
const shareFormat = new Intl.NumberFormat(undefined, {
  style: "percent",
  maximumFractionDigits: 1,
});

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
      className={`dashboard-panel dashboard-metric min-w-0 rounded-xl border p-3.5 sm:p-4 ${featured ? "dashboard-metric-featured" : ""} ${href ? "transition-colors hover:border-primary/40 hover:bg-accent/30" : ""}`}
    >
      <h2 className="type-caption line-clamp-2 leading-tight text-muted-foreground" title={label}>{label}</h2>
      <div className={`type-metric-value mt-3 truncate tabular-nums ${featured ? "text-primary" : "text-foreground"}`} data-testid={testId}>
        {loading ? (
          <Skeleton className="skeleton-group mt-1 h-7 w-16" />
        ) : (
          value
        )}
      </div>
    </article>
  );
  return href ? (
    <Link href={href} aria-label={`${label}: ${loading ? "loading" : value}`} className="block rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2">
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
      label: "Awaiting approval",
      value: displayCount(metrics?.pendingDispositions),
      testId: "kpi-pending-disp",
      href: "/disposition",
      show: canViewDispositionMetrics,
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
  ].filter((card) => card.show);

  const accounts = metrics?.accountDistribution ?? [];
  const maxAccountReturns = Math.max(1, ...accounts.map((account) => account.count));
  const dispositions = [...(metrics?.dispositionSplits ?? [])].sort((a, b) => b.totalUnits - a.totalUnits);
  const dispositionTotal = dispositions.reduce((sum, item) => sum + item.totalUnits, 0);
  const panelCount = 1 + Number(canViewDispositionMetrics) + Number(canViewInspectionQueue);
  const panelColumns = panelCount === 3
    ? "md:grid-cols-2 xl:grid-cols-[1.2fr_1fr_1fr]"
    : panelCount === 2 ? "md:grid-cols-2" : "";
  const inspectionQueue = canViewInspectionQueue ? queues?.inspector?.readyForInspection ?? [] : [];
  const recentReturns = metrics?.recentActiveRmas ?? [];

  return (
    <div className="space-y-5">
      <section aria-label="Return, stock, and shipping summary" className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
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

      <section className={`grid min-w-0 grid-cols-1 items-start gap-4 ${panelColumns}`}>
        <article className="dashboard-panel dashboard-chart-panel min-w-0 rounded-2xl p-4 sm:p-5">
          <div className="mb-4 flex items-center justify-between gap-3">
            <h2 className="type-card-title">Returns by eBay account</h2>
          </div>
          {loading ? (
            <ContentSkeleton rows={2} label="Loading returns by eBay account" className="py-2" />
          ) : accounts.length === 0 ? (
            <p className="py-2 text-sm text-muted-foreground">{dataUnavailable ? "Return totals unavailable." : "No returns to show."}</p>
          ) : (
            <ul className="space-y-3.5">
              {accounts.map((account, index) => (
                <li key={account.accountName} className="space-y-2">
                  <div className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="min-w-0 break-words text-muted-foreground">{account.accountName}</span>
                    <span className="shrink-0 font-semibold tabular-nums">{countFormat.format(account.count)}</span>
                  </div>
                  <div aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-primary/10">
                    <div
                      className="dashboard-chart-reveal dashboard-chart-fill h-full rounded-full text-primary"
                      style={{
                        width: `${(account.count / maxAccountReturns) * 100}%`,
                        animationDelay: `${Math.min(index, 2) * 35}ms`,
                      }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </article>

        {canViewDispositionMetrics && (
          <article className="dashboard-panel dashboard-chart-panel min-w-0 rounded-2xl p-4 sm:p-5">
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 className="type-card-title">Next steps for items</h2>
              <Link href="/disposition" className="rounded-md text-xs font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                View next steps
              </Link>
            </div>
            {loading ? (
              <ContentSkeleton rows={2} label="Loading next step totals" className="py-2" />
            ) : dispositionTotal === 0 ? (
              <p className="py-2 text-sm text-muted-foreground">{dataUnavailable ? "Next step totals unavailable." : "No next steps yet."}</p>
            ) : (
              <>
                <div aria-hidden="true" className="dashboard-chart-reveal mb-3 flex h-2.5 overflow-hidden rounded-full bg-muted">
                  {dispositions.map((item) => (
                    <span
                      key={item.channel}
                      className="dashboard-chart-fill h-full"
                      style={{
                        width: `${(item.totalUnits / dispositionTotal) * 100}%`,
                        color: `hsl(${dispositionColors[item.channel] ?? "var(--muted-foreground)"})`,
                      }}
                    />
                  ))}
                </div>
                <ul className="divide-y divide-border/60">
                  {dispositions.map((item) => (
                    <li key={item.channel} className="grid grid-cols-[auto_minmax(0,1fr)_auto_3.5rem] items-baseline gap-2 py-1.5 text-sm">
                      <span
                        aria-hidden="true"
                        className="h-2 w-2 self-center rounded-sm"
                        style={{ backgroundColor: `hsl(${dispositionColors[item.channel] ?? "var(--muted-foreground)"})` }}
                      />
                      <span className="break-words text-muted-foreground">{formatDisplayValue(item.channel)}</span>
                      <span className="font-semibold tabular-nums">{countFormat.format(item.totalUnits)}</span>
                      <span className="text-right text-xs tabular-nums text-muted-foreground">{shareFormat.format(item.totalUnits / dispositionTotal)}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </article>
        )}

        {canViewInspectionQueue && (
          <article className="dashboard-panel min-w-0 rounded-2xl p-4 sm:p-5">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className="type-card-title">Items to check</h2>
              <Link href="/inspection" aria-label="Open item checks" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-primary transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <ArrowUpRight aria-hidden="true" className="h-4 w-4" />
              </Link>
            </div>
            {loading ? (
              <ContentSkeleton rows={2} label="Loading item check queue" className="py-2" />
            ) : inspectionQueue.length === 0 ? (
              <p className="py-2 text-sm text-muted-foreground">{dataUnavailable ? "Item check queue unavailable." : "No items waiting to be checked."}</p>
            ) : (
              <ul className="divide-y divide-border/80">
                {inspectionQueue.slice(0, 5).map((item) => (
                  <li key={item.id}>
                    <Link href={`/inspection/${item.id}`} className="flex min-w-0 items-center gap-3 py-3 transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                      <span className="h-7 w-1 shrink-0 rounded-full bg-primary" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-semibold text-foreground">{item.rmaNumber}</span>
                        <span className="mt-0.5 block truncate text-xs text-muted-foreground">{item.accountName || "eBay account"}</span>
                      </span>
                      <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground" />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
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
            <ContentSkeleton rows={3} label="Loading recent returns" className="p-2 py-4" />
          ) : recentReturns.length === 0 ? (
            <div className="px-2 py-7 text-center">
              <p className="text-sm text-muted-foreground">No open returns.</p>
              {canCreateRma && (
                <Button asChild variant="outline" size="sm" className="mt-3">
                  <Link href="/rma/new">Create return</Link>
                </Button>
              )}
            </div>
          ) : recentReturns.map((item) => (
            <article key={item.id} className="rounded-xl border border-border/80 bg-background/50 p-3">
              <div className="flex min-w-0 items-center justify-between gap-2">
                <Link href={`/rma/${item.id}`} className="truncate text-xs font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  {item.rmaNumber}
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
                <TableHead>Return number</TableHead>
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
                    <p className="text-sm text-muted-foreground">No open returns.</p>
                    {canCreateRma && (
                      <Button asChild variant="outline" size="sm" className="mt-3">
                        <Link href="/rma/new">Create return</Link>
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ) : recentReturns.map((item) => (
                <TableRow key={item.id}>
                  <TableCell className="whitespace-nowrap font-mono text-xs font-semibold text-primary">{item.rmaNumber}</TableCell>
                  <TableCell className="max-w-48 truncate text-xs">{item.accountName || "Not available"}</TableCell>
                  <TableCell className="max-w-40 truncate text-xs">{item.buyerUsername}</TableCell>
                  <TableCell><RmaStatusBadge status={item.status} /></TableCell>
                  <TableCell className="whitespace-nowrap text-xs text-muted-foreground">{formatDateTime(item.createdAt)}</TableCell>
                  <TableCell className="text-right">
                    <Button asChild variant="ghost" size="sm" className="h-8 gap-1 px-2 text-xs">
                      <Link href={`/rma/${item.id}`} aria-label={`Open return ${item.rmaNumber}`}>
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
