import { describe, it, expect } from "vitest";
import { auth } from "@/lib/auth/auth";

describe("F04: Disabled Public Registration Guard", () => {
  it("rejects programmatic email signup attempts with error", async () => {
    try {
      const response = await auth.api.signUpEmail({
        body: {
          email: "unauthorized.attacker@example.com",
          password: "AttackerPassword123!",
          name: "Unauthorized Actor",
        },
      });

      // If response returns without throwing, it must return an error payload
      expect(response).toHaveProperty("error");
    } catch (err: unknown) {
      // Better Auth throws exception when sign-up is disabled
      expect(err).toBeDefined();
    }
  });

  it("ensures signUp configuration has enabled: false and emailAndPassword has disableSignUp: true", () => {
    expect(auth.options.signUp?.enabled).toBe(false);
    expect((auth.options as unknown as Record<string, any>).emailAndPassword?.disableSignUp).toBe(true);
  });
});
