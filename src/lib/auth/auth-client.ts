import { createAuthClient } from "better-auth/react";
import { twoFactorClient } from "better-auth/client/plugins";
import { passkeyClient } from "@better-auth/passkey/client";

function getBaseUrl(): string {
  if (typeof window !== "undefined") {
    return window.location.origin;
  }

  return process.env.NEXT_PUBLIC_APP_URL || "https://ebay.txparts.io";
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
    passkeyClient(),
  ],
});

export const {
  signIn,
  signOut,
  useSession,
  twoFactor: twoFactorActions,
  passkey: passkeyActions,
} = authClient;
