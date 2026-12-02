"use client";

import * as React from "react";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

export interface TrendDataPoint {
  date: string;
  label: string;
  returnValueCents: number;
  returnCount: number;
  restockValueCents: number;
}

interface ReportsTrendChartProps {
  data: TrendDataPoint[];
  className?: string;
}

const currencyFormat = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

function formatMoney(cents: number) {
  return currencyFormat.format(cents / 100);
}

export function ReportsTrendChart({ data, className = "" }: ReportsTrendChartProps) {
  const [mode, setMode] = React.useState<"line" | "bar">("line");
  const [hoverIndex, setHoverIndex] = React.useState<number | null>(null);
  const containerRef = React.useRef<HTMLDivElement>(null);
  const [measuredWidth, setMeasuredWidth] = React.useState(1180);

  React.useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const syncWidth = () => {
      const next = Math.round(el.getBoundingClientRect().width);
      if (next > 0) setMeasuredWidth(Math.max(320, next));
    };
    syncWidth();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(syncWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const chartData = React.useMemo(() => {
    if (!data || data.length === 0) {
      return [];
    }
    return data;
  }, [data]);

  const totalValue = React.useMemo(() => {
    return chartData.reduce((sum, d) => sum + (d.returnValueCents || 0), 0);
  }, [chartData]);

  const maxVal = React.useMemo(() => {
    const values = chartData.map((d) => d.returnValueCents || 0);
    const highest = Math.max(...values, 0);
    if (highest === 0) return 9000;
    const withHeadroom = highest * 1.15;
    const stepUnit = withHeadroom > 150_000 ? 30_000 : withHeadroom > 30_000 ? 15_000 : 3_000;
    return Math.max(stepUnit, Math.ceil(withHeadroom / stepUnit) * stepUnit);
  }, [chartData]);

  const width = measuredWidth;
  const height = 220;
  const padLeft = 58;
  const padRight = 18;
  const padTop = 18;
  const padBottom = 32;

  const chartW = width - padLeft - padRight;
  const chartH = height - padTop - padBottom;
  const baseline = padTop + chartH;

  const yTiers = React.useMemo(() => [
    { val: maxVal, y: padTop },
    { val: Math.round((maxVal * 2) / 3), y: padTop + chartH / 3 },
    { val: Math.round(maxVal / 3), y: padTop + (chartH * 2) / 3 },
    { val: 0, y: baseline },
  ], [maxVal, chartH, padTop, baseline]);

  // Points projection
  const pts = React.useMemo(() => {
    if (chartData.length === 0) return [];
    return chartData.map((d, i) => {
      const val = d.returnValueCents || 0;
      const x =
        chartData.length === 1
          ? padLeft + chartW / 2
          : padLeft + (i / (chartData.length - 1)) * chartW;
      const y = padTop + chartH - (val / (maxVal || 1)) * chartH;
      return {
        x,
        y,
        val,
        data: d,
      };
    });
  }, [chartData, chartW, chartH, maxVal, padLeft, padTop]);

  // Fritsch-Carlson Monotone Cubic Spline to eliminate undershoot/overshoot
  const { pathD, areaD } = React.useMemo(() => {
    if (pts.length === 0) return { pathD: "", areaD: "" };
    const pt0 = pts[0]!;
    if (pts.length === 1) {
      return {
        pathD: `M ${pt0.x.toFixed(1)},${pt0.y.toFixed(1)}`,
        areaD: "",
      };
    }
    const pt1 = pts[1]!;
    if (pts.length === 2) {
      const p = `M ${pt0.x.toFixed(1)},${pt0.y.toFixed(1)} L ${pt1.x.toFixed(1)},${pt1.y.toFixed(1)}`;
      return {
        pathD: p,
        areaD: `${p} L ${pt1.x.toFixed(1)},${baseline} L ${pt0.x.toFixed(1)},${baseline} Z`,
      };
    }

    const n = pts.length;
    const dx: number[] = [];
    const dy: number[] = [];
    const slope: number[] = [];
    for (let i = 0; i < n - 1; i++) {
      const pCurrent = pts[i]!;
      const pNext = pts[i + 1]!;
      const dX = pNext.x - pCurrent.x;
      const dY = pNext.y - pCurrent.y;
      dx.push(dX);
      dy.push(dY);
      slope.push(dX === 0 ? 0 : dY / dX);
    }

    const m = new Array(n);
    m[0] = slope[0] ?? 0;
    m[n - 1] = slope[n - 2] ?? 0;
    for (let i = 1; i < n - 1; i++) {
      const sPrev = slope[i - 1] ?? 0;
      const sCurr = slope[i] ?? 0;
      if (sPrev * sCurr <= 0) {
        m[i] = 0;
      } else {
        m[i] = (sPrev + sCurr) / 2;
      }
    }

    for (let i = 0; i < n - 1; i++) {
      const sCurr = slope[i] ?? 0;
      if (Math.abs(sCurr) < 1e-9) {
        m[i] = 0;
        m[i + 1] = 0;
      } else {
        const a = (m[i] ?? 0) / sCurr;
        const b = (m[i + 1] ?? 0) / sCurr;
        const h = Math.hypot(a, b);
        if (h > 3) {
          const t = 3 / h;
          m[i] = t * a * sCurr;
          m[i + 1] = t * b * sCurr;
        }
      }
    }

    let p = `M ${pt0.x.toFixed(1)},${pt0.y.toFixed(1)}`;
    for (let i = 0; i < n - 1; i++) {
      const p1 = pts[i]!;
      const p2 = pts[i + 1]!;
      const segDx = dx[i] ?? 0;

      const cp1x = p1.x + segDx / 3;
      let cp1y = p1.y + ((m[i] ?? 0) * segDx) / 3;
      const cp2x = p2.x - segDx / 3;
      let cp2y = p2.y - ((m[i + 1] ?? 0) * segDx) / 3;

      cp1y = Math.min(baseline, Math.max(padTop, cp1y));
      cp2y = Math.min(baseline, Math.max(padTop, cp2y));

      p += ` C ${cp1x.toFixed(1)},${cp1y.toFixed(1)} ${cp2x.toFixed(1)},${cp2y.toFixed(1)} ${p2.x.toFixed(1)},${p2.y.toFixed(1)}`;
    }

    const ptLast = pts[n - 1]!;
    const a = `${p} L ${ptLast.x.toFixed(1)},${baseline} L ${pt0.x.toFixed(1)},${baseline} Z`;
    return { pathD: p, areaD: a };
  }, [pts, baseline, padTop]);

  // X axis labels thinning
  const visibleDateLabels = React.useMemo(() => {
    if (pts.length <= 8) return new Set(pts.map((_, i) => i));
    const step = Math.ceil(pts.length / 7);
    const visible = new Set<number>();
    visible.add(0);
    visible.add(pts.length - 1);
    for (let i = 0; i < pts.length; i += step) {
      visible.add(i);
    }
    return visible;
  }, [pts]);

  const activePoint = hoverIndex !== null && pts[hoverIndex] ? pts[hoverIndex] : null;

  const handleSvgMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!pts.length) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const mouseX = ((e.clientX - rect.left) / rect.width) * width;
    if (mouseX < padLeft - 20 || mouseX > width - padRight + 20) {
      setHoverIndex(null);
      return;
    }
    let closest = 0;
    let minDiff = Infinity;
    pts.forEach((p, idx) => {
      const diff = Math.abs(p.x - mouseX);
      if (diff < minDiff) {
        minDiff = diff;
        closest = idx;
      }
    });
    setHoverIndex(closest);
  };

  return (
    <Card className={cn("rounded-xl border border-border/60 bg-card p-4 sm:p-5 shadow-xs", className)}>
      <div className="mb-2 flex items-center justify-between gap-3">
        <h3 className="type-card-title text-foreground font-semibold">Spending &amp; returns value over time</h3>
        <div className="flex items-center gap-1 rounded-md border border-border/60 bg-muted/30 p-0.5">
          <button
            type="button"
            onClick={() => setMode("line")}
            className={cn(
              "h-6 rounded px-2.5 text-[11px] font-medium transition-colors cursor-pointer",
              mode === "line"
                ? "bg-background text-foreground shadow-2xs font-semibold"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            Line
          </button>
          <button
            type="button"
            onClick={() => setMode("bar")}
            className={cn(
              "h-6 rounded px-2.5 text-[11px] font-medium transition-colors cursor-pointer",
              mode === "bar"
                ? "bg-background text-foreground shadow-2xs font-semibold"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            Bar
          </button>
        </div>
      </div>

      <div ref={containerRef} className="relative w-full">
        <svg
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          className="block w-full h-[220px] select-none overflow-visible"
          onMouseMove={handleSvgMouseMove}
          onMouseLeave={() => setHoverIndex(null)}
        >
          <defs>
            <linearGradient id="trendGradientFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="hsl(var(--primary))" stopOpacity="0.18" />
              <stop offset="85%" stopColor="hsl(var(--primary))" stopOpacity="0.02" />
              <stop offset="100%" stopColor="hsl(var(--primary))" stopOpacity="0.0" />
            </linearGradient>
          </defs>

          {/* Grid lines and Y axis ticks */}
          {yTiers.map((tier, i) => (
            <g key={i}>
              <text
                x={padLeft - 12}
                y={tier.y}
                dominantBaseline="middle"
                textAnchor="end"
                className="fill-muted-foreground text-[11px] font-mono tabular-nums"
              >
                {formatMoney(tier.val)}
              </text>
              <line
                x1={padLeft}
                y1={tier.y}
                x2={width - padRight}
                y2={tier.y}
                stroke="currentColor"
                strokeOpacity={i === yTiers.length - 1 ? "0.22" : "0.07"}
                strokeWidth={i === yTiers.length - 1 ? "1.5" : "1"}
                strokeDasharray={i === yTiers.length - 1 ? undefined : "3 3"}
              />
            </g>
          ))}

          {/* Line Mode: Spline Area & Stroke */}
          {mode === "line" && totalValue > 0 && (
            <>
              {areaD && <path d={areaD} fill="url(#trendGradientFill)" />}
              {pathD && (
                <path
                  d={pathD}
                  fill="none"
                  stroke="hsl(var(--primary))"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )}
            </>
          )}

          {/* Flat Baseline when zero spend recorded */}
          {mode === "line" && totalValue === 0 && (
            <text
              x={padLeft + chartW / 2}
              y={padTop + chartH / 2}
              textAnchor="middle"
              className="fill-muted-foreground/70 text-xs font-medium"
            >
              No returns or inventory spend in this period
            </text>
          )}

          {/* Crosshair indicator on hover */}
          {activePoint && (
            <line
              x1={activePoint.x}
              y1={padTop}
              x2={activePoint.x}
              y2={baseline}
              stroke="hsl(var(--muted-foreground))"
              strokeWidth="1.2"
              strokeDasharray="3 3"
              strokeOpacity="0.6"
            />
          )}

          {/* Bar Mode: Rectangles */}
          {mode === "bar" &&
            pts.map((p, idx) => {
              if (p.val === 0) return null;
              const barWidth = Math.max(8, Math.min(24, (chartW / chartData.length) * 0.45));
              const barHeight = baseline - p.y;
              const x = p.x - barWidth / 2;
              const isHovered = hoverIndex === idx;

              return (
                <rect
                  key={idx}
                  x={x}
                  y={p.y}
                  width={barWidth}
                  height={Math.max(3, barHeight)}
                  rx="3"
                  fill={isHovered ? "hsl(var(--primary))" : "hsl(var(--primary) / 0.8)"}
                  className="cursor-pointer transition-colors duration-150"
                  onMouseEnter={() => setHoverIndex(idx)}
                />
              );
            })}

          {/* Line Mode Data Points: Only rendered when there are positive values or on hover */}
          {mode === "line" &&
            totalValue > 0 &&
            pts.map((p, idx) => {
              const isHovered = hoverIndex === idx;
              // Don't clutter $0 flat points unless hovered
              if (p.val === 0 && !isHovered) return null;

              return (
                <g key={idx} className="cursor-pointer" onMouseEnter={() => setHoverIndex(idx)}>
                  <circle cx={p.x} cy={p.y} r="14" fill="transparent" />
                  {isHovered && (
                    <circle cx={p.x} cy={p.y} r="8" fill="hsl(var(--primary) / 0.18)" />
                  )}
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r={isHovered ? 5 : 3.5}
                    fill="hsl(var(--background))"
                    stroke="hsl(var(--primary))"
                    strokeWidth="2.5"
                  />
                </g>
              );
            })}

          {/* X Axis Date Labels with ample clearance below baseline */}
          {pts.map((p, idx) => {
            if (!visibleDateLabels.has(idx)) return null;
            const anchor = idx === 0 && pts.length > 1 ? "start" : idx === pts.length - 1 && pts.length > 1 ? "end" : "middle";

            return (
              <text
                key={idx}
                x={p.x}
                y={baseline + 12}
                dominantBaseline="hanging"
                textAnchor={anchor}
                className="fill-muted-foreground text-[11px] font-medium"
              >
                {p.data.label}
              </text>
            );
          })}
        </svg>

        {/* Hover Tooltip Box */}
        {activePoint && (
          <div
            role="tooltip"
            className={cn(
              "pointer-events-none absolute z-30 -translate-x-1/2 rounded-lg border border-border bg-popover/95 px-3 py-1.5 text-xs shadow-md backdrop-blur-xs",
              activePoint.y < height * 0.4 ? "translate-y-3" : "-translate-y-full -mt-3"
            )}
            style={{
              left: `${Math.min(90, Math.max(10, (activePoint.x / width) * 100))}%`,
              top: `${(activePoint.y / height) * 100}%`,
            }}
          >
            <div className="font-semibold text-foreground text-[11px]">{activePoint.data.label}</div>
            <div className="mt-0.5 flex items-center justify-between gap-3 text-[11px] text-muted-foreground">
              <span>Return value:</span>
              <span className="font-mono font-semibold tabular-nums text-foreground">
                {formatMoney(activePoint.data.returnValueCents)}
              </span>
            </div>
            {activePoint.data.returnCount > 0 && (
              <div className="flex items-center justify-between gap-3 text-[10px] text-muted-foreground">
                <span>Returns count:</span>
                <span className="font-mono font-semibold tabular-nums text-foreground">
                  {activePoint.data.returnCount}
                </span>
              </div>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}
