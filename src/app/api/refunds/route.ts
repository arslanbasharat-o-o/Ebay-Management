/**
 * Supplier Refunds API Route
 * GET /api/refunds - List refunds with filters and summary stats
 * POST /api/refunds - Create a new supplier refund record
 */

import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { assertPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { db } from "@/lib/db";
import { supplierRefunds, rmaRecords } from "@/lib/db/schema";
import { eq, and, desc, sql, ilike, or } from "drizzle-orm";
import { z } from "zod";
import { buildRefundReadScopeFilter } from "@/lib/refunds/scoping";
import { assertRmaReadAccess } from "@/lib/rbac/scoping";

const listRefundsSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  status: z.enum(["ALL", "PENDING", "APPROVED_FULL", "APPROVED_PARTIAL", "REPLACEMENT", "REJECTED"]).optional(),
  vendorId: z.string().uuid().optional(),
  q: z.string().trim().max(200).optional(),
});

const createRefundSchema = z.object({
  orderId: z.string().trim().min(1, "Enter an eBay order number."),
  vendorName: z.string().trim().min(1, "Enter the supplier name."),
  vendorId: z.string().uuid().optional().nullable(),
  rmaId: z.string().uuid().optional().nullable(),
  vendorRmaNumber: z.string().trim().max(100).optional().nullable(),
  carrier: z.enum(["USPS", "UPS", "FEDEX", "DHL", "OTHER"]).optional().nullable(),
  trackingNumber: z.string().trim().max(100).optional().nullable(),
  expectedRefundCents: z.number().int().min(0).default(0),
  itemTitle: z.string().trim().max(255).optional().nullable(),
  sku: z.string().trim().max(120).optional().nullable(),
  quantity: z.number().int().positive().default(1),
  notes: z.string().trim().max(2000).optional().nullable(),
});

