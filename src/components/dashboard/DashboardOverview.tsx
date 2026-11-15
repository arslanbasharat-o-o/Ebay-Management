"use client";

import * as React from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  Boxes,
  ChevronRight,
  ClipboardCheck,
  RotateCcw,
  Send,
  ShieldAlert,
  Truck,
} from "lucide-react";
import {
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  XAxis,
  YAxis,
} from "recharts";
import { Button } from "@/components/ui/button";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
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

const DISPOSITION_CHART_COLORS: Record<string, string> = {
  RESTOCK: "hsl(var(--ops-chart-green))",
  REPAIR: "hsl(var(--ops-chart-blue))",
  RETURN_TO_VENDOR: "hsl(var(--ops-chart-purple))",
  SCRAP: "hsl(var(--ops-chart-amber))",
};

const ACCOUNT_CHART_CONFIG = {
  count: { label: "Returns", color: "hsl(var(--ops-chart-blue))" },
} satisfies ChartConfig;

function dispositionColor(channel: string) {
  const key = channel.toUpperCase();
  if (key.includes("RESTOCK")) return DISPOSITION_CHART_COLORS.RESTOCK;
  if (key.includes("REPAIR")) return DISPOSITION_CHART_COLORS.REPAIR;
  if (key.includes("VENDOR") || key.includes("RETURN")) return DISPOSITION_CHART_COLORS.RETURN_TO_VENDOR;
  if (key.includes("SCRAP") || key.includes("DISCARD")) return DISPOSITION_CHART_COLORS.SCRAP;
  return "hsl(var(--ops-chart-cyan))";
}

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

function compactAccountName(value: string) {
  const accountNumber = value.match(/\d{6,}$/)?.[0];
  if (accountNumber) return `…${accountNumber.slice(-4)}`;
  return value.length > 10 ? `${value.slice(0, 9)}…` : value;
}

