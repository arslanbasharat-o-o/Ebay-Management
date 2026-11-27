import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { ROLES } from "@/lib/rbac/roles";

// Mock session guard
const mockSession = {
  userId: "user-1",
  sessionId: "sess-1",
  role: ROLES.ADMIN,
  email: "admin@facility.com",
  assignedAccountIds: ["acc-1"],
  assignedLocationIds: ["loc-1"],
};

let currentMockSession: any = mockSession;

vi.mock("@/lib/auth/session-guard", () => ({
  IDLE_TIMEOUT_SECONDS: 30 * 60,
  ABSOLUTE_LIFETIME_SECONDS: 12 * 60 * 60,
  validateAndTouchSession: vi.fn().mockImplementation(() => Promise.resolve(currentMockSession)),
  getSessionTokenFromCookies: vi.fn().mockImplementation(() => Promise.resolve("mock-token")),
}));

vi.mock("next/headers", () => ({
  cookies: vi.fn().mockImplementation(() => Promise.resolve({
    get: vi.fn().mockReturnValue({ value: "mock-token" }),
  })),
}));

// Mock db
const mockUser = {
  id: "user-1",
  name: "Super Admin User",
  email: "admin@facility.com",
  role: ROLES.ADMIN,
  status: "ACTIVE",
  twoFactorEnabled: true,
  createdAt: new Date(),
  updatedAt: new Date(),
};

const mockAccounts = [
  { id: "acc-1", accountName: "Main Store", accountCode: "MS", sellerUsername: "seller1" },
];

const mockLocations = [
  { id: "loc-1", code: "DOCK-1", name: "Dock 1", zone: "RECEIVING", locationType: "RECEIVING", barcode: "LOC-DOCK-1", isActive: true },
];

let existingLocations: any[] = [...mockLocations];

let existingCheckReturn: any[] = [];

vi.mock("@/lib/db", () => {
  return {
    isUniqueViolation: vi.fn().mockReturnValue(false),
    db: {
      select: vi.fn().mockImplementation(() => ({
        from: vi.fn().mockImplementation((table: any) => ({
          where: vi.fn().mockImplementation(() => ({
            limit: vi.fn().mockImplementation(() => Promise.resolve(existingCheckReturn)),
            orderBy: vi.fn().mockImplementation(() => Promise.resolve(existingLocations)),
              then: (resolve: any, reject: any) => Promise.resolve([{ count: 0 }]).then(resolve, reject),
          })),
          innerJoin: vi.fn().mockImplementation(() => ({
            where: vi.fn().mockImplementation(() => Promise.resolve(mockAccounts)),
          })),
          limit: vi.fn().mockImplementation(() => Promise.resolve(existingCheckReturn)),
          orderBy: vi.fn().mockImplementation(() => Promise.resolve(existingLocations)),
          then: (resolve: any, reject: any) => Promise.resolve([{ count: 0 }]).then(resolve, reject),
        })),
      })),
      update: vi.fn().mockImplementation(() => ({
        set: vi.fn().mockImplementation((val: any) => ({
          where: vi.fn().mockImplementation(() => ({
            returning: vi.fn().mockImplementation(() => Promise.resolve([{ id: "b0000001-0000-0000-0000-000000000001", name: "Dock 1 East Side", code: "DOCK-1", barcode: "LOC-DOCK-1", ...val }])),
            then: (resolve: any, reject: any) => Promise.resolve({ rowCount: 1 }).then(resolve, reject),
          })),
        })),
      })),
      insert: vi.fn().mockImplementation(() => ({
        values: vi.fn().mockImplementation((val: any) => ({
          returning: vi.fn().mockImplementation(() => Promise.resolve([{ id: "loc-new", ...val }])),
        })),
      })),
      execute: vi.fn().mockResolvedValue([{ ok: 1 }]),
    },
  };
});

vi.mock("@/lib/audit/logger", () => ({
  recordAuditLog: vi.fn().mockResolvedValue({ id: "audit-1" }),
}));

vi.mock("@/lib/redis", () => ({
  redis: {
    ping: vi.fn().mockResolvedValue("PONG"),
  },
}));

vi.mock("argon2", () => ({
  verify: vi.fn().mockImplementation((hash, pw) => Promise.resolve(pw === "CorrectPassword123!")),
  hash: vi.fn().mockResolvedValue("argon2id$mockhash"),
  argon2id: 2,
}));

vi.mock("@/lib/auth/password", () => ({
  hashPassword: vi.fn().mockResolvedValue("argon2id$mockhash"),
}));

