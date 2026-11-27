import { describe, it, expect, vi, beforeEach } from "vitest";
import { ROLES, PERMISSIONS } from "@/lib/rbac/roles";
import type { UserSessionContext } from "@/lib/rbac/permissions";

const mockSelect = vi.fn();

vi.mock("@/lib/db", () => ({
  db: {
    select: (...args: unknown[]) => mockSelect(...args),
  },
}));

describe("Shipping GIFT & location scoping", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("permits WAREHOUSE_STAFF with no location assignments to view GIFT shipments", async () => {
    const { assertShipmentLocationAccess } = await import("@/lib/shipping/engine");

    mockSelect.mockReturnValue({
      from: () => ({
        where: () => ({
          limit: async () => [{ purpose: "GIFT" }],
        }),
      }),
    });

    const muhammadBaig: UserSessionContext = {
      userId: "u-muhammad",
      role: ROLES.WAREHOUSE_STAFF,
      email: "muhammad@txparts.internal",
      assignedAccountIds: [],
      assignedLocationIds: [],
      permissions: [
        PERMISSIONS.SHIPPING_VIEW,
        PERMISSIONS.SHIPPING_PICK,
        PERMISSIONS.SHIPPING_DISPATCH,
      ],
    };

    await expect(assertShipmentLocationAccess("shp-gift-1", muhammadBaig)).resolves.toBeUndefined();
  });

  it("blocks WAREHOUSE_STAFF with no location assignments from accessing non-GIFT shipments", async () => {
    const { assertShipmentLocationAccess } = await import("@/lib/shipping/engine");
    const { ForbiddenError } = await import("@/lib/rbac/permissions");

    mockSelect.mockReturnValue({
      from: () => ({
        where: () => ({
          limit: async () => [{ purpose: "ORDER" }],
        }),
      }),
    });

    const muhammadBaig: UserSessionContext = {
      userId: "u-muhammad",
      role: ROLES.WAREHOUSE_STAFF,
      email: "muhammad@txparts.internal",
      assignedAccountIds: [],
      assignedLocationIds: [],
      permissions: [
        PERMISSIONS.SHIPPING_VIEW,
        PERMISSIONS.SHIPPING_PICK,
        PERMISSIONS.SHIPPING_DISPATCH,
      ],
    };

    await expect(assertShipmentLocationAccess("shp-order-1", muhammadBaig)).rejects.toThrow(
      ForbiddenError
    );
  });
});
