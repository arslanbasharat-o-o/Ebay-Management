"use client";

import { useWorkflowAlerts, workflowFetch } from "@/lib/ui/use-workflow-alerts";

import * as React from "react";
import Link from "next/link";
import { AppShell } from "@/components/layout/AppShell";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Bell, Check, CheckCheck, ChevronRight, Clock, ClipboardCheck, ListChecks, PackageCheck, RotateCcw, ShieldAlert, Truck, AlertTriangle, XCircle, Building2, Package } from "lucide-react";
import { formatDistanceToNow, isValid } from "date-fns";
import { toast } from "sonner";
import { getResourceLoadError, type ResourceLoadState } from "@/lib/ui/resource-state";
import { Skeleton } from "@/components/ui/skeleton";
import { isCriticalAlertType } from "@/lib/notifications/critical";
import type { LucideIcon } from "lucide-react";

interface NotificationItem {
  id: string;
  category?: string;
  type: string;
  title: string;
  message: string;
  linkUrl: string | null;
  readAt: string | null;
  createdAt: string;
}

const CATEGORY_META: Record<string, { label: string; icon: LucideIcon; tone: string }> = {
  INTAKE: { label: "Returns", icon: RotateCcw, tone: "bg-primary/10 text-primary" },
  DISCREPANCY: { label: "Check-in issue", icon: AlertTriangle, tone: "bg-destructive/10 text-destructive" },
  APPROVALS: { label: "Approval", icon: ListChecks, tone: "bg-warning/10 text-warning" },
  SHIPPING: { label: "Shipping", icon: Truck, tone: "bg-success/10 text-success" },
  SECURITY: { label: "Security", icon: ShieldAlert, tone: "bg-destructive/10 text-destructive" },
  GENERAL: { label: "Update", icon: Bell, tone: "bg-muted text-muted-foreground" },
};

const FALLBACK_CATEGORY = CATEGORY_META.GENERAL!;

const TYPE_ICONS: Record<string, LucideIcon> = {
  RMA_PHYSICALLY_RECEIVED: PackageCheck,
  RMA_RECEIVED: PackageCheck,
  RMA_ACCEPTED: RotateCcw,
  RMA_SUBMITTED: RotateCcw,
  RMA_REQUEST_CLOSED: RotateCcw,
  RMA_CARRIER_DELIVERED: Truck,
  RMA_RECEIVING_DISCREPANCY: AlertTriangle,
  INSPECTION_COMPLETED: ClipboardCheck,
  DISPOSITION_SUBMITTED: ListChecks,
  DISPOSITION_APPROVED: ListChecks,
  DISPOSITION_REJECTED: XCircle,
  RMA_SUPPLIER_REVIEW: Building2,
  SUPPLIER_RETURN_DRAFTED: Package,
  SUPPLIER_RETURN_LABEL_ADDED: Package,
  SHIPPING_LABEL_CHANGED: AlertTriangle,
  SHIPPING_LABEL_REMOVED: AlertTriangle,
  SHIPPING_TRACKING_CHANGED: AlertTriangle,
  STALE_INVENTORY_WARNING: Clock,
};

function notificationMeta(notification: NotificationItem) {
  const category = CATEGORY_META[notification.category ?? "GENERAL"] ?? FALLBACK_CATEGORY;
  if (isCriticalAlertType(notification.type)) {
    return {
      label: "Critical",
      tone: "bg-destructive/15 text-destructive",
      Icon: TYPE_ICONS[notification.type] ?? AlertTriangle,
      critical: true,
    };
  }
  return {
    label: category.label,
    tone: category.tone,
    Icon: TYPE_ICONS[notification.type] ?? category.icon,
    critical: false,
  };
}

