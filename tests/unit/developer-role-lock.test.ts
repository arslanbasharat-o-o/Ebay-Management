import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { ROLES } from "@/lib/rbac/roles";

const developerSession = {
  userId: "dev-owner-id",
  name: "Arslan",
  email: "arslan@txparts.com",
  role: ROLES.DEVELOPER,
  roles: [ROLES.DEVELOPER, ROLES.ADMIN],
  status: "ACTIVE" as const,
  twoFactorEnabled: true,
  assignedAccountIds: [],
  assignedLocationIds: [],
  permissionOverrides: {},
};

const { requireUserManagementMock, transactionMock, targetSelectRow } = vi.hoisted(() => ({
  requireUserManagementMock: vi.fn(),
  transactionMock: vi.fn(),
  targetSelectRow: vi.fn(),
}));

vi.mock("@/lib/auth/require-user-management", () => ({
  requireUserManagement: requireUserManagementMock,
}));

vi.mock("@/lib/db", () => ({
  db: {
    transaction: transactionMock,
  },
}));

describe("DEVELOPER role assignment lock", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireUserManagementMock.mockResolvedValue({ session: developerSession });
  });

  it("rejects creating a new user with the reserved DEVELOPER role", async () => {
    const { POST } = await import("@/app/api/admin/users/route");
    const response = await POST(
      new NextRequest("http://localhost/api/admin/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Other User",
          email: "other@txparts.com",
          role: ROLES.DEVELOPER,
          roles: [ROLES.DEVELOPER],
          password: "Test-password-123",
        }),
      })
    );

    expect(response.status).toBe(403);
    const data = await response.json();
    expect(data.error).toMatch(/reserved/i);
    expect(transactionMock).not.toHaveBeenCalled();
  });

  it("rejects assigning DEVELOPER to another user on PATCH even from a developer session", async () => {
    targetSelectRow.mockResolvedValue([
      {
        id: "user-2",
        name: "Staff User",
        email: "staff@txparts.com",
        role: ROLES.WAREHOUSE_STAFF,
        roles: [ROLES.WAREHOUSE_STAFF],
        status: "ACTIVE",
        twoFactorEnabled: false,
        createdAt: new Date(),
      },
    ]);
    transactionMock.mockImplementation(async (callback: (tx: unknown) => Promise<unknown>) =>
      callback({
        execute: vi.fn().mockResolvedValue(undefined),
        select: () => ({
          from: () => ({
            where: () => ({
              for: targetSelectRow,
            }),
          }),
        }),
      })
    );

    const { PATCH } = await import("@/app/api/admin/users/[userId]/route");
    const response = await PATCH(
      new NextRequest("http://localhost/api/admin/users/user-2", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          role: ROLES.DEVELOPER,
          roles: [ROLES.DEVELOPER],
        }),
      }),
      { params: Promise.resolve({ userId: "user-2" }) }
    );

    expect(response.status).toBe(403);
    const data = await response.json();
    expect(data.error).toMatch(/reserved/i);
  });
});
