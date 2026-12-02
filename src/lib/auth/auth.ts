import { APIError, betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { twoFactor } from "better-auth/plugins";
import { passkey } from "@better-auth/passkey";
import * as argon2 from "argon2";
import { db } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { getRequiredEnv } from "@/lib/config/env";
import { hashPassword } from "./password";

const betterAuthUrl = getRequiredEnv("BETTER_AUTH_URL");
const betterAuthOrigin = new URL(betterAuthUrl);

export const auth = betterAuth({
  database: drizzleAdapter(db, {
    provider: "pg",
    schema: {
      user: schema.users,
      session: schema.sessions,
      account: schema.accounts,
      verification: schema.verifications,
      twoFactor: schema.twoFactorTable,
      passkey: schema.passkeys,
    },
  }),
  appName: "eBay Management",
  baseURL: betterAuthUrl,
  secret: getRequiredEnv("BETTER_AUTH_SECRET"),

  // No public signup: an administrator creates every account.
  signUp: {
    enabled: false,
  },

  emailAndPassword: {
    enabled: true,
    disableSignUp: true, // Native Better Auth configuration to disable public email/password registration
    requireEmailVerification: false,
    password: {
      hash: async (password: string) => {
        return hashPassword(password);
      },
      verify: async ({ password, hash }: { password: string; hash: string }) => {
        return argon2.verify(hash, password);
      },
    },
  },

  // Keep credential brute-force protection active in CI and non-production
  // deployments as well as production.
  rateLimit: {
    enabled: true,
  },

  plugins: [
    twoFactor({
      issuer: "eBay Management",
      otpOptions: {
        period: 30, // 30-second RFC 6238 time step
        window: 1, // +/- 1 step window for network/clock tolerance
      },
      backupCodes: {
        amount: 10,
        length: 10,
      },
    }),
    passkey({
      rpID: betterAuthOrigin.hostname,
      rpName: "eBay Management",
      origin: betterAuthOrigin.origin,
    }),
  ],

  advanced: {
    cookies: {
      session_token: {
        attributes: {
          httpOnly: true,
          secure:
            process.env.NODE_ENV === "production" ||
            betterAuthUrl.startsWith("https://"),
          sameSite: "lax",
          path: "/",
        },
      },
    },
  },

  session: {
    expiresIn: 12 * 60 * 60, // 12 hours absolute maximum lifetime (43,200 seconds)
    updateAge: 60, // Throttle DB activity timestamp updates to 60s
    cookieCache: {
      enabled: false, // Always validate server-side against DB and Redis
    },
  },

  databaseHooks: {
    session: {
      create: {
        before: async (session) => {
          const user = await db.query.users.findFirst({
            where: (u, { eq }) => eq(u.id, session.userId),
            columns: { id: true, status: true },
          });
          if (!user || user.status !== "ACTIVE") {
            throw new APIError("FORBIDDEN", {
              message: "Your account is inactive. Contact an administrator.",
            });
          }
          return { data: session };
        },
        after: async (session) => {
          try {
            const user = await db.query.users.findFirst({
              where: (u, { eq }) => eq(u.id, session.userId),
            });
            if (user) {
              const { recordAuditLog } = await import("@/lib/audit/logger");
              await recordAuditLog({
                actorId: user.id,
                actorEmail: user.email,
                actorRole: user.role,
                action: "USER_LOGIN",
                entityType: "AUTH",
                entityId: user.id,
                metadata: {
                  sessionId: session.id,
                },
                requestIp: session.ipAddress || "unknown",
                userAgent: session.userAgent || "unknown",
              });
            }
          } catch (e) {
            console.error("[AUTH_HOOK] Failed to record login audit log:", e);
          }
        },
      },
      delete: {
        before: async (session) => {
          try {
            if (session?.userId) {
              const user = await db.query.users.findFirst({
                where: (u, { eq }) => eq(u.id, session.userId),
              });
              if (user) {
                const { recordAuditLog } = await import("@/lib/audit/logger");
                await recordAuditLog({
                  actorId: user.id,
                  actorEmail: user.email,
                  actorRole: user.role,
                  action: "USER_LOGOUT",
                  entityType: "AUTH",
                  entityId: user.id,
                  metadata: {
                    sessionId: session.id,
                  },
                  requestIp: session.ipAddress || "unknown",
                  userAgent: session.userAgent || "unknown",
                });
              }
            }
          } catch (e) {
            console.error("[AUTH_HOOK] Failed to record logout audit log:", e);
          }
        },
      },
    },
  },
});

export type Auth = typeof auth;
