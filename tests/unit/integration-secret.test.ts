import { describe, expect, it } from "vitest";
import { decryptIntegrationSecret, encryptIntegrationSecret } from "@/lib/settings/integration-secret";

describe("integration secret encryption", () => {
  it("round-trips a credential without storing it as plaintext", () => {
    const value = "test-17track-key-value-0123456789";
    const encrypted = encryptIntegrationSecret(value);

    expect(encrypted).not.toContain(value);
    expect(decryptIntegrationSecret(encrypted)).toBe(value);
  });

  it("uses a fresh nonce and rejects modified ciphertext", () => {
    const first = encryptIntegrationSecret("test-key-0123456789");
    const second = encryptIntegrationSecret("test-key-0123456789");
    const parts = first.split(":");
    const authTag = parts[2] ?? "";
    parts[2] = `${authTag[0] === "A" ? "B" : "A"}${authTag.slice(1)}`;

    expect(second).not.toBe(first);
    expect(() => decryptIntegrationSecret(parts.join(":"))).toThrow(
      "The saved integration credential could not be read."
    );
  });
});
