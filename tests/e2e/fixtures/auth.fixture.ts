import { test as base, Page, APIRequestContext, BrowserContext } from "@playwright/test";
import * as crypto from "crypto";

export type Role =
  | "SUPER_ADMIN"
  | "OPERATIONS_MANAGER"
  | "EBAY_ACCOUNT_OPERATOR"
  | "RECEIVING_OPERATOR"
  | "INSPECTOR"
  | "INVENTORY_CONTROLLER"
  | "SHIPPING_OPERATOR"
  | "VIEWER_AUDITOR";

export interface TestUser {
  role: Role;
  email: string;
  password: string;
  totpSecret: string;
  assignedAccounts?: string[];
  assignedLocation?: string;
  name: string;
}

/**
 * Authoritative 8-role test user personas matching enterprise seed dataset.
 */
export const TEST_USERS: Record<Role, TestUser> = {
  SUPER_ADMIN: {
    role: "SUPER_ADMIN",
    email: "admin@txparts.internal",
    password: "EnterpriseDemo2026!",
    totpSecret: "JBSWY3DPEHPK3PXP",
    name: "System Super Administrator",
  },
  OPERATIONS_MANAGER: {
    role: "OPERATIONS_MANAGER",
    email: "ops.manager@txparts.internal",
    password: "EnterpriseDemo2026!",
    totpSecret: "JBSWY3DPEHPK3PXP",
    name: "Operations Lead Manager",
  },
  EBAY_ACCOUNT_OPERATOR: {
    role: "EBAY_ACCOUNT_OPERATOR",
    email: "ebay.operator1@txparts.internal",
    password: "EnterpriseDemo2026!",
    totpSecret: "JBSWY3DPEHPK3PXP",
    assignedAccounts: ["TXParts-Direct", "TXParts-OLED-Depot"],
    name: "Primary eBay Return Operator",
  },
  RECEIVING_OPERATOR: {
    role: "RECEIVING_OPERATOR",
    email: "receiving.dock@txparts.internal",
    password: "EnterpriseDemo2026!",
    totpSecret: "JBSWY3DPEHPK3PXP",
    assignedLocation: "RCV-DOCK-1",
    name: "Dock Receiving Specialist",
  },
  INSPECTOR: {
    role: "INSPECTOR",
    email: "inspector.tech@txparts.internal",
    password: "EnterpriseDemo2026!",
    totpSecret: "JBSWY3DPEHPK3PXP",
    assignedLocation: "INSP-BAY-A",
    name: "Hardware Inspection Technician",
  },
  INVENTORY_CONTROLLER: {
    role: "INVENTORY_CONTROLLER",
    email: "inventory.controller@txparts.internal",
    password: "EnterpriseDemo2026!",
    totpSecret: "JBSWY3DPEHPK3PXP",
    name: "Senior Inventory Controller",
  },
  SHIPPING_OPERATOR: {
    role: "SHIPPING_OPERATOR",
    email: "shipping.lead@txparts.internal",
    password: "EnterpriseDemo2026!",
    totpSecret: "JBSWY3DPEHPK3PXP",
    assignedLocation: "SHIP-STAGE-01",
    name: "Outbound Dispatch Lead",
  },
  VIEWER_AUDITOR: {
    role: "VIEWER_AUDITOR",
    email: "auditor@txparts.internal",
    password: "EnterpriseDemo2026!",
    totpSecret: "JBSWY3DPEHPK3PXP",
    name: "Compliance & Security Auditor",
  },
};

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
  await totpInput.fill(totpCode);

  const verifyButton = page.locator('button[type="submit"]:has-text("Verify"), button[type="submit"]').first();
  await verifyButton.click();

  if (options.invalidTotp || options.expiredTotp || options.tamperedTotp) {
    return;
  }

  // Verify successful redirection into the authenticated application shell
  const targetUrl = options.expectedRedirect || "/";
  await page.waitForURL(new RegExp(targetUrl === "/" ? "(\/|\/dashboard)" : targetUrl), { timeout: 15000 });
}

/**
 * Performs fast API-based authentication and returns session cookies.
 */