export async function GET(req: NextRequest) {
  try {
    const cookieStore = await cookies();
    const sessionToken =
      (typeof getSessionTokenFromCookies === "function"
        ? await getSessionTokenFromCookies(cookieStore)
        : undefined) ||
      cookieStore.get?.("txparts_session")?.value ||
      cookieStore.get?.("better-auth.session_token")?.value;

    if (!sessionToken) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    const session = await validateAndTouchSession(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    assertPermission(session, PERMISSIONS.RMA_VIEW);

    const { searchParams } = new URL(req.url);
    const parsedQuery = listRefundsSchema.safeParse({
      page: searchParams.get("page") ?? undefined,
      limit: searchParams.get("limit") ?? undefined,
      status: searchParams.get("status") || undefined,
      vendorId: searchParams.get("vendorId") || undefined,
      q: searchParams.get("q") || undefined,
    });

    if (!parsedQuery.success) {
      return NextResponse.json(
        { error: "Invalid query filters.", details: parsedQuery.error.flatten() },
        { status: 400 }
      );
    }

    const { page, limit, status, vendorId, q } = parsedQuery.data;
    const offset = (page - 1) * limit;

    const refundScope = buildRefundReadScopeFilter(session);
    const conditions = [refundScope];

    if (status && status !== "ALL") {
      conditions.push(eq(supplierRefunds.status, status));
    }

    if (vendorId) {
      conditions.push(eq(supplierRefunds.vendorId, vendorId));
    }

    if (q) {
      conditions.push(
        or(
          ilike(supplierRefunds.orderId, `%${q}%`),
          ilike(supplierRefunds.vendorName, `%${q}%`),
          ilike(supplierRefunds.trackingNumber, `%${q}%`),
          ilike(supplierRefunds.sku, `%${q}%`),
          ilike(supplierRefunds.itemTitle, `%${q}%`),
          ilike(supplierRefunds.vendorRmaNumber, `%${q}%`),
          ilike(supplierRefunds.refundReference, `%${q}%`)
        )
      );
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const [rows, countResult, statsResult] = await Promise.all([
      db
        .select()
        .from(supplierRefunds)
        .where(whereClause)
        .orderBy(desc(supplierRefunds.createdAt))
        .limit(limit)
        .offset(offset),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(supplierRefunds)
        .where(whereClause),
      db
        .select({
          pendingCount: sql<number>`count(case when ${supplierRefunds.status} = 'PENDING' then 1 end)::int`,
          approvedCount: sql<number>`count(case when ${supplierRefunds.status} in ('APPROVED_FULL', 'APPROVED_PARTIAL') then 1 end)::int`,
          rejectedCount: sql<number>`count(case when ${supplierRefunds.status} = 'REJECTED' then 1 end)::int`,
          totalRefundedCents: sql<number>`coalesce(sum(${supplierRefunds.actualRefundCents}), 0)::bigint`.mapWith(Number),
          totalDeductionCents: sql<number>`coalesce(sum(${supplierRefunds.deductionCents}), 0)::bigint`.mapWith(Number),
          totalExpectedCents: sql<number>`coalesce(sum(${supplierRefunds.expectedRefundCents}), 0)::bigint`.mapWith(Number),
        })
        .from(supplierRefunds).where(refundScope),
    ]);

    const total = Number(countResult[0]?.count || 0);
    const stats = statsResult[0] || {
      pendingCount: 0,
      approvedCount: 0,
      rejectedCount: 0,
      totalRefundedCents: 0,
      totalDeductionCents: 0,
      totalExpectedCents: 0,
    };

    return NextResponse.json({
      success: true,
      data: rows,
      stats,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error: any) {
    console.error("[GET /api/refunds] Error:", error);
    return NextResponse.json(
      { error: error.message || "Couldn't load supplier refunds." },
      { status: error.statusCode || 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const cookieStore = await cookies();
    const sessionToken =
      (typeof getSessionTokenFromCookies === "function"
        ? await getSessionTokenFromCookies(cookieStore)
        : undefined) ||
      cookieStore.get?.("txparts_session")?.value ||
      cookieStore.get?.("better-auth.session_token")?.value;

    if (!sessionToken) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    const session = await validateAndTouchSession(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    assertPermission(session, PERMISSIONS.RMA_CREATE);

    const body = await req.json().catch(() => undefined);
    const parseResult = createRefundSchema.safeParse(body);
    if (!parseResult.success) {
      return NextResponse.json(
        { error: "Check the form and try again.", details: parseResult.error.flatten() },
        { status: 400 }
      );
    }

    const data = parseResult.data;
    let ebayAccountId: string | null = null;
    if (data.rmaId) {
      const rma = await db.query.rmaRecords.findFirst({ where: eq(rmaRecords.id, data.rmaId), columns: { ebayAccountId: true } });
      if (!rma) return NextResponse.json({ error: "Couldn't find this return." }, { status: 404 });
      assertRmaReadAccess(session, rma.ebayAccountId);
      ebayAccountId = rma.ebayAccountId;
    }

    const [created] = await db
      .insert(supplierRefunds)
      .values({
        orderId: data.orderId,
        vendorName: data.vendorName,
        vendorId: data.vendorId ?? null,
        rmaId: data.rmaId ?? null,
        ebayAccountId,
        vendorRmaNumber: data.vendorRmaNumber ?? null,
        carrier: data.carrier ?? null,
        trackingNumber: data.trackingNumber ?? null,
        expectedRefundCents: data.expectedRefundCents,
        itemTitle: data.itemTitle ?? null,
        sku: data.sku ?? null,
        quantity: data.quantity,
        notes: data.notes ?? null,
        status: "PENDING",
        createdBy: session.userId,
      })
      .returning();

    return NextResponse.json({ success: true, data: created }, { status: 201 });
  } catch (error: any) {
    console.error("[POST /api/refunds] Error:", error);
    return NextResponse.json(
      { error: error.message || "Couldn't create supplier refund." },
      { status: error.statusCode || 500 }
    );
  }
}
