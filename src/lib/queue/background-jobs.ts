import { redis } from "@/lib/redis";

export interface BackgroundJob<T = Record<string, unknown>> {
  id: string;
  type: string;
  payload: T;
  queuedAt: number;
  attempts: number;
}

const QUEUE_KEY = "queue:background_tasks";

/**
 * Enqueue a slow background job into Redis so HTTP endpoints return immediately.
 */
export async function enqueueJob<T extends Record<string, unknown> = Record<string, unknown>>(
  type: string,
  payload: T
): Promise<string> {
  const job: BackgroundJob<T> = {
    id: `job_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
    type,
    payload,
    queuedAt: Date.now(),
    attempts: 0,
  };

  try {
    await redis.rpush(QUEUE_KEY, JSON.stringify(job));
    return job.id;
  } catch (err) {
    console.warn(`[Queue] Redis enqueue failed for job ${type}, executing in microtask fallback:`, err);
    // Microtask fallback if Redis is offline
    queueMicrotask(async () => {
      await executeJobDirectly(job);
    });
    return job.id;
  }
}

/**
 * Registry of background job handlers.
 */
type JobHandler<T = any> = (payload: T) => Promise<void>;
const jobHandlers = new Map<string, JobHandler>();

export function registerJobHandler<T = any>(type: string, handler: JobHandler<T>): void {
  jobHandlers.set(type, handler);
}

/**
 * Direct execution fallback when Redis is bypassed or during local testing.
 */
async function executeJobDirectly(job: BackgroundJob<any>): Promise<void> {
  const handler = jobHandlers.get(job.type);
  if (!handler) {
    console.warn(`[Queue] No registered handler for job type: ${job.type}`);
    return;
  }

  try {
    await handler(job.payload);
  } catch (err) {
    console.error(`[Queue] Background job ${job.id} (${job.type}) failed:`, err);
  }
}

/**
 * Process a single job off the Redis queue.
 */
export async function processNextJob(): Promise<boolean> {
  try {
    const raw = await redis.lpop(QUEUE_KEY);
    if (!raw) return false;

    const job = JSON.parse(raw) as BackgroundJob;
    await executeJobDirectly(job);
    return true;
  } catch (err) {
    console.warn("[Queue] Error popping job from queue:", err);
    return false;
  }
}
