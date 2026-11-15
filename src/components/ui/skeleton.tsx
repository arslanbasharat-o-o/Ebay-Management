import * as React from "react";
import { cn } from "@/lib/utils";
import { TableCell, TableRow } from "@/components/ui/table";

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
        <div role="status" aria-live="polite" aria-busy="true" className="skeleton-group space-y-3 px-2">
          <span className="sr-only">{label}</span>
          {Array.from({ length: rows }, (_, row) => (
            <div
              key={row}
              aria-hidden="true"
              className="grid grid-cols-2 items-center gap-3 sm:grid-cols-4 lg:grid-cols-6"
            >
              {Array.from({ length: Math.min(columns, 6) }, (_, column) => (
                <Skeleton
                  key={column}
                  className={cn(
                    "h-3",
                    column === 0 ? "w-4/5" : column === 1 ? "w-3/5" : "w-full",
                    column > 1 && "hidden sm:block",
                    column > 3 && "lg:block"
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
          className={cn("h-3", index % 3 === 2 ? "w-2/3" : "w-full")}
        />
      ))}
    </div>
  );
}

type PageSkeletonVariant = "dashboard" | "table" | "detail" | "form";

export function DashboardOverviewSkeleton() {
  const panelClass = "rounded-2xl border bg-card p-4 sm:p-5";

  return (
    <div role="status" aria-live="polite" aria-busy="true" className="skeleton-group space-y-5">
      <span className="sr-only">Loading dashboard panels</span>
      <div aria-hidden="true" className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        {Array.from({ length: 6 }, (_, index) => (
          <div key={index} className="rounded-xl border bg-card p-3.5 sm:p-4">
            <Skeleton className="h-3 w-20" />
            <Skeleton className="mt-3 h-7 w-14" />
          </div>
        ))}
      </div>
      <div aria-hidden="true" className="grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
        <div className={cn(panelClass, "space-y-4")}>
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-40 w-full" />
        </div>
        <div className={cn(panelClass, "space-y-4")}>
          <Skeleton className="h-4 w-36" />
          <div className="flex items-center gap-5">
            <Skeleton className="h-32 w-32 shrink-0 rounded-full" />
            <div className="hidden flex-1 space-y-3 sm:block">
              <Skeleton className="h-3 w-full" />
              <Skeleton className="h-3 w-4/5" />
              <Skeleton className="h-3 w-3/5" />
            </div>
          </div>
        </div>
        <div className={cn(panelClass, "space-y-4")}>
          <Skeleton className="h-4 w-32" />
          <div className="space-y-3">
            {Array.from({ length: 4 }, (_, index) => (
              <Skeleton key={index} className="h-8 w-full" />
            ))}
          </div>
        </div>
      </div>
      <div aria-hidden="true" className={cn(panelClass, "space-y-3")}>
        <Skeleton className="h-4 w-32" />
        {Array.from({ length: 4 }, (_, index) => (
          <Skeleton key={index} className="h-10 w-full" />
        ))}
      </div>
    </div>
  );
}

export function PageSkeleton({
  label = "Loading page",
  variant = "table",
}: {
  label?: string;
  variant?: PageSkeletonVariant;
}) {
  const panelClass = "rounded-xl border bg-card p-4 sm:p-5";

  return (
    <div role="status" aria-live="polite" aria-busy="true" className="skeleton-group mx-auto w-full max-w-[1680px] space-y-5">
      <span className="sr-only">{label}</span>
      <div aria-hidden="true" className="flex min-h-10 items-center justify-between gap-4">
        <Skeleton className="h-7 w-44 sm:w-56" />
        <Skeleton className="hidden h-9 w-28 sm:block" />
      </div>

      {variant === "dashboard" ? (
        <>
          <div aria-hidden="true" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {Array.from({ length: 4 }, (_, index) => (
              <div key={index} className={cn(panelClass, "space-y-4")}>
                <Skeleton className="h-3 w-24" />
                <Skeleton className="h-8 w-20" />
                <Skeleton className="h-3 w-32" />
              </div>
            ))}
          </div>
          <div aria-hidden="true" className="grid gap-4 lg:grid-cols-2">
            <div className={cn(panelClass, "space-y-4")}>
              <Skeleton className="h-4 w-36" />
              <div className="space-y-3">
                {Array.from({ length: 4 }, (_, index) => (
                  <Skeleton key={index} className="h-9 w-full" />
                ))}
              </div>
            </div>
            <div className={cn(panelClass, "space-y-4")}>
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-52 w-full" />
            </div>
          </div>
        </>
      ) : variant === "detail" ? (
        <>
          <div aria-hidden="true" className="grid gap-4 lg:grid-cols-3">
            <div className={cn(panelClass, "space-y-4 lg:col-span-2")}>
              <Skeleton className="h-4 w-40" />
              <div className="grid gap-4 sm:grid-cols-2">
                {Array.from({ length: 6 }, (_, index) => (
                  <div key={index} className="space-y-2">
                    <Skeleton className="h-3 w-20" />
                    <Skeleton className="h-4 w-full" />
                  </div>
                ))}
              </div>
            </div>
            <div className={cn(panelClass, "space-y-4")}>
              <Skeleton className="h-4 w-28" />
              <div aria-hidden="true" className="space-y-3">
                <Skeleton className="h-3 w-full" />
                <Skeleton className="h-3 w-4/5" />
                <Skeleton className="h-3 w-3/5" />
                <Skeleton className="h-3 w-4/5" />
              </div>
            </div>
          </div>
          <div className={cn(panelClass, "space-y-4")}>
            <Skeleton className="h-4 w-36" />
            <ContentSkeleton rows={3} label={label} />
          </div>
        </>
      ) : variant === "form" ? (
        <div aria-hidden="true" className={cn(panelClass, "space-y-5")}>
          <Skeleton className="h-4 w-40" />
          <div className="grid gap-5 sm:grid-cols-2">
            {Array.from({ length: 6 }, (_, index) => (
              <div key={index} className="space-y-2">
                <Skeleton className="h-3 w-24" />
                <Skeleton className="h-10 w-full" />
              </div>
            ))}
          </div>
          <Skeleton className="h-9 w-32" />
        </div>
      ) : (
        <div aria-hidden="true" className={cn(panelClass, "space-y-4")}>
          <div className="flex items-center justify-between gap-4 border-b pb-4">
            <Skeleton className="h-4 w-36" />
            <Skeleton className="h-8 w-28" />
          </div>
          {Array.from({ length: 6 }, (_, index) => (
            <div key={index} className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
              <Skeleton className="h-3 w-4/5" />
              <Skeleton className="hidden h-3 w-3/5 sm:block" />
              <Skeleton className="hidden h-3 w-full sm:block" />
              <Skeleton className="hidden h-3 w-2/3 sm:block" />
              <Skeleton className="hidden h-3 w-4/5 lg:block" />
              <Skeleton className="hidden h-3 w-1/2 lg:block" />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