export async function loginViaApi(
  request: APIRequestContext,
  user: TestUser
): Promise<{ sessionCookie: string; rawCookies: string[] }> {
  // Step 1: Sign in with email and password
  const loginRes = await request.post("/api/auth/sign-in/email", {
    data: {
      email: user.email,
      password: user.password,
    },
    headers: {
      origin: "http://localhost:3000",
    },
  });

  const loginCookies = loginRes.headers()["set-cookie"] || "";
  const rawCookies = Array.isArray(loginCookies) ? loginCookies : [loginCookies];

  // Extract better-auth.two_factor cookie
  const twoFactorCookie =
    rawCookies.find((c) => c.includes("better-auth.two_factor"))?.split(";")[0] ||
    rawCookies.join("; ");

  // Step 2: TOTP 2FA verification via verify-totp endpoint
  const totpCode = generateTotp(user.totpSecret);
  const verifyRes = await request.post("/api/auth/two-factor/verify-totp", {
    data: {
      code: totpCode,
    },
    headers: {
      cookie: twoFactorCookie,
      origin: "http://localhost:3000",
    },
  });

  const verifyData = (await verifyRes.json().catch(() => ({}))) as { token?: string };
  const cleanToken = verifyData?.token || "";

  const finalCookies = verifyRes.headers()["set-cookie"] || "";
  const finalCookiesArr = Array.isArray(finalCookies) ? finalCookies : [finalCookies];
  const allCookies = rawCookies.concat(finalCookiesArr);

  const cookieHeader = cleanToken
    ? `better-auth.session_token=${cleanToken}; txparts_session=${cleanToken}`
    : allCookies.join("; ");

  return {
    sessionCookie: cookieHeader,
    rawCookies: [
      `better-auth.session_token=${cleanToken}`,
      `txparts_session=${cleanToken}`,
      ...allCookies,
    ],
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

  // Extract tokens
  const cleanTokenMatch = sessionCookie.match(/better-auth\.session_token=([^;]+)/);
  const tokenVal = cleanTokenMatch?.[1] || "";

  const cookiesToSet: Array<{
    name: string;
    value: string;
    domain: string;
    path: string;
    httpOnly: boolean;
    sameSite: "Lax" | "Strict" | "None";
  }> = [];

  if (tokenVal) {
    cookiesToSet.push(
      {
        name: "better-auth.session_token",
        value: tokenVal,
        domain: "localhost",
        path: "/",
        httpOnly: true,
        sameSite: "Lax",
      },
      {
        name: "txparts_session",
        value: tokenVal,
        domain: "localhost",
        path: "/",
        httpOnly: true,
        sameSite: "Lax",
      }
    );
  }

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
      if (name && value && !cookiesToSet.some((c) => c.name === name)) {
        cookiesToSet.push({
          name,
          value,
          domain: "localhost",
          path: "/",
          httpOnly: true,
          sameSite: "Lax",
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
      generateValid: (secret = TEST_USERS.SUPER_ADMIN.totpSecret) => generateTotp(secret),
      generateExpired: (secret = TEST_USERS.SUPER_ADMIN.totpSecret) => generateTotp(secret, -120),
      generateInvalid: () => "000000",
    });
  },

  adminPage: async ({ page, context, request }, use) => {
    await authenticateContext(context, TEST_USERS.SUPER_ADMIN, request);
    await page.goto("/");
    await use(page);
  },

  opsPage: async ({ page, context, request }, use) => {
    await authenticateContext(context, TEST_USERS.OPERATIONS_MANAGER, request);
    await page.goto("/");
    await use(page);
  },

  ebayOperatorPage: async ({ page, context, request }, use) => {
    await authenticateContext(context, TEST_USERS.EBAY_ACCOUNT_OPERATOR, request);
    await page.goto("/");
    await use(page);
  },

  receivingPage: async ({ page, context, request }, use) => {
    await authenticateContext(context, TEST_USERS.RECEIVING_OPERATOR, request);
    await page.goto("/");
    await use(page);
  },

  inspectorPage: async ({ page, context, request }, use) => {
    await authenticateContext(context, TEST_USERS.INSPECTOR, request);
    await page.goto("/");
    await use(page);
  },

  inventoryPage: async ({ page, context, request }, use) => {
    await authenticateContext(context, TEST_USERS.INVENTORY_CONTROLLER, request);
    await page.goto("/");
    await use(page);
  },

  shippingPage: async ({ page, context, request }, use) => {
    await authenticateContext(context, TEST_USERS.SHIPPING_OPERATOR, request);
    await page.goto("/");
    await use(page);
  },

  viewerPage: async ({ page, context, request }, use) => {
    await authenticateContext(context, TEST_USERS.VIEWER_AUDITOR, request);
    await page.goto("/");
    await use(page);
  },
});
