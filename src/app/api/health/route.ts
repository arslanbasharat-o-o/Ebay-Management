import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { redis } from "@/lib/redis";
import { sql } from "drizzle-orm";

export async function GET() {
  const healthStatus: {
    status: "ok" | "degraded" | "error";
    timestamp: string;
    uptime: number;
    services: {
      database: "healthy" | "unhealthy";
      redis: "healthy" | "unhealthy";
    };
  } = {
    status: "ok",
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    services: {
      database: "healthy",
      redis: "healthy",
    },
  };

  // Check Database connectivity
  try {
    await db.execute(sql`SELECT 1`);
  } catch (err) {
    healthStatus.services.database = "unhealthy";
    healthStatus.status = "error";
  }

  // Check Redis connectivity
  try {
    const pong = await redis.ping();
    if (pong !== "PONG") {
      healthStatus.services.redis = "unhealthy";
      healthStatus.status = "error";
    }
  } catch (err) {
    healthStatus.services.redis = "unhealthy";
    healthStatus.status = "error";
  }

  const statusCode = healthStatus.status === "ok" ? 200 : 503;
  return NextResponse.json(healthStatus, { status: statusCode });
}
