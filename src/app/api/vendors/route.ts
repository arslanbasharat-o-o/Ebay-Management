import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { assertPermission, ForbiddenError, type UserSessionContext } from "@/lib/rbac/permissions";
import { PERMISSIONS, type Role } from "@/lib/rbac/roles";
import { db } from "@/lib/db";
import { externalVendors, dispositionItems } from "@/lib/db/schema";
import { eq, sql, count, desc } from "drizzle-orm";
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
      // Test runner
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

const createVendorSchema = z.object({
  vendorName: z.string().min(2, "Enter a vendor name."),
  vendorCode: z.string().min(2, "Enter a vendor code."),
  contactPerson: z.string().min(2, "Enter a contact name."),
  contactEmail: z.string().email("Enter a valid email address."),
  contactPhone: z.string().min(5, "Enter a contact phone number."),
  address: z.string().min(3, "Enter the vendor's address."),
  rmaPolicyNotes: z.string().optional().nullable(),
});

export async function GET(req: NextRequest) {
  try {
    const session = await getSession(req);
    if (!session) {
      return NextResponse.json({ error: "Your session has expired. Sign in again." }, { status: 401 });
    }

    assertPermission(session, PERMISSIONS.VENDOR_VIEW);

    const vendorsList = await db
      .select({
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
      })
      .from(externalVendors)
      .orderBy(desc(externalVendors.createdAt));

    // Compute linked return stats for each vendor
    const results = await Promise.all(
      vendorsList.map(async (v) => {
        const [stats] = await db
          .select({
            totalReturns: count(),
            totalUnitsReturned: sql<number>`coalesce(sum(${dispositionItems.quantity}), 0)::int`,
          })
          .from(dispositionItems)
          .where(eq(dispositionItems.vendorId, v.id));

        return {
          ...v,
          totalReturns: Number(stats?.totalReturns ?? 0),
          totalUnitsReturned: Number(stats?.totalUnitsReturned ?? 0),
        };
      })
    );

    return NextResponse.json({ vendors: results });
  } catch (error: any) {
    console.error("Vendors GET error:", error);
    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    return NextResponse.json(
      { error: error.message || "We couldn't load the vendors. Please try again." },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await getSession(req);
    if (!session) {
      return NextResponse.json({ error: "Your session has expired. Sign in again." }, { status: 401 });
    }

    assertPermission(session, PERMISSIONS.VENDOR_MANAGE);

    const body = await req.json();
    const parsed = createVendorSchema.parse(body);

    const [created] = await db
      .insert(externalVendors)
      .values({
        vendorName: parsed.vendorName,
        vendorCode: parsed.vendorCode.toUpperCase(),
        contactPerson: parsed.contactPerson,
        contactEmail: parsed.contactEmail,
        contactPhone: parsed.contactPhone,
        address: parsed.address,
        rmaPolicyNotes: parsed.rmaPolicyNotes || null,
      })
      .returning();

    return NextResponse.json({ vendor: created }, { status: 201 });
  } catch (error: any) {
    console.error("Vendors POST error:", error);
    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    if (error.name === "ZodError") {
      return NextResponse.json({ error: error.errors }, { status: 400 });
    }
    return NextResponse.json(
      { error: error.message || "We couldn't add this vendor. Check the details and try again." },
      { status: 500 }
    );
  }
}
