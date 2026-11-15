import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { and, eq, ne } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { externalVendors } from "@/lib/db/schema";
import { assertPermission, ForbiddenError, type UserSessionContext } from "@/lib/rbac/permissions";
import { PERMISSIONS, type Role } from "@/lib/rbac/roles";
import { recordAuditLog } from "@/lib/audit/logger";

const idSchema = z.string().uuid();
const updateVendorSchema = z.object({
  vendorName: z.string().trim().min(2, "Enter a supplier name."),
  vendorCode: z.string().trim().min(2, "Enter a supplier code."),
  contactPerson: z.string().trim().min(2, "Enter a contact name."),
  contactEmail: z.string().trim().email("Enter a valid email address."),
  contactPhone: z.string().trim().min(5, "Enter a contact phone number."),
  address: z.string().trim().min(3, "Enter the supplier's address."),
  rmaPolicyNotes: z.string().trim().optional().nullable(),
  isActive: z.boolean(),
});

async function getSession(req: NextRequest): Promise<UserSessionContext | null> {
  const testUserId = req.headers.get("x-user-id");
  const testUserRole = req.headers.get("x-user-role");
  if (process.env.NODE_ENV === "test" && testUserId && testUserRole) {
    return {
      userId: testUserId,
      role: testUserRole as Role,
      email: `${testUserId}@txparts.internal`,
      assignedAccountIds: (req.headers.get("x-assigned-accounts") || "").split(",").filter(Boolean),
      assignedLocationIds: [],
    };
  }

  let sessionToken = req.headers.get("x-session-token") || await getSessionTokenFromCookies(req.cookies);
  if (!sessionToken) {
    try {
      sessionToken = await getSessionTokenFromCookies(await cookies());
    } catch {
      return null;
    }
  }
  if (!sessionToken) return null;
  const session = await validateAndTouchSession(sessionToken);
  return session ? {
    userId: session.userId,
    role: session.role,
    email: session.email,
    assignedAccountIds: session.assignedAccountIds,
    assignedLocationIds: session.assignedLocationIds,
    permissions: session.permissions,
  } : null;
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await getSession(req);
    if (!session) return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    assertPermission(session, PERMISSIONS.VENDOR_MANAGE);

    const { id } = await params;
    if (!idSchema.safeParse(id).success) {
      return NextResponse.json({ error: "This supplier link doesn't look right." }, { status: 400 });
    }
    const parsed = updateVendorSchema.safeParse(await req.json().catch(() => undefined));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || "Check the supplier details and try again." }, { status: 400 });
    }

    const [current] = await db.select().from(externalVendors).where(eq(externalVendors.id, id)).limit(1);
    if (!current) return NextResponse.json({ error: "Couldn't find this supplier." }, { status: 404 });

    const vendorCode = parsed.data.vendorCode.toUpperCase();
    const [duplicate] = await db.select({ id: externalVendors.id }).from(externalVendors)
      .where(and(ne(externalVendors.id, id), eq(externalVendors.vendorCode, vendorCode)))
      .limit(1);
    if (duplicate) return NextResponse.json({ error: "Another supplier already uses that code." }, { status: 409 });

    const updates = {
      vendorName: parsed.data.vendorName,
      vendorCode,
      contactPerson: parsed.data.contactPerson,
      contactEmail: parsed.data.contactEmail,
      contactPhone: parsed.data.contactPhone,
      address: parsed.data.address,
      rmaPolicyNotes: parsed.data.rmaPolicyNotes?.trim() || null,
      isActive: parsed.data.isActive,
      updatedAt: new Date(),
    };
    const [updated] = await db.update(externalVendors).set(updates).where(eq(externalVendors.id, id)).returning();
    if (!updated) return NextResponse.json({ error: "Couldn't save this supplier." }, { status: 500 });

    await recordAuditLog({
      actorId: session.userId,
      actorEmail: session.email,
      actorRole: session.role,
      action: "VENDOR_UPDATED",
      entityType: "EXTERNAL_VENDOR",
      entityId: id,
      oldValues: {
        vendorName: current.vendorName,
        vendorCode: current.vendorCode,
        contactPerson: current.contactPerson,
        contactEmail: current.contactEmail,
        contactPhone: current.contactPhone,
        address: current.address,
        rmaPolicyNotes: current.rmaPolicyNotes,
        isActive: current.isActive,
      },
      newValues: {
        vendorName: updated.vendorName,
        vendorCode: updated.vendorCode,
        contactPerson: updated.contactPerson,
        contactEmail: updated.contactEmail,
        contactPhone: updated.contactPhone,
        address: updated.address,
        rmaPolicyNotes: updated.rmaPolicyNotes,
        isActive: updated.isActive,
      },
    });

    return NextResponse.json({ vendor: updated });
  } catch (error: any) {
    if (error instanceof ForbiddenError) return NextResponse.json({ error: error.message }, { status: 403 });
    console.error("Vendors PATCH error:", error);
    return NextResponse.json({ error: error.message || "Couldn't update this supplier. Try again." }, { status: 500 });
  }
}
