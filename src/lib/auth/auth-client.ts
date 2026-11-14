import { createAuthClient } from "better-auth/react";
import { twoFactorClient } from "better-auth/client/plugins";

export const authClient = createAuthClient({
  baseURL:
    typeof window !== "undefined"
      ? window.location.origin
      : process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000",
  plugins: [
    twoFactorClient({
      onTwoFactorRedirect: () => {
        if (typeof window !== "undefined") {
          window.location.href = "/2fa/verify";
        }
      },
    }),
  ],
  fetchOptions: {
    onSuccess: (ctx) => {
      if (
        typeof window !== "undefined" &&
        ctx?.data &&
        typeof ctx.data === "object" &&
        "token" in (ctx.data as Record<string, unknown>)
      ) {
        const token = (ctx.data as Record<string, unknown>).token;
        if (typeof token === "string" && token) {
          document.cookie = `txparts_session=${token}; path=/; SameSite=Lax`;
        }
      }
    },
  },
});

export const {
  signIn,
  signOut,
  useSession,
  twoFactor: twoFactorActions,
} = authClient;
