import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { and, eq, ne } from "drizzle-orm";
import { z } from "zod";
import { db, isUniqueViolation } from "@/lib/db";
import { externalVendors } from "@/lib/db/schema";
import { recordAuditLog } from "@/lib/audit/logger";
import { getSessionTokenFromCookies, validateAndTouchSession } from "@/lib/auth/session-guard";
import { assertPermission, ForbiddenError, type UserSessionContext } from "@/lib/rbac/permissions";
import { PERMISSIONS, type Role } from "@/lib/rbac/roles";

const updateSupplierSchema = z.object({
  vendorName: z.string().trim().min(2, "Enter a supplier name.").max(120),
  vendorCode: z.string().trim().min(2, "Enter a supplier code.").max(40).transform((value) => value.toUpperCase()),
  contactPerson: z.string().trim().min(2, "Enter a contact name.").max(120),
  contactEmail: z.string().trim().email("Enter a valid email address.").max(254),
  contactPhone: z.string().trim().min(5, "Enter a contact phone number.").max(40),
  address: z.string().trim().min(3, "Enter the supplier's address.").max(500),
  rmaPolicyNotes: z.string().trim().max(2000).optional().nullable(),
  isActive: z.boolean(),
});

async function getSession(req: NextRequest): Promise<UserSessionContext | null> {
  if (process.env.NODE_ENV === "test") {
    const testUserId = req.headers.get("x-user-id");
    const testUserRole = req.headers.get("x-user-role");
    if (testUserId && testUserRole) {
      return {
        userId: testUserId,
        role: testUserRole as Role,
        email: `${testUserId}@txparts.internal`,
        assignedAccountIds: (req.headers.get("x-assigned-accounts") || "").split(",").filter(Boolean),
        assignedLocationIds: [],
      };
    }
  }

  let token = req.headers.get("x-session-token") || await getSessionTokenFromCookies(req.cookies);
  if (!token) token = await getSessionTokenFromCookies(await cookies());
  return token ? await validateAndTouchSession(token) : null;
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await getSession(req);
    if (!session) return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    assertPermission(session, PERMISSIONS.VENDOR_MANAGE);

    const { id } = await params;
    if (!z.uuid().safeParse(id).success) {
      return NextResponse.json({ error: "This supplier link doesn't look right." }, { status: 400 });
    }
    const parsed = updateSupplierSchema.safeParse(await req.json().catch(() => undefined));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || "Check the supplier details and try again." }, { status: 400 });
    }

    const current = await db.query.externalVendors.findFirst({ where: eq(externalVendors.id, id) });
    if (!current) return NextResponse.json({ error: "Couldn't find this supplier." }, { status: 404 });

    const supplier = await db.transaction(async (tx) => {
      const [duplicate] = await tx.select({ id: externalVendors.id }).from(externalVendors)
        .where(and(ne(externalVendors.id, id), eq(externalVendors.vendorCode, parsed.data.vendorCode)))
        .limit(1);
      if (duplicate) throw new Error("SUPPLIER_CODE_IN_USE");

      const [updated] = await tx.update(externalVendors).set({
        ...parsed.data,
        rmaPolicyNotes: parsed.data.rmaPolicyNotes?.trim() || null,
        updatedAt: new Date(),
      }).where(eq(externalVendors.id, id)).returning();
      if (!updated) throw new Error("SUPPLIER_NOT_FOUND");

      await recordAuditLog({
        actorId: session.userId,
        actorEmail: session.email,
        actorRole: session.role,
        action: "SUPPLIER_UPDATED",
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
        requestIp: req.headers.get("x-real-ip") || req.headers.get("x-forwarded-for")?.split(",")[0]?.trim(),
        userAgent: req.headers.get("user-agent") || undefined,
      }, tx);
      return updated;
    });

    return NextResponse.json({ vendor: supplier });
  } catch (error) {
    if (error instanceof ForbiddenError) return NextResponse.json({ error: error.message }, { status: 403 });
    if (error instanceof Error && error.message === "SUPPLIER_CODE_IN_USE") {
      return NextResponse.json({ error: "Another supplier already uses that code." }, { status: 409 });
    }
    if (error instanceof Error && error.message === "SUPPLIER_NOT_FOUND") {
      return NextResponse.json({ error: "Couldn't find this supplier." }, { status: 404 });
    }
    if (isUniqueViolation(error)) return NextResponse.json({ error: "Another supplier already uses that code." }, { status: 409 });
    console.error("Suppliers PATCH error:", error);
    return NextResponse.json({ error: "Couldn't update this supplier. Try again." }, { status: 500 });
  }
}