function MetricCard({
  label,
  value,
  unit,
  icon: Icon,
  accent,
  testId,
  href,
  loading = false,
}: {
  label: string;
  value: string | number;
  unit?: string;
  icon: typeof RotateCcw;
  accent: string;
  testId: string;
  href?: string;
  loading?: boolean;
}) {
  const card = (
    <article
      className={`dashboard-panel dashboard-metric min-w-0 rounded-xl border p-3.5 sm:p-4 ${href ? "transition-colors hover:border-primary/40 hover:bg-accent/30" : ""}`}
      style={{ "--metric-accent": accent } as React.CSSProperties}
    >
      <div className="flex min-w-0 items-center justify-between gap-2">
        <h2 className="type-caption truncate text-muted-foreground">{label}</h2>
        <span className="dashboard-metric-icon flex h-7 w-7 shrink-0 items-center justify-center rounded-lg sm:h-8 sm:w-8">
          <Icon aria-hidden="true" className="h-4 w-4" />
        </span>
      </div>
      <div className="type-metric-value mt-2.5 truncate text-foreground" data-testid={testId}>
        {loading ? (
          <Skeleton className="skeleton-group mt-1 h-7 w-16" />
        ) : (
          <>
            {value}
            {unit && <span className="ml-1.5 text-xs font-medium text-muted-foreground">{unit}</span>}
          </>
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
    dataUnavailable ? "—" : new Intl.NumberFormat().format(value ?? 0);
  const metricCards = [
    {
      label: "Open returns",
      value: displayCount(metrics?.totalActiveRmas),
      icon: RotateCcw,
      accent: "var(--primary)",
      testId: "kpi-active-rmas",
      href: "/rma",
      show: true,
    },
    {
      label: "Items on hold",
      value: displayCount(metrics?.quarantineUnits),
      unit: "items",
      icon: ShieldAlert,
      accent: "var(--ops-chart-amber)",
      testId: "kpi-quarantine",
      href: "/inventory",
      show: true,
    },
    {
      label: "Next steps waiting for approval",
      value: displayCount(metrics?.pendingDispositions),
      icon: ClipboardCheck,
      accent: "var(--primary)",
      testId: "kpi-pending-disp",
      href: "/disposition",
      show: canViewDispositionMetrics,
    },
    {
      label: "Available items",
      value: displayCount(metrics?.availableStockUnits),
      unit: "items",
      icon: Boxes,
      accent: "var(--success)",
      testId: "kpi-available-stock",
      href: "/inventory",
      show: true,
    },
    {
      label: "Returns created today",
      value: displayCount(metrics?.intakeToday),
      icon: Truck,
      accent: "var(--primary)",
      testId: "kpi-intake-today",
      href: "/rma",
      show: true,
    },
    {
      label: "Shipped today",
      value: displayCount(metrics?.dispatchedToday),
      icon: Send,
      accent: "var(--primary)",
      testId: "kpi-dispatched-today",
      href: "/shipping",
      show: canViewShippingMetrics,
    },
  ].filter((card) => card.show);

  const accounts = metrics?.accountDistribution ?? [];
  const maxAccountReturns = Math.max(1, ...accounts.map((account) => account.count));
  const dispositions = metrics?.dispositionSplits ?? [];
  const dispositionTotal = dispositions.reduce((sum, item) => sum + item.totalUnits, 0);
  const dispositionChartConfig: ChartConfig = {
    totalUnits: { label: "Items" },
    ...Object.fromEntries(dispositions.map((item) => [
      item.channel,
      { label: formatDisplayValue(item.channel), color: dispositionColor(item.channel) },
    ])),
  };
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
            unit={card.unit}
            icon={card.icon}
            accent={card.accent}
            testId={card.testId}
            href={card.href}
            loading={loading}
          />
        ))}
      </section>

      <section className={`grid min-w-0 grid-cols-1 gap-4 ${canViewInspectionQueue ? "lg:grid-cols-2 xl:grid-cols-[1.2fr_1fr_1fr]" : "lg:grid-cols-2"}`}>
        <article className="dashboard-panel min-w-0 rounded-2xl p-4 sm:p-5">
          <div className="mb-5 flex items-center justify-between gap-3">
            <h2 className="type-card-title">Returns by eBay account</h2>
          </div>
          {loading ? (
            <ContentSkeleton rows={4} label="Loading returns by eBay account" className="py-3" />
          ) : accounts.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">No returns to show.</p>
          ) : (
            <ChartContainer config={ACCOUNT_CHART_CONFIG} className="h-40 min-h-40">
              <LineChart
                accessibilityLayer
                data={accounts}
                margin={{ top: 8, right: 8, left: -18, bottom: 0 }}
              >
                <CartesianGrid vertical={false} strokeDasharray="3 3" />
                <XAxis
                  dataKey="accountName"
                  axisLine={false}
                  tickLine={false}
                  tickMargin={8}
                  minTickGap={12}
                  tickFormatter={compactAccountName}
                />
                <YAxis
                  allowDecimals={false}
                  axisLine={false}
                  tickLine={false}
                  tickCount={4}
                  width={28}
                  domain={[0, Math.max(2, Math.ceil(maxAccountReturns * 1.2))]}
                  tickFormatter={(value: number) => new Intl.NumberFormat().format(value)}
                />
                <ChartTooltip content={<ChartTooltipContent />} />
                <Line
                  dataKey="count"
                  name="Returns"
                  type="monotone"
                  stroke="var(--color-count)"
                  strokeWidth={2.5}
                  dot={{ r: 3, fill: "var(--color-count)", stroke: "hsl(var(--card))", strokeWidth: 2 }}
                  activeDot={{ r: 5 }}
                />
              </LineChart>
            </ChartContainer>
          )}
        </article>

        {canViewDispositionMetrics && (
          <article className="dashboard-panel min-w-0 rounded-2xl p-4 sm:p-5">
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 className="type-card-title">Next steps for items</h2>
              <Link href="/disposition" className="rounded-md text-xs font-medium text-primary hover:text-primary/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                View next steps
              </Link>
            </div>
            {loading ? (
              <div role="status" aria-live="polite" aria-busy="true" className="skeleton-group flex items-center justify-center gap-6 py-5">
                <span className="sr-only">Loading next step totals</span>
                <Skeleton className="h-36 w-36 shrink-0 rounded-full" />
                <div aria-hidden="true" className="hidden w-36 space-y-3 sm:block">
                  <Skeleton className="h-3 w-full" />
                  <Skeleton className="h-3 w-4/5" />
                  <Skeleton className="h-3 w-3/5" />
                  <Skeleton className="h-3 w-4/5" />
                </div>
              </div>
            ) : dispositionTotal === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">No next steps yet.</p>
            ) : (
              <div className="flex flex-col items-center gap-5 sm:flex-row sm:justify-center sm:gap-6 2xl:gap-8">
                <div className="relative size-36 shrink-0" role="img" aria-label={`${new Intl.NumberFormat().format(dispositionTotal)} items`}>
                  <ChartContainer config={dispositionChartConfig} className="size-full">
                    <PieChart accessibilityLayer>
                      <Pie
                        data={dispositions}
                        dataKey="totalUnits"
                        nameKey="channel"
                        innerRadius={50}
                        outerRadius={64}
                        paddingAngle={1.5}
                        stroke="hsl(var(--card))"
                        strokeWidth={2}
                      >
                        {dispositions.map((item) => (
                          <Cell key={item.channel} fill={dispositionColor(item.channel)} />
                        ))}
                      </Pie>
                    </PieChart>
                  </ChartContainer>
                  <div aria-hidden="true" className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
                    <span className="type-metric-value text-foreground">{new Intl.NumberFormat().format(dispositionTotal)}</span>
                    <span className="mt-1 text-xs text-muted-foreground">items</span>
                  </div>
                </div>
                <ul className="grid w-full grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-1 sm:max-w-48 2xl:max-w-none 2xl:grid-cols-2">
                  {dispositions.map((item) => (
                    <li key={item.channel} className="flex min-w-0 items-center gap-2 text-xs">
                      <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: dispositionColor(item.channel) }} />
                      <span className="min-w-0 flex-1 truncate text-muted-foreground">{formatDisplayValue(item.channel)}</span>
                      <span className="shrink-0 font-semibold tabular-nums text-foreground">{new Intl.NumberFormat().format(item.totalUnits)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </article>
        )}

        {canViewInspectionQueue && (
          <article className="dashboard-panel min-w-0 rounded-2xl p-4 sm:p-5">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className="type-card-title">Items to check</h2>
              <Link href="/inspection" aria-label="Open item checks" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-primary transition-colors hover:bg-accent hover:text-primary/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <ArrowUpRight aria-hidden="true" className="h-4 w-4" />
              </Link>
            </div>
            {loading ? (
              <ContentSkeleton rows={4} label="Loading item check queue" className="py-2" />
            ) : inspectionQueue.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">No items waiting to be checked.</p>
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
          <Button asChild variant="ghost" size="sm" className="h-8 gap-1 px-2 text-xs text-primary hover:text-primary/80">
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
                <Link href={`/rma/${item.id}`} className="truncate text-xs font-semibold text-primary hover:text-primary/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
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
