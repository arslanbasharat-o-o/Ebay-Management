"use client";

import * as React from "react";
import { RadialRingsChart, type RadialRingItem } from "@/components/ui/radial-chart";

export interface InspectionQueueItem {
  id: string;
  rmaNumber: string;
  accountName: string | null;
  status: string;
  createdAt: Date | string;
}

interface ItemsToCheckRingsProps {
  queue: InspectionQueueItem[];
  className?: string;
}

const RING_PALETTE = [
  "hsl(var(--destructive))",
  "hsl(var(--ops-chart-violet))",
  "hsl(var(--ops-chart-amber))",
  "hsl(var(--ops-chart-green))",
  "hsl(var(--primary))",
];

export function ItemsToCheckRings({ queue, className = "" }: ItemsToCheckRingsProps) {
  // Aggregate items by account name
  const ringData: RadialRingItem[] = React.useMemo(() => {
    if (queue.length === 0) {
      return [];
    }

    const countsByAccount: Record<string, number> = {};
    queue.forEach((item) => {
      const account = item.accountName || "Unassigned account";
      countsByAccount[account] = (countsByAccount[account] ?? 0) + 1;
    });

    const sortedAccounts = Object.entries(countsByAccount).sort((a, b) => b[1] - a[1]);

    return sortedAccounts.slice(0, 5).map(([name, count], index) => ({
      name,
      value: count,
      total: queue.length,
      color: RING_PALETTE[index % RING_PALETTE.length] ?? "hsl(var(--primary))",
    }));
  }, [queue]);

  const totalWaiting = queue.length;

  if (totalWaiting === 0) {
    return (
      <p className="py-2 text-sm text-muted-foreground">
        No items waiting to be checked.
      </p>
    );
  }

  return (
    <div className={`flex flex-1 items-center justify-center py-2 ${className}`}>
      <RadialRingsChart
        data={ringData}
        total={totalWaiting}
        size={190}
        centerContent={
          <div className="flex flex-col items-center justify-center">
            <span className="text-2xl font-semibold tracking-tight text-foreground tabular-nums">
              {totalWaiting}
            </span>
            <span className="text-xs uppercase tracking-wider text-muted-foreground">
              To check
            </span>
          </div>
        }
      />
    </div>
  );
}