describe("Settings & User API Endpoints", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    currentMockSession = mockSession;
    existingCheckReturn = [mockUser];
  });

  describe("GET /api/user/profile", () => {
    it("returns 401 when session is invalid", async () => {
      currentMockSession = null;
      const { GET } = await import("@/app/api/user/profile/route");
      const req = new NextRequest("http://localhost:3000/api/user/profile");
      const res = await GET(req);
      expect(res.status).toBe(401);
    });

    it("returns user profile, assigned accounts, and locations for authenticated user", async () => {
      const { GET } = await import("@/app/api/user/profile/route");
      const req = new NextRequest("http://localhost:3000/api/user/profile");
      const res = await GET(req);
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.user).toBeDefined();
      expect(json.user.email).toBe("admin@facility.com");
      expect(Array.isArray(json.assignedAccounts)).toBe(true);
    });
  });

  describe("PATCH /api/user/profile", () => {
    it("rejects empty name update with 400", async () => {
      const { PATCH } = await import("@/app/api/user/profile/route");
      const req = new NextRequest("http://localhost:3000/api/user/profile", {
        method: "PATCH",
        body: JSON.stringify({ name: "   " }),
      });
      const res = await PATCH(req);
      expect(res.status).toBe(400);
    });

    it("successfully updates user name with valid input", async () => {
      const { PATCH } = await import("@/app/api/user/profile/route");
      const req = new NextRequest("http://localhost:3000/api/user/profile", {
        method: "PATCH",
        body: JSON.stringify({ name: "Jane Operations Lead" }),
      });
      const res = await PATCH(req);
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.success).toBe(true);
      expect(json.user.name).toBe("Jane Operations Lead");
    });
  });

  describe("GET /api/settings/system", () => {
    it("returns service status, uptime, system security parameters, and SoD rules", async () => {
      const { GET } = await import("@/app/api/settings/system/route");
      const req = new NextRequest("http://localhost:3000/api/settings/system");
      const res = await GET(req);
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.services.database).toBe("healthy");
      expect(json.services.redis).toBe("healthy");
      expect(json.system.security.idleTimeoutMinutes).toBe(30);
      expect(json.system.security.absoluteLifetimeHours).toBe(12);
      expect(json.system.sodPolicies.length).toBe(4);
    });

    it("blocks users without system visibility", async () => {
      currentMockSession = { ...mockSession, role: ROLES.VIEW_ONLY };
      const { GET } = await import("@/app/api/settings/system/route");
      const req = new NextRequest("http://localhost:3000/api/settings/system");
      const res = await GET(req);
      expect(res.status).toBe(403);
    });
  });

  describe("POST /api/locations", () => {
    it("creates a new warehouse location when managed by authorized role", async () => {
      existingCheckReturn = [];
      const { POST } = await import("@/app/api/locations/route");
      const req = new NextRequest("http://localhost:3000/api/locations", {
        method: "POST",
        body: JSON.stringify({
          code: "BIN-C3-01",
          name: "Aisle C Shelf 3 Bin 01",
          zone: "AVAILABLE_STOCK",
          locationType: "AVAILABLE_STOCK",
        }),
      });
      const res = await POST(req);
      expect(res.status).toBe(201);
      const json = await res.json();
      expect(json.success).toBe(true);
      expect(json.location.code).toBe("BIN-C3-01");
      expect(json.location.barcode).toBe("LOC-BIN-C3-01");
    });

    it("creates a new warehouse location without code or barcode input", async () => {
      existingCheckReturn = [];
      const { POST } = await import("@/app/api/locations/route");
      const req = new NextRequest("http://localhost:3000/api/locations", {
        method: "POST",
        body: JSON.stringify({
          name: "Main Storage Bin",
          zone: "AVAILABLE_STOCK",
          locationType: "AVAILABLE_STOCK",
        }),
      });
      const res = await POST(req);
      expect(res.status).toBe(201);
      const json = await res.json();
      expect(json.success).toBe(true);
      expect(json.location.name).toBe("Main Storage Bin");
      expect(json.location.code).toBeDefined();
      expect(json.location.barcode).toBeDefined();
    });

    it("validates required fields on location creation", async () => {
      const { POST } = await import("@/app/api/locations/route");
      const req = new NextRequest("http://localhost:3000/api/locations", {
        method: "POST",
        body: JSON.stringify({
          name: "",
          zone: "RECEIVING",
          locationType: "RECEIVING",
        }),
      });
      const res = await POST(req);
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error).toContain("name");
    });
  });

  describe("PATCH /api/locations/[id]", () => {
    it("updates work area name without requiring code or barcode", async () => {
      existingCheckReturn = [{ id: "b0000001-0000-0000-0000-000000000001", name: "Dock 1", code: "DOCK-1", barcode: "LOC-DOCK-1" }];
      const { PATCH } = await import("@/app/api/locations/[id]/route");
      const req = new NextRequest("http://localhost:3000/api/locations/b0000001-0000-0000-0000-000000000001", {
        method: "PATCH",
        body: JSON.stringify({
          name: "Dock 1 East Side",
        }),
      });
      const res = await PATCH(req, { params: Promise.resolve({ id: "b0000001-0000-0000-0000-000000000001" }) });
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.success).toBe(true);
    });
  });
  it("returns 403 for an MFA reset without user-management permission", async () => {
    currentMockSession = { ...mockSession, role: ROLES.WAREHOUSE_STAFF };
    const { POST } = await import("@/app/api/admin/users/reset-mfa/route");
    const res = await POST(new NextRequest("http://localhost/api/admin/users/reset-mfa", {
      method: "POST", body: JSON.stringify({ email: "target@test.internal" }),
    }));
    expect(res.status).toBe(403);
  });

});
