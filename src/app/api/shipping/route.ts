/**
 * Outbound Shipping API Route
 * GET /api/shipping - List shipments with filters
 * POST /api/shipping - Create outbound shipment order & reserve inventory
 */

import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { assertPermission, ForbiddenError } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { createShipmentOrder, listShipments, ShippingError } from "@/lib/shipping/engine";
import { SHIPMENT_STATUSES } from "@/lib/shipping/states";
import { InsufficientStockError, LedgerError } from "@/lib/inventory/ledger";
import { db } from "@/lib/db";
import { attachments, outboundShipments } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { get17TrackApiKey, refreshOutboundShipmentTracking, TrackingError } from "@/lib/tracking/carrier-tracker";

const createShipmentSchema = z
  .object({
    ebayAccountId: z.string().uuid().optional().nullable(),
    externalOrderId: z.string().optional().nullable(),
    customerName: z.string().optional().nullable(),
    purpose: z.enum(["ORDER", "SUPPLIER_RETURN", "GIFT"]).default("ORDER"),
    shippingAddress: z
      .object({
        name: z.string().optional().nullable(),
        street1: z.string().optional().nullable(),
        street2: z.string().optional().nullable(),
        city: z.string().optional().nullable(),
        state: z.string().optional().nullable(),
        postalCode: z.string().optional().nullable(),
        country: z.string().optional().nullable(),
        phone: z.string().optional().nullable(),
      })
      .optional()
      .nullable(),
    carrier: z.enum(["USPS", "UPS", "FEDEX", "DHL", "OTHER"]).optional().nullable(),
    trackingNumber: z.string().trim().max(120).optional().nullable(),
    packageCount: z.number().int().positive().default(1),
    notes: z.string().optional().nullable(),
    idempotencyKey: z.string().optional().nullable(),
    labelAttachment: z
      .object({
        fileName: z.string().min(1).max(255),
        fileKey: z.string().min(1),
        mimeType: z.string().min(1),
        fileSizeBytes: z.number().int().positive(),
      })
      .optional()
      .nullable(),
    items: z
      .array(
        z.object({
          sku: z.string().min(1, "Enter a SKU."),
          quantity: z.number().int().positive("Enter a whole-number quantity greater than 0."),
          locationId: z.string().uuid().optional().nullable(),
          serializedUnitIds: z.array(z.string().uuid()).optional(),
          isSerialized: z.boolean().optional(),
        })
      )
      .optional(),
  })
  .superRefine((data, ctx) => {
    const trimmedTracking = data.trackingNumber?.trim() || "";
    const hasLabel = Boolean(data.labelAttachment);

    if (data.purpose === "GIFT") {
      if (!data.ebayAccountId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["ebayAccountId"],
          message: "Choose an eBay account for the gift shipment.",
        });
      }
      if (!data.externalOrderId?.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["externalOrderId"],
          message: "Enter the eBay order number for the gift shipment.",
        });
      }
      if (!data.carrier) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["carrier"],
          message: "Select a delivery company.",
        });
      }
      if (!trimmedTracking) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["trackingNumber"],
          message: "Enter a tracking number for the gift shipment.",
        });
      }
      return;
    }

    if (!Array.isArray(data.items) || data.items.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["items"],
        message: "Add at least one item to the shipment.",
      });
    }
    if (hasLabel && !trimmedTracking) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["trackingNumber"],
        message: "Enter a tracking number when attaching a shipping label.",
      });
    }
    if ((hasLabel || Boolean(trimmedTracking)) && !data.carrier) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["carrier"],
        message: "Select a delivery company.",
      });
    }
  });

const listShipmentsQuerySchema = z.object({
  status: z.enum([...SHIPMENT_STATUSES, "OPEN"]).optional(),
  ebayAccountId: z.string().uuid().optional(),
  search: z.string().trim().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
  packingOnly: z.literal("true").optional().transform((value) => value === "true"),
});

async function getSession(req: NextRequest) {
  const testUserId = req.headers.get("x-user-id");
  const testUserRole = req.headers.get("x-user-role");
  if (process.env.NODE_ENV === "test" && testUserId && testUserRole) {
    return {
      userId: testUserId,
      sessionId: "test-session",
      role: testUserRole as any,
      email: `${testUserId}@txparts.internal`,
      assignedAccountIds: [],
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
      // In test runner outside request scope
    }
  }

  if (!sessionToken) return null;
  return validateAndTouchSession(sessionToken);
}

