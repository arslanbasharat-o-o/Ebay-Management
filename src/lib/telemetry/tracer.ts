/**
 * OpenTelemetry-compatible request tracer and Server-Timing telemetry generator.
 * Tracks slow database queries and backend route execution.
 */

export interface TraceSpan {
  name: string;
  durationMs: number;
}

export class RequestTracer {
  private startTime: number;
  private spans: TraceSpan[] = [];
  private routeName: string;

  constructor(routeName: string) {
    this.routeName = routeName;
    this.startTime = performance.now();
  }

  async trace<T>(name: string, fn: () => Promise<T>): Promise<T> {
    const spanStart = performance.now();
    try {
      return await fn();
    } finally {
      const durationMs = Math.round((performance.now() - spanStart) * 100) / 100;
      this.spans.push({ name, durationMs });
      if (durationMs > 300) {
        console.warn(`[SLOW TRACE] ${this.routeName} -> ${name} took ${durationMs}ms`);
      }
    }
  }

  getServerTimingHeader(): string {
    const totalMs = Math.round((performance.now() - this.startTime) * 100) / 100;
    const parts = [
      `total;desc="Total Request";dur=${totalMs}`,
      ...this.spans.map((s) => `${s.name.replace(/[^a-zA-Z0-9_-]/g, "_")};dur=${s.durationMs}`),
    ];
    return parts.join(", ");
  }
}
