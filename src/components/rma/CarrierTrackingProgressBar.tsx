"use client";

import React from "react";
import {
  Check,
  Package,
  Truck,
  MapPin,
  CheckCircle2,
  RefreshCw,
  Copy,
  ExternalLink,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn, formatTimestamp } from "@/lib/utils";

export interface TrackingScanEvent {
  id?: string;
  status: string;
  description: string;
  location?: string | null;
  eventAt?: string | Date | null;
}

export interface CarrierTrackingProgressBarProps {
  carrier?: string | null;
  trackingNumber: string;
  trackingStatus?: string | null;
  trackingStatusDetail?: string | null;
  trackingEventAt?: string | Date | null;
  trackingUpdatedAt?: string | Date | null;
  trackingRegisteredAt?: string | Date | null;
  events?: TrackingScanEvent[];
  onRefresh?: () => Promise<void> | void;
  isRefreshing?: boolean;
  refreshMessage?: string | null;
  errorMessage?: string | null;
  canMarkDelivered?: boolean;
  onMarkDelivered?: () => Promise<void> | void;
  isMarkingDelivered?: boolean;
}

interface MilestoneDef {
  key: string;
  label: string;
  shortLabel: string;
  statusMatch: string[];
  Icon: React.ComponentType<{ className?: string }>;
}

const MILESTONES: MilestoneDef[] = [
  {
    key: "LABEL_CREATED",
    label: "Return created",
    shortLabel: "Created",
    statusMatch: ["LABEL_CREATED", "CREATED", "DRAFT"],
    Icon: Package,
  },
  {
    key: "ACCEPTED",
    label: "Carrier received",
    shortLabel: "Received",
    statusMatch: ["ACCEPTED", "PICKED_UP", "RECEIVED"],
    Icon: Package,
  },
  {
    key: "IN_TRANSIT",
    label: "In transit",
    shortLabel: "In transit",
    statusMatch: ["IN_TRANSIT", "TRANSIT", "DEPARTED", "ARRIVED"],
    Icon: Truck,
  },
  {
    key: "OUT_FOR_DELIVERY",
    label: "Out for delivery",
    shortLabel: "Out for delivery",
    statusMatch: ["OUT_FOR_DELIVERY"],
    Icon: MapPin,
  },
  {
    key: "DELIVERED",
    label: "Delivered",
    shortLabel: "Delivered",
    statusMatch: ["DELIVERED", "COMPLETED"],
    Icon: CheckCircle2,
  },
];

function getActiveStepIndex(status: string | null | undefined): number {
  if (!status) return 0;
  const norm = status.toUpperCase();
  if (norm === "DELIVERED" || norm === "COMPLETED") return 4;
  if (norm === "OUT_FOR_DELIVERY") return 3;
  if (norm === "IN_TRANSIT" || norm === "TRANSIT" || norm === "DEPARTED") return 2;
  if (norm === "ACCEPTED" || norm === "PICKED_UP") return 1;
  return 0; // LABEL_CREATED
}

function deduplicateEvents(events: TrackingScanEvent[] = []): TrackingScanEvent[] {
  const result: TrackingScanEvent[] = [];
  for (const ev of events) {
    const prev = result[result.length - 1];
    // Exclude consecutive identical events with same status and description
    if (
      prev &&
      prev.status === ev.status &&
      prev.description?.trim().toLowerCase() === ev.description?.trim().toLowerCase()
    ) {
      continue;
    }
    result.push(ev);
  }
  return result;
}

function getCarrierOfficialUrl(carrier?: string | null, number?: string): string | null {
  if (!number) return null;
  const clean = number.trim();
  const c = (carrier || "").toUpperCase();
  if (c === "UPS" || clean.startsWith("1Z")) {
    return `https://www.ups.com/track?loc=en_US&tracknum=${clean}`;
  }
  if (c === "USPS" || /^(9[2-5]\d{20}|\d{20}|\d{22})$/.test(clean)) {
    return `https://tools.usps.com/go/TrackConfirmAction?tLabels=${clean}`;
  }
  if (c === "FEDEX" || /^\d{12,15}$/.test(clean)) {
    return `https://www.fedex.com/fedextrack/?trknbr=${clean}`;
  }
  if (c === "DHL") {
    return `https://www.dhl.com/en/express/tracking.html?AWB=${clean}`;
  }
  return null;
}

