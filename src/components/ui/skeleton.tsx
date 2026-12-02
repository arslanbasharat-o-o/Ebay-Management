import * as React from "react";
import { cn } from "@/lib/utils";
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from "@/components/ui/table";
import { Card, CardHeader, CardContent } from "@/components/ui/card";

export function Skeleton({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      aria-hidden="true"
      className={cn("skeleton rounded-md", className)}
      {...props}
    />
  );
}

export function TableSkeletonRows({
  rows = 5,
  columns = 5,
  label = "Loading records",
}: {
  rows?: number;
  columns?: number;
  label?: string;
}) {
  return (
    <TableRow>
      <TableCell colSpan={columns} className="py-4">
        <div role="status" aria-live="polite" aria-busy="true" className="skeleton-group space-y-4 px-2">
          <span className="sr-only">{label}</span>
          {Array.from({ length: rows }, (_, row) => (
            <div
              key={row}
              aria-hidden="true"
              className="grid items-center gap-4"
              style={{
                gridTemplateColumns: `repeat(${Math.min(columns, 8)}, minmax(0, 1fr))`,
              }}
            >
              {Array.from({ length: columns }, (_, column) => (
                <Skeleton
                  key={column}
                  className={cn(
                    "h-3.5",
                    column === 0
                      ? "w-4/5 font-medium"
                      : column === columns - 1
                      ? "w-1/2 justify-self-end"
                      : (column + row) % 2 === 0
                      ? "w-3/4"
                      : "w-2/3"
                  )}
                />
              ))}
            </div>
          ))}
        </div>
      </TableCell>
    </TableRow>
  );
}

export function ContentSkeleton({
  rows = 3,
  label = "Loading content",
  className,
}: {
  rows?: number;
  label?: string;
  className?: string;
}) {
  return (
    <div role="status" aria-live="polite" aria-busy="true" className={cn("skeleton-group space-y-3", className)}>
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }, (_, index) => (
        <Skeleton
          key={index}
          className={cn("h-3.5", index % 3 === 2 ? "w-2/3" : "w-full")}
        />
      ))}
    </div>
  );
}

/**
 * Dashboard Overview Skeleton
 * Faithfully mirrors Operations Overview: 6 metric cards, 3 chart panels (Bar, Dot graph, Radial rings), and Recent Returns table.
 */
export function DashboardOverviewSkeleton() {
  const panelClass = "dashboard-panel flex h-full min-w-0 flex-col rounded-2xl p-4 sm:p-5";

  return (
    <div role="status" aria-live="polite" aria-busy="true" className="skeleton-group space-y-5">
      <span className="sr-only">Loading dashboard</span>

      {/* Row of 8 KPI Metric Cards */}
      <div aria-hidden="true" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-8">
        {Array.from({ length: 8 }, (_, index) => (
          <div key={index} className="dashboard-panel dashboard-metric min-w-0 rounded-xl border p-3.5 sm:p-4">
            <Skeleton className="h-3 w-20" />
            <Skeleton className="mt-3 h-7 w-16" />
          </div>
        ))}
      </div>

      {/* 4 Chart & Queue Panels */}
      <div aria-hidden="true" className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {/* Panel 1: Returns by eBay account (horizontal bar chart skeleton) */}
        <div className={panelClass}>
          <div className="mb-4 flex items-center justify-between">
            <Skeleton className="h-4 w-44" />
          </div>
          <div className="flex-1 space-y-3 py-2">
            {[85, 60, 45, 30, 15].map((width, idx) => (
              <div key={idx} className="flex items-center gap-3">
                <Skeleton className="h-3.5 w-24 shrink-0" />
                <div className="flex-1">
                  <Skeleton className="h-6 rounded-md" style={{ width: `${width}%` }} />
                </div>
                <Skeleton className="h-3.5 w-7 shrink-0" />
              </div>
            ))}
          </div>
        </div>

        {/* Panel 2: Warehouse intake (radial rings chart skeleton) */}
        <div className={panelClass}>
          <div className="mb-3 flex items-center justify-between">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="size-8 rounded-lg" />
          </div>
          <div className="flex flex-1 items-center justify-center py-4">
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
        </div>

        {/* Panel 3: Warehouse processing (dot graph and breakdown list) */}
        <div className={panelClass}>
          <div className="mb-4 flex items-center justify-between">
            <Skeleton className="h-4 w-36" />
            <Skeleton className="h-3 w-20" />
          </div>
          <div className="flex-1 space-y-3.5">
            {/* Dot graph grid skeleton */}
            <div className="grid grid-cols-12 gap-1 py-1">
              {Array.from({ length: 48 }, (_, i) => (
                <Skeleton key={i} className="aspect-square w-full rounded-xs opacity-70" />
              ))}
            </div>
            {/* Progress bar skeleton */}
            <Skeleton className="h-2.5 w-full rounded-full" />
            {/* Breakdown rows */}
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
        </div>

        {/* Panel 4: Supplier returns */}
        <div className={panelClass}>
          <div className="mb-4 flex items-center justify-between">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-3 w-24" />
          </div>
          <div className="flex-1 space-y-3 py-1">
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
        </div>
      </div>

      {/* Recent Returns Table */}
      <div aria-hidden="true" className="dashboard-panel min-w-0 overflow-hidden rounded-2xl">
        <div className="flex items-center justify-between border-b border-border/80 px-4 py-3.5 sm:px-5">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-4 w-16" />
        </div>
        <div className="p-0">
          <Table caption="Recent returns loading">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead><Skeleton className="h-3.5 w-24" /></TableHead>
                <TableHead><Skeleton className="h-3.5 w-20" /></TableHead>
                <TableHead><Skeleton className="h-3.5 w-16" /></TableHead>
                <TableHead><Skeleton className="h-3.5 w-20" /></TableHead>
                <TableHead><Skeleton className="h-3.5 w-20" /></TableHead>
                <TableHead className="text-right"><Skeleton className="ml-auto h-3.5 w-12" /></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableSkeletonRows columns={6} rows={5} label="Loading recent returns" />
            </TableBody>
          </Table>
        </div>
      </div>
    </div>
  );
}

