"use client";

import { useMemo, useState } from "react";
import { formatDisplayValue } from "@/lib/ui/display-labels";

interface DispositionItem {
  channel: string;
  totalUnits: number;
}

interface NextStepsDotGraphProps {
  dispositions: DispositionItem[];
  totalUnits: number;
  dispositionColors: Record<string, string>;
  className?: string;
}

const TOTAL_COLUMNS = 24;
const MAX_DOTS_PER_COL = 6;

export function NextStepsDotGraph({
  dispositions,
  totalUnits,
  dispositionColors,
  className = "",
}: NextStepsDotGraphProps) {
  const [activeTooltip, setActiveTooltip] = useState<{
    label: string;
    units: number;
    pct: string;
    left: number;
  } | null>(null);

  // Distribute columns proportionally across disposition channels
  const columns = useMemo(() => {
    if (totalUnits <= 0 || dispositions.length === 0) return [];

    const cols: Array<{
      channel: string;
      color: string;
      label: string;
      channelUnits: number;
      pct: string;
      dotCount: number;
    }> = [];

    // Assign column count to each channel proportional to totalUnits
    let remainingCols = TOTAL_COLUMNS;
    const channelColAllocations = dispositions.map((d, index) => {
      if (index === dispositions.length - 1) {
        return { ...d, cols: Math.max(1, remainingCols) };
      }
      const rawCols = Math.max(1, Math.round((d.totalUnits / totalUnits) * TOTAL_COLUMNS));
      const allocated = Math.min(rawCols, remainingCols - (dispositions.length - index - 1));
      remainingCols -= allocated;
      return { ...d, cols: allocated };
    });

    const maxUnits = Math.max(1, ...dispositions.map((d) => d.totalUnits));

    channelColAllocations.forEach((item) => {
      const channelLabel = item.channel === "RESTOCK" ? "Previously restocked" : formatDisplayValue(item.channel);
      const color = dispositionColors[item.channel] ?? "var(--muted-foreground)";
      const pct = `${Math.round((item.totalUnits / totalUnits) * 100)}%`;
      
      // Calculate dot height per column (scaled between 2 and MAX_DOTS_PER_COL based on relative volume)
      const baseHeight = Math.max(2, Math.round((item.totalUnits / maxUnits) * MAX_DOTS_PER_COL));

      for (let c = 0; c < item.cols; c++) {
        // Slight visual contour within a channel block
        const variation = (c % 2 === 0) ? 0 : (baseHeight > 2 ? -1 : 0);
        const dotCount = Math.max(1, Math.min(MAX_DOTS_PER_COL, baseHeight + variation));

        cols.push({
          channel: item.channel,
          color,
          label: channelLabel,
          channelUnits: item.totalUnits,
          pct,
          dotCount,
        });
      }
    });

    return cols;
  }, [dispositions, totalUnits, dispositionColors]);

  if (columns.length === 0) return null;

  return (
    <div className={`relative w-full ${className}`}>
      {/* Tooltip */}
      {activeTooltip && (
        <div
          role="tooltip"
          className="pointer-events-none absolute -top-8 z-20 flex -translate-x-1/2 items-center gap-1.5 rounded-md border border-border/80 bg-popover px-2.5 py-1 text-xs font-medium text-popover-foreground shadow-md transition-opacity duration-150"
          style={{ left: `${activeTooltip.left}px` }}
        >
          <span>{activeTooltip.label}</span>
          <span className="font-semibold tabular-nums text-foreground">{activeTooltip.units}</span>
          <span className="text-muted-foreground">({activeTooltip.pct})</span>
        </div>
      )}

      {/* Dot matrix histogram container */}
      <div
        className="group relative flex h-14 w-full items-end justify-between gap-1 overflow-hidden py-1"
        onMouseLeave={() => setActiveTooltip(null)}
      >
        {columns.map((col, colIndex) => (
          <div
            key={colIndex}
            tabIndex={columns[colIndex - 1]?.channel === col.channel ? undefined : 0}
            aria-label={`${col.label}: ${col.channelUnits} items (${col.pct})`}
            className="flex flex-1 cursor-crosshair flex-col-reverse items-center gap-1 transition-opacity duration-200 group-hover:opacity-30 hover:!opacity-100 focus-visible:!opacity-100 outline-none focus:outline-none focus-visible:outline-none"
            onMouseEnter={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const parentRect = e.currentTarget.parentElement?.getBoundingClientRect() ?? rect;
              setActiveTooltip({
                label: col.label,
                units: col.channelUnits,
                pct: col.pct,
                left: rect.left - parentRect.left + rect.width / 2,
              });
            }}
            onFocus={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const parentRect = e.currentTarget.parentElement?.getBoundingClientRect() ?? rect;
              setActiveTooltip({
                label: col.label,
                units: col.channelUnits,
                pct: col.pct,
                left: rect.left - parentRect.left + rect.width / 2,
              });
            }}
            onBlur={() => setActiveTooltip(null)}
          >
            {Array.from({ length: col.dotCount }).map((_, dotIndex) => (
              <span
                key={dotIndex}
                className="h-1.5 w-1.5 rounded-full transition-transform duration-150 group-hover:scale-95 group-hover:hover:scale-125"
                style={{
                  backgroundColor: `hsl(${col.color})`,
                  animation: "next-step-dot-pop 0.35s cubic-bezier(0.34, 1.56, 0.64, 1) forwards",
                  animationDelay: `${colIndex * 15 + dotIndex * 25}ms`,
                }}
              />
            ))}
          </div>
        ))}
      </div>

      <style jsx>{`
        @keyframes next-step-dot-pop {
          0% {
            opacity: 0;
            transform: translateY(6px) scale(0.4);
          }
          100% {
            opacity: 1;
            transform: translateY(0) scale(1);
          }
        }
        @media (prefers-reduced-motion: reduce) {
          span {
            animation: none !important;
            opacity: 1 !important;
            transform: none !important;
          }
        }
      `}</style>
    </div>
  );
}
