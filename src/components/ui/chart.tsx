"use client";

import * as React from "react";
import {
  ResponsiveContainer,
  Tooltip,
  type TooltipContentProps,
} from "recharts";
import { cn } from "@/lib/utils";

export type ChartConfig = Record<string, {
  label?: React.ReactNode;
  color?: string;
}>;

const ChartContext = React.createContext<{ config: ChartConfig } | null>(null);

function useChartConfig() {
  const context = React.useContext(ChartContext);
  if (!context) {
    throw new Error("Chart tooltip content must be rendered inside a ChartContainer.");
  }
  return context.config;
}

function formatTooltipValue(value: unknown): string {
  if (typeof value === "number") return new Intl.NumberFormat().format(value);
  if (Array.isArray(value)) return value.map(formatTooltipValue).join(", ");
  if (
    typeof value === "string" ||
    typeof value === "bigint" ||
    typeof value === "boolean"
  ) {
    return String(value);
  }
  return "";
}

export function ChartContainer({
  config,
  className,
  children,
  style,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & {
  config: ChartConfig;
  children: React.ReactNode;
}) {
  const chartId = React.useId().replace(/:/g, "");
  const colorVariables = Object.fromEntries(
    Object.entries(config)
      .filter(([, item]) => item.color)
      .map(([key, item]) => [`--color-${key}`, item.color])
  ) as React.CSSProperties;

  return (
    <ChartContext.Provider value={{ config }}>
      <div
        data-slot="chart"
        data-chart={`chart-${chartId}`}
        className={cn(
          "relative flex min-w-0 w-full justify-center text-xs [&_.recharts-cartesian-axis-tick-value]:fill-muted-foreground [&_.recharts-cartesian-grid_line]:stroke-border/60 [&_.recharts-layer]:outline-none [&_.recharts-surface]:outline-none",
          className
        )}
        style={{ ...colorVariables, ...style }}
        {...props}
      >
        <ResponsiveContainer width="100%" height="100%">
          {children}
        </ResponsiveContainer>
      </div>
    </ChartContext.Provider>
  );
}

export function ChartTooltipContent({
  active,
  payload,
  label,
  className,
  hideLabel = false,
}: Partial<Pick<TooltipContentProps, "active" | "payload" | "label">> & {
  className?: string;
  hideLabel?: boolean;
}) {
  const config = useChartConfig();

  if (!active || !payload?.length) return null;

  return (
    <div className={cn("grid min-w-32 gap-2 rounded-lg border border-border/70 bg-popover px-3 py-2 text-xs text-popover-foreground shadow-lg", className)}>
      {!hideLabel && label !== undefined && (
        <div className="font-medium">{label}</div>
      )}
      <div className="grid gap-1.5">
        {payload.map((item, index) => {
          const key = String(item.name ?? item.dataKey ?? "value");
          const itemConfig = config[key] ?? config[String(item.dataKey ?? "")];
          const indicatorColor = item.color ?? item.fill ?? item.payload?.fill;
          const value = formatTooltipValue(item.value);

          return (
            <div key={`${String(item.dataKey ?? key)}-${index}`} className="flex items-center gap-2">
              <span
                aria-hidden="true"
                className="size-2 shrink-0 rounded-full"
                style={indicatorColor ? { backgroundColor: indicatorColor } : undefined}
              />
              <span className="min-w-0 flex-1 text-muted-foreground">
                {itemConfig?.label ?? (typeof item.name === "string" ? item.name : String(item.dataKey ?? ""))}
              </span>
              <span className="font-mono font-medium tabular-nums">
                {value}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export { Tooltip as ChartTooltip };
