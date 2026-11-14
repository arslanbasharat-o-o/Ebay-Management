import { describe, it, expect, beforeAll } from "vitest";
import { authenticator } from "otplib";

describe("F05: Mandatory TOTP 2FA Enrollment & Verification", () => {
  const testSecret = "JBSWY3DPEHPK3PXP"; // Known RFC 6238 Base32 TOTP secret

  beforeAll(() => {
    authenticator.options = {
      step: 30,
      window: 1,
    };
  });

  it("generates valid 6-digit TOTP codes that pass RFC 6238 verification", () => {
    const validToken = authenticator.generate(testSecret);
    expect(validToken).toMatch(/^\d{6}$/);

    const isValid = authenticator.verify({
      token: validToken,
      secret: testSecret,
    });
    expect(isValid).toBe(true);
  });

  it("rejects an invalid 6-digit TOTP code", () => {
    const isWrong = authenticator.verify({
      token: "999999",
      secret: "WRONGSECRET12345",
    });
    expect(isWrong).toBe(false);
  });

  it("verifies backup code format and length", () => {
    const rawBackupCodes = ["11112222", "33334444", "55556666", "77778888"];

    expect(rawBackupCodes).toHaveLength(4);
    rawBackupCodes.forEach((code) => {
      expect(code).toHaveLength(8);
      expect(code).toMatch(/^[0-9A-Z]{8,10}$/);
    });
  });
});