export default function NotificationsPage() {
  const alertSnapshot = useWorkflowAlerts();
  const [notifications, setNotifications] = React.useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = React.useState(0);
  const [activeTab, setActiveTab] = React.useState<"all" | "unread">("unread");
  const [markingAllRead, setMarkingAllRead] = React.useState(false);
  const [markingReadIds, setMarkingReadIds] = React.useState<Set<string>>(() => new Set());
  const [loadState, setLoadState] = React.useState<ResourceLoadState>({ status: "loading" });
  const loading = loadState.status === "loading";
  const loadError = getResourceLoadError(loadState);
  const requestId = React.useRef(0);
  const markingAllReadRef = React.useRef(false);
  const markingReadIdsRef = React.useRef(new Set<string>());

  const fetchNotifications = React.useCallback(async () => {
    const currentRequestId = ++requestId.current;
    try {
      setLoadState({ status: "loading" });
      const res = await workflowFetch(`/api/notifications?unread=${activeTab === "unread"}`);
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || "Couldn't load notifications. Try again.");
      if (currentRequestId !== requestId.current) return;
      setNotifications(Array.isArray(data?.notifications) ? data.notifications : []);
      setUnreadCount(data?.unreadCount || 0);
      setLoadState({ status: "ready" });
    } catch (err) {
      console.error("Failed to load notifications:", err);
      if (currentRequestId !== requestId.current) return;
      setLoadState({
        status: "unavailable",
        message: err instanceof Error ? err.message : "Couldn't load notifications. Try again.",
      });
    }
  }, [activeTab]);

  React.useEffect(() => {
    fetchNotifications();
    return () => {
      requestId.current += 1;
    };
  }, [fetchNotifications, alertSnapshot.unreadCount]);

  const handleMarkAsRead = async (id: string) => {
    if (markingReadIdsRef.current.has(id)) return;
    const pending = new Set(markingReadIdsRef.current);
    pending.add(id);
    markingReadIdsRef.current = pending;
    setMarkingReadIds(pending);

    // Optimistic UI update: Snapshot previous state and update UI immediately
    const previousNotifications = notifications;
    const previousUnreadCount = unreadCount;

    setNotifications((prev) => activeTab === "unread"
      ? prev.filter((n) => n.id !== id)
      : prev.map((n) => (n.id === id ? { ...n, readAt: new Date().toISOString() } : n))
    );
    setUnreadCount((c) => Math.max(0, c - 1));
    window.dispatchEvent(new Event("notifications:updated"));

    try {
      const res = await workflowFetch("/api/notifications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || data?.success !== true) {
        throw new Error(data?.error || "Couldn't mark this notification as read. Try again.");
      }
    } catch (err) {
      // Rollback on server failure
      console.error("Mark read error:", err);
      setNotifications(previousNotifications);
      setUnreadCount(previousUnreadCount);
      window.dispatchEvent(new Event("notifications:updated"));
      toast.error(err instanceof Error ? err.message : "Couldn't mark this notification as read. Try again.");
    } finally {
      const pendingAfterRequest = new Set(markingReadIdsRef.current);
      pendingAfterRequest.delete(id);
      markingReadIdsRef.current = pendingAfterRequest;
      setMarkingReadIds(pendingAfterRequest);
    }
  };

  const handleMarkAllRead = async () => {
    if (markingAllReadRef.current) return;
    markingAllReadRef.current = true;
    setMarkingAllRead(true);

    // Optimistic UI update: snapshot and mark all immediately
    const previousNotifications = notifications;
    const previousUnreadCount = unreadCount;

    setNotifications((prev) => activeTab === "unread"
      ? []
      : prev.map((n) => ({ ...n, readAt: new Date().toISOString() }))
    );
    setUnreadCount(0);
    window.dispatchEvent(new Event("notifications:updated"));

    try {
      const res = await workflowFetch("/api/notifications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ markAll: true }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || data?.success !== true) {
        throw new Error(data?.error || "Couldn't mark notifications as read. Try again.");
      }
      toast.success("All notifications marked as read.");
    } catch (err) {
      // Rollback on server failure
      console.error("Mark all as read error:", err);
      setNotifications(previousNotifications);
      setUnreadCount(previousUnreadCount);
      window.dispatchEvent(new Event("notifications:updated"));
      toast.error(err instanceof Error ? err.message : "Couldn't mark notifications as read. Try again.");
    } finally {
      markingAllReadRef.current = false;
      setMarkingAllRead(false);
    }
  };

  return (
    <AppShell>
      <div className="mx-auto flex w-full max-w-[1680px] flex-col gap-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="type-page-title">Notifications</h1>
          </div>
          {unreadCount > 0 && (
            <Button
              variant="outline"
              size="sm"
              onClick={handleMarkAllRead}
              isPending={markingAllRead}
              loadingText="Marking all as read…"
              className="flex items-center gap-2 text-sm"
            >
              <CheckCheck className="h-4 w-4" aria-hidden="true" />
              <span>Mark all as read</span>
            </Button>
          )}
        </div>

        {/* Tab Filters */}
        <div className="flex items-center gap-2 border-b pb-2">
          <Button
            type="button"
            aria-pressed={activeTab === "unread"}
            onClick={() => setActiveTab("unread")}
            variant="ghost"
            className={`motion-tab h-auto gap-2 rounded-md px-3 py-2 text-sm font-medium ${
              activeTab === "unread"
                ? "bg-accent text-accent-foreground"
                : "text-muted-foreground hover:bg-muted"
            }`}
          >
            <span>Unread</span>
            {unreadCount > 0 && (
              <Badge variant="secondary" className="text-xs tabular-nums">
                {unreadCount}
              </Badge>
            )}
          </Button>
          <Button
            type="button"
            aria-pressed={activeTab === "all"}
            onClick={() => setActiveTab("all")}
            variant="ghost"
            className={`motion-tab h-auto rounded-md px-3 py-2 text-sm font-medium ${
              activeTab === "all"
                ? "bg-accent text-accent-foreground"
                : "text-muted-foreground hover:bg-muted"
            }`}
          >
            All notifications
          </Button>
        </div>

        {/* Notifications List */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle>
              {activeTab === "unread" ? "Unread notifications" : "Recent notifications"}
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {loading ? (
              <div className="divide-y" role="status" aria-busy="true">
                <span className="sr-only">Loading notifications</span>
                {Array.from({ length: 5 }, (_, i) => (
                  <div key={i} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between">
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      <Skeleton className="mt-0.5 size-9 shrink-0 rounded-md" />
                      <div className="flex min-w-0 flex-1 flex-col gap-2">
                        <div className="flex items-center gap-2">
                          <Skeleton className="h-4 w-24 rounded-full" />
                          <Skeleton className="h-4 w-44" />
                        </div>
                        <Skeleton className="h-3.5 w-3/4" />
                        <Skeleton className="h-3 w-28" />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : loadError ? (
              <div className="flex flex-col items-center gap-3 p-8 text-center">
                <p role="alert" className="text-sm text-destructive">{loadError}</p>
                <Button variant="outline" size="sm" onClick={fetchNotifications}>Try again</Button>
              </div>
            ) : notifications.length === 0 ? (
              <div className="p-12 text-center">
                <Bell className="h-8 w-8 text-muted-foreground mx-auto mb-2 opacity-40" aria-hidden="true" />
                <p className="font-medium text-sm">No notifications.</p>
              </div>
            ) : (
              <div className="divide-y">
                {notifications.map((n) => {
                  const isUnread = !n.readAt;
                  const { label, tone, Icon, critical } = notificationMeta(n);
                  const createdAt = new Date(n.createdAt);
                  const relativeTime = isValid(createdAt)
                    ? formatDistanceToNow(createdAt, { addSuffix: true })
                    : "—";
                  return (
                    <div
                      key={n.id}
                      className={`relative flex items-start gap-3 px-4 py-4 transition-colors sm:px-5 ${
                        critical && isUnread
                          ? "border-l-2 border-l-destructive bg-destructive/[0.06]"
                          : isUnread
                          ? "bg-primary/[0.04]"
                          : "hover:bg-muted/30"
                      }`}
                    >
                      <span className={`mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg ${tone}`}>
                        <Icon className="size-4" aria-hidden="true" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            {n.linkUrl ? (
                              <Link
                                href={n.linkUrl}
                                onClick={() => isUnread && handleMarkAsRead(n.id)}
                                className="inline-flex max-w-full items-center gap-1 text-sm leading-6 text-foreground hover:underline"
                              >
                                <span className={`break-words ${isUnread ? "font-semibold" : "font-medium"}`}>
                                  {n.title}
                                </span>
                                <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                              </Link>
                            ) : (
                              <span className={`break-words text-sm leading-6 ${isUnread ? "font-semibold" : "font-medium"}`}>
                                {n.title}
                              </span>
                            )}
                          </div>
                          {isUnread && (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-9 shrink-0 gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground"
                              isPending={markingReadIds.has(n.id)}
                              loadingText="Saving…"
                              aria-label={`Mark "${n.title}" as read`}
                              onClick={() => handleMarkAsRead(n.id)}
                            >
                              <Check className="size-3.5" aria-hidden="true" />
                              <span className="hidden sm:inline">Mark as read</span>
                            </Button>
                          )}
                        </div>
                        <p className="mt-0.5 break-words text-sm leading-6 text-muted-foreground">{n.message}</p>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                          <span>{label}</span>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1">
                            <Clock className="size-3.5" aria-hidden="true" />
                            <time dateTime={n.createdAt} title={isValid(createdAt) ? createdAt.toLocaleString() : undefined}>
                              {relativeTime}
                            </time>
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}
