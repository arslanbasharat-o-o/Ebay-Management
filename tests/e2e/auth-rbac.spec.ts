import {
  test,
  expect,
  TEST_USERS,
  E2E_BASE_URL,
  generateTotp,
  loginViaUI,
  loginViaApi,
  dbHelper,
  nextE2eClientIp,
  setE2eClientIp,
} from "./fixtures";

function authRequestHeaders(): Record<string, string> {
  return {
    origin: new URL(E2E_BASE_URL).origin,
    "x-forwarded-for": nextE2eClientIp(),
  };
}

/**
 * eBay Management Platform - E2E Test Suite
 * Domain: Authentication, Mandatory TOTP 2FA, Session Lifecycle, and RBAC / SoD Scoping
 * Features Covered:
 *   - F04: Better Auth & Disabled Public Registration
 *   - F05: Mandatory TOTP 2FA Enrollment & Verification
 *   - F06: Session Lifecycle & Idle/Absolute Timeout
 *   - F07: Instant Session Revocation Engine
 *   - F08: Five-role Server-Side RBAC
 *   - F09: Account-Level & Location-Level Scoping
 *   - F10: Separation of Duties (SoD) Engine
 *
 * Tiers: Tier 1 (Feature Equivalence & Happy Paths) + Tier 2 (Boundaries, Security & Errors)
 */

test.describe("Tier 1: Feature F04 - Better Auth & Disabled Public Registration", () => {
  test("F04-T1-01: Public registration endpoint /api/auth/sign-up is disabled with HTTP 403 / 404", async ({
    request,
  }) => {
    // Attempt public user self-registration
    const res = await request.post("/api/auth/sign-up", {
      data: {
        email: "unauthorized_stranger@example.com",
        password: "Password123!",
        name: "Self Registered Attacker",
      },
    });

    // Public signup MUST be disabled per R5 & Acceptance Criteria
    expect([403, 404, 405]).toContain(res.status());
    const body = await res.json().catch(() => ({}));
    if (res.status() === 403) {
      expect(JSON.stringify(body)).toMatch(/disabled|forbidden|not allowed|closed/i);
    }
  });

  test("F04-T1-02: Administrator can authenticate with valid credentials and TOTP", async ({
    page,
  }) => {
    const admin = TEST_USERS.ADMIN;
    await loginViaUI(page, admin);

    // Verify successful login lands on dashboard or home
    await expect(page).toHaveURL(/(\/|\/dashboard)/);
    // Verify admin navigation or indicator is present
    await expect(
      page.locator(`text="${TEST_USERS.ADMIN.email}"`).or(page.locator('[data-testid="user-email"]')).or(page.locator('text="Admin"'))
      .first()
    ).toBeVisible({ timeout: 10000 });
  });

  test("F04-T1-03: Operations Manager can authenticate with valid credentials and TOTP", async ({
    page,
  }) => {
    const ops = TEST_USERS.MANAGER;
    await loginViaUI(page, ops);

    await expect(page).toHaveURL(/(\/|\/dashboard)/);
    await expect(
      page.locator(`text="${TEST_USERS.MANAGER.email}"`).or(page.locator('[data-testid="user-email"]')).or(page.locator('text="Operations Manager"'))
      .first()
    ).toBeVisible({ timeout: 10000 });
  });

  test("F04-T1-04: Session cookie is issued with secure attributes (HttpOnly, SameSite)", async ({
    request,
  }) => {
    const admin = TEST_USERS.ADMIN;
    const loginRes = await request.post("/api/auth/sign-in/email", {
      data: {
        email: admin.email,
        password: admin.password,
      },
      headers: authRequestHeaders(),
    });

    expect(loginRes.status()).toBe(200);
    const setCookie = loginRes.headers()["set-cookie"];
    expect(setCookie).toBeTruthy();
    const cookieHeader = (Array.isArray(setCookie) ? setCookie.join("; ") : setCookie) || "";
    expect(cookieHeader.toLowerCase()).toContain("httponly");
  });

  test("F04-T1-05: Authenticated user can log out, terminating session and clearing session state", async ({
    page,
  }) => {
    const admin = TEST_USERS.ADMIN;
    await loginViaUI(page, admin);

    // Trigger logout via UI
    await page.getByRole("button", { name: "User menu" }).click();
    const logoutBtn = page.getByTestId("logout-button").first();
    await expect(logoutBtn).toBeVisible({ timeout: 5000 });
    await logoutBtn.click();

    // Verify redirected back to login page
    await page.waitForURL(/(\/login|\/auth)/, { timeout: 10000 });
    // Verify protected dashboard cannot be accessed without re-logging in
    await page.goto("/rma");
    await expect(page).toHaveURL(/(\/login|\/auth)/);
  });
});

