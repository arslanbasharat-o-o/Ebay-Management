import { test as base, expect, Page, APIRequestContext, BrowserContext } from "@playwright/test";
import * as crypto from "crypto";
import process from "node:process";
import { z } from "zod";
import { getTestEnv } from "../../support/env";

export type Role =
  | "ADMIN"
  | "MANAGER"
  | "EBAY_STAFF"
  | "WAREHOUSE_STAFF"
  | "VIEW_ONLY";

export interface TestUser {
  role: Role;
  email: string;
  password: string;
  totpSecret: string;
  assignedAccounts?: string[];
  assignedLocation?: string;
  unassignedAccountId?: string;
  name: string;
}

const roles = [
  "ADMIN",
  "MANAGER",
  "EBAY_STAFF",
  "WAREHOUSE_STAFF",
  "VIEW_ONLY",
] as const;

const testUserSchema = z.object({
  role: z.enum(roles),
  email: z.string().email(),
  password: z.string().min(1),
  totpSecret: z.string().min(1),
  assignedAccounts: z.array(z.string()).optional(),
  assignedLocation: z.string().optional(),
  unassignedAccountId: z.string().min(1).optional(),
  name: z.string().min(1),
});

const testUsersSchema = z.record(z.enum(roles), testUserSchema);
const encodedTestUsers = getTestEnv("E2E_TEST_USERS_JSON");
let decodedTestUsers: unknown;

try {
  decodedTestUsers = JSON.parse(encodedTestUsers);
} catch {
  throw new Error("E2E_TEST_USERS_JSON must contain valid JSON");
}

const parsedTestUsers = testUsersSchema.safeParse(decodedTestUsers);
if (!parsedTestUsers.success) {
  throw new Error(`Invalid E2E_TEST_USERS_JSON: ${parsedTestUsers.error.message}`);
}

const testUsers: Partial<Record<Role, TestUser>> = parsedTestUsers.data;
for (const role of roles) {
  const user = testUsers[role];
  if (!user || user.role !== role) {
    throw new Error(`E2E_TEST_USERS_JSON must define a matching ${role} persona`);
  }
}

function hasAllRoleUsers(users: Partial<Record<Role, TestUser>>): users is Record<Role, TestUser> {
  return roles.every((role) => users[role] !== undefined);
}

if (!hasAllRoleUsers(testUsers)) {
  throw new Error("E2E_TEST_USERS_JSON must define all role personas");
}

const ebayOperator = testUsers.EBAY_STAFF;
if (
  !ebayOperator.assignedAccounts?.length ||
  !ebayOperator.unassignedAccountId ||
  ebayOperator.assignedAccounts.includes(ebayOperator.unassignedAccountId)
) {
  throw new Error(
    "The eBay operator persona must have assigned accounts and an existing unassignedAccountId"
  );
}

export const TEST_USERS = testUsers;
export const E2E_BASE_URL = getTestEnv("E2E_BASE_URL");
const requestOrigin = new URL(E2E_BASE_URL).origin;
const cookieDomain = new URL(E2E_BASE_URL).hostname;
const isSecureCookie = new URL(E2E_BASE_URL).protocol === "https:";
let clientIpSequence = 0;

/** Supplies distinct documentation-range IPs so auth rate limits are isolated per test. */
export function nextE2eClientIp(): string {
  clientIpSequence += 1;
  return `198.51.100.${((process.pid + clientIpSequence - 1) % 254) + 1}`;
}

export async function setE2eClientIp(page: Page): Promise<void> {
  await page.context().setExtraHTTPHeaders({
    "x-test-suite": "ebay-rma-e2e",
    "x-forwarded-for": nextE2eClientIp(),
  });
}

/**
 * Base32 decoding helper for RFC 6238 TOTP calculation.
 */
