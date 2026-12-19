"use client";
import { useEffect, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";

import type { CriticalAlertItem } from "@/lib/notifications/critical";

interface WorkflowAlerts {
  counts: Record<string, number>;
  unreadCount: number | null;
  criticalAlerts: CriticalAlertItem[];
}
const empty: WorkflowAlerts = { counts: {}, unreadCount: null, criticalAlerts: [] };
let snapshot = empty;
const listeners = new Set<() => void>();
let activeRequest: Promise<void> | undefined;
let refreshAgain = false;
let stopPolling: (() => void) | undefined;
const events = ["focus", "workflow:updated", "sidebar:alerts-updated", "notifications:updated"];

export function refreshWorkflowAlerts(): void {
  if (!listeners.size || document.hidden) return;
  if (activeRequest) { refreshAgain = true; return; }
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 15_000);
  activeRequest = (async () => {
    try {
      const response = await fetch("/api/sidebar/alerts", { cache: "no-store", signal: controller.signal });
      if (response.status === 401) {
        snapshot = empty;
        listeners.forEach(listener => listener());
        return;
      }
      if (!response.ok) return;
      const data = await response.json();
      if (!data?.counts || typeof data.counts !== "object" || Array.isArray(data.counts)) return;
      const counts: Record<string, number> = {};
      for (const [key, value] of Object.entries(data.counts)) {
        if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) return;
        counts[key] = value;
      }
      if (typeof data.unreadCount !== "number" || !Number.isSafeInteger(data.unreadCount) || data.unreadCount < 0) return;
      const criticalAlerts: CriticalAlertItem[] = Array.isArray(data.criticalAlerts)
        ? data.criticalAlerts.filter(
            (item: unknown): item is CriticalAlertItem =>
              Boolean(item) &&
              typeof item === "object" &&
              typeof (item as CriticalAlertItem).id === "string" &&
              typeof (item as CriticalAlertItem).type === "string" &&
              typeof (item as CriticalAlertItem).title === "string" &&
              typeof (item as CriticalAlertItem).message === "string" &&
              typeof (item as CriticalAlertItem).createdAt === "string"
          )
        : [];
      snapshot = { counts, unreadCount: data.unreadCount, criticalAlerts };
      listeners.forEach(listener => listener());
    } catch {
      // Preserve the last successful snapshot during network failures.
    } finally {
      window.clearTimeout(timeout);
      activeRequest = undefined;
      if (refreshAgain) { refreshAgain = false; refreshWorkflowAlerts(); }
    }
  })();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!stopPolling) {
    events.forEach(event => window.addEventListener(event, refreshWorkflowAlerts));
    document.addEventListener("visibilitychange", refreshWorkflowAlerts);
    const interval = window.setInterval(refreshWorkflowAlerts, 15_000);
    stopPolling = () => {
      events.forEach(event => window.removeEventListener(event, refreshWorkflowAlerts));
      document.removeEventListener("visibilitychange", refreshWorkflowAlerts);
      window.clearInterval(interval);
    };
    refreshWorkflowAlerts();
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) { stopPolling?.(); stopPolling = undefined; }
  };
}
export function useWorkflowAlerts() {
  const pathname = usePathname();
  const value = useSyncExternalStore(subscribe, () => snapshot, () => empty);
  useEffect(() => { refreshWorkflowAlerts(); }, [pathname]);
  return value;
}

export function notifyWorkflowChanged() {
  window.dispatchEvent(new Event("workflow:updated"));
}

export async function workflowFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const response = await (init === undefined ? fetch(input) : fetch(input, init));
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
  if (response.ok && !["GET", "HEAD", "OPTIONS"].includes(method)) {
    const url = new URL(input instanceof Request ? input.url : input.toString(), window.location.origin);
    if (url.origin === window.location.origin && url.pathname.startsWith("/api/")) notifyWorkflowChanged();
  }
  return response;
}
