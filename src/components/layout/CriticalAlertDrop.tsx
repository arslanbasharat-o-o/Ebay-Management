"use client";

import * as React from "react";
import Link from "next/link";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { formatDistanceToNow, isValid } from "date-fns";
import { AlertTriangle, Check, ChevronDown, ChevronRight, ChevronUp } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useWorkflowAlerts, workflowFetch } from "@/lib/ui/use-workflow-alerts";
import { MOTION_TOKENS } from "@/lib/ui/motion";
import type { CriticalAlertItem } from "@/lib/notifications/critical";

function alertKindLabel(type: string): string {
  switch (type) {
    case "SHIPPING_LABEL_REMOVED":
      return "Label removed";
    case "SHIPPING_TRACKING_CHANGED":
      return "Tracking changed";
    default:
      return "Label changed";
  }
}

export function CriticalAlertDrop() {
  const { criticalAlerts } = useWorkflowAlerts();
  const prefersReducedMotion = useReducedMotion();
  const [expanded, setExpanded] = React.useState(false);
  const [dismissedIds, setDismissedIds] = React.useState<Set<string>>(() => new Set());
  const [acknowledgingIds, setAcknowledgingIds] = React.useState<Set<string>>(() => new Set());

  const visibleAlerts = React.useMemo(
    () => criticalAlerts.filter((alert) => !dismissedIds.has(alert.id)),
    [criticalAlerts, dismissedIds]
  );

  // Drop stale optimistic dismissals once the server snapshot no longer returns them.
  React.useEffect(() => {
    setDismissedIds((prev) => {
      if (prev.size === 0) return prev;
      const serverIds = new Set(criticalAlerts.map((item) => item.id));
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (serverIds.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [criticalAlerts]);

  React.useEffect(() => {
    if (visibleAlerts.length <= 1 && expanded) setExpanded(false);
  }, [visibleAlerts.length, expanded]);

  const acknowledge = async (alert: CriticalAlertItem) => {
    if (acknowledgingIds.has(alert.id)) return;
    setAcknowledgingIds((prev) => new Set(prev).add(alert.id));
    setDismissedIds((prev) => new Set(prev).add(alert.id));

    try {
      const res = await workflowFetch("/api/notifications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: alert.id }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || data?.success !== true) {
        throw new Error(data?.error || "Couldn't acknowledge this alert.");
      }
      window.dispatchEvent(new Event("notifications:updated"));
    } catch (error) {
      setDismissedIds((prev) => {
        const next = new Set(prev);
        next.delete(alert.id);
        return next;
      });
      toast.error(error instanceof Error ? error.message : "Couldn't acknowledge this alert.");
    } finally {
      setAcknowledgingIds((prev) => {
        const next = new Set(prev);
        next.delete(alert.id);
        return next;
      });
    }
  };

  const primary = visibleAlerts[0];
  const rest = expanded ? visibleAlerts.slice(1) : [];

  const renderRow = (alert: CriticalAlertItem, isPrimary: boolean) => {
    const createdAt = new Date(alert.createdAt);
    const relativeTime = isValid(createdAt)
      ? formatDistanceToNow(createdAt, { addSuffix: true })
      : null;

    return (
      <div
        key={alert.id}
        className={`mx-auto flex w-full max-w-[1680px] flex-col gap-2.5 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:px-4 lg:px-6 ${
          isPrimary ? "" : "border-t border-destructive/20"
        }`}
      >
        <div className="flex min-w-0 items-start gap-2.5 sm:items-center">
          <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md bg-destructive text-destructive-foreground sm:mt-0">
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <Badge variant="destructive" className="text-[10px] leading-tight">
                {alertKindLabel(alert.type)}
              </Badge>
              <span className="text-sm font-semibold text-foreground">{alert.title}</span>
              {relativeTime && (
                <time
                  dateTime={alert.createdAt}
                  title={isValid(createdAt) ? createdAt.toLocaleString() : undefined}
                  className="text-xs tabular-nums text-muted-foreground"
                >
                  {relativeTime}
                </time>
              )}
            </div>
            <p className="mt-0.5 break-words text-xs leading-5 text-foreground/90">{alert.message}</p>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2 pl-9 sm:pl-0">
          {isPrimary && visibleAlerts.length > 1 && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-8 gap-1 px-2 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
              onClick={() => setExpanded((prev) => !prev)}
            >
              {expanded ? (
                <>
                  <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                  {`Hide (${visibleAlerts.length - 1})`}
                </>
              ) : (
                <>
                  <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                  {`+${visibleAlerts.length - 1} more`}
                </>
              )}
            </Button>
          )}
          {alert.linkUrl && (
            <Button
              asChild
              variant="outline"
              size="sm"
              className="h-8 gap-1 border-destructive/40 bg-background text-xs text-foreground hover:bg-destructive/10"
            >
              <Link href={alert.linkUrl}>
                View shipment
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </Button>
          )}
          <Button
            type="button"
            variant="destructive"
            size="sm"
            className="h-8 gap-1 text-xs"
            isPending={acknowledgingIds.has(alert.id)}
            loadingText="Saving…"
            aria-label={`Acknowledge "${alert.title}"`}
            onClick={() => acknowledge(alert)}
          >
            <Check className="h-3.5 w-3.5" aria-hidden="true" />
            Acknowledge
          </Button>
        </div>
      </div>
    );
  };

  return (
    <AnimatePresence initial={false}>
      {primary && (
        <motion.div
          key="critical-alert-drop"
          role="alert"
          aria-live="assertive"
          initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -12 }}
          transition={{ duration: MOTION_TOKENS.duration.standard, ease: MOTION_TOKENS.ease }}
          className="sticky top-14 z-30 w-full border-b-2 border-destructive/60 bg-destructive/[0.08] backdrop-blur-sm"
          data-testid="critical-alert-drop"
        >
          {renderRow(primary, true)}
          {rest.map((alert) => renderRow(alert, false))}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
