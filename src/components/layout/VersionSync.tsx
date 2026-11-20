"use client";

import * as React from "react";
import packageJson from "../../../package.json";

const CURRENT_VERSION = packageJson.version || process.env.NEXT_PUBLIC_APP_VERSION || "1.7.6";
const STORAGE_KEY = "ebay_app_version";

export function VersionSync() {
  React.useEffect(() => {
    if (typeof window === "undefined") return;

    // Never trigger automatic version reloads on authentication pages
    const isAuthRoute =
      window.location.pathname.startsWith("/login") ||
      window.location.pathname.startsWith("/2fa");
    if (isAuthRoute) return;

    // 1. Unregister any service workers to prevent stale asset interception
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.getRegistrations().then((registrations) => {
        for (const reg of registrations) {
          reg.unregister();
        }
      }).catch(() => {});
    }

    // 2. Clear browser CacheStorage API
    if ("caches" in window) {
      caches.keys().then((names) => {
        for (const name of names) {
          caches.delete(name);
        }
      }).catch(() => {});
    }

    // 3. Version mismatch detection
    try {
      const storedVersion = localStorage.getItem(STORAGE_KEY);
      if (storedVersion && storedVersion !== CURRENT_VERSION) {
        localStorage.setItem(STORAGE_KEY, CURRENT_VERSION);
        // Only reload if not on auth page and not interacting with an input
        const isEditing =
          document.activeElement?.tagName === "INPUT" ||
          document.activeElement?.tagName === "TEXTAREA";
        if (!isEditing) {
          window.location.reload();
          return;
        }
      }
      localStorage.setItem(STORAGE_KEY, CURRENT_VERSION);
    } catch {
      // Storage access may fail in private mode
    }

    // 4. Global listener for ChunkLoadError (triggered when new deployment supersedes old chunks)
    const handleChunkError = (event: ErrorEvent | PromiseRejectionEvent) => {
      const message =
        "message" in event && typeof event.message === "string"
          ? event.message
          : "reason" in event && event.reason && typeof event.reason.message === "string"
            ? event.reason.message
            : String(event);

      if (
        message.includes("Loading chunk") ||
        message.includes("ChunkLoadError") ||
        message.includes("Failed to fetch dynamically imported module")
      ) {
        try {
          if ("caches" in window) {
            caches.keys().then((names) => {
              for (const name of names) {
                caches.delete(name);
              }
            });
          }
        } catch {}
        window.location.reload();
      }
    };

    window.addEventListener("error", handleChunkError);
    window.addEventListener("unhandledrejection", handleChunkError);

    // 5. Periodic check every 120 seconds (never on focus to avoid click interference)
    const checkServerVersion = async () => {
      try {
        const isCurrentlyAuth =
          window.location.pathname.startsWith("/login") ||
          window.location.pathname.startsWith("/2fa");
        if (isCurrentlyAuth) return;

        const isEditing =
          document.activeElement?.tagName === "INPUT" ||
          document.activeElement?.tagName === "TEXTAREA";
        if (isEditing) return;

        const res = await fetch(`/api/version?_t=${Date.now()}`, {
          cache: "no-store",
          headers: {
            "Cache-Control": "no-cache",
            Pragma: "no-cache",
          },
        });
        if (!res.ok) return;
        const data = await res.json();
        if (data.version && data.version !== CURRENT_VERSION) {
          try {
            localStorage.setItem(STORAGE_KEY, data.version);
            if ("caches" in window) {
              await Promise.all(
                (await caches.keys()).map((name) => caches.delete(name))
              );
            }
          } catch {}
          window.location.reload();
        }
      } catch {
        // Network offline or transient error
      }
    };

    const intervalId = window.setInterval(checkServerVersion, 120000);

    return () => {
      window.removeEventListener("error", handleChunkError);
      window.removeEventListener("unhandledrejection", handleChunkError);
      window.clearInterval(intervalId);
    };
  }, []);

  return null;
}
