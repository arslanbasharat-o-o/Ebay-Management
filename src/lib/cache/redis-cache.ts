import { redis } from "@/lib/redis";

/**
 * Cache frequently accessed data in Redis with automatic serialization and graceful fallback.
 * If Redis is temporarily unreachable, the fetcher is called directly so the app never fails.
 */
export async function getOrSetCache<T>(
  key: string,
  ttlSeconds: number,
  fetcher: () => Promise<T>
): Promise<T> {
  try {
    const cached = await redis.get(key);
    if (cached !== null) {
      return JSON.parse(cached) as T;
    }
  } catch (err) {
    console.warn(`[RedisCache] Cache read failed for key "${key}":`, err instanceof Error ? err.message : err);
  }

  // Compute fresh value
  const freshData = await fetcher();

  if (freshData !== undefined && freshData !== null) {
    try {
      await redis.set(key, JSON.stringify(freshData), "EX", ttlSeconds);
    } catch (err) {
      console.warn(`[RedisCache] Cache write failed for key "${key}":`, err instanceof Error ? err.message : err);
    }
  }

  return freshData;
}

/**
 * Invalidate a specific cache key.
 */
export async function invalidateCache(key: string): Promise<void> {
  try {
    await redis.del(key);
  } catch (err) {
    console.warn(`[RedisCache] Invalidation failed for key "${key}":`, err instanceof Error ? err.message : err);
  }
}

/**
 * Invalidate all keys matching a prefix or pattern (e.g. "inventory:*").
 */
export async function invalidateCachePattern(pattern: string): Promise<void> {
  try {
    const keys = await redis.keys(pattern);
    if (keys.length > 0) {
      await redis.del(...keys);
    }
  } catch (err) {
    console.warn(`[RedisCache] Pattern invalidation failed for "${pattern}":`, err instanceof Error ? err.message : err);
  }
}
