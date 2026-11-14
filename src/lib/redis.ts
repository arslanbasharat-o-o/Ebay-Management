import Redis from "ioredis";
import { getRequiredEnv } from "@/lib/config/env";

declare global {
  // eslint-disable-next-line no-var
  var __redisClient: Redis | undefined;
}

export const redis =
  globalThis.__redisClient ||
  new Redis(getRequiredEnv("REDIS_URL"), {
    maxRetriesPerRequest: 3,
    enableReadyCheck: false,
    retryStrategy(times) {
      if (times > 5) {
        return null; // Stop retrying after 5 attempts
      }
      return Math.min(times * 200, 2000);
    },
    lazyConnect: true,
  });

if (process.env.NODE_ENV !== "production") {
  globalThis.__redisClient = redis;
}

redis.on("error", (err) => {
  // Suppress uncaught exception in development/test if Redis is offline
  if (process.env.NODE_ENV !== "test") {
    console.warn("[Redis] Connection warning:", err.message);
  }
});
