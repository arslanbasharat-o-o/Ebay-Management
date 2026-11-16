"use client";

/**
 * Real User Monitoring (RUM) performance tracker.
 * Measures Core Web Vitals (LCP, FID, CLS, TTFB, INP) in real production browsers.
 */

export interface WebVitalMetric {
  name: "CLS" | "FCP" | "FID" | "INP" | "LCP" | "TTFB";
  value: number;
  rating: "good" | "needs-improvement" | "poor";
  delta: number;
  id: string;
}

export function reportWebVitals(metric: WebVitalMetric): void {
  // Log metrics or beacon to an analytics endpoint
  if (process.env.NODE_ENV !== "production") {
    // Development console metric logging
    const style =
      metric.rating === "good"
        ? "color: #10b981; font-weight: bold;"
        : metric.rating === "needs-improvement"
        ? "color: #f59e0b; font-weight: bold;"
        : "color: #ef4444; font-weight: bold;";

    console.debug(`%c[Web Vitals] ${metric.name}: ${Math.round(metric.value)}ms (${metric.rating})`, style);
  }

  // Support navigator.sendBeacon when reporting to backend telemetry
  if (typeof window !== "undefined" && typeof window.navigator?.sendBeacon === "function") {
    // Sample 10% of users to avoid telemetry bandwidth congestion
    if (Math.random() < 0.1) {
      const payload = JSON.stringify({
        metric: metric.name,
        value: metric.value,
        rating: metric.rating,
        url: window.location.pathname,
        timestamp: Date.now(),
      });
      try {
        navigator.sendBeacon("/api/telemetry/vitals", payload);
      } catch {
        // Beacon failures are non-blocking
      }
    }
  }
}
