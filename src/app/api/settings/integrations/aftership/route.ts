import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { integrationSettings } from "@/lib/db/schema";
import { encryptIntegrationSecret } from "@/lib/settings/integration-secret";
import { getSessionTokenFromCookies, validateAndTouchSession } from "@/lib/auth/session-guard";
import { hasPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";

export async function GET(req: NextRequest) {
  try {
    const sessionToken =
      req.headers.get("x-session-token") ||
      (await getSessionTokenFromCookies(req.cookies));

    if (!sessionToken) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const session = await validateAndTouchSession(sessionToken);
    if (!session || !hasPermission(session.role, PERMISSIONS.USER_MANAGE)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const envConfigured = Boolean(process.env.AFTERSHIP_API_KEY?.trim());
    const dbRecord = await db.query.integrationSettings.findFirst({
      where: eq(integrationSettings.settingKey, "aftership.api_key"),
    });

    return NextResponse.json({
      configured: envConfigured || Boolean(dbRecord),
      source: envConfigured ? "environment" : dbRecord ? "database" : "none",
      updatedAt: dbRecord?.updatedAt ?? null,
    });
  } catch (error: any) {
    return NextResponse.json({ error: error.message || "Internal error" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const sessionToken =
      req.headers.get("x-session-token") ||
      (await getSessionTokenFromCookies(req.cookies));

    if (!sessionToken) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const session = await validateAndTouchSession(sessionToken);
    if (!session || !hasPermission(session.role, PERMISSIONS.USER_MANAGE)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await req.json().catch(() => null);
    const apiKey = typeof body?.apiKey === "string" ? body.apiKey.trim() : "";

    if (!apiKey) {
      return NextResponse.json({ error: "AfterShip API Key is required." }, { status: 400 });
    }

    const encrypted = encryptIntegrationSecret(apiKey);

    await db
      .insert(integrationSettings)
      .values({
        settingKey: "aftership.api_key",
        encryptedValue: encrypted,
        updatedBy: session.userId,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: integrationSettings.settingKey,
        set: {
          encryptedValue: encrypted,
          updatedBy: session.userId,
          updatedAt: new Date(),
        },
      });

    return NextResponse.json({ success: true, message: "AfterShip API Key saved securely." });
  } catch (error: any) {
    return NextResponse.json({ error: error.message || "Failed to save API key" }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const sessionToken =
      req.headers.get("x-session-token") ||
      (await getSessionTokenFromCookies(req.cookies));

    if (!sessionToken) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const session = await validateAndTouchSession(sessionToken);
    if (!session || !hasPermission(session.role, PERMISSIONS.USER_MANAGE)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    await db.delete(integrationSettings).where(eq(integrationSettings.settingKey, "aftership.api_key"));

    return NextResponse.json({ success: true, message: "AfterShip API Key removed." });
  } catch (error: any) {
    return NextResponse.json({ error: error.message || "Failed to remove API key" }, { status: 500 });
  }
}