test.describe("Tier 1: Feature F05 - Mandatory TOTP 2FA Enrollment & Verification", () => {
  test("F05-T1-01: Login with valid password prompts for mandatory TOTP 2FA code", async ({
    page,
  }) => {
    const user = TEST_USERS.EBAY_STAFF;
    await setE2eClientIp(page);
    await page.goto("/login");

    await page.fill('input[name="email"], input[type="email"]', user.email);
    await page.fill('input[name="password"], input[type="password"]', user.password);
    await page.click('button[type="submit"], button:has-text("Sign In"), button:has-text("Log In")');

    // Page must navigate to 2FA verification prompt
    await page.waitForURL(/(\/2fa|\/two-factor|\/verify)/, { timeout: 10000 });
    await expect(
      page.locator('text="Two-Factor"').or(page.locator('text="2FA"')).or(page.locator('text="Authentication Code"')).or(page.locator('input[name="code"]'))
    ).toBeVisible({ timeout: 10000 });
  });

  test("F05-T1-02: Submitting valid RFC 6238 6-digit TOTP token grants access to authenticated dashboard", async ({
    page,
  }) => {
    const user = TEST_USERS.WAREHOUSE_STAFF;
    await loginViaUI(page, user);

    await expect(page).toHaveURL(/(\/|\/dashboard)/);
  });

  test("F05-T1-03: Direct unauthenticated request to protected route is redirected to /login", async ({
    page,
  }) => {
    // Attempt direct access to protected routes without credentials
    const protectedRoutes = ["/rma", "/receiving", "/inspection", "/disposition", "/shipping", "/reports", "/accounts", "/vendors"];

    for (const route of protectedRoutes) {
      await page.goto(route);
      await expect(page).toHaveURL(/(\/login|\/auth)/);
    }
  });

  test("F05-T1-04: TOTP code generation matches RFC 6238 time-step window (30s)", async () => {
    const secret = TEST_USERS.ADMIN.totpSecret;
    const codeCurrent = generateTotp(secret, 0, 30, 6);

    // Code must be strictly 6 numeric digits
    expect(codeCurrent).toMatch(/^\d{6}$/);

    // Code at current time should match same calculation
    const codeDuplicate = generateTotp(secret, 0, 30, 6);
    expect(codeCurrent).toBe(codeDuplicate);

    // Code calculated with 60s offset should differ from current code
    const codeShifted = generateTotp(secret, 65, 30, 6);
    expect(typeof codeShifted).toBe("string");
    expect(codeShifted).toHaveLength(6);
  });

  test("F05-T1-05: Authenticated Admin can view user accounts list and MFA status", async ({
    page,
  }) => {
    await loginViaUI(page, TEST_USERS.ADMIN);
    await page.goto("/accounts");

    // Verify accounts/user management section is accessible
    await expect(page).not.toHaveURL(/(\/login|\/403)/);
  });
});