export async function GET(req: NextRequest) {
  try {
    const session = await getSession(req);
    if (!session) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    assertPermission(session, PERMISSIONS.SHIPPING_VIEW);

    const { searchParams } = new URL(req.url);
    const parsedQuery = listShipmentsQuerySchema.safeParse({
      status: searchParams.get("status") || undefined,
      ebayAccountId: searchParams.get("ebayAccountId") || undefined,
      search: searchParams.get("search") || undefined,
      limit: searchParams.get("limit") ?? undefined,
      offset: searchParams.get("offset") ?? undefined,
      packingOnly: searchParams.get("packingOnly") ?? undefined,
    });

    if (!parsedQuery.success) {
      return NextResponse.json(
        { error: "Check the shipment filters and try again.", details: parsedQuery.error.flatten() },
        { status: 400 }
      );
    }

    if (parsedQuery.data.packingOnly) assertPermission(session, PERMISSIONS.SHIPPING_PACK);

    const result = await listShipments({
      ...parsedQuery.data,
      userContext: session,
    });

    return NextResponse.json({ success: true, data: result.shipments, total: result.total });
  } catch (error: any) {
    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    if (error instanceof ShippingError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error("[GET /api/shipping] Error:", error);
    return NextResponse.json({ error: "Couldn't load the shipments. Try again." }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await getSession(req);
    if (!session) {
      return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    }

    assertPermission(session, PERMISSIONS.SHIPPING_CREATE_ORDER);

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Couldn't read these details. Check the form and try again." }, { status: 400 });
    }

    const parsed = createShipmentSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Check the form and try again.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const data = parsed.data;

    const shipment = await createShipmentOrder({
      ebayAccountId: data.ebayAccountId,
      externalOrderId: data.externalOrderId,
      customerName: data.customerName,
      shippingAddress: data.shippingAddress,
      carrier: data.carrier,
      trackingNumber: data.trackingNumber,
      packageCount: data.packageCount,
      notes: data.notes,
      idempotencyKey: data.idempotencyKey,
      items: data.items || [],
      purpose: data.purpose,
      actorId: session.userId,
      userContext: session,
    });

    if (data.labelAttachment) {
      const [att] = await db
        .insert(attachments)
        .values({
          entityType: "SHIPMENT_ORDER",
          entityId: shipment.id,
          fileName: data.labelAttachment.fileName,
          fileKey: data.labelAttachment.fileKey,
          mimeType: data.labelAttachment.mimeType,
          fileSizeBytes: data.labelAttachment.fileSizeBytes,
          category: "CARRIER_LABEL",
          uploadedBy: session.userId,
        })
        .returning();

      if (att) {
        await db
          .update(outboundShipments)
          .set({ shippingLabelAttachmentId: att.id })
          .where(eq(outboundShipments.id, shipment.id));
        shipment.shippingLabelAttachmentId = att.id;
      }
    }

    let trackingWarning: string | undefined;
    if (shipment.trackingNumber && (await get17TrackApiKey())) {
      try {
        await refreshOutboundShipmentTracking(shipment.id, session.userId);
      } catch (err) {
        trackingWarning =
          err instanceof TrackingError
            ? err.message
            : "Shipment created, but 17TRACK could not verify the tracking number yet.";
      }
    }

    return NextResponse.json(
      { success: true, data: shipment, ...(trackingWarning ? { trackingWarning } : {}) },
      { status: 201 }
    );
  } catch (error: any) {
    console.error("[POST /api/shipping] Error:", error);

    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }

    if (error instanceof InsufficientStockError) {
      return NextResponse.json(
        { error: error.message, code: error.code, details: error.details },
        { status: 422 }
      );
    }

    if (error instanceof LedgerError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.statusCode }
      );
    }

    if (error instanceof ShippingError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.statusCode || 400 }
      );
    }

    return NextResponse.json(
      { error: error.message || "Couldn't create this shipment. Check the details and try again." },
      { status: 500 }
    );
  }
}