function base32Decode(base32: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const cleaned = base32.toUpperCase().replace(/=+$/, "").replace(/\s+/g, "");
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];

  for (let i = 0; i < cleaned.length; i++) {
    const char = cleaned[i] ?? "";
    const idx = alphabet.indexOf(char);
    if (idx === -1) {
      throw new Error(`Invalid base32 character: ${char}`);
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/**
 * Deterministic RFC 6238 TOTP generator.
 * @param secret Base32-encoded secret key
 * @param timeOffsetSeconds Offset relative to current Unix time (default: 0)
 * @param step Window step in seconds (default: 30)
 * @param digits Number of digits in generated code (default: 6)
 */
export function generateTotp(
  secret: string,
  timeOffsetSeconds = 0,
  step = 30,
  digits = 6
): string {
  const key = base32Decode(secret);
  const epoch = Math.floor(Date.now() / 1000) + timeOffsetSeconds;
  const counter = Math.floor(epoch / step);

  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigInt64BE(BigInt(counter));

  const hmac = crypto.createHmac("sha1", key);
  hmac.update(counterBuf);
  const hash = hmac.digest();

  const lastByte = hash[hash.length - 1] ?? 0;
  const offset = lastByte & 0xf;
  const b0 = hash[offset] ?? 0;
  const b1 = hash[offset + 1] ?? 0;
  const b2 = hash[offset + 2] ?? 0;
  const b3 = hash[offset + 3] ?? 0;

  const binary =
    ((b0 & 0x7f) << 24) |
    ((b1 & 0xff) << 16) |
    ((b2 & 0xff) << 8) |
    (b3 & 0xff);

  const code = (binary % Math.pow(10, digits)).toString().padStart(digits, "0");
  return code;
}

export interface LoginOptions {
  invalidPassword?: boolean;
  invalidTotp?: boolean;
  expiredTotp?: boolean;
  tamperedTotp?: string;
  expectedRedirect?: string;
}

/**
 * Performs complete UI authentication flow including password submission and mandatory TOTP 2FA.
 */
export async function loginViaUI(
  page: Page,
  user: TestUser,
  options: LoginOptions = {}
): Promise<void> {
  await setE2eClientIp(page);
  await page.goto("/login");
  await page.waitForLoadState("domcontentloaded");

  // Fill email and password credentials using fill
  const emailInput = page.locator('input#email, input[name="email"]').first();
  await emailInput.waitFor({ state: "visible", timeout: 10000 });
  await emailInput.fill(user.email);

  const passwordInput = page.locator('input#password, input[name="password"]').first();
  await passwordInput.fill(options.invalidPassword ? "WrongPassword123!" : user.password);

  // Click login submit
  const submitButton = page.locator('button[type="submit"]').first();
  await submitButton.click();

  if (options.invalidPassword) {
    // Expect error feedback on page
    return;
  }

  // Mandatory TOTP 2FA prompt
  await page.waitForURL(/(\/2fa|\/two-factor|\/verify)/, { timeout: 10000 });
  await page.waitForLoadState("domcontentloaded");
  await page.waitForTimeout(600);

  let totpCode: string;
  if (options.tamperedTotp) {
    totpCode = options.tamperedTotp;
  } else if (options.invalidTotp) {
    totpCode = "000000";
  } else if (options.expiredTotp) {
    totpCode = generateTotp(user.totpSecret, -120); // 2 minutes expired
  } else {
    totpCode = generateTotp(user.totpSecret);
  }

  // Locate TOTP input field
  const totpInput = page.locator('input#code, input[name="code"], input[name="totp"]').first();
  await totpInput.waitFor({ state: "visible", timeout: 10000 });
  await totpInput.click();
  for (const digit of totpCode) {
    await page.keyboard.press(digit);
  }
  await page.waitForTimeout(200);

  const verifyButton = page.locator('button[type="submit"]:has-text("Verify"), button[type="submit"]').first();
  await expect(verifyButton).toBeEnabled({ timeout: 5000 });
  await verifyButton.click();

  if (options.invalidTotp || options.expiredTotp || options.tamperedTotp) {
    return;
  }

  // Verify successful redirection into the authenticated application shell
  const targetUrl = options.expectedRedirect || "/";
  await page.waitForURL(
    (url) => {
      if (url.pathname.includes("/2fa") || url.pathname.includes("/login")) {
        return false;
      }
      if (targetUrl === "/") {
        return url.pathname === "/" || url.pathname === "/dashboard";
      }
      return url.pathname === targetUrl || url.pathname.startsWith(targetUrl);
    },
    { timeout: 15000 }
  );
}

/**
 * Parses Set-Cookie headers into a strict RFC-compliant Cookie request header.
 */
export function parseCookieHeader(...headers: (string | string[] | undefined)[]): string {
  const map = new Map<string, string>();
  for (const h of headers) {
    if (!h) continue;
    const items = Array.isArray(h) ? h : [h];
    for (const item of items) {
      const lines = item.split(/\r?\n/);
      for (const line of lines) {
        const parts = line.split(";");
        const first = parts[0]?.trim();
        if (first && first.includes("=")) {
          const eqIdx = first.indexOf("=");
          const k = first.slice(0, eqIdx).trim();
          const v = first.slice(eqIdx + 1).trim();
          if (
            k &&
            !["path", "expires", "domain", "samesite", "httponly", "secure", "max-age"].includes(k.toLowerCase())
          ) {
            map.set(k, v);
          }
        }
      }
    }
  }
  return Array.from(map.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
}

/**
 * Performs fast API-based authentication and returns session cookies.
 */
export async function loginViaApi(
  request: APIRequestContext,
  user: TestUser
): Promise<{ sessionCookie: string; rawCookies: string[] }> {
  const clientIp = nextE2eClientIp();

  // Step 1: Sign in with email and password
  const loginRes = await request.post("/api/auth/sign-in/email", {
    data: {
      email: user.email,
      password: user.password,
    },
    headers: {
      origin: requestOrigin,
      "x-forwarded-for": clientIp,
    },
  });

  if (!loginRes.ok()) {
    throw new Error(`E2E password sign-in failed with HTTP ${loginRes.status()}`);
  }

  const loginSetCookie = loginRes.headers()["set-cookie"];
  const loginCookieStr = Array.isArray(loginSetCookie) ? loginSetCookie.join("\n") : (loginSetCookie || "");
  const tfMatch = loginCookieStr.match(/better-auth\.two_factor=([^;\r\n]+)/);
  const twoFactorCookie = tfMatch ? tfMatch[0].trim() : "";
  if (!twoFactorCookie) {
    throw new Error("E2E password sign-in did not issue the expected two-factor challenge cookie");
  }

  // Step 2: TOTP 2FA verification via verify-totp endpoint
  const totpCode = generateTotp(user.totpSecret);
  const verifyRes = await request.post("/api/auth/two-factor/verify-totp", {
    data: {
      code: totpCode,
    },
    headers: {
      cookie: twoFactorCookie,
      origin: requestOrigin,
      "x-forwarded-for": clientIp,
    },
  });

  if (!verifyRes.ok()) {
    throw new Error(`E2E TOTP verification failed with HTTP ${verifyRes.status()}`);
  }

  const verifySetCookie = verifyRes.headers()["set-cookie"];
  const verifyCookieStr = Array.isArray(verifySetCookie) ? verifySetCookie.join("\n") : (verifySetCookie || "");
  const signedMatch = verifyCookieStr.match(/((?:__Secure-)?better-auth\.session_token)=([^;\r\n]+)/);
  const sessionCookieName = signedMatch?.[1];
  const signedCookieValue = signedMatch?.[2]?.trim();
  if (!sessionCookieName || !signedCookieValue) {
    throw new Error("E2E TOTP verification did not issue a signed session cookie");
  }
  const sessionCookie = `${sessionCookieName}=${signedCookieValue}`;

  const rawCookies = [sessionCookie];

  return {
    sessionCookie,
    rawCookies,
  };
}

/**
 * Fast API-based session injection into BrowserContext for business workflow tests.
 */
export async function authenticateContext(
  context: BrowserContext,
  user: TestUser,
  request: APIRequestContext
): Promise<void> {
  const { sessionCookie, rawCookies } = await loginViaApi(request, user);

  const signedMatch = sessionCookie.match(/((?:__Secure-)?better-auth\.session_token)=([^;\r\n]+)/);
  const sessionCookieName = signedMatch?.[1];
  const signedCookieValue = signedMatch?.[2];
  if (!sessionCookieName || !signedCookieValue) {
    throw new Error("E2E session cookie was not a signed Better Auth cookie");
  }

  const cookiesToSet: Array<{
    name: string;
    value: string;
    domain: string;
    path: string;
    httpOnly: boolean;
    sameSite: "Lax" | "Strict" | "None";
    secure: boolean;
  }> = [];

  cookiesToSet.push({
    name: sessionCookieName,
    value: signedCookieValue,
    domain: cookieDomain,
    path: "/",
    httpOnly: true,
    sameSite: "Lax",
    secure: isSecureCookie || sessionCookieName.startsWith("__Secure-"),
  });

  for (const cookieStr of rawCookies) {
    if (!cookieStr) continue;
    const individualCookies = cookieStr.split(/,(?=[a-zA-Z0-9_\-]+=[^;]+)/g);
    for (const indiv of individualCookies) {
      const parts = indiv.split(";");
      const nameVal = parts[0]?.trim();
      if (!nameVal) continue;
      const eqIdx = nameVal.indexOf("=");
      if (eqIdx === -1) continue;
      const name = nameVal.slice(0, eqIdx).trim();
      const value = nameVal.slice(eqIdx + 1).trim();
      if (
        name &&
        value &&
        (name === "better-auth.session_token" || name === "__Secure-better-auth.session_token") &&
        !cookiesToSet.some((c) => c.name === name)
      ) {
        cookiesToSet.push({
          name,
          value,
          domain: cookieDomain,
          path: "/",
          httpOnly: true,
          sameSite: "Lax",
          secure: isSecureCookie,
        });
      }
    }
  }
  await context.addCookies(cookiesToSet);
}

/**
 * Custom Playwright test fixture definitions.
 */
export interface AuthFixtures {
  adminPage: Page;
  opsPage: Page;
  ebayOperatorPage: Page;
  receivingPage: Page;
  inspectorPage: Page;
  inventoryPage: Page;
  shippingPage: Page;
  viewerPage: Page;
  totpHelper: {
    generateValid: (secret?: string) => string;
    generateExpired: (secret?: string) => string;
    generateInvalid: () => string;
  };
}

export const authTest = base.extend<AuthFixtures>({
  totpHelper: async ({}, use) => {
    await use({
      generateValid: (secret = TEST_USERS.ADMIN.totpSecret) => generateTotp(secret),
      generateExpired: (secret = TEST_USERS.ADMIN.totpSecret) => generateTotp(secret, -120),
      generateInvalid: () => "000000",
    });
  },

  adminPage: async ({ page, context, request }, use) => {
    await authenticateContext(context, TEST_USERS.ADMIN, request);
    await page.goto("/");
    await use(page);
  },

  opsPage: async ({ page, context, request }, use) => {
    await authenticateContext(context, TEST_USERS.MANAGER, request);
    await page.goto("/");
    await use(page);
  },

  ebayOperatorPage: async ({ page, context, request }, use) => {
    await authenticateContext(context, TEST_USERS.EBAY_STAFF, request);
    await page.goto("/");
    await use(page);
  },

  receivingPage: async ({ page, context, request }, use) => {
    await authenticateContext(context, TEST_USERS.WAREHOUSE_STAFF, request);
    await page.goto("/");
    await use(page);
  },

  inspectorPage: async ({ page, context, request }, use) => {
    await authenticateContext(context, TEST_USERS.WAREHOUSE_STAFF, request);
    await page.goto("/");
    await use(page);
  },

  inventoryPage: async ({ page, context, request }, use) => {
    await authenticateContext(context, TEST_USERS.MANAGER, request);
    await page.goto("/");
    await use(page);
  },

  shippingPage: async ({ page, context, request }, use) => {
    await authenticateContext(context, TEST_USERS.WAREHOUSE_STAFF, request);
    await page.goto("/");
    await use(page);
  },

  viewerPage: async ({ page, context, request }, use) => {
    await authenticateContext(context, TEST_USERS.VIEW_ONLY, request);
    await page.goto("/");
    await use(page);
  },
});
