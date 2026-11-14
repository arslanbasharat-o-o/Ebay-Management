import { createAuthClient } from "better-auth/react";
import { twoFactorClient } from "better-auth/client/plugins";

function getBaseUrl(): string {
  if (typeof window !== "undefined") {
    return window.location.origin;
  }

  const baseUrl = process.env.NEXT_PUBLIC_APP_URL;
  if (!baseUrl) {
    throw new Error("Missing required environment variable: NEXT_PUBLIC_APP_URL");
  }
  return baseUrl;
}

if (typeof document !== "undefined") {
  document.cookie = "txparts_session=; Path=/; Max-Age=0; SameSite=Lax";
}

export const authClient = createAuthClient({
  baseURL: getBaseUrl(),
  plugins: [
    twoFactorClient({
      onTwoFactorRedirect: () => {
        if (typeof window !== "undefined") {
          window.location.href = "/2fa/verify";
        }
      },
    }),
  ],
});

export const {
  signIn,
  signOut,
  useSession,
  twoFactor: twoFactorActions,
} = authClient;
