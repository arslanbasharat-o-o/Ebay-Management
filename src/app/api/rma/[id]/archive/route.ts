import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getSessionTokenFromCookies, validateAndTouchSession } from "@/lib/auth/session-guard";
import { db } from "@/lib/db";
import {
  dispositionItems,
  inventoryBalances,
  inventoryMovementSerializedItems,
  inventoryMovements,
  rmaLineItems,
  rmaRecords,
} from "@/lib/db/schema";
import { executeInventoryMovement } from "@/lib/inventory/ledger";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { assertPermission, hasFullAccessRole } from "@/lib/rbac/permissions";
import { recordAuditLog } from "@/lib/audit/logger";

const archiveSchema = z.object({
  confirmationNumber: z.string().min(1),
  reason: z.string().trim().min(5).max(500),
}).strict();

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const sessionToken = req.headers.get("x-session-token") || await getSessionTokenFromCookies(await cookies());
    if (!sessionToken) return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    const session = await validateAndTouchSession(sessionToken);
    if (!session) return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
    assertPermission(session, PERMISSIONS.RMA_DELETE);
    if (!hasFullAccessRole(session)) {
      return NextResponse.json({ error: "Only an admin can remove test records from normal work lists." }, { status: 403 });
    }

    const { id } = await params;
    if (!z.string().uuid().safeParse(id).success) {
      return NextResponse.json({ error: "Couldn't find this return." }, { status: 404 });
    }
    const parsed = archiveSchema.safeParse(await req.json().catch(() => undefined));
    if (!parsed.success) return NextResponse.json({ error: "Confirm the return number and add a cleanup reason." }, { status: 400 });

    const result = await db.transaction(async (tx) => {
      const [rma] = await tx.select().from(rmaRecords).where(eq(rmaRecords.id, id)).for("update");
      if (!rma) return { error: "Couldn't find this return.", status: 404 } as const;
      if (rma.rmaNumber !== parsed.data.confirmationNumber && rma.orderId !== parsed.data.confirmationNumber) {
        return { error: "The confirmation number doesn't match this return.", status: 409 } as const;
      }
      if (rma.isArchived) return { archived: true, rmaNumber: rma.rmaNumber, reversedUnits: 0 } as const;
      if (rma.status !== "COMPLETED" && rma.status !== "CANCELLED") {
        return { error: "Only a completed or cancelled return can be archived." , status: 409 } as const;
      }

      const relistEntries = await tx
        .select({
          itemId: dispositionItems.id,
          lineItemId: rmaLineItems.id,
          sku: rmaLineItems.sku,
          quantity: dispositionItems.quantity,
          movementId: dispositionItems.inventoryMovementId,
        })
        .from(dispositionItems)
        .innerJoin(rmaLineItems, eq(dispositionItems.rmaLineItemId, rmaLineItems.id))
        .where(and(
          eq(rmaLineItems.rmaId, rma.id),
          eq(dispositionItems.dispositionChannel, "RELIST"),
          eq(dispositionItems.isExecuted, true)
        ));

      const movementsToReverse: Array<{
        itemId: string;
        sku: string;
        quantity: number;
        locationId: string;
        serializedUnitIds: string[];
      }> = [];
      for (const entry of relistEntries) {
        if (!entry.movementId) {
          return { error: "An executed listing reservation has no inventory ledger link. Nothing was changed.", status: 409 } as const;
        }
        const [movement] = await tx.select().from(inventoryMovements)
          .where(eq(inventoryMovements.id, entry.movementId)).limit(1);
        if (!movement || movement.movementType !== "RELIST_RESERVED" ||
            movement.destinationState !== "RESERVED_FOR_LISTING" || !movement.destinationLocationId) {
          return { error: "The listing stock has changed since this return was completed. Nothing was changed.", status: 409 } as const;
        }
        const linkedUnits = await tx.select({ serializedUnitId: inventoryMovementSerializedItems.serializedUnitId })
          .from(inventoryMovementSerializedItems)
          .where(eq(inventoryMovementSerializedItems.inventoryMovementId, movement.id));
        movementsToReverse.push({
          itemId: entry.itemId,
          sku: movement.sku,
          quantity: entry.quantity,
          locationId: movement.destinationLocationId,
          serializedUnitIds: linkedUnits.map((unit) => unit.serializedUnitId),
        });
      }

      const targetBalances = new Map<string, { sku: string; locationId: string; quantity: number }>();
      for (const movement of movementsToReverse) {
        const key = `${movement.sku}:${movement.locationId}`;
        const target = targetBalances.get(key) ?? { sku: movement.sku, locationId: movement.locationId, quantity: 0 };
        target.quantity += movement.quantity;
        targetBalances.set(key, target);
      }
      for (const target of targetBalances.values()) {
        const [balance] = await tx.select().from(inventoryBalances).where(and(
          eq(inventoryBalances.sku, target.sku),
          eq(inventoryBalances.locationId, target.locationId),
          eq(inventoryBalances.state, "RESERVED_FOR_LISTING")
        )).for("update");
        if (!balance || balance.quantityOnHand !== target.quantity) {
          return { error: `Stock for ${target.sku} has changed and cannot be safely removed as test data. Nothing was changed.`, status: 409 } as const;
        }
      }

      let reversedUnits = 0;
      for (const movement of movementsToReverse) {
        await executeInventoryMovement({
          sku: movement.sku,
          quantity: movement.quantity,
          sourceLocationId: movement.locationId,
          sourceState: "RESERVED_FOR_LISTING",
          destinationState: "REMOVED",
          movementType: "CYCLE_COUNT_ADJUSTMENT",
          sourceReferenceType: "CYCLE_COUNT_ADJUSTMENT",
          sourceReferenceId: `TEST-DATA-CLEANUP:${rma.id}`,
          actorId: session.userId,
          reason: `Test data cleanup for ${rma.rmaNumber}: ${parsed.data.reason}`,
          notes: "Removed from active stock by an admin cleanup adjustment; no physical disposal or shipment is asserted.",
          idempotencyKey: `TEST-CLEANUP-${rma.id}-${movement.itemId}`,
          serializedUnitIds: movement.serializedUnitIds.length ? movement.serializedUnitIds : undefined,
        }, tx);
        reversedUnits += movement.quantity;
      }

      await tx.update(rmaRecords).set({ isArchived: true, updatedAt: new Date() }).where(eq(rmaRecords.id, rma.id));
      await recordAuditLog({
        actorId: session.userId,
        actorEmail: session.email,
        actorRole: session.role,
        action: "RMA_TEST_DATA_ARCHIVED",
        entityType: "RMA_RECORD",
        entityId: rma.id,
        oldValues: { isArchived: false },
        newValues: { isArchived: true },
        metadata: { rmaNumber: rma.rmaNumber, reason: parsed.data.reason, reversedUnits },
      }, tx);
      return { archived: true, rmaNumber: rma.rmaNumber, reversedUnits } as const;
    });

    if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({ success: true, data: result });
  } catch (error) {
    console.error("RMA archive error:", error);
    return NextResponse.json({ error: error instanceof Error ? error.message : "Couldn't archive this return." }, { status: 500 });
  }
}
