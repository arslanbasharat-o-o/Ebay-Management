"use client";

import * as React from "react";
import * as Popover from "@radix-ui/react-popover";
import { Calendar as CalendarIcon, ChevronLeft, ChevronRight, X } from "lucide-react";
import { cn } from "@/lib/utils";

export interface DateRangePickerProps {
  startDate?: string | null;
  endDate?: string | null;
  onChange: (startDate: string, endDate: string) => void;
  onClear?: () => void;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
}

function isoDate(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function parseDateValue(value?: string | null): Date | null {
  if (!value) return null;
  const parts = value.split("-").map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return null;
  const [year, month, day] = parts;
  if (year === undefined || month === undefined || day === undefined) return null;
  return new Date(year, month - 1, day);
}

function formatDisplayDate(iso: string): string {
  const d = parseDateValue(iso);
  if (!d) return iso;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(d);
}

export function DateRangePicker({
  startDate = "",
  endDate = "",
  onChange,
  onClear,
  placeholder = "Select date range",
  className = "",
  disabled = false,
}: DateRangePickerProps) {
  const [open, setOpen] = React.useState(false);
  const [hoverDate, setHoverDate] = React.useState<string | null>(null);

  const initialMonth = React.useMemo(() => {
    const parsed = parseDateValue(startDate || endDate);
    const now = new Date();
    const target = parsed || now;
    return new Date(target.getFullYear(), target.getMonth(), 1);
  }, [startDate, endDate]);

  const [visibleMonth, setVisibleMonth] = React.useState<Date>(initialMonth);

  React.useEffect(() => {
    if (open) {
      const parsed = parseDateValue(startDate || endDate);
      const now = new Date();
      const target = parsed || now;
      setVisibleMonth(new Date(target.getFullYear(), target.getMonth(), 1));
    }
  }, [open, startDate, endDate]);

  const shiftMonth = (offset: number) => {
    setVisibleMonth((prev) => {
      const next = new Date(prev);
      next.setMonth(next.getMonth() + offset, 1);
      return next;
    });
  };

  // 42-day grid for current month
  const calendarDays = React.useMemo(() => {
    const year = visibleMonth.getFullYear();
    const month = visibleMonth.getMonth();
    const firstOfMonth = new Date(year, month, 1);
    const firstGridDate = new Date(firstOfMonth);
    firstGridDate.setDate(firstGridDate.getDate() - firstOfMonth.getDay());

    return Array.from({ length: 42 }, (_, index) => {
      const d = new Date(firstGridDate);
      d.setDate(firstGridDate.getDate() + index);
      return {
        date: d,
        value: isoDate(d),
        dayNum: d.getDate(),
        inCurrentMonth: d.getMonth() === month,
      };
    });
  }, [visibleMonth]);

  const handleDayClick = (clickedDate: string) => {
    if (!startDate || (startDate && endDate)) {
      // Begin new selection
      onChange(clickedDate, "");
    } else {
      // Complete selection
      if (clickedDate < startDate) {
        onChange(clickedDate, startDate);
      } else {
        onChange(startDate, clickedDate);
      }
      setOpen(false);
    }
  };

  const handlePreset = (type: "today" | "yesterday" | "7days" | "30days" | "thisMonth") => {
    const now = new Date();
    const today = isoDate(now);

    if (type === "today") {
      onChange(today, today);
    } else if (type === "yesterday") {
      const y = new Date(now);
      y.setDate(y.getDate() - 1);
      const yesterday = isoDate(y);
      onChange(yesterday, yesterday);
    } else if (type === "7days") {
      const past = new Date(now);
      past.setDate(past.getDate() - 6);
      onChange(isoDate(past), today);
    } else if (type === "30days") {
      const past = new Date(now);
      past.setDate(past.getDate() - 29);
      onChange(isoDate(past), today);
    } else if (type === "thisMonth") {
      const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
      onChange(isoDate(startOfMonth), today);
    }
    setOpen(false);
  };

  const handleClear = (e?: React.MouseEvent) => {
    e?.stopPropagation();
    onChange("", "");
    onClear?.();
    setHoverDate(null);
  };

  // Trigger button label
  const displayText = React.useMemo(() => {
    if (startDate && endDate) {
      if (startDate === endDate) return formatDisplayDate(startDate);
      return `${formatDisplayDate(startDate)} – ${formatDisplayDate(endDate)}`;
    }
    if (startDate) {
      return `From ${formatDisplayDate(startDate)}`;
    }
    return placeholder;
  }, [startDate, endDate, placeholder]);

  const hasSelection = Boolean(startDate || endDate);

  // Month title: "November 2026"
  const monthTitle = new Intl.DateTimeFormat("en-US", {
    month: "long",
    year: "numeric",
  }).format(visibleMonth);

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild disabled={disabled}>
        <button
          type="button"
          aria-label="Select date range"
          className={cn(
            "flex h-9 w-full items-center justify-between rounded-lg border border-border/80 bg-background px-3 text-left text-xs text-foreground transition-colors hover:bg-accent/40 focus:outline-none focus:ring-2 focus:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-50",
            !hasSelection && "text-muted-foreground",
            className
          )}
        >
          <div className="flex items-center gap-2 truncate">
            <CalendarIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="truncate font-medium">{displayText}</span>
          </div>

          {hasSelection && (
            <span
              role="button"
              tabIndex={0}
              onClick={handleClear}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  handleClear();
                }
              }}
              title="Clear date range"
              aria-label="Clear date range"
              className="ml-1.5 rounded-full p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <X className="size-3" />
            </span>
          )}
        </button>
      </Popover.Trigger>

      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={6}
          className="z-50 w-auto rounded-xl border border-border/80 bg-popover p-3 text-popover-foreground shadow-lg backdrop-blur-xs outline-none animate-in fade-in-0 zoom-in-95"
        >
          {/* Quick Presets Bar */}
          <div className="mb-3 flex flex-wrap items-center gap-1 border-b border-border/60 pb-2.5">
            <button
              type="button"
              onClick={() => handlePreset("today")}
              className="rounded px-2 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => handlePreset("yesterday")}
              className="rounded px-2 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
            >
              Yesterday
            </button>
            <button
              type="button"
              onClick={() => handlePreset("7days")}
              className="rounded px-2 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
            >
              Last 7 days
            </button>
            <button
              type="button"
              onClick={() => handlePreset("30days")}
              className="rounded px-2 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
            >
              Last 30 days
            </button>
            <button
              type="button"
              onClick={() => handlePreset("thisMonth")}
              className="rounded px-2 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
            >
              This month
            </button>
            {hasSelection && (
              <button
                type="button"
                onClick={() => {
                  handleClear();
                  setOpen(false);
                }}
                className="ml-auto rounded px-2 py-1 text-[11px] font-medium text-destructive transition-colors hover:bg-destructive/10 cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>

          {/* Month Header Navigation */}
          <div className="mb-2 flex items-center justify-between px-1">
            <button
              type="button"
              onClick={() => shiftMonth(-1)}
              aria-label="Previous month"
              className="flex size-7 items-center justify-center rounded-md border border-border/60 text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
            >
              <ChevronLeft className="size-4" />
            </button>
            <div className="text-xs font-semibold text-foreground">{monthTitle}</div>
            <button
              type="button"
              onClick={() => shiftMonth(1)}
              aria-label="Next month"
              className="flex size-7 items-center justify-center rounded-md border border-border/60 text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
            >
              <ChevronRight className="size-4" />
            </button>
          </div>

          {/* Day of Week Headers */}
          <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-semibold text-muted-foreground">
            {["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((day) => (
              <div key={day} className="py-1">
                {day}
              </div>
            ))}
          </div>

          {/* 42-day Calendar Matrix */}
          <div className="grid grid-cols-7 gap-1" onMouseLeave={() => setHoverDate(null)}>
            {calendarDays.map((day) => {
              const isStart = startDate && day.value === startDate;
              const isEnd = endDate && day.value === endDate;
              const isSelected = isStart || isEnd;

              // Check if inside confirmed range
              const isInRange =
                startDate &&
                endDate &&
                day.value > startDate &&
                day.value < endDate;

              // Check if inside hovering range (when start picked but end not yet picked)
              const isHoverRange =
                startDate &&
                !endDate &&
                hoverDate &&
                ((hoverDate > startDate && day.value > startDate && day.value <= hoverDate) ||
                  (hoverDate < startDate && day.value < startDate && day.value >= hoverDate));

              return (
                <button
                  key={day.value}
                  type="button"
                  onClick={() => handleDayClick(day.value)}
                  onMouseEnter={() => setHoverDate(day.value)}
                  className={cn(
                    "relative flex size-8 items-center justify-center rounded-md text-xs font-medium transition-colors cursor-pointer",
                    !day.inCurrentMonth && "text-muted-foreground/30",
                    day.inCurrentMonth && !isSelected && !isInRange && !isHoverRange && "text-foreground hover:bg-accent/80",
                    (isInRange || isHoverRange) && "bg-primary/10 text-primary font-semibold rounded-none first:rounded-l-md last:rounded-r-md",
                    isSelected && "bg-primary text-primary-foreground font-semibold shadow-xs hover:bg-primary/90"
                  )}
                >
                  {day.dayNum}
                </button>
              );
            })}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
