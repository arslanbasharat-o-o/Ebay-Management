import { describe, it, expect } from "vitest";
import {
  hasPermission,
  hasAllPermissions,
  hasAnyPermission,
  hasRole,
  assertPermission,
  resolvePermissions,
  ForbiddenError,
  type UserSessionContext,
} from "@/lib/rbac/permissions";
import {
  ALL_ROLES,
  ASSIGNABLE_ROLES,
  canAssignDeveloperRole,
  normalizeUserRoles,
  PERMISSION_GROUPS,
  PERMISSIONS,
  ROLE_LABELS,
  ROLES,
} from "@/lib/rbac/roles";

describe("role permission system", () => {
  it("exposes all seven user-facing roles including Developer and Label Creator", () => {
    expect(ALL_ROLES).toEqual(["DEVELOPER", "ADMIN", "MANAGER", "WAREHOUSE_STAFF", "EBAY_STAFF", "LABEL_CREATOR", "VIEW_ONLY"]);
    expect(Object.values(ROLE_LABELS)).toEqual(["Developer", "Admin", "Manager", "Warehouse Staff", "eBay Staff", "Label Creator", "View Only"]);
    expect(ASSIGNABLE_ROLES).not.toContain(ROLES.DEVELOPER);
    expect(canAssignDeveloperRole("arslan@txparts.com")).toBe(true);
    expect(canAssignDeveloperRole(" ARSLAN@txparts.com ")).toBe(true);
    expect(canAssignDeveloperRole("other@txparts.com")).toBe(false);
    expect(canAssignDeveloperRole(null)).toBe(false);
  });

  it("shows each permission exactly once in the grouped permission editor", () => {
    const grouped = PERMISSION_GROUPS.flatMap((group) => group.permissions);
    expect([...grouped].sort()).toEqual([...Object.values(PERMISSIONS)].sort());
  });

  it("gives ADMIN every permission", () => {
    for (const permission of Object.values(PERMISSIONS)) {
      expect(hasPermission(ROLES.ADMIN, permission)).toBe(true);
    }
  });

  it("keeps VIEW_ONLY read-only", () => {
    for (const permission of [
      PERMISSIONS.RMA_VIEW,
      PERMISSIONS.INVENTORY_VIEW,
      PERMISSIONS.INVENTORY_VIEW_STOCK,
      PERMISSIONS.AUDIT_LOG_VIEW,
      PERMISSIONS.REPORT_VIEW_ALL,
    ]) expect(hasPermission(ROLES.VIEW_ONLY, permission)).toBe(true);

    for (const permission of [
      PERMISSIONS.RMA_CREATE,
      PERMISSIONS.RMA_UPDATE,
      PERMISSIONS.RMA_DELETE,
      PERMISSIONS.RMA_CANCEL,
      PERMISSIONS.RECEIVING_CONFIRM,
      PERMISSIONS.INSPECTION_EXECUTE,
      PERMISSIONS.DISPOSITION_PROPOSE,
      PERMISSIONS.DISPOSITION_APPROVE,
      PERMISSIONS.CAN_APPROVE_SCRAP,
      PERMISSIONS.RMA_CANCEL,
      PERMISSIONS.INVENTORY_MOVE,
      PERMISSIONS.SHIPPING_DISPATCH,
      PERMISSIONS.USER_MANAGE,
    ]) expect(hasPermission(ROLES.VIEW_ONLY, permission)).toBe(false);
  });

  it("gives WAREHOUSE_STAFF warehouse workflows without admin or stock-adjustment controls", () => {
    for (const permission of [
      PERMISSIONS.RECEIVING_CONFIRM,
      PERMISSIONS.INSPECTION_EXECUTE,
      PERMISSIONS.SHIPPING_PICK,
      PERMISSIONS.SHIPPING_PACK,
      PERMISSIONS.SHIPPING_DISPATCH,
      PERMISSIONS.INVENTORY_VIEW,
    ]) expect(hasPermission(ROLES.WAREHOUSE_STAFF, permission)).toBe(true);

    for (const permission of [
      PERMISSIONS.DISPOSITION_APPROVE,
      PERMISSIONS.CAN_APPROVE_SCRAP,
      PERMISSIONS.INVENTORY_MOVE,
      PERMISSIONS.INVENTORY_ADJUST,
      PERMISSIONS.INVENTORY_COST_VIEW,
      PERMISSIONS.INVENTORY_PRICE_MANAGE,
      PERMISSIONS.USER_MANAGE,
      PERMISSIONS.LOCATION_MANAGE,
      PERMISSIONS.INSPECTION_RECOMMEND,
    ]) expect(hasPermission(ROLES.WAREHOUSE_STAFF, permission)).toBe(false);
  });

  it("gives MANAGER operational and reporting access without default user administration", () => {
    for (const permission of [
      PERMISSIONS.RMA_CANCEL,
      PERMISSIONS.INVENTORY_ADJUST,
      PERMISSIONS.INVENTORY_COST_VIEW,
      PERMISSIONS.INVENTORY_PRICE_MANAGE,
      PERMISSIONS.REPORT_VIEW_ALL,
      PERMISSIONS.USER_VIEW,
    ]) expect(hasPermission(ROLES.MANAGER, permission)).toBe(true);
    expect(hasPermission(ROLES.MANAGER, PERMISSIONS.DISPOSITION_APPROVE)).toBe(false);
    expect(hasPermission(ROLES.MANAGER, PERMISSIONS.CAN_APPROVE_SCRAP)).toBe(false);
    expect(hasPermission(ROLES.MANAGER, PERMISSIONS.USER_MANAGE)).toBe(false);
  });

  it("limits EBAY_STAFF to eBay-facing work by default", () => {
    for (const permission of [
      PERMISSIONS.RMA_CREATE,
      PERMISSIONS.EBAY_ACCOUNT_VIEW,
      PERMISSIONS.REPORT_VIEW_SCOPED,
      PERMISSIONS.RMA_CANCEL,
      PERMISSIONS.RMA_PROCESS,
    ]) expect(hasPermission(ROLES.EBAY_STAFF, permission)).toBe(true);
    for (const permission of [
      PERMISSIONS.RECEIVING_CONFIRM,
      PERMISSIONS.INVENTORY_ADJUST,
      PERMISSIONS.USER_MANAGE,
    ]) expect(hasPermission(ROLES.EBAY_STAFF, permission)).toBe(false);
    expect(hasPermission(ROLES.EBAY_STAFF, PERMISSIONS.DISPOSITION_PROPOSE)).toBe(true);
  });

  it("applies individual grants and restrictions to the role defaults", () => {
    const warehouseUser: UserSessionContext = {
      userId: "u-warehouse",
      role: ROLES.WAREHOUSE_STAFF,
      email: "warehouse@example.test",
      assignedAccountIds: [],
      assignedLocationIds: [],
      permissions: resolvePermissions(ROLES.WAREHOUSE_STAFF, [
        { permission: PERMISSIONS.SHIPPING_DISPATCH, effect: "REVOKE" },
        { permission: PERMISSIONS.INVENTORY_ADJUST, effect: "GRANT" },
      ]),
    };

    expect(hasPermission(warehouseUser, PERMISSIONS.SHIPPING_DISPATCH)).toBe(false);
    expect(hasPermission(warehouseUser, PERMISSIONS.INVENTORY_ADJUST)).toBe(true);
    expect(() => assertPermission(warehouseUser, PERMISSIONS.SHIPPING_DISPATCH)).toThrow(ForbiddenError);
    expect(() => assertPermission(warehouseUser, PERMISSIONS.INVENTORY_ADJUST)).not.toThrow();
  });

  it("fails closed for explicit empty permissions and ignores unknown grants", () => {
    const restrictedUser: UserSessionContext = {
      userId: "u-restricted",
      role: ROLES.MANAGER,
      email: "restricted@example.test",
      assignedAccountIds: [],
      assignedLocationIds: [],
      permissions: [],
    };
    expect(hasPermission(restrictedUser, PERMISSIONS.RMA_VIEW)).toBe(false);
    expect(resolvePermissions(ROLES.VIEW_ONLY, [
      { permission: "ROOT_ACCESS", effect: "GRANT" },
    ])).not.toContain("ROOT_ACCESS");
  });

  it("does not allow per-user restrictions to remove ADMIN access", () => {
    expect(resolvePermissions(ROLES.ADMIN, [
      { permission: PERMISSIONS.USER_MANAGE, effect: "REVOKE" },
    ])).toContain(PERMISSIONS.USER_MANAGE);
  });

  it("rejects forged roles and unknown permission tokens", () => {
    expect(hasPermission("ROOT" as never, PERMISSIONS.RMA_VIEW)).toBe(false);
    expect(hasPermission(ROLES.ADMIN, "ROOT_ACCESS" as never)).toBe(false);
  });

  it("assertPermission enforces effective permissions in backend contexts", () => {
    const operator: UserSessionContext = {
      userId: "u-ebay",
      role: ROLES.EBAY_STAFF,
      email: "ebay@example.test",
      assignedAccountIds: ["e-01"],
      assignedLocationIds: [],
      permissions: resolvePermissions(ROLES.EBAY_STAFF),
    };

    expect(() => assertPermission(operator, PERMISSIONS.RMA_CREATE)).not.toThrow();
    expect(() => assertPermission(operator, PERMISSIONS.DISPOSITION_APPROVE)).not.toThrow();
    expect(() => assertPermission(operator, PERMISSIONS.RECEIVING_CONFIRM)).toThrow(ForbiddenError);
    expect(() => assertPermission(operator, PERMISSIONS.CAN_APPROVE_SCRAP)).toThrow(ForbiddenError);
  });

  it("supports combined permission checks", () => {
    expect(hasAllPermissions(ROLES.MANAGER, [
      PERMISSIONS.RMA_VIEW,
      PERMISSIONS.DISPOSITION_APPROVE,
      PERMISSIONS.CAN_APPROVE_SCRAP,
    ])).toBe(false);
    expect(hasAllPermissions(ROLES.WAREHOUSE_STAFF, [
      PERMISSIONS.RECEIVING_CONFIRM,
      PERMISSIONS.DISPOSITION_APPROVE,
    ])).toBe(false);
    expect(hasAnyPermission(ROLES.WAREHOUSE_STAFF, [
      PERMISSIONS.RECEIVING_CONFIRM,
      PERMISSIONS.DISPOSITION_APPROVE,
    ])).toBe(true);
  });

  it("limits LABEL_CREATOR to viewing shipments and creating labels", () => {
    expect(hasPermission(ROLES.LABEL_CREATOR, PERMISSIONS.SHIPPING_VIEW)).toBe(true);
    expect(hasPermission(ROLES.LABEL_CREATOR, PERMISSIONS.SHIPPING_CREATE_LABEL)).toBe(true);
    expect(hasPermission(ROLES.LABEL_CREATOR, PERMISSIONS.SHIPPING_PACK)).toBe(false);
    expect(hasPermission(ROLES.LABEL_CREATOR, PERMISSIONS.SHIPPING_DISPATCH)).toBe(false);
    expect(hasPermission(ROLES.LABEL_CREATOR, PERMISSIONS.USER_MANAGE)).toBe(false);
  });

  it("merges permissions across multiple assigned roles and resolves hasRole", () => {
    const combinedRoles = normalizeUserRoles(ROLES.EBAY_STAFF, [ROLES.EBAY_STAFF, ROLES.LABEL_CREATOR]);
    expect(combinedRoles).toEqual([ROLES.EBAY_STAFF, ROLES.LABEL_CREATOR]);

    const permissions = resolvePermissions(combinedRoles);
    expect(permissions).toContain(PERMISSIONS.SHIPPING_CREATE_ORDER);
    expect(permissions).toContain(PERMISSIONS.SHIPPING_CREATE_LABEL);
    expect(permissions).not.toContain(PERMISSIONS.SHIPPING_PICK);

    const dualUser: UserSessionContext = {
      userId: "u-dual",
      role: ROLES.EBAY_STAFF,
      roles: combinedRoles,
      email: "dual@example.test",
      assignedAccountIds: ["acc-1"],
      assignedLocationIds: [],
      permissions,
    };
    expect(hasRole(dualUser, ROLES.EBAY_STAFF)).toBe(true);
    expect(hasRole(dualUser, ROLES.LABEL_CREATOR)).toBe(true);
    expect(hasRole(dualUser, ROLES.MANAGER)).toBe(false);
    expect(hasPermission(dualUser, PERMISSIONS.SHIPPING_CREATE_LABEL)).toBe(true);
    expect(hasPermission(dualUser, PERMISSIONS.RMA_CREATE)).toBe(true);
  });
});
