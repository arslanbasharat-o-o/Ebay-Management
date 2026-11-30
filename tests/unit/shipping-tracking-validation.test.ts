import { describe, expect, it } from "vitest";
import { hasFullAccessRole, hasPermission, resolvePermissions } from "@/lib/rbac/permissions";
import { PERMISSIONS, ROLES } from "@/lib/rbac/roles";
import { TrackingError } from "@/lib/tracking/seventeen-track";
import { validateCarrierTrackingNumber } from "@/lib/tracking/validation";

describe("shipping tracking validation & developer role", () => {
  it("rejects wrong tracking numbers and carrier mismatches with clear messages", () => {
    expect(() => validateCarrierTrackingNumber("wrongtracking", "UPS")).toThrow(TrackingError);
    expect(() => validateCarrierTrackingNumber("1234", "USPS")).toThrow(/wrong tracking number/i);
    expect(() => validateCarrierTrackingNumber("1Z9999999999999999", "USPS")).toThrow(/UPS tracking number.*doesn't match USPS/i);
    expect(() => validateCarrierTrackingNumber("9400111899223190001234", "UPS")).toThrow(/USPS tracking number.*doesn't match UPS/i);
    expect(() => validateCarrierTrackingNumber("ABC@12345!", "OTHER")).toThrow(/wrong tracking number/i);

    expect(validateCarrierTrackingNumber("1z 9999 9999 9999 9999", "UPS")).toBe("1Z9999999999999999");
    expect(validateCarrierTrackingNumber("9400-1118-9922-3190-0012-34", "USPS")).toBe("9400111899223190001234");
  });

  it("grants DEVELOPER VVIP full access while keeping ADMIN full permissions intact", () => {
    const devPerms = resolvePermissions(ROLES.DEVELOPER, [
      { permission: PERMISSIONS.USER_MANAGE, effect: "REVOKE" },
    ]);
    expect(devPerms).toEqual(expect.arrayContaining(Object.values(PERMISSIONS)));
    expect(hasFullAccessRole(ROLES.DEVELOPER)).toBe(true);
    expect(hasFullAccessRole(ROLES.ADMIN)).toBe(true);
    expect(hasFullAccessRole(ROLES.MANAGER)).toBe(false);
    expect(hasPermission(ROLES.DEVELOPER, PERMISSIONS.USER_MANAGE)).toBe(true);
    expect(hasPermission(ROLES.ADMIN, PERMISSIONS.USER_MANAGE)).toBe(true);
  });
});
