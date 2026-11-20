"use client";

import * as React from "react";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

export interface DonutSliceItem {
  id: string;
  label: string;
  value: number; // count or cents
  displayValue?: string;
  share: number; // 0 to 1
  color: string;
}

interface ReportsDonutChartProps {
  title: string;
  data: DonutSliceItem[];
  centerLabel?: string;
  centerValue?: string;
  className?: string;
  emptyText?: string;
}

export function ReportsDonutChart({
  title,
  data,
  centerLabel = "Total",
  centerValue,
  className = "",
  emptyText = "No data available for these filters.",
}: ReportsDonutChartProps) {
  const [hoveredIdx, setHoveredIdx] = React.useState<number | null>(null);

  const totalValue = React.useMemo(() => {
    return data.reduce((sum, item) => sum + item.value, 0);
  }, [data]);

  // Dimensions: compact, elegant 130px diameter with slim 14px ring
  const size = 130;
  const strokeWidth = 14;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;

  let accumulatedPercent = 0;
  const slices = data.map((item, idx) => {
    const percent = totalValue > 0 ? item.value / totalValue : 0;
    const strokeDasharray = `${percent * circumference} ${circumference}`;
    const strokeDashoffset = -accumulatedPercent * circumference;
    accumulatedPercent += percent;

    return {
      ...item,
      strokeDasharray,
      strokeDashoffset,
      idx,
    };
  });

  return (
    <Card className={cn("rounded-xl border border-border/60 bg-card p-4 sm:p-5 shadow-xs flex flex-col justify-between", className)}>
      <div className="mb-3 flex items-center justify-between">
        <h3 className="type-card-title text-foreground font-semibold">{title}</h3>
      </div>

      {data.length === 0 || totalValue === 0 ? (
        <div className="flex flex-1 flex-col sm:flex-row items-center gap-6 py-2">
          {/* Subtle empty ring placeholder matching the chart dimensions */}
          <div className="relative flex size-[130px] shrink-0 items-center justify-center">
            <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
              <circle
                cx={size / 2}
                cy={size / 2}
                r={radius}
                fill="none"
                stroke="currentColor"
                strokeOpacity="0.08"
                strokeWidth={strokeWidth}
              />
            </svg>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
              <span className="text-[10px] uppercase tracking-wider text-muted-foreground font-medium">
                {centerLabel}
              </span>
              <span className="text-xs text-muted-foreground">—</span>
            </div>
          </div>
          <div className="flex-1 text-center sm:text-left">
            <p className="text-xs text-muted-foreground">{emptyText}</p>
          </div>
        </div>
      ) : (
        <div className="flex flex-1 flex-col sm:flex-row items-center gap-6 justify-start py-2">
          {/* Compact Donut Chart SVG */}
          <div className="relative flex size-[130px] shrink-0 items-center justify-center">
            <svg
              width={size}
              height={size}
              viewBox={`0 0 ${size} ${size}`}
              className="rotate-[-90deg] overflow-visible"
            >
              {/* Background ring */}
              <circle
                cx={size / 2}
                cy={size / 2}
                r={radius}
                fill="none"
                stroke="currentColor"
                strokeOpacity="0.08"
                strokeWidth={strokeWidth}
              />

              {/* Data Slices */}
              {slices.map((slice) => {
                const isHovered = hoveredIdx === slice.idx;
                return (
                  <circle
                    key={slice.id}
                    cx={size / 2}
                    cy={size / 2}
                    r={radius}
                    fill="none"
                    stroke={slice.color}
                    strokeWidth={isHovered ? strokeWidth + 3 : strokeWidth}
                    strokeDasharray={slice.strokeDasharray}
                    strokeDashoffset={slice.strokeDashoffset}
                    strokeLinecap="butt"
                    className="cursor-pointer transition-all duration-150"
                    onMouseEnter={() => setHoveredIdx(slice.idx)}
                    onMouseLeave={() => setHoveredIdx(null)}
                  />
                );
              })}
            </svg>

            {/* Center Metric */}
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-1">
              <span className="text-[9px] uppercase tracking-wider text-muted-foreground font-semibold line-clamp-1">
                {centerLabel}
              </span>
              <span className="text-sm font-bold tabular-nums text-foreground leading-tight">
                {centerValue || totalValue}
              </span>
            </div>
          </div>

          {/* Breakdown Legend List (compact and placed neatly beside the donut) */}
          <div className="w-full flex-1 max-w-sm flex flex-col divide-y divide-border/40 text-xs">
            {data.map((item, idx) => {
              const isHovered = hoveredIdx === idx;
              return (
                <div
                  key={item.id}
                  className={cn(
                    "flex items-center justify-between gap-3 py-1.5 transition-colors cursor-pointer rounded px-1.5 -mx-1.5",
                    isHovered ? "bg-accent/40" : "hover:bg-muted/40"
                  )}
                  onMouseEnter={() => setHoveredIdx(idx)}
                  onMouseLeave={() => setHoveredIdx(null)}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      aria-hidden="true"
                      className="size-2 shrink-0 rounded-full"
                      style={{ backgroundColor: item.color }}
                    />
                    <span className="truncate text-foreground font-medium text-xs max-w-[140px] sm:max-w-[160px]" title={item.label}>
                      {item.label}
                    </span>
                  </div>
                  <div className="flex items-center gap-2.5 shrink-0 font-mono text-xs">
                    <span className="text-[10px] font-mono tabular-nums px-1.5 py-0.5 rounded bg-muted/60 text-muted-foreground">
                      {Math.round(item.share * 100)}%
                    </span>
                    <span className="font-semibold text-foreground tabular-nums text-right min-w-[50px]">
                      {item.displayValue || item.value}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </Card>
  );
}
