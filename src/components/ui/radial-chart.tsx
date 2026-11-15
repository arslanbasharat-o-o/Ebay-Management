"use client";

import * as React from "react";

export interface RadialRingItem {
  name: string;
  value: number;
  color: string;
  total?: number;
}

export interface RadialRingsChartProps {
  data: RadialRingItem[];
  total?: number;
  centerContent?: React.ReactNode;
  className?: string;
  size?: number;
}

export function RadialRingsChart({
  data,
  total,
  centerContent,
  className = "",
  size = 200,
}: RadialRingsChartProps) {
  const [hoveredIndex, setHoveredIndex] = React.useState<number | null>(null);

  const calculatedTotal = React.useMemo(() => {
    if (typeof total === "number" && total > 0) return total;
    const sum = data.reduce((acc, curr) => acc + curr.value, 0);
    return sum > 0 ? sum : 1;
  }, [data, total]);

  const ringCount = Math.max(1, data.length);
  const strokeWidth = ringCount > 4 ? 9 : 12;
  const gap = 4;
  const padding = 16;
  const maxRadius = size / 2 - padding;

  return (
    <div className={`relative flex flex-col items-center justify-center outline-none focus:outline-none select-none ${className}`}>
      {/* Tooltip */}
      {hoveredIndex !== null && data[hoveredIndex] && (
        <div
          role="tooltip"
          className="pointer-events-none absolute -top-8 z-30 flex -translate-x-1/2 items-center gap-1.5 rounded-md border border-border/80 bg-popover px-2.5 py-1 text-xs font-medium text-popover-foreground shadow-md transition-opacity duration-150"
          style={{ left: "50%" }}
        >
          <span
            className="h-2 w-2 rounded-full"
            style={{ backgroundColor: data[hoveredIndex].color }}
          />
          <span>{data[hoveredIndex].name}:</span>
          <span className="font-semibold tabular-nums text-foreground">
            {data[hoveredIndex].value}
          </span>
          <span className="text-muted-foreground">
            (
            {Math.round(
              (data[hoveredIndex].value / (data[hoveredIndex].total ?? calculatedTotal)) * 100
            )}
            %)
          </span>
        </div>
      )}

      <div className="relative outline-none focus:outline-none" style={{ width: size, height: size }}>
        <svg
          viewBox={`0 0 ${size} ${size}`}
          width={size}
          height={size}
          className="overflow-visible outline-none focus:outline-none select-none"
        >
          {data.map((item, index) => {
            const r = maxRadius - index * (strokeWidth + gap);
            if (r <= 5) return null;
            const circumference = 2 * Math.PI * r;
            const itemTotal = item.total ?? calculatedTotal;
            const pct = itemTotal > 0 ? Math.min(1, Math.max(0, item.value / itemTotal)) : 0;
            const strokeDashoffset = circumference * (1 - pct);
            const isHovered = hoveredIndex === index;

            return (
              <g key={item.name + index} className="transition-opacity duration-200">
                {/* Background Track */}
                <circle
                  cx={size / 2}
                  cy={size / 2}
                  r={r}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={strokeWidth}
                  className="text-muted/30 dark:text-muted/20"
                />
                {/* Active Ring Arc */}
                <circle
                  cx={size / 2}
                  cy={size / 2}
                  r={r}
                  fill="none"
                  stroke={item.color}
                  strokeWidth={isHovered ? strokeWidth + 2 : strokeWidth}
                  strokeDasharray={circumference}
                  strokeDashoffset={strokeDashoffset}
                  strokeLinecap="round"
                  transform={`rotate(-90 ${size / 2} ${size / 2})`}
                  className="cursor-pointer transition-all duration-500 ease-out outline-none focus:outline-none"
                  style={{
                    filter: isHovered ? "drop-shadow(0 0 6px rgba(0,0,0,0.3))" : "none",
                  }}
                  aria-label={`${item.name}: ${item.value}`}
                  onMouseEnter={() => setHoveredIndex(index)}
                  onMouseLeave={() => setHoveredIndex(null)}
                />
              </g>
            );
          })}
        </svg>

        {/* Center Content */}
        {centerContent && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
            {centerContent}
          </div>
        )}
      </div>
    </div>
  );
}