export function CarrierTrackingProgressBar({
  carrier,
  trackingNumber,
  trackingStatus,
  trackingStatusDetail,
  trackingEventAt,
  trackingUpdatedAt,
  trackingRegisteredAt,
  events = [],
  onRefresh,
  isRefreshing = false,
  refreshMessage,
  errorMessage,
  canMarkDelivered = false,
  onMarkDelivered,
  isMarkingDelivered = false,
}: CarrierTrackingProgressBarProps) {
  const [copied, setCopied] = React.useState(false);
  const [showAllEvents, setShowAllEvents] = React.useState(false);

  const activeIndex = getActiveStepIndex(trackingStatus);
  const isDelivered = activeIndex === 4;
  const isException = trackingStatus?.toUpperCase() === "EXCEPTION";

  const handleCopy = async () => {
    if (!trackingNumber) return;
    try {
      await navigator.clipboard.writeText(trackingNumber);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore
    }
  };

  const dedupedEvents = React.useMemo(() => deduplicateEvents(events), [events]);

  // Try to match each milestone with the most relevant event timestamp
  const milestoneTimestamps = React.useMemo(() => {
    const map: Record<string, { date: Date | null; location: string | null }> = {};
    for (const m of MILESTONES) {
      const match = dedupedEvents.find((e) => m.statusMatch.includes(e.status.toUpperCase()));
      map[m.key] = {
        date: match?.eventAt ? new Date(match.eventAt) : null,
        location: match?.location ?? null,
      };
    }
    return map;
  }, [dedupedEvents]);

  // Progress line fill percentage: 0% -> 25% -> 50% -> 75% -> 100%
  const progressPercent = Math.min(100, Math.max(0, activeIndex * 25));

  return (
    <div className="space-y-5">
      {/* Top Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {carrier && <Badge variant="secondary" className="font-semibold uppercase tracking-wide">{carrier}</Badge>}
          <div className="flex items-center gap-1.5 rounded-md border border-border/80 bg-muted/40 px-2.5 py-1">
            <span className="font-mono text-xs font-semibold text-foreground select-all">{trackingNumber}</span>
            <button
              type="button"
              onClick={handleCopy}
              className="text-muted-foreground hover:text-foreground transition-colors"
              title="Copy tracking number"
              aria-label="Copy tracking number"
            >
              <Copy className="size-3.5" />
            </button>
            {copied && <span className="text-[10px] font-medium text-emerald-500">Copied</span>}
          </div>
          <a
            href={`https://www.aftership.com/track/${(carrier || "auto").toLowerCase()}/${trackingNumber}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded-md border border-border/80 bg-muted/40 px-2.5 py-1 text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
            title="View tracking on AfterShip"
          >
            <ExternalLink className="size-3" />
            <span>AfterShip</span>
          </a>
          {getCarrierOfficialUrl(carrier, trackingNumber) && (
            <a
              href={getCarrierOfficialUrl(carrier, trackingNumber)!}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-md border border-border/80 bg-muted/40 px-2.5 py-1 text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
              title={`View direct on ${(carrier || "Carrier").toUpperCase()}`}
            >
              <ExternalLink className="size-3" />
              <span>{(carrier || "Carrier").toUpperCase()}</span>
            </a>
          )}
          {isDelivered && (
            <Badge variant="outline" className="border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-semibold">
              Delivered
            </Badge>
          )}
          {isException && (
            <Badge variant="destructive" className="font-semibold">
              Carrier Exception
            </Badge>
          )}
        </div>

        <div className="flex items-center gap-2">
          {canMarkDelivered && !isDelivered && onMarkDelivered && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onMarkDelivered}
              disabled={isMarkingDelivered || isRefreshing}
              className="h-8 gap-1.5 text-xs font-medium text-emerald-600 hover:text-emerald-700 hover:bg-emerald-50 dark:hover:bg-emerald-950/30"
            >
              <Check className="size-3.5" />
              {isMarkingDelivered ? "Updating…" : "Mark delivered"}
            </Button>
          )}
          {onRefresh && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onRefresh}
              disabled={isRefreshing || isMarkingDelivered}
              className="h-8 gap-1.5 text-xs font-medium"
            >
              <RefreshCw className={cn("size-3.5", isRefreshing && "animate-spin")} />
              {isRefreshing ? "Tracking…" : "Refresh"}
            </Button>
          )}
        </div>
      </div>

      {/* Walmart-Style Bar Line Stepper Tracker */}
      <div className="rounded-xl border border-border/80 bg-background/50 p-4 sm:p-6 shadow-xs">
        <div className="relative mb-2">
          {/* Background Track Line */}
          <div
            aria-hidden="true"
            className="absolute top-4 left-6 right-6 h-1 -translate-y-1/2 bg-muted/80 rounded-full"
          />

          {/* Filled Progress Bar Line */}
          <div
            aria-hidden="true"
            className={cn(
              "absolute top-4 left-6 h-1 -translate-y-1/2 transition-all duration-500 ease-out rounded-full",
              isDelivered ? "bg-emerald-600" : isException ? "bg-destructive" : "bg-primary"
            )}
            style={{ width: `calc(${progressPercent}% * (100% - 48px) / 100)` }}
          />

          {/* Milestone Nodes */}
          <div className="relative flex justify-between items-start">
            {MILESTONES.map((step, idx) => {
              const isPast = idx < activeIndex;
              const isCurrent = idx === activeIndex;
              const isPending = idx > activeIndex;
              const timestampInfo = milestoneTimestamps[step.key];

              const NodeIcon = isPast ? Check : step.Icon;

              return (
                <div key={step.key} className="flex flex-col items-center text-center w-20 sm:w-24">
                  {/* Circle Node */}
                  <div
                    className={cn(
                      "size-8 rounded-full flex items-center justify-center text-xs font-semibold transition-all duration-300 z-10",
                      isPast && "bg-primary text-primary-foreground shadow-xs",
                      isCurrent &&
                        !isDelivered &&
                        "bg-primary text-primary-foreground ring-4 ring-primary/20 scale-110 shadow-sm",
                      isCurrent &&
                        isDelivered &&
                        "bg-emerald-600 text-white ring-4 ring-emerald-500/20 scale-110 shadow-sm",
                      isPending && "bg-muted/70 text-muted-foreground border-2 border-border/60"
                    )}
                  >
                    <NodeIcon className={cn("size-4", isPast && "stroke-[2.5]")} />
                  </div>

                  {/* Step Label */}
                  <span
                    className={cn(
                      "mt-2.5 text-xs font-semibold leading-tight",
                      isCurrent && (isDelivered ? "text-emerald-600 dark:text-emerald-400 font-bold" : "text-primary font-bold"),
                      isPast && "text-foreground",
                      isPending && "text-muted-foreground/80 font-normal"
                    )}
                  >
                    <span className="hidden sm:inline">{step.label}</span>
                    <span className="sm:hidden">{step.shortLabel}</span>
                  </span>

                  {/* Timestamp / Location */}
                  {timestampInfo?.date ? (
                    <span className="mt-0.5 text-[10px] text-muted-foreground tabular-nums line-clamp-1">
                      {formatTimestamp(timestampInfo.date, "MMM d · HH:mm")}
                    </span>
                  ) : isCurrent && trackingEventAt ? (
                    <span className="mt-0.5 text-[10px] text-muted-foreground tabular-nums line-clamp-1">
                      {formatTimestamp(trackingEventAt, "MMM d · HH:mm")}
                    </span>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>

        {/* Current Status Highlights */}
        {trackingStatusDetail && (
          <div className="mt-5 pt-3.5 border-t border-border/60 flex items-start justify-between gap-3 text-xs">
            <div className="min-w-0">
              <span className="text-muted-foreground">Latest carrier update: </span>
              <span className="font-medium text-foreground">{trackingStatusDetail}</span>
            </div>
            {trackingEventAt && (
              <span className="shrink-0 text-muted-foreground tabular-nums">
                {formatTimestamp(trackingEventAt, "MMM d, yyyy · HH:mm")}
              </span>
            )}
          </div>
        )}

        {refreshMessage && (
          <p className="mt-2 text-xs font-medium text-primary">{refreshMessage}</p>
        )}
        {errorMessage && (
          <p role="alert" className="mt-2 text-xs font-medium text-destructive">{errorMessage}</p>
        )}
      </div>

      {/* Carrier Scan Activity History (De-duplicated) */}
      <div className="rounded-xl border border-border/80 bg-background/50 overflow-hidden">
        <div className="flex items-center justify-between p-3.5 sm:px-4 bg-muted/20 border-b border-border/60">
          <span className="text-xs font-semibold text-foreground">
            Carrier scan activity ({dedupedEvents.length})
          </span>
          {dedupedEvents.length > 3 && (
            <button
              type="button"
              onClick={() => setShowAllEvents(!showAllEvents)}
              className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
            >
              {showAllEvents ? (
                <>
                  Show fewer <ChevronUp className="size-3.5" />
                </>
              ) : (
                <>
                  View all ({dedupedEvents.length}) <ChevronDown className="size-3.5" />
                </>
              )}
            </button>
          )}
        </div>

        {dedupedEvents.length > 0 ? (
          <ol className="divide-y divide-border/60">
            {(showAllEvents ? dedupedEvents : dedupedEvents.slice(0, 3)).map((event, idx) => (
              <li
                key={event.id || `${event.status}-${idx}`}
                className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-1 p-3.5 sm:px-4 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-foreground">{event.description || event.status}</p>
                  {event.location && (
                    <p className="text-muted-foreground mt-0.5">{event.location}</p>
                  )}
                </div>
                <time className="text-[11px] tabular-nums text-muted-foreground sm:text-right shrink-0">
                  {event.eventAt ? formatTimestamp(event.eventAt, "MMM d, yyyy · HH:mm") : "Time unavailable"}
                </time>
              </li>
            ))}
          </ol>
        ) : (
          <div className="p-4 text-center text-xs text-muted-foreground">
            No carrier scans received yet.
          </div>
        )}
      </div>
    </div>
  );
}
