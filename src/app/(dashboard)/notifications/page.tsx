"use client";

import * as React from "react";
import Link from "next/link";
import { AppShell } from "@/components/layout/AppShell";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Bell, CheckCheck, Clock, ExternalLink, RotateCcw, ClipboardCheck, AlertTriangle, Truck } from "lucide-react";
import { formatDistanceToNow } from "date-fns";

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
      return <RotateCcw className="h-4 w-4 text-blue-500" />;
    case "INSPECTION_COMPLETED":
      return <ClipboardCheck className="h-4 w-4 text-emerald-500" />;
    case "SCRAP_PENDING_APPROVAL":
      return <AlertTriangle className="h-4 w-4 text-amber-500" />;
    case "DISPATCH_CONFIRMED":
      return <Truck className="h-4 w-4 text-purple-500" />;
    default:
      return <Bell className="h-4 w-4 text-muted-foreground" />;
  }
}

export default function NotificationsPage() {
  const [notifications, setNotifications] = React.useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = React.useState(0);
  const [activeTab, setActiveTab] = React.useState<"all" | "unread">("all");
  const [loading, setLoading] = React.useState(true);

  const fetchNotifications = React.useCallback(async () => {
    try {
      setLoading(true);
      const res = await fetch(`/api/notifications?unread=${activeTab === "unread"}`);
      if (res.ok) {
        const data = await res.json();
        setNotifications(data.notifications || []);
        setUnreadCount(data.unreadCount || 0);
      }
    } catch (err) {
      console.error("Failed to load notifications:", err);
    } finally {
      setLoading(false);
    }
  }, [activeTab]);

  React.useEffect(() => {
    fetchNotifications();
  }, [fetchNotifications]);

  const handleMarkAsRead = async (id: string) => {
    try {
      const res = await fetch("/api/notifications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      if (res.ok) {
        setNotifications((prev) =>
          prev.map((n) => (n.id === id ? { ...n, readAt: new Date().toISOString() } : n))
        );
        setUnreadCount((c) => Math.max(0, c - 1));
      }
    } catch (err) {
      console.error("Mark read error:", err);
    }
  };

  const handleMarkAllRead = async () => {
    try {
      const res = await fetch("/api/notifications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ markAll: true }),
      });
      if (res.ok) {
        setNotifications((prev) =>
          prev.map((n) => ({ ...n, readAt: new Date().toISOString() }))
        );
        setUnreadCount(0);
      }
    } catch (err) {
      console.error("Mark all read error:", err);
    }
  };

  return (
    <AppShell>
      <div className="flex flex-col gap-6 max-w-4xl mx-auto">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Notifications</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Updates on receiving, inspection, approvals, and shipping.
            </p>
          </div>
          {unreadCount > 0 && (
            <Button
              variant="outline"
              size="sm"
              onClick={handleMarkAllRead}
              className="text-xs flex items-center gap-1.5"
            >
              <CheckCheck className="h-3.5 w-3.5" />
              <span>Mark All as Read</span>
            </Button>
          )}
        </div>

        {/* Tab Filters */}
        <div className="flex items-center gap-2 border-b pb-2">
          <button
            onClick={() => setActiveTab("all")}
            className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
              activeTab === "all"
                ? "bg-primary text-primary-foreground shadow-sm"
                : "text-muted-foreground hover:bg-muted"
            }`}
          >
            All Notifications
          </button>
          <button
            onClick={() => setActiveTab("unread")}
            className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors flex items-center gap-1.5 ${
              activeTab === "unread"
                ? "bg-primary text-primary-foreground shadow-sm"
                : "text-muted-foreground hover:bg-muted"
            }`}
          >
            <span>Unread</span>
            {unreadCount > 0 && (
              <Badge variant="secondary" className="text-[10px] py-0 px-1.5">
                {unreadCount}
              </Badge>
            )}
          </button>
        </div>

        {/* Notifications List */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base font-semibold">
              {activeTab === "unread" ? "Unread Notifications" : "All Recent Notifications"}
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {loading ? (
              <div className="p-8 text-center text-sm text-muted-foreground">
                Loading notifications...
              </div>
            ) : notifications.length === 0 ? (
              <div className="p-12 text-center">
                <Bell className="h-8 w-8 text-muted-foreground mx-auto mb-2 opacity-40" />
                <p className="font-medium text-sm">No notifications</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Updates will appear here as returns move through the warehouse.
                </p>
              </div>
            ) : (
              <div className="divide-y">
                {notifications.map((n) => {
                  const isUnread = !n.readAt;
                  return (
                    <div
                      key={n.id}
                      className={`p-4 flex items-start justify-between gap-4 transition-colors ${
                        isUnread ? "bg-primary/5 dark:bg-primary/10" : "hover:bg-muted/40"
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        <div className="mt-0.5 p-2 rounded-full bg-background border shadow-xs shrink-0">
                          {getTypeIcon(n.type)}
                        </div>
                        <div className="flex flex-col gap-1">
                          <div className="flex items-center gap-2">
                            <Badge variant="outline" className="text-[10px] font-mono">
                              {n.type.replace(/_/g, " ")}
                            </Badge>
                            <span className="font-semibold text-sm">{n.title}</span>
                            {isUnread && (
                              <span className="h-2 w-2 rounded-full bg-primary shrink-0" />
                            )}
                          </div>
                          <p className="text-sm text-muted-foreground">{n.message}</p>
                          <div className="flex items-center gap-2 text-[11px] text-muted-foreground mt-1">
                            <Clock className="h-3 w-3" />
                            <span>
                              {formatDistanceToNow(new Date(n.createdAt), { addSuffix: true })}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {isUnread && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-xs h-8"
                            onClick={() => handleMarkAsRead(n.id)}
                          >
                            Mark Read
                          </Button>
                        )}
                        {n.linkUrl && (
                          <Link href={n.linkUrl} onClick={() => isUnread && handleMarkAsRead(n.id)}>
                            <Button variant="outline" size="sm" className="h-8 gap-1 text-xs">
                              <span>View</span>
                              <ExternalLink className="h-3 w-3" />
                            </Button>
                          </Link>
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
