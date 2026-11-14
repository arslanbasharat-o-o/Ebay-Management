import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  join(process.cwd(), "drizzle/0006_simplified_user_roles.sql"),
  "utf8"
);

describe("simplified user-role migration", () => {
  it.each([
    ["SUPER_ADMIN", "ADMIN"],
    ["OPERATIONS_MANAGER", "MANAGER"],
    ["INVENTORY_CONTROLLER", "MANAGER"],
    ["RECEIVING_OPERATOR", "WAREHOUSE_STAFF"],
    ["INSPECTOR", "WAREHOUSE_STAFF"],
    ["SHIPPING_OPERATOR", "WAREHOUSE_STAFF"],
    ["EBAY_ACCOUNT_OPERATOR", "EBAY_STAFF"],
    ["VIEWER_AUDITOR", "VIEW_ONLY"],
  ])("maps %s to %s", (oldRole, newRole) => {
    expect(migration).toContain(`WHEN '${oldRole}' THEN '${newRole}'`);
  });

  it("preserves users and historical records while restricting new merged access", () => {
    expect(migration).toContain("UPDATE \"users\"");
    expect(migration).toContain("INSERT INTO \"user_permission_overrides\"");
    expect(migration).toContain("ON CONFLICT (\"user_id\", \"permission\") DO NOTHING");
    expect(migration).not.toMatch(/\bDELETE\s+FROM\s+\"users\"/i);
    expect(migration).not.toMatch(/\bDROP\s+TABLE/i);
    expect(migration).toContain("('INVENTORY_CONTROLLER', 'RMA_CANCEL_AFTER_RECEIPT')");
    expect(migration).toContain("('INVENTORY_CONTROLLER', 'RMA_CANCEL')");
    expect(migration).toContain("('RECEIVING_OPERATOR', 'INVENTORY_MOVE')");
    expect(migration).toContain("('RECEIVING_OPERATOR', 'INVENTORY_VIEW_STOCK')");
    expect(migration).toContain("('INSPECTOR', 'RECEIVING_VIEW')");
    expect(migration).toContain("SELECT migrated_users.\"id\", preserved_permissions.permission, 'GRANT'");
    expect(migration).toContain("('RECEIVING_OPERATOR', 'SHIPPING_DISPATCH')");
    expect(migration).toContain("('SHIPPING_OPERATOR', 'INSPECTION_EXECUTE')");
    expect(migration).toContain("('UNKNOWN', 'RMA_VIEW')");
  });

  it("does not duplicate permission overrides in a single insert batch", () => {
    const extraPermissions = migration.split("extra_permissions(old_role, permission) AS (VALUES")[1]
      ?.split("),\npreserved_permissions(old_role, permission) AS")[0] ?? "";
    const tuples = [...extraPermissions.matchAll(/\('([A-Z_]+)', '([A-Z_]+)'\)/g)]
      .map(([, role, permission]) => `${role}:${permission}`);

    expect(tuples.length).toBeGreaterThan(0);
    expect(new Set(tuples).size).toBe(tuples.length);
  });
});
