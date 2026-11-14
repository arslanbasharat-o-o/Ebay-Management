import { describe, it, expect } from "vitest";
import {
  hasPermission,
  hasAllPermissions,
  hasAnyPermission,
  assertPermission,
  assertRole,
  ForbiddenError,
  type UserSessionContext,
} from "@/lib/rbac/permissions";
import { PERMISSIONS, ROLES } from "@/lib/rbac/roles";

describe("F08: Custom 8-Role RBAC Permissions Engine", () => {
  it("verifies SUPER_ADMIN has every permission token", () => {
    for (const perm of Object.values(PERMISSIONS)) {
      expect(hasPermission(ROLES.SUPER_ADMIN, perm)).toBe(true);
    }
  });

  it("verifies VIEWER_AUDITOR has strictly read-only permissions and zero write/mutation permissions", () => {
    // Viewer should have read permissions
    expect(hasPermission(ROLES.VIEWER_AUDITOR, PERMISSIONS.RMA_VIEW)).toBe(true);
    expect(hasPermission(ROLES.VIEWER_AUDITOR, PERMISSIONS.INVENTORY_VIEW)).toBe(true);
    expect(hasPermission(ROLES.VIEWER_AUDITOR, PERMISSIONS.AUDIT_LOG_VIEW)).toBe(true);
    expect(hasPermission(ROLES.VIEWER_AUDITOR, PERMISSIONS.REPORT_VIEW_ALL)).toBe(true);

    // Viewer MUST NOT have write permissions
    expect(hasPermission(ROLES.VIEWER_AUDITOR, PERMISSIONS.RMA_CREATE)).toBe(false);
    expect(hasPermission(ROLES.VIEWER_AUDITOR, PERMISSIONS.RECEIVING_CONFIRM)).toBe(false);
    expect(hasPermission(ROLES.VIEWER_AUDITOR, PERMISSIONS.INSPECTION_EXECUTE)).toBe(false);
    expect(hasPermission(ROLES.VIEWER_AUDITOR, PERMISSIONS.DISPOSITION_APPROVE)).toBe(false);
    expect(hasPermission(ROLES.VIEWER_AUDITOR, PERMISSIONS.CAN_APPROVE_SCRAP)).toBe(false);
    expect(hasPermission(ROLES.VIEWER_AUDITOR, PERMISSIONS.INVENTORY_MOVE)).toBe(false);
    expect(hasPermission(ROLES.VIEWER_AUDITOR, PERMISSIONS.SHIPPING_DISPATCH)).toBe(false);
    expect(hasPermission(ROLES.VIEWER_AUDITOR, PERMISSIONS.USER_MANAGE)).toBe(false);
  });

  it("verifies INSPECTOR can execute inspections and recommend, but cannot approve dispositions", () => {
    expect(hasPermission(ROLES.INSPECTOR, PERMISSIONS.INSPECTION_EXECUTE)).toBe(true);
    expect(hasPermission(ROLES.INSPECTOR, PERMISSIONS.INSPECTION_RECOMMEND)).toBe(true);
    expect(hasPermission(ROLES.INSPECTOR, PERMISSIONS.DISPOSITION_APPROVE)).toBe(false);
    expect(hasPermission(ROLES.INSPECTOR, PERMISSIONS.CAN_APPROVE_SCRAP)).toBe(false);
  });

  it("verifies only OPERATIONS_MANAGER and SUPER_ADMIN have CAN_APPROVE_SCRAP", () => {
    expect(hasPermission(ROLES.SUPER_ADMIN, PERMISSIONS.CAN_APPROVE_SCRAP)).toBe(true);
    expect(hasPermission(ROLES.OPERATIONS_MANAGER, PERMISSIONS.CAN_APPROVE_SCRAP)).toBe(true);

    expect(hasPermission(ROLES.EBAY_ACCOUNT_OPERATOR, PERMISSIONS.CAN_APPROVE_SCRAP)).toBe(false);
    expect(hasPermission(ROLES.RECEIVING_OPERATOR, PERMISSIONS.CAN_APPROVE_SCRAP)).toBe(false);
    expect(hasPermission(ROLES.INSPECTOR, PERMISSIONS.CAN_APPROVE_SCRAP)).toBe(false);
    expect(hasPermission(ROLES.INVENTORY_CONTROLLER, PERMISSIONS.CAN_APPROVE_SCRAP)).toBe(false);
    expect(hasPermission(ROLES.SHIPPING_OPERATOR, PERMISSIONS.CAN_APPROVE_SCRAP)).toBe(false);
    expect(hasPermission(ROLES.VIEWER_AUDITOR, PERMISSIONS.CAN_APPROVE_SCRAP)).toBe(false);
  });

  it("assertPermission succeeds when permission is present, throws ForbiddenError (403) when absent", () => {
    const operator: UserSessionContext = {
      userId: "u-ebay",
      role: ROLES.EBAY_ACCOUNT_OPERATOR,
      email: "ebay@txparts.internal",
      assignedAccountIds: ["e-01"],
      assignedLocationIds: [],
    };

    expect(() => assertPermission(operator, PERMISSIONS.RMA_CREATE)).not.toThrow();

    expect(() => assertPermission(operator, PERMISSIONS.RECEIVING_CONFIRM)).toThrow(ForbiddenError);
    expect(() => assertPermission(operator, PERMISSIONS.DISPOSITION_APPROVE)).toThrow(ForbiddenError);
  });

  it("assertRole succeeds when role is in list, throws ForbiddenError when not", () => {
    const receivingUser: UserSessionContext = {
      userId: "u-rcv",
      role: ROLES.RECEIVING_OPERATOR,
      email: "rcv@txparts.internal",
      assignedAccountIds: [],
      assignedLocationIds: ["loc-rcv"],
    };

    expect(() =>
      assertRole(receivingUser, [ROLES.RECEIVING_OPERATOR, ROLES.SUPER_ADMIN])
    ).not.toThrow();

    expect(() =>
      assertRole(receivingUser, [ROLES.OPERATIONS_MANAGER, ROLES.SUPER_ADMIN])
    ).toThrow(ForbiddenError);
  });

  it("tests hasAllPermissions and hasAnyPermission multi-check utilities", () => {
    expect(
      hasAllPermissions(ROLES.OPERATIONS_MANAGER, [
        PERMISSIONS.RMA_VIEW,
        PERMISSIONS.DISPOSITION_APPROVE,
        PERMISSIONS.CAN_APPROVE_SCRAP,
      ])
    ).toBe(true);

    expect(
      hasAllPermissions(ROLES.RECEIVING_OPERATOR, [
        PERMISSIONS.RECEIVING_CONFIRM,
        PERMISSIONS.DISPOSITION_APPROVE,
      ])
    ).toBe(false);

    expect(
      hasAnyPermission(ROLES.RECEIVING_OPERATOR, [
        PERMISSIONS.RECEIVING_CONFIRM,
        PERMISSIONS.DISPOSITION_APPROVE,
      ])
    ).toBe(true);
  });
});