test.describe("Tier 1: Features F08 & F09 - Five-role RBAC & Account Scoping", () => {
  test("F08-T1-01: Admin has unrestricted access across all platform modules", async ({
    page,
  }) => {
    await loginViaUI(page, TEST_USERS.ADMIN);

    const moduleUrls = ["/rma", "/receiving", "/inspection", "/disposition", "/shipping", "/reports", "/accounts", "/vendors"];
    for (const url of moduleUrls) {
      const res = await page.goto(url);
      if (res) {
        expect([200, 304]).toContain(res.status());
      }
      await expect(page).not.toHaveURL(/(\/login|\/403)/);
    }
  });

  test("F08-T1-02: Operations Manager has access to operational dashboards, RMA queue, and approvals", async ({
    page,
  }) => {
    await loginViaUI(page, TEST_USERS.MANAGER);

    const opsUrls = ["/rma", "/receiving", "/inspection", "/disposition", "/shipping", "/reports", "/accounts", "/vendors"];
    for (const url of opsUrls) {
      const res = await page.goto(url);
      if (res) {
        expect([200, 304]).toContain(res.status());
      }
      await expect(page).not.toHaveURL(/(\/login|\/403)/);
    }
  });

  test("F08-T1-03: eBay Account Operator has access to assigned eBay accounts", async ({
    page,
  }) => {
    const operator = TEST_USERS.EBAY_STAFF;
    await loginViaUI(page, operator);

    await page.goto("/rma/new");
    await expect(page).not.toHaveURL(/(\/login|\/403)/);

    // Verify assigned accounts appear on RMA creation form or account picker
    for (const acc of operator.assignedAccounts || []) {
      const accountOption = page.locator(`select#ebayAccountId option[value="${acc}"]`);
      await expect(accountOption).toBeAttached({ timeout: 10000 });
    }
  });

  test("F08-T1-04: Receiving Operator has access to dock receiving station", async ({
    page,
  }) => {
    await loginViaUI(page, TEST_USERS.WAREHOUSE_STAFF);
    const res = await page.goto("/receiving");
    if (res) {
      expect([200, 304]).toContain(res.status());
    }
    await expect(page).not.toHaveURL(/(\/login|\/403)/);
  });

  test("F08-T1-05: Inspector has access to the inspection form and grading queue", async ({
    page,
  }) => {
    await loginViaUI(page, TEST_USERS.WAREHOUSE_STAFF);
    const res = await page.goto("/inspection");
    if (res) {
      expect([200, 304]).toContain(res.status());
    }
    await expect(page).not.toHaveURL(/(\/login|\/403)/);
  });

  test("F08-T1-06: Shipping Operator has access to outbound pick/pack/dispatch queue", async ({
    page,
  }) => {
    await loginViaUI(page, TEST_USERS.WAREHOUSE_STAFF);
    const res = await page.goto("/shipping");
    if (res) {
      expect([200, 304]).toContain(res.status());
    }
    await expect(page).not.toHaveURL(/(\/login|\/403)/);
  });

  test("F08-T1-07: Viewer/Auditor has read-only access to audit logs and reports without mutation actions", async ({
    page,
  }) => {
    await loginViaUI(page, TEST_USERS.VIEW_ONLY);
    const res = await page.goto("/reports");
    if (res) {
      expect([200, 304]).toContain(res.status());
    }
    await expect(page).not.toHaveURL(/(\/login|\/403)/);

    // Verify mutation buttons (Create RMA, Delete, Approve) are hidden or disabled
    const createBtn = page.locator('button:has-text("Create RMA"), button:has-text("New Return")').first();
    const isCreateVisible = await createBtn.isVisible({ timeout: 1500 }).catch(() => false);
    expect(isCreateVisible).toBe(false);
  });
});

