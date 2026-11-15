import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getNotificationSession } from "@/lib/notifications/http";
import { getNotificationPreferences, saveNotificationPreferences } from "@/lib/notifications/service";

const preferencesSchema = z.object({
  intake: z.boolean(),
  discrepancy: z.boolean(),
  approvals: z.boolean(),
  shipping: z.boolean(),
  security: z.boolean(),
  inAppEnabled: z.boolean(),
}).strict();

export async function GET(req: NextRequest) {
  const session = await getNotificationSession(req);
  if (!session) return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
  try {
    return NextResponse.json({ preferences: await getNotificationPreferences(session.userId) });
  } catch (error) {
    console.error("Notification preferences GET error:", error);
    return NextResponse.json({ error: "Couldn't load notification settings. Try again." }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  const session = await getNotificationSession(req);
  if (!session) return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
  const parsed = preferencesSchema.safeParse(await req.json().catch(() => undefined));
  if (!parsed.success) return NextResponse.json({ error: "Check the notification settings and try again." }, { status: 400 });
  try {
    const preferences = await saveNotificationPreferences(session.userId, parsed.data);
    return NextResponse.json({ success: true, preferences });
  } catch (error) {
    console.error("Notification preferences PATCH error:", error);
    return NextResponse.json({ error: "Couldn't save notification settings. Try again." }, { status: 500 });
  }
}
