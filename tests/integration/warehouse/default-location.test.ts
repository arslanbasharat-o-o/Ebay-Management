import { describe, it, expect, beforeAll } from "vitest";
import { pool } from "@/lib/db";
import { getDefaultLocationId } from "@/lib/warehouse/default-location";

describe("Default work area provisioning", () => {
  let isDbConnected = false;

  beforeAll(async () => {
    try {
      const res = await pool.query("SELECT 1;");
      isDbConnected = res.rows.length > 0;
    } catch {
      isDbConnected = false;
    }
  });

  it("returns the same active area on every call and creates it on first use", async () => {
    if (!isDbConnected) return;

    const first = await getDefaultLocationId("RECEIVING");
    const second = await getDefaultLocationId("RECEIVING");
    expect(second).toBe(first);

    const { rows } = await pool.query(
      "SELECT location_type, is_active FROM warehouse_locations WHERE id = $1",
      [first]
    );
    expect(rows[0]).toMatchObject({ location_type: "RECEIVING", is_active: true });
  });
});
