import { symmetricDecrypt } from "better-auth/crypto";
import { describe, expect, it } from "vitest";
import {
  encryptBackupCodes,
  encryptBase32TotpSecret,
} from "@/lib/auth/totp-secret";
import { BETTER_AUTH_SECRET } from "@/lib/auth/secret";

describe("seeded TOTP secrets", () => {
  it("encrypts Base32 secrets in the format Better Auth can decrypt", async () => {
    const encrypted = await encryptBase32TotpSecret("JBSWY3DPEHPK3PXP");

    await expect(
      symmetricDecrypt({ key: BETTER_AUTH_SECRET, data: encrypted })
    ).resolves.toBe("base32:JBSWY3DPEHPK3PXP");
  });

  it("encrypts backup codes as JSON for Better Auth", async () => {
    const codes = ["11112222", "33334444"];
    const encrypted = await encryptBackupCodes(codes);

    await expect(
      symmetricDecrypt({ key: BETTER_AUTH_SECRET, data: encrypted })
    ).resolves.toBe(JSON.stringify(codes));
  });
});