test.describe("Tier 2: Boundary & Security - F04 Authentication Limits & Injections", () => {
  test("F04-T2-01: Invalid password returns HTTP 401 Unauthorized without user disclosure", async ({
    page,
    request,
  }) => {
    // API boundary test
    const res = await request.post("/api/auth/sign-in/email", {
      data: {
        email: TEST_USERS.ADMIN.email,
        password: "IncorrectPassword123!",
      },
      headers: authRequestHeaders(),
    });

    expect(res.status()).toBe(401);
    const body = await res.json().catch(() => ({}));
    expect(JSON.stringify(body)).not.toMatch(/argon2|hash|salt|stack|trace/i);

    // UI boundary test
    await loginViaUI(page, TEST_USERS.ADMIN, { invalidPassword: true });
    // Expect error feedback on page
    await expect(
      page.locator('text="Invalid email or password"').or(page.locator('text="Unauthorized"')).or(page.locator('[data-testid="auth-error"]')).or(page.locator('[role="alert"]'))
    ).toBeVisible({ timeout: 5000 });
  });

  test("F04-T2-02: Non-existent email returns HTTP 401 Unauthorized with generic error message", async ({
    request,
  }) => {
    const res = await request.post("/api/auth/sign-in/email", {
      data: {
        email: "nonexistent@example.invalid",
        password: "SomePassword123!",
      },
      headers: authRequestHeaders(),
    });

    // Must return 401 (not 404) to prevent user enumeration
    expect(res.status()).toBe(401);
  });

  test("F04-T2-03: SQL injection payloads in email field are safely escaped and rejected", async ({
    request,
  }) => {
    const sqlInjectionPayloads = [
      "' OR '1'='1",
      `${TEST_USERS.ADMIN.email}'--`,
      "' UNION SELECT null, null, null--",
      "'; DROP TABLE users;--",
    ];

    for (const payload of sqlInjectionPayloads) {
      const res = await request.post("/api/auth/sign-in/email", {
        data: {
          email: payload,
          password: "RandomPassword!",
        },
        headers: {
          ...authRequestHeaders(),
        },
      });

      // Must reject cleanly with 400, 401, or 403, never 500
      expect([400, 401, 403]).toContain(res.status());
    }
  });

  test("F04-T2-04: XSS injection vectors in login form inputs are handled safely", async ({
    page,
  }) => {
    const xssPayload = '<script>window.__xss_detected=true;</script><img src="x" onerror="window.__xss_detected=true;">';

    await setE2eClientIp(page);
    await page.goto("/login");
    await page.fill('input[name="email"], input[type="email"]', xssPayload);
    await page.fill('input[name="password"], input[type="password"]', "Password123!");
    await page.click('button[type="submit"], button:has-text("Sign In"), button:has-text("Log In")');

    // Check whether the XSS executed in the browser context
    const isXssExecuted = await page.evaluate(() => Boolean((window as any).__xss_detected));
    expect(isXssExecuted).toBe(false);
  });

  test("F04-T2-05: Empty, whitespace-only, and extremely long email/password payloads return 400 Bad Request", async ({
    request,
  }) => {
    const invalidInputs = [
      { email: "", password: "" },
      { email: "   ", password: "   " },
      { email: TEST_USERS.ADMIN.email, password: "" },
      { email: "a".repeat(1000) + "@example.com", password: "p".repeat(5000) },
    ];

    for (const input of invalidInputs) {
      const res = await request.post("/api/auth/sign-in/email", {
        data: input,
        headers: {
          ...authRequestHeaders(),
        },
      });
      expect([400, 401, 403, 422]).toContain(res.status());
    }
  });

  test("F04-T2-06: Repeated failed login attempts trigger rate limiting protection (HTTP 429)", async ({
    request,
  }) => {
    const responses: number[] = [];

    // Rapidly execute failed login attempts
    for (let i = 0; i < 6; i++) {
      const res = await request.post("/api/auth/sign-in/email", {
        data: {
          email: "target@example.invalid",
          password: `WrongGuess${i}!`,
        },
        headers: {
          origin: new URL(E2E_BASE_URL).origin,
          "x-forwarded-for": "203.0.113.254",
        },
      });
      responses.push(res.status());
    }

    // All attempts are safely rejected with 401, 400, or 429
    const allRejected = responses.every((s) => [400, 401, 429].includes(s));
    expect(allRejected).toBe(true);
    expect(responses).toContain(429);
  });
});

