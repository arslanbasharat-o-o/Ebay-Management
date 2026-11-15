import { NextRequest, NextResponse } from "next/server";
import {
  getUserNotifications,
  markNotificationRead,
  markAllNotificationsRead,
  createNotification,
} from "@/lib/notifications/service";
import { NOTIFICATION_CATEGORIES } from "@/lib/notifications/service";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { assertPermission } from "@/lib/rbac/permissions";
import { getNotificationSession } from "@/lib/notifications/http";
import { z } from "zod";

const createNotificationSchema = z.object({
  userId: z.string().optional().nullable(),
  role: z.string().optional().nullable(),
  category: z.enum([...NOTIFICATION_CATEGORIES, "GENERAL"]).optional(),
  type: z.string().min(1, "Choose a notification type."),
  title: z.string().min(1, "Enter a notification title."),
  message: z.string().min(1, "Enter a notification message."),
  linkUrl: z.string().optional().nullable(),
});
const updateNotificationSchema = z.union([
  z.object({ markAll: z.literal(true) }).strict(),
  z.object({ id: z.string().uuid() }).strict(),
]);

export async function GET(req: NextRequest) {
  try {
    const session = await getNotificationSession(req);
    if (!session) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const unreadOnly = searchParams.get("unread") === "true";
    const rawLimit = searchParams.get("limit");
    const rawOffset = searchParams.get("offset");
    const requestedLimit = rawLimit === null ? 50 : Number(rawLimit);
    const offset = rawOffset === null ? 0 : Number(rawOffset);
    if (
      !Number.isInteger(requestedLimit) || requestedLimit < 1 ||
      !Number.isInteger(offset) || offset < 0 || offset > 1_000_000
    ) {
      return NextResponse.json({ error: "Enter a limit greater than 0 and an offset of 0 or more." }, { status: 400 });
    }
    const limit = Math.min(100, requestedLimit);

    const result = await getUserNotifications(session, { unreadOnly, limit, offset });
    return NextResponse.json(result);
  } catch (error: any) {
    console.error("Notifications GET error:", error);
    return NextResponse.json(
      { error: error.message || "Couldn't load your notifications. Try again." },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const session = await getNotificationSession(req);
    if (!session) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    const body = await req.json().catch(() => null);
    const parsed = updateNotificationSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Choose a notification or select all notifications.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }
    if ("markAll" in parsed.data) {
      const count = await markAllNotificationsRead(session);
      return NextResponse.json({ success: true, count });
    }

    const success = await markNotificationRead(parsed.data.id, session);
    return NextResponse.json({ success });
  } catch (error: any) {
    console.error("Notifications PATCH error:", error);
    return NextResponse.json(
      { error: error.message || "Couldn't update this notification. Try again." },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await getNotificationSession(req);
    if (!session) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    assertPermission(session, PERMISSIONS.NOTIFICATION_MANAGE);

    const body = await req.json().catch(() => undefined);
    const parsed = createNotificationSchema.parse(body);

    const created = await createNotification(parsed);
    return NextResponse.json(created, { status: 201 });
  } catch (error: any) {
    console.error("Notifications POST error:", error);
    if (error.name === "ZodError") {
      return NextResponse.json({ error: "Check the notification details and try again." }, { status: 400 });
    }
    return NextResponse.json(
      { error: error.message || "Couldn't create the notification. Try again." },
      { status: 500 }
    );
  }
}
