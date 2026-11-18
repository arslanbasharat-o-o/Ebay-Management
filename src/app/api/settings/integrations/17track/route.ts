import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import {
  getSessionTokenFromCookies,
  validateAndTouchSession,
} from "@/lib/auth/session-guard";
import { recordAuditLog } from "@/lib/audit/logger";
import { hasPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { is17TrackConfigured, save17TrackApiKey } from "@/lib/tracking/17track-settings";

export const runtime = "nodejs";

const apiKeySchema = z.object({
  apiKey: z.string().trim().min(16).max(512).regex(/^[\x21-\x7E]+$/),
}).strict();

async function getAuthorizedSession(req: NextRequest) {
  let sessionToken =
    req.headers.get("x-session-token") ||
    (await getSessionTokenFromCookies(req.cookies));

  if (!sessionToken) {
    const cookieStore = await cookies();
    sessionToken = await getSessionTokenFromCookies(cookieStore);
  }
  if (!sessionToken) return null;

  const session = await validateAndTouchSession(sessionToken);
  return session && hasPermission(session, PERMISSIONS.USER_MANAGE) ? session : null;
}

function privateJson(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store, private" },
  });
}

export async function GET(req: NextRequest) {
  try {
    const session = await getAuthorizedSession(req);
    if (!session) {
      return privateJson({ error: "You don't have permission to manage integrations." }, 403);
    }

    return privateJson({ configured: await is17TrackConfigured() });
  } catch (error) {
    console.error("17TRACK settings GET error:", error);
    return privateJson({ error: "Couldn't load tracking settings. Try again." }, 500);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const session = await getAuthorizedSession(req);
    if (!session) {
      return privateJson({ error: "You don't have permission to manage integrations." }, 403);
    }

    const parsed = apiKeySchema.safeParse(await req.json().catch(() => undefined));
    if (!parsed.success) {
      return privateJson({ error: "Enter a valid 17TRACK API key." }, 400);
    }

    await save17TrackApiKey(parsed.data.apiKey, session.userId);
    await recordAuditLog({
      actorId: session.userId,
      actorEmail: session.email,
      actorRole: session.role,
      action: "TRACKING_PROVIDER_KEY_UPDATED",
      entityType: "INTEGRATION_SETTING",
      entityId: "17TRACK",
      newValues: { configured: true },
    });

    return privateJson({ success: true, configured: true });
  } catch (error) {
    console.error("17TRACK settings PATCH error:", error);
    return privateJson({ error: "Couldn't save tracking settings. Try again." }, 500);
  }
}