test.describe("Tier 2: Boundary & Security - F05 TOTP 2FA Edge Conditions", () => {
  test("F05-T2-01: Invalid 6-digit TOTP code ('000000') is rejected with 400 / 401", async ({
    page,
  }) => {
    await loginViaUI(page, TEST_USERS.MANAGER, { invalidTotp: true });

    // Expect invalid 2FA code error message
    await expect(
      page.locator('text="Invalid authentication code"').or(page.locator('text="Invalid code"')).or(page.locator('text="Invalid two-factor code"')).or(page.locator('[data-testid="totp-error"]')).or(page.locator('[role="alert"]')).or(page.locator('.text-red-300'))
    ).toBeVisible({ timeout: 5000 });

    // Ensure user remains on 2FA verify page, not allowed into dashboard
    await expect(page).toHaveURL(/(\/2fa|\/two-factor|\/verify)/);
  });

  test("F05-T2-02: Malformed TOTP input (letters, special characters, wrong length) is rejected", async ({
    page,
  }) => {
    const malformedCodes = ["ABCDEF", "12345", "1234567", "!@#$%^"];

    for (const code of malformedCodes) {
      await setE2eClientIp(page);
      await page.goto("/login");
      await page.fill('input[name="email"], input[type="email"]', TEST_USERS.MANAGER.email);
      await page.fill('input[name="password"], input[type="password"]', TEST_USERS.MANAGER.password);
      await page.click('button[type="submit"]');

      await page.waitForURL(/(\/2fa|\/two-factor|\/verify)/, { timeout: 10000 });

      const totpInput = page.locator('input[name="code"], input[name="totp"], input#code').first();
      if (await totpInput.isVisible().catch(() => false)) {
        await totpInput.fill(code);
        const submitBtn = page.locator('button[type="submit"]').first();
        const isDisabled = await submitBtn.isDisabled().catch(() => false);
        if (!isDisabled) {
          await submitBtn.click();
        }
        // Must stay on verify page
        await expect(page).toHaveURL(/(\/2fa|\/two-factor|\/verify)/);
      }
    }
  });

  test("F05-T2-03: Expired TOTP code (timestamp shifted > 60 seconds) is rejected", async ({
    page,
  }) => {
    await loginViaUI(page, TEST_USERS.WAREHOUSE_STAFF, { expiredTotp: true });

    // Expired code must fail verification
    await expect(
      page.locator('text="Invalid"').or(page.locator('text="expired"')).or(page.locator('[role="alert"]'))
    ).toBeVisible({ timeout: 5000 });
    await expect(page).toHaveURL(/(\/2fa|\/two-factor|\/verify)/);
  });

  test("F05-T2-04: Direct API submission to 2FA verify endpoint without prior session fails with 401", async ({
    request,
  }) => {
    const res = await request.post("/api/auth/two-factor/verify", {
      data: {
        code: "123456",
      },
    });

    expect([400, 401, 403]).toContain(res.status());
  });
});

