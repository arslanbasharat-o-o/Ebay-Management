import { NextRequest, NextResponse } from "next/server";
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { integrationSettings, rmaRecords } from "@/lib/db/schema";
import { recordAuditLog } from "@/lib/audit/logger";
import { validate17TrackApiKey, TrackingError, type SeventeenTrackQuota } from "@/lib/tracking/seventeen-track";
import { get17TrackApiKey } from "@/lib/tracking/carrier-tracker";
import { pollReturnTracking } from "@/lib/tracking/poller";
import { encryptIntegrationSecret } from "@/lib/settings/integration-secret";
import { getSessionTokenFromCookies, validateAndTouchSession } from "@/lib/auth/session-guard";
import { hasPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";

async function tryGet17TrackQuota(): Promise<SeventeenTrackQuota | null> {
  try {
    const apiKey = await get17TrackApiKey();
    if (!apiKey) return null;
    return await validate17TrackApiKey(apiKey);
  } catch {
    return null;
  }
}

export async function GET(req: NextRequest) {
  try {
    const sessionToken =
      req.headers.get("x-session-token") ||
      (await getSessionTokenFromCookies(req.cookies));

    if (!sessionToken) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const session = await validateAndTouchSession(sessionToken);
    if (!session) return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    if (!hasPermission(session, PERMISSIONS.USER_MANAGE)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const envConfigured = Boolean(process.env.TRACKING_17TRACK_API_KEY?.trim());
    const dbRecord = await db.query.integrationSettings.findFirst({
      where: eq(integrationSettings.settingKey, "17track.api_key"),
    });
    const configured = envConfigured || Boolean(dbRecord);
    const quota = configured ? await tryGet17TrackQuota() : null;

    return NextResponse.json({
      configured,
      source: dbRecord ? "database" : envConfigured ? "environment" : "none",
      updatedAt: dbRecord?.updatedAt ?? null,
      quota,
    });
  } catch (error) {
    if (error instanceof TrackingError) return NextResponse.json({ error: error.message }, { status: error.statusCode });
    console.error("[17TRACK settings]", error instanceof Error ? error.name : "Unknown error");
    return NextResponse.json({ error: "Couldn't load 17TRACK settings." }, { status: 500 });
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
    if (!session) return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    if (!hasPermission(session, PERMISSIONS.USER_MANAGE)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await req.json().catch(() => null);
    const apiKey = typeof body?.apiKey === "string" ? body.apiKey.trim() : "";

    if (!apiKey || apiKey.length > 512 || /[\s\x00-\x1f\x7f]/.test(apiKey)) {
      return NextResponse.json({ error: "Enter a valid 17TRACK API key (up to 512 characters, without spaces)." }, { status: 400 });
    }

    const quota = await validate17TrackApiKey(apiKey);
    const encrypted = encryptIntegrationSecret(apiKey);

    await db.transaction(async (tx) => {
    await tx
      .insert(integrationSettings)
      .values({
        settingKey: "17track.api_key",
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

    if (typeof (tx as { update?: unknown }).update === "function") {
      await tx
        .update(rmaRecords)
        .set({ trackingUpdatedAt: null, trackingRegistrationError: null })
        .where(
          and(
            isNotNull(rmaRecords.trackingNumber),
            sql`${rmaRecords.isArchived} = false`,
            sql`coalesce(${rmaRecords.trackingStatus}, '') <> 'DELIVERED'`
          )
        );
    }

    await recordAuditLog({ actorId: session.userId, actorEmail: session.email, actorRole: session.role,
      action: "INTEGRATION_CREDENTIAL_UPDATED", entityType: "INTEGRATION_SETTING", entityId: "17track.api_key" }, tx);
    });
    void pollReturnTracking().catch((error) => {
      console.warn("[17TRACK poll] Initial refresh failed:", error instanceof Error ? error.message : "Tracking services unavailable.");
    });
    return NextResponse.json({
      success: true,
      message: "17TRACK API key verified and saved securely.",
      quota,
    });
  } catch (error) {
    if (error instanceof TrackingError) return NextResponse.json({ error: error.message }, { status: error.statusCode });
    console.error("[17TRACK settings]", error instanceof Error ? error.name : "Unknown error");
    return NextResponse.json({ error: "Couldn't save the 17TRACK API key." }, { status: 500 });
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
    if (!session) return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    if (!hasPermission(session, PERMISSIONS.USER_MANAGE)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    await db.transaction(async (tx) => {
      await tx.delete(integrationSettings).where(eq(integrationSettings.settingKey, "17track.api_key"));
      await recordAuditLog({ actorId: session.userId, actorEmail: session.email, actorRole: session.role,
        action: "INTEGRATION_CREDENTIAL_REMOVED", entityType: "INTEGRATION_SETTING", entityId: "17track.api_key" }, tx);
    });

    return NextResponse.json({ success: true, message: "17TRACK API Key removed." });
  } catch (error) {
    if (error instanceof TrackingError) return NextResponse.json({ error: error.message }, { status: error.statusCode });
    console.error("[17TRACK settings]", error instanceof Error ? error.name : "Unknown error");
    return NextResponse.json({ error: "Couldn't remove the 17TRACK API key." }, { status: 500 });
  }
}
