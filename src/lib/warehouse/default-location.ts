import { and, asc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { warehouseLocations } from "@/lib/db/schema";

/**
 * Work areas are internal stock placements. Operators no longer pick one, so
 * each required purpose gets a standard area created on first use.
 */
export const DEFAULT_LOCATIONS = {
  RECEIVING: { name: "Receiving", zone: "RECEIVING" },
  INSPECTION: { name: "Item checks", zone: "INSPECTION" },
  AVAILABLE_STOCK: { name: "Stock", zone: "AVAILABLE_STOCK" },
  REPAIR: { name: "Repair", zone: "REPAIR" },
  VENDOR_RETURNS: { name: "Supplier returns", zone: "VENDOR_RETURNS" },
  SCRAP: { name: "Disposal", zone: "SCRAP" },
  HOLD: { name: "Set aside", zone: "HOLD" },
} as const;

export type DefaultLocationType = keyof typeof DEFAULT_LOCATIONS;

export async function getDefaultLocationId(type: DefaultLocationType): Promise<string> {
  const findFirst = async () =>
    (
      await db
        .select({ id: warehouseLocations.id })
        .from(warehouseLocations)
        .where(and(eq(warehouseLocations.locationType, type), eq(warehouseLocations.isActive, true)))
        .orderBy(asc(warehouseLocations.code))
        .limit(1)
    )[0]?.id;

  const existing = await findFirst();
  if (existing) return existing;

  const code = `DEFAULT-${type}`;
  await db
    .insert(warehouseLocations)
    .values({
      code,
      name: DEFAULT_LOCATIONS[type].name,
      zone: DEFAULT_LOCATIONS[type].zone,
      locationType: type,
      barcode: `LOC-${code}`,
    })
    .onConflictDoNothing({ target: warehouseLocations.code });

  const created = await findFirst();
  if (!created) throw new Error("Couldn't prepare a work area.");
  return created;
}
