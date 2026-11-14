import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import {
  getUserNotifications,
  markNotificationRead,
  markAllNotificationsRead,
  createNotification,
} from "@/lib/notifications/service";
import { UserSessionContext } from "@/lib/rbac/permissions";
import { ROLES, type Role } from "@/lib/rbac/roles";
import { z } from "zod";

async function getSession(req: NextRequest): Promise<UserSessionContext | null> {
  const testUserId = req.headers.get("x-user-id");
  const testUserRole = req.headers.get("x-user-role");
  if (process.env.NODE_ENV === "test" && testUserId && testUserRole) {
    const rawAccounts = req.headers.get("x-assigned-accounts");
    const assignedAccounts = rawAccounts
      ? rawAccounts.split(",").map((s) => s.trim()).filter(Boolean)
      : [];

    return {
      userId: testUserId,
      role: testUserRole as Role,
      email: `${testUserId}@txparts.internal`,
      assignedAccountIds: assignedAccounts,
      assignedLocationIds: [],
    };
  }

  let sessionToken =
    req.headers.get("x-session-token") ||
    await getSessionTokenFromCookies(req.cookies);

  if (!sessionToken) {
    try {
      const cookieStore = await cookies();
      sessionToken =
        await getSessionTokenFromCookies(cookieStore);
    } catch {
      // Test environment
    }
  }

  if (!sessionToken) return null;
  const validated = await validateAndTouchSession(sessionToken);
  if (!validated) return null;

  return {
    userId: validated.userId,
    role: validated.role,
    email: validated.email,
    assignedAccountIds: validated.assignedAccountIds,
    assignedLocationIds: validated.assignedLocationIds,
  };
}

const createNotificationSchema = z.object({
  userId: z.string().optional().nullable(),
  role: z.string().optional().nullable(),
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
    const session = await getSession(req);
    if (!session) {
      return NextResponse.json({ error: "Please sign in again to continue." }, { status: 401 });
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
      { error: error.message || "We couldn't load your notifications. Please try again." },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const session = await getSession(req);
    if (!session) {
      return NextResponse.json({ error: "Please sign in again to continue." }, { status: 401 });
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
      { error: error.message || "We couldn't update this notification. Please try again." },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await getSession(req);
    if (!session) {
      return NextResponse.json({ error: "Please sign in again to continue." }, { status: 401 });
    }

    if (session.role !== ROLES.SUPER_ADMIN) {
      return NextResponse.json({ error: "Only an administrator can do this." }, { status: 403 });
    }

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
      { error: error.message || "We couldn't create the notification. Please try again." },
      { status: 500 }
    );
  }
}
