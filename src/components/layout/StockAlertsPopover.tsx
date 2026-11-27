"use client";

import { workflowFetch } from "@/lib/ui/use-workflow-alerts";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Boxes, Clock, AlertTriangle, ArrowRight, Bell, Loader2 } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { cn, formatCurrency } from "@/lib/utils";
import { toast } from "sonner";

interface StockAlertItem {
  id: string;
  sku: string;
  title: string;
  accountName: string;
  accountCode: string;
  daysWithoutOrder: number;
  quantityOnHand: number;
  listedPriceCents: number;
  totalValuationCents: number;
  tier: "WARNING_10_DAYS" | "CRITICAL_15_DAYS";
  linkUrl: string;
}

interface StockAlertSummary {
  stale10DaysCount: number;
  stale15DaysCount: number;
  totalValuationTiedUpCents: number;
  affectedAccountsCount: number;
}

export function StockAlertsPopover() {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [alerts, setAlerts] = React.useState<StockAlertItem[]>([]);
  const [summary, setSummary] = React.useState<StockAlertSummary | null>(null);
  const [totalAlerts, setTotalAlerts] = React.useState<number | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [dispatching, setDispatching] = React.useState(false);

  const inFlightRef = React.useRef(false);

  const fetchStockAlerts = React.useCallback(async () => {
    if (inFlightRef.current) return;
    if (typeof document !== "undefined" && document.hidden) return;
    inFlightRef.current = true;
    try {
      const res = await workflowFetch("/api/inventory/stock-alerts");
      if (!res.ok) return;
      const data = await res.json();
      if (data && typeof data.totalAlerts === "number") {
        setTotalAlerts(data.totalAlerts);
        setSummary(data.summary || null);
        setAlerts(Array.isArray(data.alerts) ? data.alerts : []);
      }
    } catch {
      // Keep state intact on fetch failure
    } finally {
      inFlightRef.current = false;
    }
  }, []);

  React.useEffect(() => {
    let active = true;
    void fetchStockAlerts();

    const interval = window.setInterval(() => {
      if (active && !document.hidden) void fetchStockAlerts();
    }, 90_000);

    const onFocus = () => {
      if (!document.hidden) void fetchStockAlerts();
    };
    window.addEventListener("focus", onFocus);
    window.addEventListener("inventory:updated", onFocus);
    window.addEventListener("workflow:updated", onFocus);
    window.addEventListener("notifications:updated", onFocus);
    document.addEventListener("visibilitychange", onFocus);

    return () => {
      active = false;
      window.clearInterval(interval);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("inventory:updated", onFocus);
      window.removeEventListener("workflow:updated", onFocus);
      window.removeEventListener("notifications:updated", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [fetchStockAlerts]);

  const handleOpenChange = (newOpen: boolean) => {
    setOpen(newOpen);
    if (newOpen) {
      setLoading(true);
      fetchStockAlerts().finally(() => setLoading(false));
    }
  };

  const handleDispatchNotifications = async () => {
    try {
      setDispatching(true);
      const res = await workflowFetch("/api/inventory/stock-alerts", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "Failed to dispatch alerts.");
      toast.success(
        data.dispatchedCount > 0
          ? `Dispatched ${data.dispatchedCount} stock alert notification${data.dispatchedCount === 1 ? "" : "s"}.`
          : data.message || "Stock alert notifications dispatched."
      );
      window.dispatchEvent(new CustomEvent("notifications:updated"));
    } catch (err: any) {
      toast.error(err?.message || "Couldn't dispatch stock alert notifications.");
    } finally {
      setDispatching(false);
    }
  };

  const hasCritical = Boolean(summary && summary.stale15DaysCount > 0);
  const count = totalAlerts ?? 0;

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={
            count > 0
              ? `Stock alerts, ${count} item${count === 1 ? "" : "s"} requiring attention`
              : "Stock alerts"
          }
          className="relative inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus:outline-none focus-visible:outline-none"
        >
          <Boxes aria-hidden="true" className="h-4 w-4" />
          {count > 0 && (
            <span
              aria-hidden="true"
              className={cn(
                "absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-xs font-semibold leading-none text-white ring-2 ring-background",
                hasCritical ? "bg-destructive text-destructive-foreground" : "bg-amber-500 text-white"
              )}
            >
              {count > 99 ? "99+" : count}
            </span>
          )}
        </button>
      </PopoverTrigger>

      <PopoverContent
        align="end"
        sideOffset={8}
        className="w-[22rem] sm:w-[26rem] max-w-[calc(100vw-1.5rem)] p-0 shadow-2xl rounded-2xl border border-border bg-card overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border/70 bg-muted/30 px-4 py-3">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Boxes className="h-4 w-4" aria-hidden="true" />
            </span>
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-foreground">Stock alerts</span>
              {count > 0 && (
                <span
                  className={cn(
                    "rounded-md px-1.5 py-0.5 text-[10px] font-semibold tabular-nums",
                    hasCritical
                      ? "bg-destructive/15 text-destructive"
                      : "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                  )}
                >
                  {count} {count === 1 ? "alert" : "alerts"}
                </span>
              )}
            </div>
          </div>

          {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" aria-hidden="true" />}
        </div>

        {/* Summary metric bar */}
        {summary && count > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/50 bg-muted/15 px-4 py-2 text-xs">
            <div className="flex items-center gap-2">
              {summary.stale15DaysCount > 0 && (
                <span className="inline-flex items-center gap-1 font-medium text-destructive">
                  <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                  {summary.stale15DaysCount} critical (15+ days)
                </span>
              )}
              {summary.stale10DaysCount > 0 && (
                <span className="inline-flex items-center gap-1 font-medium text-amber-600 dark:text-amber-400">
                  <Clock className="h-3 w-3" aria-hidden="true" />
                  {summary.stale10DaysCount} unsold (10+ days)
                </span>
              )}
            </div>
            {summary.totalValuationTiedUpCents > 0 && (
              <span className="tabular-nums font-medium text-muted-foreground">
                {formatCurrency(summary.totalValuationTiedUpCents / 100)} tied up
              </span>
            )}
          </div>
        )}

        {/* Alerts list */}
        <div className="max-h-80 overflow-y-auto divide-y divide-border/40 p-1.5">
          {count === 0 ? (
            <div className="p-6 text-center">
              <Boxes className="h-7 w-7 text-muted-foreground/30 mx-auto mb-2" aria-hidden="true" />
              <p className="text-xs text-muted-foreground">No active stock alerts.</p>
            </div>
          ) : (
            alerts.slice(0, 8).map((alert) => {
              const isCritical = alert.tier === "CRITICAL_15_DAYS";
              return (
                <div
                  key={alert.id}
                  onClick={() => {
                    setOpen(false);
                    router.push(alert.linkUrl);
                  }}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      setOpen(false);
                      router.push(alert.linkUrl);
                    }
                  }}
                  className="group flex flex-col gap-1 rounded-xl p-2.5 transition-colors hover:bg-accent/60 cursor-pointer focus:outline-none focus:bg-accent/60"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-semibold text-foreground group-hover:text-primary transition-colors">
                      {alert.sku}
                    </span>
                    <span
                      className={cn(
                        "rounded px-1.5 py-0.5 text-[10px] font-semibold tabular-nums",
                        isCritical
                          ? "bg-destructive/15 text-destructive"
                          : "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                      )}
                    >
                      {alert.daysWithoutOrder}d unsold
                    </span>
                  </div>

                  <p className="line-clamp-1 text-xs text-muted-foreground group-hover:text-foreground/80 transition-colors">
                    {alert.title}
                  </p>

                  <div className="flex items-center justify-between text-[11px] tabular-nums text-muted-foreground pt-0.5">
                    <span>
                      Stock: <strong className="text-foreground font-medium">{alert.quantityOnHand}</strong> units
                      {" · "}
                      {formatCurrency(alert.listedPriceCents / 100)}
                    </span>
                    <span className="truncate max-w-[9rem] text-right" title={alert.accountName}>
                      {alert.accountName}
                    </span>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer actions */}
        <div className="flex items-center justify-between border-t border-border/70 bg-muted/20 px-3 py-2 text-xs">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={handleDispatchNotifications}
            disabled={dispatching || count === 0}
            className="h-7 gap-1.5 px-2 text-[11px] font-medium text-muted-foreground hover:text-foreground"
          >
            {dispatching ? (
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
            ) : (
              <Bell className="h-3 w-3" aria-hidden="true" />
            )}
            <span>Dispatch notifications</span>
          </Button>

          <Link
            href="/reports?tab=stale"
            onClick={() => setOpen(false)}
            className="inline-flex items-center gap-1 font-medium text-primary hover:underline px-2 py-1"
          >
            <span>View all</span>
            <ArrowRight className="h-3 w-3" aria-hidden="true" />
          </Link>
        </div>
      </PopoverContent>
    </Popover>
  );
}
