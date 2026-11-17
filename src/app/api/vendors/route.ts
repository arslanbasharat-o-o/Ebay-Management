import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { and, asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db, isUniqueViolation } from "@/lib/db";
import { dispositionApprovals, dispositionItems, externalVendors } from "@/lib/db/schema";
import { recordAuditLog } from "@/lib/audit/logger";
import { getSessionTokenFromCookies, validateAndTouchSession } from "@/lib/auth/session-guard";
import { assertPermission, ForbiddenError, type UserSessionContext } from "@/lib/rbac/permissions";
import { PERMISSIONS, type Role } from "@/lib/rbac/roles";

const createSupplierSchema = z.object({
  vendorName: z.string().trim().min(2, "Enter a supplier name.").max(120),
  vendorCode: z.string().trim().min(2, "Enter a supplier code.").max(40).transform((value) => value.toUpperCase()),
  contactPerson: z.string().trim().min(2, "Enter a contact name.").max(120),
  contactEmail: z.string().trim().email("Enter a valid email address.").max(254),
  contactPhone: z.string().trim().min(5, "Enter a contact phone number.").max(40),
  address: z.string().trim().min(3, "Enter the supplier's address.").max(500),
  rmaPolicyNotes: z.string().trim().max(2000).optional().nullable(),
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

export async function GET(req: NextRequest) {
  try {
    const session = await getSession(req);
    if (!session) return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    assertPermission(session, PERMISSIONS.VENDOR_VIEW);

    const [vendors, stats] = await Promise.all([
      db.select({
        id: externalVendors.id,
        vendorName: externalVendors.vendorName,
        vendorCode: externalVendors.vendorCode,
        contactPerson: externalVendors.contactPerson,
        contactEmail: externalVendors.contactEmail,
        contactPhone: externalVendors.contactPhone,
        address: externalVendors.address,
        rmaPolicyNotes: externalVendors.rmaPolicyNotes,
        isActive: externalVendors.isActive,
        createdAt: externalVendors.createdAt,
        updatedAt: externalVendors.updatedAt,
      }).from(externalVendors).orderBy(asc(externalVendors.vendorName)),
      db.select({
        vendorId: dispositionItems.vendorId,
        totalReturns: sql<number>`count(distinct ${dispositionItems.dispositionApprovalId})::int`,
        totalUnitsReturned: sql<number>`coalesce(sum(${dispositionItems.quantity}), 0)::int`,
      })
        .from(dispositionItems)
        .innerJoin(dispositionApprovals, eq(dispositionApprovals.id, dispositionItems.dispositionApprovalId))
        .where(and(eq(dispositionApprovals.status, "APPROVED"), sql`${dispositionItems.vendorId} is not null`))
        .groupBy(dispositionItems.vendorId),
    ]);
    const statsByVendor = new Map(stats.map((row) => [row.vendorId, row]));

    return NextResponse.json({
      vendors: vendors.map((vendor) => ({
        ...vendor,
        totalReturns: Number(statsByVendor.get(vendor.id)?.totalReturns ?? 0),
        totalUnitsReturned: Number(statsByVendor.get(vendor.id)?.totalUnitsReturned ?? 0),
      })),
    });
  } catch (error) {
    if (error instanceof ForbiddenError) return NextResponse.json({ error: error.message }, { status: 403 });
    console.error("Suppliers GET error:", error);
    return NextResponse.json({ error: "Couldn't load suppliers. Try again." }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await getSession(req);
    if (!session) return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    assertPermission(session, PERMISSIONS.VENDOR_MANAGE);

    const parsed = createSupplierSchema.safeParse(await req.json().catch(() => undefined));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || "Check the supplier details and try again." }, { status: 400 });
    }

    const supplier = await db.transaction(async (tx) => {
      const [created] = await tx.insert(externalVendors).values({
        ...parsed.data,
        rmaPolicyNotes: parsed.data.rmaPolicyNotes?.trim() || null,
      }).returning();
      if (!created) throw new Error("SUPPLIER_CREATE_FAILED");
      await recordAuditLog({
        actorId: session.userId,
        actorEmail: session.email,
        actorRole: session.role,
        action: "SUPPLIER_CREATED",
        entityType: "EXTERNAL_VENDOR",
        entityId: created.id,
        newValues: {
          vendorName: created.vendorName,
          vendorCode: created.vendorCode,
          isActive: created.isActive,
        },
        requestIp: req.headers.get("x-real-ip") || req.headers.get("x-forwarded-for")?.split(",")[0]?.trim(),
        userAgent: req.headers.get("user-agent") || undefined,
      }, tx);
      return created;
    });

    return NextResponse.json({ vendor: supplier }, { status: 201 });
  } catch (error) {
    if (error instanceof ForbiddenError) return NextResponse.json({ error: error.message }, { status: 403 });
    if (isUniqueViolation(error)) return NextResponse.json({ error: "A supplier with this code already exists." }, { status: 409 });
    console.error("Suppliers POST error:", error);
    return NextResponse.json({ error: "Couldn't add this supplier. Check the details and try again." }, { status: 500 });
  }
}
