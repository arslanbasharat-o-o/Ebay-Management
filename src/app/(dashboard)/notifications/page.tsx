"use client";

import * as React from "react";
import Link from "next/link";
import { AppShell } from "@/components/layout/AppShell";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ArrowRight, Bell, CheckCheck, Clock, RotateCcw, ClipboardCheck, AlertTriangle, Truck } from "lucide-react";
import { formatDistanceToNow, isValid } from "date-fns";
import { toast } from "sonner";
import { getResourceLoadError, type ResourceLoadState } from "@/lib/ui/resource-state";
import { Skeleton } from "@/components/ui/skeleton";

interface NotificationItem {
  id: string;
  type: string;
  title: string;
  message: string;
  linkUrl: string | null;
  readAt: string | null;
  createdAt: string;
}

function getTypeIcon(type: string) {
  switch (type) {
    case "RMA_RECEIVED":
      return <RotateCcw className="h-4 w-4 text-muted-foreground" aria-hidden="true" />;
    case "INSPECTION_COMPLETED":
      return <ClipboardCheck className="h-4 w-4 text-muted-foreground" aria-hidden="true" />;
    case "SCRAP_PENDING_APPROVAL":
      return <AlertTriangle className="h-4 w-4 text-muted-foreground" aria-hidden="true" />;
    case "DISPATCH_CONFIRMED":
      return <Truck className="h-4 w-4 text-muted-foreground" aria-hidden="true" />;
    default:
      return <Bell className="h-4 w-4 text-muted-foreground" aria-hidden="true" />;
  }
}

function formatNotificationType(type: string) {
  const labels: Record<string, string> = {
    RMA_RECEIVED: "Return checked in",
    INSPECTION_COMPLETED: "Item check complete",
    SCRAP_PENDING_APPROVAL: "Disposal waiting for approval",
    DISPATCH_CONFIRMED: "Shipment sent",
  };
  if (labels[type]) return labels[type];
  return "Update";
}

export default function NotificationsPage() {
  const [notifications, setNotifications] = React.useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = React.useState(0);
  const [activeTab, setActiveTab] = React.useState<"all" | "unread">("all");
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
      const res = await fetch(`/api/notifications?unread=${activeTab === "unread"}`);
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
  }, [fetchNotifications]);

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
      const res = await fetch("/api/notifications", {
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
      const res = await fetch("/api/notifications", {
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
                <p className="font-medium text-sm">You&apos;re all caught up. New alerts for approvals, low stock, and returns will appear here.</p>
              </div>
            ) : (
              <div className="divide-y">
                {notifications.map((n) => {
                  const isUnread = !n.readAt;
                  return (
                    <div
                      key={n.id}
                      className={`flex flex-col gap-3 p-4 transition-colors sm:flex-row sm:items-start sm:justify-between ${
                        isUnread ? "bg-primary/5" : "hover:bg-muted/40"
                      }`}
                    >
                      <div className="flex min-w-0 items-start gap-3">
                        <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-md border bg-muted/40">
                          {getTypeIcon(n.type)}
                        </div>
                        <div className="flex min-w-0 flex-1 flex-col gap-1">
                          <div className="flex min-w-0 flex-wrap items-center gap-2">
                            <Badge variant="outline" className="shrink-0 text-xs font-normal">
                              {formatNotificationType(n.type)}
                            </Badge>
                            <span className="min-w-0 break-words text-sm font-medium">{n.title}</span>
                            {isUnread && (
                              <span role="img" aria-label="Unread" className="h-2 w-2 shrink-0 rounded-full bg-primary" />
                            )}
                          </div>
                          <p className="break-words text-sm text-muted-foreground">{n.message}</p>
                          <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
                            <Clock className="h-4 w-4" aria-hidden="true" />
                            <span>
                              {isValid(new Date(n.createdAt))
                                ? formatDistanceToNow(new Date(n.createdAt), { addSuffix: true })
                                : "—"}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-end gap-2 self-stretch sm:shrink-0 sm:self-start">
                        {isUnread && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-9 text-sm"
                            isPending={markingReadIds.has(n.id)}
                            loadingText="Marking as read…"
                            onClick={() => handleMarkAsRead(n.id)}
                          >
                            Mark as read
                          </Button>
                        )}
                        {n.linkUrl && (
                          <Button asChild variant="outline" size="sm" className="h-9 gap-2 text-sm">
                            <Link href={n.linkUrl} onClick={() => isUnread && handleMarkAsRead(n.id)}>
                              <span>Open notification</span>
                              <ArrowRight aria-hidden="true" className="h-4 w-4" />
                            </Link>
                          </Button>
                        )}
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
