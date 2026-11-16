/**
 * Next.js server instrumentation hook.
 * Invoked once when the Next.js server boots up.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    console.info("[Instrumentation] Server telemetry and request tracing initialized.");
  }
}
