import { describe, expect, it } from "vitest";
import { databaseId } from "@/lib/validation";

describe("databaseId", () => {
  it("accepts Postgres UUIDs that are not RFC version 4", () => {
    // Seeded warehouse location ids look like this and are valid uuid values.
    expect(databaseId.safeParse("b0000001-0000-0000-0000-000000000006").success).toBe(true);
  });

  it("accepts generated version 4 ids", () => {
    expect(databaseId.safeParse("123e4567-e89b-42d3-a456-426614174000").success).toBe(true);
  });

  it("rejects values that are not UUIDs", () => {
    expect(databaseId.safeParse("not-a-uuid").success).toBe(false);
    expect(databaseId.safeParse("").success).toBe(false);
  });
});
