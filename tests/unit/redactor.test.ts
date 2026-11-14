import { describe, it, expect } from "vitest";
import { redactSensitiveData } from "@/lib/audit/redactor";

describe("F11: Recursive Secret Redaction Pipeline", () => {
  it("redacts sensitive object keys (password, secret, token, totp, cookie, etc.)", () => {
    const sensitivePayload = {
      user: "john_doe",
      email: "john@txparts.internal",
      password: "SuperSecretPassword123!",
      totpSecret: "JBSWY3DPEHPK3PXP",
      sessionToken: "sess_alpha_12345",
      cookie: "txparts_session=abcdef123456",
      api_key: "ak_live_987654321",
      regularField: "keep-this-unredacted",
    };

    const redacted = redactSensitiveData(sensitivePayload) as Record<string, unknown>;

    expect(redacted.user).toBe("john_doe");
    expect(redacted.email).toBe("john@txparts.internal");
    expect(redacted.regularField).toBe("keep-this-unredacted");

    expect(redacted.password).toBe("[REDACTED]");
    expect(redacted.totpSecret).toBe("[REDACTED]");
    expect(redacted.sessionToken).toBe("[REDACTED]");
    expect(redacted.cookie).toBe("[REDACTED]");
    expect(redacted.api_key).toBe("[REDACTED]");
  });

  it("redacts nested objects and arrays recursively", () => {
    const nestedData = {
      organization: "eBay Management",
      users: [
        {
          name: "Admin",
          auth: {
            passwordHash: "$argon2id$...",
            mfaCode: "123456",
          },
        },
        {
          name: "Tech",
          backupCodes: ["code1", "code2"],
        },
      ],
    };

    const redacted = redactSensitiveData(nestedData) as any;

    expect(redacted.organization).toBe("eBay Management");
    expect(redacted.users[0].name).toBe("Admin");
    expect(redacted.users[0].auth.passwordHash).toBe("[REDACTED]");
    expect(redacted.users[0].auth.mfaCode).toBe("[REDACTED]");
    expect(redacted.users[1].backupCodes).toBe("[REDACTED]");
  });

  it("redacts raw Bearer token and JWT strings", () => {
    const bearerHeader = "Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.e30.t-IDcSemACt8x4iTMCda8Yhe3iZaWbvV5XKSTbuAn0M";
    const jwtToken = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4gRG9lIiwiaWF0IjoxNTE2MjM5MDIyfQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c";

    expect(redactSensitiveData(bearerHeader)).toBe("[REDACTED_BEARER_TOKEN]");
    expect(redactSensitiveData(jwtToken)).toBe("[REDACTED_JWT_TOKEN]");
    expect(redactSensitiveData("normal_string_value")).toBe("normal_string_value");
  });

  it("safely handles circular references without infinite recursion", () => {
    const circularObj: any = { name: "parent" };
    circularObj.self = circularObj;

    const redacted = redactSensitiveData(circularObj) as any;
    expect(redacted.name).toBe("parent");
    expect(redacted.self).toBe("[CIRCULAR_REFERENCE]");
  });

  it("preserves null, undefined, dates, and primitive types", () => {
    const date = new Date("2026-01-01T00:00:00Z");
    expect(redactSensitiveData(null)).toBeNull();
    expect(redactSensitiveData(undefined)).toBeUndefined();
    expect(redactSensitiveData(42)).toBe(42);
    expect(redactSensitiveData(true)).toBe(true);
    expect((redactSensitiveData(date) as Date).toISOString()).toBe("2026-01-01T00:00:00.000Z");
  });
});