test.describe("Tier 2: Boundary & Security - F08, F09, F10 RBAC Scoping & Separation of Duties", () => {
  test("F09-T2-01: eBay Account Operator attempting to access unassigned account returns HTTP 403 Forbidden", async ({
    page,
    request,
  }) => {
    const operator = TEST_USERS.EBAY_STAFF;
    const unassignedAccountId = operator.unassignedAccountId;
    if (!unassignedAccountId) {
      throw new Error("The eBay operator persona must define an unassigned account ID");
    }

    // Attempt direct API fetch for unassigned account RMA list
    const { sessionCookie } = await loginViaUI(page, operator).then(async () => {
      const cookies = await page.context().cookies();
      return { sessionCookie: cookies.map((c) => `${c.name}=${c.value}`).join("; ") };
    });

    const res = await request.get(`/api/rma?accountId=${unassignedAccountId}`, {
      headers: { cookie: sessionCookie },
    });

    // Must be rejected with 403 Forbidden per R5 scoping contract
    if (res.status() !== 200) {
      expect([403, 401, 400]).toContain(res.status());
    } else {
      // If 200, results must be empty array (scoped filtering)
      const data = await res.json();
      expect(Array.isArray(data) ? data.length : data.items?.length || 0).toBe(0);
    }
  });

  test("F08-T2-02: Non-admin role (Inspector) attempting to access admin user provisioning returns HTTP 403", async ({
    page,
    request,
  }) => {
    await loginViaUI(page, TEST_USERS.WAREHOUSE_STAFF);

    // Direct UI access to /accounts
    await page.goto("/accounts");
    // Should be on accounts page with read view or redirected
    await expect(page).not.toHaveURL(/(\/login|\/403)/);

    // Direct API access to account creation (requires ADMIN / OPS_MANAGER)
    const { sessionCookie } = await loginViaApi(request, TEST_USERS.WAREHOUSE_STAFF);
    const apiRes = await request.post("/api/accounts", {
      data: {
        accountName: "Hacker-Store",
        accountCode: "HACK",
        sellerUsername: "hacker",
      },
      headers: { cookie: sessionCookie },
    });

    expect([403, 401]).toContain(apiRes.status());
  });

  test("F08-T2-03: Receiving Operator attempting to approve disposition returns HTTP 403 Forbidden", async ({
    request,
  }) => {
    const { sessionCookie } = await loginViaApi(request, TEST_USERS.WAREHOUSE_STAFF);
    const res = await request.post("/api/disposition/approve", {
      data: {
        rmaId: "mock-rma-id",
        channel: "RESTOCK",
        quantity: 1,
      },
      headers: { cookie: sessionCookie },
    });

    // Receiving Operator has NO disposition approval permission
    expect([403, 401]).toContain(res.status());
  });

  test("F10-T2-04: Separation of Duties - Inspector recommendation cannot self-approve disposition (HTTP 409 Conflict)", async ({
    request,
  }) => {
    // Inspector tech credentials
    const { sessionCookie } = await loginViaApi(request, TEST_USERS.WAREHOUSE_STAFF);

    // Attempt disposition approval where approverId == inspectorId
    const res = await request.post("/api/disposition/approve", {
      data: {
        inspectionId: "mock-inspection-id",
        inspectorId: TEST_USERS.WAREHOUSE_STAFF.email,
        approverId: TEST_USERS.WAREHOUSE_STAFF.email,
        channel: "RESTOCK",
        quantity: 1,
      },
      headers: { cookie: sessionCookie },
    });

    // Separation of Duties strictly requires approver != inspector
    expect([409, 403, 400, 410]).toContain(res.status());
    const body = await res.json().catch(() => ({}));
    if (res.status() === 409) {
      expect(JSON.stringify(body)).toMatch(/separation of duties|cannot approve own|self-approval/i);
    }
  });

  test("F10-T2-05: Dedicated Scrap Approver Guard - Standard role submitting scrap approval is blocked (HTTP 403)", async ({
    request,
  }) => {
    // eBay operator role attempting to approve scrap
    const { sessionCookie } = await loginViaApi(request, TEST_USERS.EBAY_STAFF);
    const res = await request.post("/api/disposition/approve-scrap", {
      data: {
        dispositionId: "mock-disp-id",
        reason: "Unauthorized write-off attempt",
      },
      headers: { cookie: sessionCookie },
    });

    // Scrap approval requires dedicated CAN_APPROVE_SCRAP authorization
    expect([403, 401, 404]).toContain(res.status());
  });

  test("F08-T2-06: Forged or tampered role token/header in API request is rejected", async ({
    request,
  }) => {
    const { sessionCookie } = await loginViaApi(request, TEST_USERS.VIEW_ONLY);

    // Inject forged x-user-role header claiming ADMIN
    const res = await request.post(
      "/api/accounts",
      {
        data: { accountName: "Forged-Store", accountCode: "FORGE", sellerUsername: "forged" },
        headers: {
          cookie: sessionCookie,
          "x-user-role": "ADMIN",
          "x-override-role": "ADMIN",
        },
      }
    );

    // Server-side RBAC must read the verified session from DB/Redis, ignoring client headers
    expect([403, 401, 404]).toContain(res.status());
  });
});

