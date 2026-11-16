/**
 * Network fetch wrapper with enforced timeouts and cancellation.
 * Prevents hanging connections and socket starvation when contacting external APIs.
 */

export interface FetchWithTimeoutOptions extends RequestInit {
  timeoutMs?: number;
}

export class FetchTimeoutError extends Error {
  constructor(url: string, timeoutMs: number) {
    super(`Request to ${url} timed out after ${timeoutMs}ms`);
    this.name = "FetchTimeoutError";
  }
}

export async function fetchWithTimeout(
  input: string | URL | Request,
  options: FetchWithTimeoutOptions = {}
): Promise<Response> {
  const { timeoutMs = 8000, signal: callerSignal, ...init } = options;

  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new FetchTimeoutError(typeof input === "string" ? input : input.toString(), timeoutMs));
  }, timeoutMs);

  // Link caller signal if provided
  if (callerSignal) {
    if (callerSignal.aborted) {
      clearTimeout(timer);
      throw callerSignal.reason;
    }
    callerSignal.addEventListener("abort", () => {
      clearTimeout(timer);
      controller.abort(callerSignal.reason);
    });
  }

  try {
    const response = await fetch(input, {
      ...init,
      signal: controller.signal,
    });
    return response;
  } catch (error: any) {
    if (error?.name === "AbortError" && controller.signal.aborted) {
      if (controller.signal.reason instanceof FetchTimeoutError) {
        throw controller.signal.reason;
      }
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
