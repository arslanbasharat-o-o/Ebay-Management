/**
 * Next.js server instrumentation hook.
 * Invoked once when the Next.js server boots up.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startTrackingPoller } = await import("@/lib/tracking/poller");
    startTrackingPoller();
  }
}