/**
 * RMA Table Page Skeleton
 * Matches /rma: Title, buttons, search & filter card, 8-column table.
 */
export function RmaTableSkeleton() {
  return (
    <div role="status" aria-live="polite" aria-busy="true" className="skeleton-group mx-auto flex w-full max-w-[1680px] flex-col gap-6">
      <span className="sr-only">Loading returns</span>

      {/* Header */}
      <div aria-hidden="true" className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Skeleton className="h-7 w-48" />
        <div className="flex items-center gap-2">
          <Skeleton className="h-9 w-24 rounded-lg" />
          <Skeleton className="h-9 w-32 rounded-lg" />
        </div>
      </div>

      {/* Filters Card */}
      <Card aria-hidden="true">
        <CardContent className="p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Skeleton className="h-9 w-full rounded-md" />
            <Skeleton className="h-9 w-full rounded-md" />
            <Skeleton className="h-9 w-full rounded-md" />
            <Skeleton className="h-9 w-full rounded-md" />
          </div>
        </CardContent>
      </Card>

      {/* Data Table */}
      <Card aria-hidden="true" className="overflow-hidden">
        <Table caption="Returns loading" className="min-w-[58rem]">
          <TableHeader>
            <TableRow>
              <TableHead><Skeleton className="h-3.5 w-24" /></TableHead>
              <TableHead><Skeleton className="h-3.5 w-24" /></TableHead>
              <TableHead><Skeleton className="h-3.5 w-32" /></TableHead>
              <TableHead><Skeleton className="h-3.5 w-24" /></TableHead>
              <TableHead><Skeleton className="h-3.5 w-20" /></TableHead>
              <TableHead className="text-right"><Skeleton className="ml-auto h-3.5 w-12" /></TableHead>
              <TableHead><Skeleton className="h-3.5 w-28" /></TableHead>
              <TableHead><Skeleton className="h-3.5 w-24" /></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableSkeletonRows columns={8} rows={6} label="Loading returns" />
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}

/**
 * RMA New Form Skeleton
 * Matches /rma/new: Container max-w-[1400px], Title, 4 cards with form grids, label dropzone, line item table.
 */
export function RmaNewSkeleton() {
  return (
    <div role="status" aria-live="polite" aria-busy="true" className="skeleton-group mx-auto flex w-full max-w-[1400px] flex-col gap-6 pb-12">
      <span className="sr-only">Loading create return form</span>

      {/* Header */}
      <div aria-hidden="true">
        <Skeleton className="h-7 w-48" />
      </div>

      {/* Card 1: Return and account details */}
      <Card aria-hidden="true">
        <CardHeader>
          <Skeleton className="h-5 w-56" />
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="space-y-2">
              <Skeleton className="h-3.5 w-28" />
              <Skeleton className="h-9 w-full rounded-md" />
            </div>
          ))}
        </CardContent>
      </Card>

      {/* Card 2: Return label upload */}
      <Card aria-hidden="true">
        <CardHeader>
          <Skeleton className="h-5 w-40" />
        </CardHeader>
        <CardContent>
          <div className="flex h-28 items-center justify-center rounded-lg border-2 border-dashed border-border/80">
            <Skeleton className="h-4 w-48" />
          </div>
        </CardContent>
      </Card>

      {/* Card 3: Reason & notes */}
      <Card aria-hidden="true">
        <CardHeader>
          <Skeleton className="h-5 w-48" />
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Skeleton className="h-3.5 w-24" />
              <Skeleton className="h-9 w-full rounded-md" />
            </div>
            <div className="space-y-2">
              <Skeleton className="h-3.5 w-20" />
              <Skeleton className="h-9 w-full rounded-md" />
            </div>
          </div>
          <div className="space-y-2">
            <Skeleton className="h-3.5 w-24" />
            <Skeleton className="h-20 w-full rounded-md" />
          </div>
        </CardContent>
      </Card>

      {/* Card 4: Expected items */}
      <Card aria-hidden="true">
        <CardHeader className="flex flex-row items-center justify-between">
          <Skeleton className="h-5 w-44" />
          <Skeleton className="h-8 w-24 rounded-md" />
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="rounded-lg border p-4 space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Skeleton className="h-9 w-full rounded-md" />
              <Skeleton className="h-9 w-full rounded-md" />
            </div>
            <div className="grid grid-cols-3 gap-4">
              <Skeleton className="h-9 w-full rounded-md" />
              <Skeleton className="h-9 w-full rounded-md" />
              <Skeleton className="h-9 w-full rounded-md" />
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Submit footer */}
      <div aria-hidden="true" className="flex justify-end gap-3">
        <Skeleton className="h-9 w-24 rounded-lg" />
        <Skeleton className="h-9 w-32 rounded-lg" />
      </div>
    </div>
  );
}

