import { describe, it, expect } from "vitest";
import {
  assertAccountAccess,
  assertLocationAccess,
  buildAccountScopeFilter,
} from "@/lib/rbac/scoping";
import { ForbiddenError, type UserSessionContext } from "@/lib/rbac/permissions";
import { PERMISSIONS, ROLES } from "@/lib/rbac/roles";
import { resolvePermissions } from "@/lib/rbac/permissions";
import { pgTable, uuid } from "drizzle-orm/pg-core";

const mockTable = pgTable("mock_rma", {
  ebayAccountId: uuid("ebay_account_id").notNull(),
});

describe("F09: Account-Level & Location-Level Scoping Engine", () => {
  const assignedAcct1 = "e0000001-0000-0000-0000-000000000001";
  const assignedAcct2 = "e0000001-0000-0000-0000-000000000002";
  const unassignedAcct = "e0000001-0000-0000-0000-000000000099";

  const ebayOperator: UserSessionContext = {
    userId: "u-operator",
    role: ROLES.EBAY_STAFF,
    email: "operator@txparts.internal",
    assignedAccountIds: [assignedAcct1, assignedAcct2],
    assignedLocationIds: [],
  };

  const superAdmin: UserSessionContext = {
    userId: "u-admin",
    role: ROLES.ADMIN,
    email: "admin@txparts.internal",
    assignedAccountIds: [],
    assignedLocationIds: [],
  };

  const opsManager: UserSessionContext = {
    userId: "u-ops",
    role: ROLES.MANAGER,
    email: "ops@txparts.internal",
    assignedAccountIds: [],
    assignedLocationIds: [],
  };

  const receivingOp: UserSessionContext = {
    userId: "u-rcv",
    role: ROLES.WAREHOUSE_STAFF,
    email: "rcv@txparts.internal",
    assignedAccountIds: [],
    assignedLocationIds: ["loc-rcv-dock-1"],
  };

  it("permits EBAY_STAFF access to assigned eBay seller accounts", () => {
    expect(() => assertAccountAccess(ebayOperator, assignedAcct1)).not.toThrow();
    expect(() => assertAccountAccess(ebayOperator, assignedAcct2)).not.toThrow();
  });

  it("strictly throws ForbiddenError (403) when EBAY_STAFF accesses unassigned account", () => {
    expect(() => assertAccountAccess(ebayOperator, unassignedAcct)).toThrow(ForbiddenError);
  });

  it("permits global roles (ADMIN, MANAGER) access to ANY account", () => {
    expect(() => assertAccountAccess(superAdmin, unassignedAcct)).not.toThrow();
    expect(() => assertAccountAccess(opsManager, unassignedAcct)).not.toThrow();
  });

  it("blocks warehouse operations roles from accessing direct eBay account actions", () => {
    expect(() => assertAccountAccess(receivingOp, assignedAcct1)).toThrow(ForbiddenError);
  });

  it("does not treat a global RMA permission as eBay-account access", () => {
    const warehouseWithGlobalRmaView: UserSessionContext = {
      ...receivingOp,
      permissions: resolvePermissions(ROLES.WAREHOUSE_STAFF, [
        { permission: PERMISSIONS.RMA_VIEW_ALL_ACCOUNTS, effect: "GRANT" },
      ]),
    };
    expect(() => assertAccountAccess(warehouseWithGlobalRmaView, assignedAcct1)).toThrow(ForbiddenError);
  });

  it("buildAccountScopeFilter returns undefined for global roles (no filter)", () => {
    expect(buildAccountScopeFilter(superAdmin, mockTable.ebayAccountId)).toBeUndefined();
    expect(buildAccountScopeFilter(opsManager, mockTable.ebayAccountId)).toBeUndefined();
  });

  it("buildAccountScopeFilter generates SQL inArray for assigned accounts", () => {
    const filter = buildAccountScopeFilter(ebayOperator, mockTable.ebayAccountId);
    expect(filter).toBeDefined();
  });

  it("assertLocationAccess enforces warehouse location type constraints", () => {
    // Receiving operator cannot intake items into non-receiving zones
    expect(() =>
      assertLocationAccess(receivingOp, "loc-rcv-dock-1", "RECEIVING")
    ).not.toThrow();

    expect(() =>
      assertLocationAccess(receivingOp, "loc-storage-bin-1", "AVAILABLE_STOCK")
    ).toThrow(ForbiddenError);

    const inspector: UserSessionContext = {
      userId: "u-insp",
      role: ROLES.WAREHOUSE_STAFF,
      email: "insp@txparts.internal",
      assignedAccountIds: [],
      assignedLocationIds: ["loc-insp-bay-1"],
    };

    expect(() =>
      assertLocationAccess(inspector, "loc-insp-bay-1", "INSPECTION")
    ).not.toThrow();

    expect(() =>
      assertLocationAccess(inspector, "loc-scrap-cage", "SCRAP")
    ).toThrow(ForbiddenError);
  });
  it("blocks warehouse writes when no work area is assigned", () => {
    const unassigned = { ...receivingOp, assignedLocationIds: [] };
    expect(() => assertLocationAccess(unassigned, "any-location", "RECEIVING")).toThrow(ForbiddenError);
  });

});