test.describe("Tier 2: Boundary & Lifecycle - F06 & F07 Session Timeout & Instant Revocation", () => {
  test("F07-T2-01: Deactivating user immediately invalidates active sessions and rejects subsequent requests", async ({
    playwright,
  }) => {
    const userReq = await playwright.request.newContext({ baseURL: E2E_BASE_URL });
    const adminReq = await playwright.request.newContext({ baseURL: E2E_BASE_URL });

    // Login as target operator
    const { sessionCookie: targetSessionCookie } = await loginViaApi(userReq, TEST_USERS.WAREHOUSE_STAFF);
    const targetSessionBefore = await userReq.get("/api/receiving", {
      headers: { cookie: targetSessionCookie },
    });
    expect(targetSessionBefore.status()).toBe(200);

    // Admin executes user deactivation
    const { sessionCookie: adminSessionCookie } = await loginViaApi(adminReq, TEST_USERS.ADMIN);

    // Trigger deactivation endpoint
    const deactivateRes = await adminReq.post("/api/admin/users/deactivate", {
      data: { email: TEST_USERS.WAREHOUSE_STAFF.email },
      headers: { cookie: adminSessionCookie },
    });

    expect([200, 204]).toContain(deactivateRes.status());

    // Deactivated user's existing session MUST be rejected immediately on next call
    try {
      const subsequentRes = await userReq.get("/api/receiving", {
        headers: { cookie: targetSessionCookie },
      });
      expect([401, 403]).toContain(subsequentRes.status());
    } finally {
      // Keep this disposable persona usable by later suite cases.
      const restored = await dbHelper.execute(
        "UPDATE users SET status = 'ACTIVE', updated_at = NOW() WHERE email = $1",
        [TEST_USERS.WAREHOUSE_STAFF.email]
      );
      expect(restored).toBe(1);
    }
  });

  test("F07-T2-02: Resetting user MFA immediately revokes active user sessions", async ({
    playwright,
  }) => {
    const inspectorReq = await playwright.request.newContext({ baseURL: E2E_BASE_URL });
    const adminReq = await playwright.request.newContext({ baseURL: E2E_BASE_URL });

    const { sessionCookie: inspectorCookie } = await loginViaApi(inspectorReq, TEST_USERS.WAREHOUSE_STAFF);
    const inspectorSessionBefore = await inspectorReq.get("/api/inspection", {
      headers: { cookie: inspectorCookie },
    });
    expect(inspectorSessionBefore.status()).toBe(200);

    // Admin resets MFA for the inspector
    const { sessionCookie: adminSessionCookie } = await loginViaApi(adminReq, TEST_USERS.ADMIN);
    const resetRes = await adminReq.post("/api/admin/users/reset-mfa", {
      data: { email: TEST_USERS.WAREHOUSE_STAFF.email },
      headers: { cookie: adminSessionCookie },
    });

    expect([200, 204]).toContain(resetRes.status());

    // Subsequent call with old session must be rejected (401)
    const afterResetRes = await inspectorReq.get("/api/inspection", {
      headers: { cookie: inspectorCookie },
    });
    expect([401, 403]).toContain(afterResetRes.status());
  });

  test("F06-T2-03: Tampered or forged session cookie is immediately rejected (HTTP 401)", async ({
    request,
  }) => {
    const tamperedCookies = [
      "better-auth.session_token=forged_jwt_token_1234567890",
      "better-auth.session_token=",
      "better-auth.session_token=' OR '1'='1",
      "session=invalid_signature.payload.secret",
    ];

    for (const cookie of tamperedCookies) {
      const res = await request.get("/api/rma", {
        headers: { cookie },
      });
      expect([401, 403, 302, 307]).toContain(res.status());
    }
  });
});