/**
 * RMA Detail Page Skeleton
 * Matches /rma/[id]: Max-w-[1400px], Back link, Title + status badge + buttons, 3-column layout (details + items + progress).
 */
export function RmaDetailSkeleton() {
  return (
    <div role="status" aria-live="polite" aria-busy="true" className="skeleton-group mx-auto flex w-full max-w-[1400px] flex-col gap-6 pb-12">
      <span className="sr-only">Loading return details</span>

      {/* Back link & Header */}
      <div aria-hidden="true" className="flex flex-col gap-3">
        <Skeleton className="h-4 w-32" />
        <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
          <div className="space-y-2">
            <div className="flex items-center gap-3">
              <Skeleton className="h-7 w-48 font-mono" />
              <Skeleton className="h-6 w-24 rounded-full" />
            </div>
            <Skeleton className="h-3.5 w-36" />
          </div>
          <div className="flex items-center gap-2">
            <Skeleton className="h-9 w-28 rounded-lg" />
            <Skeleton className="h-9 w-36 rounded-lg" />
          </div>
        </div>
      </div>

      {/* Main Grid: 2 columns details/items + 1 column timeline */}
      <div aria-hidden="true" className="grid grid-cols-1 gap-6 md:grid-cols-3">
        <div className="space-y-6 md:col-span-2">
          {/* Return details card */}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <Skeleton className="h-5 w-32" />
              <Skeleton className="h-7 w-16 rounded-md" />
            </CardHeader>
            <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {Array.from({ length: 6 }, (_, i) => (
                <div key={i} className="space-y-1.5">
                  <Skeleton className="h-3 w-20" />
                  <Skeleton className="h-4 w-3/4" />
                </div>
              ))}
            </CardContent>
          </Card>

          {/* Expected items card */}
          <Card className="overflow-hidden">
            <CardHeader>
              <Skeleton className="h-5 w-40" />
            </CardHeader>
            <Table caption="Expected items loading">
              <TableHeader>
                <TableRow>
                  <TableHead><Skeleton className="h-3.5 w-16" /></TableHead>
                  <TableHead><Skeleton className="h-3.5 w-36" /></TableHead>
                  <TableHead><Skeleton className="h-3.5 w-20" /></TableHead>
                  <TableHead className="text-right"><Skeleton className="ml-auto h-3.5 w-16" /></TableHead>
                  <TableHead className="text-right"><Skeleton className="ml-auto h-3.5 w-16" /></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableSkeletonRows columns={5} rows={3} label="Loading items" />
              </TableBody>
            </Table>
          </Card>
        </div>

        {/* Right column: Progress / Timeline */}
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <Skeleton className="h-5 w-32" />
            </CardHeader>
            <CardContent className="space-y-4">
              {Array.from({ length: 4 }, (_, i) => (
                <div key={i} className="flex items-start gap-3">
                  <Skeleton className="size-6 shrink-0 rounded-full" />
                  <div className="flex-1 space-y-1.5">
                    <Skeleton className="h-3.5 w-32" />
                    <Skeleton className="h-3 w-24" />
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

/**
 * Receiving Queue Page Skeleton
 * Matches /receiving: Title, Scan banner card with barcode icon, Inbound queue table card.
 */
export function ReceivingQueueSkeleton() {
  return (
    <div role="status" aria-live="polite" aria-busy="true" className="skeleton-group mx-auto flex w-full max-w-[1680px] flex-col gap-6">
      <span className="sr-only">Loading check-in queue</span>

      {/* Header */}
      <div aria-hidden="true">
        <Skeleton className="h-7 w-48" />
      </div>

      {/* Scan Banner */}
      <Card aria-hidden="true" className="border-primary/20 bg-primary/[0.03]">
        <CardContent className="flex flex-col items-stretch justify-between gap-4 p-4 sm:flex-row sm:items-center">
          <div className="flex items-center gap-3">
            <Skeleton className="size-10 shrink-0 rounded-lg" />
            <div className="space-y-1.5">
              <Skeleton className="h-4 w-28" />
              <Skeleton className="h-3 w-52" />
            </div>
          </div>
          <div className="flex w-full gap-2 sm:w-auto">
            <Skeleton className="h-9 w-full sm:w-64 rounded-md" />
            <Skeleton className="h-9 w-24 shrink-0 rounded-md" />
          </div>
        </CardContent>
      </Card>

      {/* Inbound Queue Table */}
      <Card aria-hidden="true" className="overflow-hidden">
        <CardHeader>
          <Skeleton className="h-5 w-48" />
        </CardHeader>
        <Table caption="Check-in queue loading" className="min-w-[52rem]">
          <TableHeader>
            <TableRow>
              <TableHead><Skeleton className="h-3.5 w-24" /></TableHead>
              <TableHead><Skeleton className="h-3.5 w-24" /></TableHead>
              <TableHead><Skeleton className="h-3.5 w-32" /></TableHead>
              <TableHead className="text-right"><Skeleton className="ml-auto h-3.5 w-20" /></TableHead>
              <TableHead><Skeleton className="h-3.5 w-20" /></TableHead>
              <TableHead className="text-right"><Skeleton className="ml-auto h-3.5 w-16" /></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableSkeletonRows columns={6} rows={6} label="Loading queue" />
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}

/**
 * Receiving Workstation Skeleton
 * Matches /receiving/[id]: Back link, Title, Package details card, Expected items table card.
 */
export function ReceivingWorkstationSkeleton() {
  return (
    <div role="status" aria-live="polite" aria-busy="true" className="skeleton-group mx-auto flex w-full max-w-[1400px] flex-col gap-6 pb-12">
      <span className="sr-only">Loading check-in workstation</span>

      <div aria-hidden="true" className="flex flex-col gap-3">
        <Skeleton className="h-4 w-36" />
        <Skeleton className="h-7 w-64" />
      </div>

      {/* Package Intake Details */}
      <Card aria-hidden="true">
        <CardHeader>
          <Skeleton className="h-5 w-36" />
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Skeleton className="h-3.5 w-24" />
              <Skeleton className="h-9 w-full rounded-md" />
            </div>
            <div className="space-y-1.5">
              <Skeleton className="h-3.5 w-32" />
              <Skeleton className="h-9 w-full rounded-md" />
            </div>
          </div>
          <div className="space-y-2">
            <Skeleton className="h-3.5 w-32" />
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {Array.from({ length: 4 }, (_, i) => (
                <Skeleton key={i} className="h-12 rounded-lg" />
              ))}
            </div>
          </div>
          <div className="space-y-2">
            <Skeleton className="h-3.5 w-36" />
            <Skeleton className="h-28 w-full rounded-lg" />
          </div>
        </CardContent>
      </Card>

      {/* Expected Items */}
      <Card aria-hidden="true" className="overflow-hidden">
        <CardHeader>
          <Skeleton className="h-5 w-40" />
        </CardHeader>
        <Table caption="Check-in line items loading">
          <TableHeader>
            <TableRow>
              <TableHead><Skeleton className="h-3.5 w-28" /></TableHead>
              <TableHead className="text-right"><Skeleton className="ml-auto h-3.5 w-16" /></TableHead>
              <TableHead className="text-right"><Skeleton className="ml-auto h-3.5 w-20" /></TableHead>
              <TableHead className="text-right"><Skeleton className="ml-auto h-3.5 w-16" /></TableHead>
              <TableHead><Skeleton className="h-3.5 w-28" /></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableSkeletonRows columns={5} rows={3} label="Loading items" />
          </TableBody>
        </Table>
      </Card>

      <div aria-hidden="true" className="flex justify-end gap-3">
        <Skeleton className="h-9 w-28 rounded-lg" />
        <Skeleton className="h-9 w-36 rounded-lg" />
      </div>
    </div>
  );
}

/**
 * Inspection Queue Skeleton
 * Matches /inspection: Title, Scan card, Queue table card.
 */
export function InspectionQueueSkeleton() {
  return (
    <div role="status" aria-live="polite" aria-busy="true" className="skeleton-group mx-auto flex w-full max-w-[1680px] flex-col gap-6">
      <span className="sr-only">Loading item checks</span>

      <div aria-hidden="true">
        <Skeleton className="h-7 w-40" />
      </div>

      {/* Search card */}
      <Card aria-hidden="true">
        <CardContent className="p-4">
          <Skeleton className="h-9 w-full sm:max-w-md rounded-md" />
        </CardContent>
      </Card>

      {/* Table Card */}
      <Card aria-hidden="true" className="overflow-hidden">
        <CardHeader>
          <Skeleton className="h-5 w-44" />
        </CardHeader>
        <Table caption="Inspection queue loading">
          <TableHeader>
            <TableRow>
              <TableHead><Skeleton className="h-3.5 w-24" /></TableHead>
              <TableHead><Skeleton className="h-3.5 w-24" /></TableHead>
              <TableHead><Skeleton className="h-3.5 w-32" /></TableHead>
              <TableHead className="text-right"><Skeleton className="ml-auto h-3.5 w-16" /></TableHead>
              <TableHead><Skeleton className="h-3.5 w-20" /></TableHead>
              <TableHead className="text-right"><Skeleton className="ml-auto h-3.5 w-16" /></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableSkeletonRows columns={6} rows={6} label="Loading queue" />
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}

/**
 * Inspection Detail Skeleton
 * Matches the item check step in /receiving/[id].
 */
export function InspectionDetailSkeleton() {
  return (
    <div role="status" aria-live="polite" aria-busy="true" className="skeleton-group mx-auto flex w-full max-w-[1400px] flex-col gap-6 pb-12">
      <span className="sr-only">Loading item check details</span>

      <div aria-hidden="true" className="flex flex-col gap-3">
        <Skeleton className="h-4 w-36" />
        <Skeleton className="h-7 w-64" />
        <Skeleton className="h-3.5 w-48" />
      </div>

      <div aria-hidden="true" className="flex gap-2">
        <Skeleton className="h-8 w-28 rounded-md" />
        <Skeleton className="h-8 w-28 rounded-md" />
      </div>

      <Card aria-hidden="true">
        <CardHeader>
          <Skeleton className="h-5 w-36" />
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Skeleton className="h-3.5 w-24" />
              <Skeleton className="h-9 w-full rounded-md" />
            </div>
            <div className="space-y-1.5">
              <Skeleton className="h-3.5 w-28" />
              <Skeleton className="h-9 w-full rounded-md" />
            </div>
          </div>
          <div className="space-y-2">
            <Skeleton className="h-3.5 w-36" />
            <Skeleton className="h-9 w-full rounded-md" />
          </div>
          <div className="space-y-2">
            <Skeleton className="h-3.5 w-24" />
            <Skeleton className="h-20 w-full rounded-md" />
          </div>
        </CardContent>
      </Card>

      <div aria-hidden="true" className="flex justify-end gap-3">
        <Skeleton className="h-9 w-24 rounded-lg" />
        <Skeleton className="h-9 w-32 rounded-lg" />
      </div>
    </div>
  );
}

/**
 * Disposition Queue Skeleton
 * Matches /disposition: Title, role-specific decision queue card, Table.
 */
export function DispositionQueueSkeleton() {
  return (
    <div role="status" aria-live="polite" aria-busy="true" className="skeleton-group mx-auto flex w-full max-w-[1680px] flex-col gap-6">
      <span className="sr-only">Loading processing queue</span>

      <div aria-hidden="true">
        <Skeleton className="h-7 w-36" />
      </div>

      <Card aria-hidden="true" className="overflow-hidden">
        <CardHeader>
          <Skeleton className="h-5 w-44" />
        </CardHeader>
        <Table caption="Processing queue loading">
          <TableHeader>
            <TableRow>
              <TableHead><Skeleton className="h-3.5 w-24" /></TableHead>
              <TableHead><Skeleton className="h-3.5 w-24" /></TableHead>
              <TableHead><Skeleton className="h-3.5 w-32" /></TableHead>
              <TableHead className="text-right"><Skeleton className="ml-auto h-3.5 w-20" /></TableHead>
              <TableHead><Skeleton className="h-3.5 w-20" /></TableHead>
              <TableHead className="text-right"><Skeleton className="ml-auto h-3.5 w-16" /></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableSkeletonRows columns={6} rows={6} label="Loading processing queue" />
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}

/**
 * Disposition Detail Skeleton
 * Matches /disposition/[id]: Back link, Title, line item review cards, action buttons.
 */
export function DispositionDetailSkeleton() {
  return (
    <div role="status" aria-live="polite" aria-busy="true" className="skeleton-group mx-auto flex w-full max-w-[1400px] flex-col gap-6 pb-12">
      <span className="sr-only">Loading processing details</span>

      <div aria-hidden="true" className="flex flex-col gap-3">
        <Skeleton className="h-4 w-36" />
        <Skeleton className="h-7 w-72" />
        <Skeleton className="h-3.5 w-44" />
      </div>

      <Card aria-hidden="true">
        <CardHeader>
          <Skeleton className="h-5 w-44" />
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Skeleton className="h-3.5 w-24" />
              <Skeleton className="h-9 w-full rounded-md" />
            </div>
            <div className="space-y-1.5">
              <Skeleton className="h-3.5 w-28" />
              <Skeleton className="h-9 w-full rounded-md" />
            </div>
          </div>
          <div className="space-y-2">
            <Skeleton className="h-3.5 w-24" />
            <Skeleton className="h-16 w-full rounded-md" />
          </div>
        </CardContent>
      </Card>

      <div aria-hidden="true" className="flex justify-end gap-3">
        <Skeleton className="h-9 w-24 rounded-lg" />
        <Skeleton className="h-9 w-36 rounded-lg" />
      </div>
    </div>
  );
}

/**
 * Inventory Page Skeleton
 * Matches /inventory: Title, Add button, 3 KPI metric cards, Search + 6 filter tab pills, Table.
 */
export function InventoryPageSkeleton() {
  return (
    <div role="status" aria-live="polite" aria-busy="true" className="skeleton-group mx-auto flex w-full max-w-[1680px] flex-col gap-6">
      <span className="sr-only">Loading inventory</span>

      {/* Header */}
      <div aria-hidden="true" className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <Skeleton className="h-7 w-36" />
        <Skeleton className="h-9 w-28 rounded-lg" />
      </div>

      {/* 3 KPI Metric Cards */}
      <div aria-hidden="true" className="grid gap-3 sm:grid-cols-3">
        {Array.from({ length: 3 }, (_, i) => (
          <Card key={i}>
            <CardContent className="flex items-center gap-4 p-4 sm:p-5">
              <Skeleton className="size-10 shrink-0 rounded-xl" />
              <div className="space-y-1.5">
                <Skeleton className="h-3.5 w-24" />
                <Skeleton className="h-6 w-16" />
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Search & Filter pills */}
      <div aria-hidden="true" className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <Skeleton className="h-9 w-full lg:max-w-sm rounded-md" />
        <div className="flex flex-wrap items-center gap-1.5 rounded-lg border bg-card p-1">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-7 w-20 rounded-md" />
          ))}
        </div>
      </div>

      {/* Inventory Table */}
      <Card aria-hidden="true" className="overflow-hidden">
        <Table caption="Inventory loading" className="min-w-[48rem] table-fixed">
          <TableHeader>
            <TableRow>
              <TableHead><Skeleton className="h-3.5 w-20" /></TableHead>
              <TableHead className="w-[8rem] text-right"><Skeleton className="ml-auto h-3.5 w-16" /></TableHead>
              <TableHead className="w-[14rem]"><Skeleton className="h-3.5 w-24" /></TableHead>
              <TableHead className="w-[14rem]"><Skeleton className="h-3.5 w-20" /></TableHead>
              <TableHead className="w-[4rem] text-right"><Skeleton className="ml-auto h-3.5 w-10" /></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableSkeletonRows columns={5} rows={6} label="Loading inventory" />
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}

/**
 * Shipping List Skeleton
 * Matches /shipping: Title, Create button, Filter card (search + status pills), 7-column table.
 */
export function ShippingListSkeleton() {
  return (
    <div role="status" aria-live="polite" aria-busy="true" className="skeleton-group mx-auto flex w-full max-w-[1680px] flex-col gap-6">
      <span className="sr-only">Loading shipments</span>

      <div aria-hidden="true" className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <Skeleton className="h-7 w-36" />
        <Skeleton className="h-9 w-36 rounded-lg" />
      </div>

      <Card aria-hidden="true">
        <CardContent className="space-y-3 p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Skeleton className="h-9 w-full rounded-md" />
            <Skeleton className="h-9 w-full rounded-md" />
          </div>
          <div className="flex flex-wrap gap-1.5 pt-1">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-7 w-20 rounded-md" />
            ))}
          </div>
        </CardContent>
      </Card>

      <Card aria-hidden="true" className="overflow-hidden">
        <CardHeader className="py-4">
          <Skeleton className="h-5 w-32" />
        </CardHeader>
        <Table caption="Shipments loading">
          <TableHeader>
            <TableRow>
              <TableHead><Skeleton className="h-3.5 w-28" /></TableHead>
              <TableHead><Skeleton className="h-3.5 w-36" /></TableHead>
              <TableHead><Skeleton className="h-3.5 w-16" /></TableHead>
              <TableHead><Skeleton className="h-3.5 w-20" /></TableHead>
              <TableHead><Skeleton className="h-3.5 w-32" /></TableHead>
              <TableHead><Skeleton className="h-3.5 w-24" /></TableHead>
              <TableHead className="text-right"><Skeleton className="ml-auto h-3.5 w-16" /></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableSkeletonRows columns={7} rows={6} label="Loading shipments" />
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}

/**
 * Shipping Detail Skeleton
 * Matches /shipping/[id]: Back link, Title + status badge, 4-step progress bar, 2-column cards.
 */
export function ShippingDetailSkeleton() {
  return (
    <div role="status" aria-live="polite" aria-busy="true" className="skeleton-group mx-auto flex w-full max-w-[1400px] flex-col gap-6 pb-12">
      <span className="sr-only">Loading shipment details</span>

      <div aria-hidden="true" className="flex flex-col gap-3">
        <Skeleton className="h-4 w-32" />
        <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
          <div className="space-y-2">
            <div className="flex items-center gap-3">
              <Skeleton className="h-7 w-48 font-mono" />
              <Skeleton className="h-6 w-24 rounded-full" />
            </div>
            <Skeleton className="h-3.5 w-36" />
          </div>
          <div className="flex items-center gap-2">
            <Skeleton className="h-9 w-28 rounded-lg" />
            <Skeleton className="h-9 w-32 rounded-lg" />
          </div>
        </div>
      </div>

      {/* Stepper Card */}
      <Card aria-hidden="true">
        <CardContent className="p-4">
          <div className="grid grid-cols-4 gap-3">
            {Array.from({ length: 4 }, (_, i) => (
              <div key={i} className="flex flex-col items-center gap-2 text-center">
                <Skeleton className="size-8 rounded-full" />
                <Skeleton className="h-3 w-20" />
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* 2-column detail grid */}
      <div aria-hidden="true" className="grid grid-cols-1 gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <Skeleton className="h-5 w-32" />
          </CardHeader>
          <CardContent className="space-y-4">
            {Array.from({ length: 3 }, (_, i) => (
              <div key={i} className="flex items-center justify-between border-b pb-3">
                <div className="space-y-1.5">
                  <Skeleton className="h-3.5 w-28" />
                  <Skeleton className="h-3 w-20" />
                </div>
                <Skeleton className="h-6 w-16" />
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <Skeleton className="h-5 w-36" />
          </CardHeader>
          <CardContent className="space-y-3">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-3.5 w-3/4" />
            <Skeleton className="h-3.5 w-1/2" />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

/**
 * Accounts Page Skeleton
 * Matches /accounts: Title, Add button, Search input, Accounts table.
 */
export function AccountsPageSkeleton() {
  return (
    <div role="status" aria-live="polite" aria-busy="true" className="skeleton-group mx-auto flex w-full max-w-[1680px] flex-col gap-6">
      <span className="sr-only">Loading eBay accounts</span>

      <div aria-hidden="true" className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
        <Skeleton className="h-7 w-40" />
        <Skeleton className="h-9 w-36 rounded-lg" />
      </div>

      <div aria-hidden="true" className="max-w-sm">
        <Skeleton className="h-9 w-full rounded-md" />
      </div>

      <Card aria-hidden="true" className="overflow-hidden">
        <CardHeader className="pb-3">
          <Skeleton className="h-5 w-36" />
        </CardHeader>
        <Table caption="Accounts loading">
          <TableHeader>
            <TableRow>
              <TableHead><Skeleton className="h-3.5 w-28" /></TableHead>
              <TableHead><Skeleton className="h-3.5 w-16" /></TableHead>
              <TableHead><Skeleton className="h-3.5 w-32" /></TableHead>
              <TableHead><Skeleton className="h-3.5 w-20" /></TableHead>
              <TableHead className="text-right"><Skeleton className="ml-auto h-3.5 w-20" /></TableHead>
              <TableHead className="text-right"><Skeleton className="ml-auto h-3.5 w-20" /></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableSkeletonRows columns={6} rows={5} label="Loading eBay accounts" />
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}

/**
 * Reports Page Skeleton
 * Matches /reports: Title, Category button pills, report config card, preview table.
 */
export function ReportsPageSkeleton() {
  return (
    <div role="status" aria-live="polite" aria-busy="true" className="skeleton-group mx-auto flex w-full max-w-[1680px] flex-col gap-6">
      <span className="sr-only">Loading reports</span>

      <div aria-hidden="true">
        <Skeleton className="h-7 w-32" />
      </div>

      <div aria-hidden="true" className="flex flex-wrap gap-2">
        {Array.from({ length: 5 }, (_, i) => (
          <Skeleton key={i} className="h-8 w-28 rounded-lg" />
        ))}
      </div>

      <Card aria-hidden="true">
        <CardHeader>
          <Skeleton className="h-5 w-44" />
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Skeleton className="h-9 w-full rounded-md" />
            <Skeleton className="h-9 w-full rounded-md" />
            <Skeleton className="h-9 w-full rounded-md" />
          </div>
          <div className="flex justify-end">
            <Skeleton className="h-9 w-28 rounded-lg" />
          </div>
        </CardContent>
      </Card>

      <Card aria-hidden="true" className="overflow-hidden">
        <CardHeader className="flex flex-row items-center justify-between border-b bg-muted/20 px-5 py-3.5">
          <Skeleton className="h-4 w-36" />
          <Skeleton className="h-4 w-16" />
        </CardHeader>
        <Table caption="Reports loading">
          <TableHeader>
            <TableRow>
              {Array.from({ length: 5 }, (_, i) => (
                <TableHead key={i}><Skeleton className="h-3.5 w-24" /></TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableSkeletonRows columns={5} rows={6} label="Loading report data" />
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}

/**
 * Notifications Page Skeleton
 * Matches /notifications: Title, Mark all read button, Tab buttons (All/Unread), list of notification items with icons.
 */
export function NotificationsPageSkeleton() {
  return (
    <div role="status" aria-live="polite" aria-busy="true" className="skeleton-group mx-auto flex w-full max-w-[1680px] flex-col gap-6">
      <span className="sr-only">Loading notifications</span>

      <div aria-hidden="true" className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
        <Skeleton className="h-7 w-36" />
        <Skeleton className="h-9 w-32 rounded-lg" />
      </div>

      <div aria-hidden="true" className="flex gap-2">
        <Skeleton className="h-8 w-20 rounded-md" />
        <Skeleton className="h-8 w-20 rounded-md" />
      </div>

      <Card aria-hidden="true" className="overflow-hidden">
        <CardHeader className="pb-3">
          <Skeleton className="h-5 w-40" />
        </CardHeader>
        <div className="divide-y">
          {Array.from({ length: 5 }, (_, i) => (
            <div key={i} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between">
              <div className="flex min-w-0 flex-1 items-start gap-3">
                <Skeleton className="mt-0.5 size-9 shrink-0 rounded-md" />
                <div className="flex min-w-0 flex-1 flex-col gap-2">
                  <div className="flex items-center gap-2">
                    <Skeleton className="h-4 w-24 rounded-full" />
                    <Skeleton className="h-4 w-44" />
                  </div>
                  <Skeleton className="h-3.5 w-3/4" />
                  <Skeleton className="h-3 w-28" />
                </div>
              </div>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}

/**
 * Settings Page Skeleton
 * Matches /settings: Title, Navigation tabs bar, Profile card with avatar, Password card.
 */
export function SettingsPageSkeleton() {
  return (
    <div role="status" aria-live="polite" aria-busy="true" className="skeleton-group mx-auto flex w-full max-w-[1680px] flex-col gap-6">
      <span className="sr-only">Loading settings</span>

      <div aria-hidden="true">
        <Skeleton className="h-7 w-28" />
      </div>

      {/* Tabs */}
      <div aria-hidden="true" className="flex flex-wrap gap-1.5 border-b pb-2">
        {["General", "Users", "Audit logs", "Application"].map((tab) => (
          <Skeleton key={tab} className="h-9 w-24 rounded-lg" />
        ))}
      </div>

      {/* Profile Card */}
      <Card aria-hidden="true">
        <CardHeader>
          <Skeleton className="h-5 w-32" />
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center gap-3">
            <Skeleton className="size-12 shrink-0 rounded-full" />
            <div className="space-y-2">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-3 w-44" />
            </div>
          </div>
          <div className="space-y-2 pt-2">
            <Skeleton className="h-3.5 w-20" />
            <Skeleton className="h-9 w-full sm:max-w-md rounded-md" />
          </div>
        </CardContent>
      </Card>

      {/* Password Card */}
      <Card aria-hidden="true">
        <CardHeader>
          <Skeleton className="h-5 w-36" />
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Skeleton className="h-3.5 w-28" />
            <Skeleton className="h-9 w-full sm:max-w-md rounded-md" />
          </div>
          <div className="space-y-2">
            <Skeleton className="h-3.5 w-28" />
            <Skeleton className="h-9 w-full sm:max-w-md rounded-md" />
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

/**
 * Search Page Skeleton
 * Matches /search: Title, search input + filter pills, Results table.
 */
export function SearchPageSkeleton() {
  return (
    <div role="status" aria-live="polite" aria-busy="true" className="skeleton-group mx-auto flex w-full max-w-[1680px] flex-col gap-6">
      <span className="sr-only">Loading search</span>

      <div aria-hidden="true">
        <Skeleton className="h-7 w-28" />
      </div>

      <Card aria-hidden="true">
        <CardContent className="space-y-3 p-4">
          <Skeleton className="h-10 w-full rounded-md" />
          <div className="flex flex-wrap gap-1.5 pt-1">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-7 w-20 rounded-md" />
            ))}
          </div>
        </CardContent>
      </Card>

      <Card aria-hidden="true" className="overflow-hidden">
        <CardHeader className="py-4">
          <Skeleton className="h-5 w-32" />
        </CardHeader>
        <Table caption="Search results loading">
          <TableHeader>
            <TableRow>
              <TableHead><Skeleton className="h-3.5 w-20" /></TableHead>
              <TableHead><Skeleton className="h-3.5 w-28" /></TableHead>
              <TableHead><Skeleton className="h-3.5 w-36" /></TableHead>
              <TableHead><Skeleton className="h-3.5 w-24" /></TableHead>
              <TableHead><Skeleton className="h-3.5 w-20" /></TableHead>
              <TableHead className="text-right"><Skeleton className="ml-auto h-3.5 w-16" /></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableSkeletonRows columns={6} rows={6} label="Loading search results" />
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}

export type PageSkeletonVariant =
  | "dashboard"
  | "table"
  | "detail"
  | "form"
  | "settings"
  | "inventory"
  | "shipping"
  | "notifications"
  | "reports"
  | "accounts"
  | "receiving"
  | "inspection"
  | "disposition"
  | "search";

export function PageSkeleton({
  label = "Loading page",
  variant = "table",
}: {
  label?: string;
  variant?: PageSkeletonVariant;
}) {
  switch (variant) {
    case "dashboard":
      return <DashboardOverviewSkeleton />;
    case "detail":
      return <RmaDetailSkeleton />;
    case "form":
      return <RmaNewSkeleton />;
    case "settings":
      return <SettingsPageSkeleton />;
    case "inventory":
      return <InventoryPageSkeleton />;
    case "shipping":
      return <ShippingListSkeleton />;
    case "notifications":
      return <NotificationsPageSkeleton />;
    case "reports":
      return <ReportsPageSkeleton />;
    case "accounts":
      return <AccountsPageSkeleton />;
    case "receiving":
      return <ReceivingQueueSkeleton />;
    case "inspection":
      return <InspectionQueueSkeleton />;
    case "disposition":
      return <DispositionQueueSkeleton />;
    case "search":
      return <SearchPageSkeleton />;
    case "table":
    default:
      return <RmaTableSkeleton />;
  }
}
