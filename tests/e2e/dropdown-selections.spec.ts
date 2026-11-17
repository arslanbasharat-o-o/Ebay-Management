import { test, expect, TEST_USERS, dbHelper, loginViaUI } from "./fixtures";
import { PERMISSIONS, PERMISSION_LABELS } from "../../src/lib/rbac/roles";

const permissionName = (permission: keyof typeof PERMISSION_LABELS) =>
  `${PERMISSION_LABELS[permission]} access`;

test("a role and permission overrides can be selected and saved from the user dialog", async ({ page }) => {
  await loginViaUI(page, TEST_USERS.ADMIN);
  await page.goto("/settings");
  await page.getByRole("tab", { name: "Users" }).click();
  await page.getByRole("button", { name: "Add user" }).click();

  await page.getByRole("button", { name: "New user role" }).click();
  const roleSearch = page.getByRole("combobox", { name: "Search roles..." });
  await expect(roleSearch).toBeFocused();
  await roleSearch.fill("view only");
  await roleSearch.press("Enter");
  await expect(page.getByRole("button", { name: "New user role" })).toContainText(/view.only/i);
  await page.getByText("Customize permissions", { exact: true }).click();

  const grant = page.getByRole("button", { name: permissionName(PERMISSIONS.RMA_CREATE), exact: true });
  await grant.click();
  await page.getByRole("option", { name: "Allow", exact: true }).click();
  await expect(grant).toContainText("Allow");

  const revoke = page.getByRole("button", { name: permissionName(PERMISSIONS.AUDIT_LOG_VIEW), exact: true });
  await revoke.click();
  const permissionSearch = page.getByRole("combobox", { name: "Search..." });
  await permissionSearch.fill("Block");
  await permissionSearch.press("Escape");
  await expect(permissionSearch).toBeHidden();
  await expect(revoke).toBeFocused();
  await expect(page.getByRole("dialog", { name: "Add user" })).toBeVisible();

  await revoke.press("ArrowDown");
  await permissionSearch.fill("Block");
  await permissionSearch.press("Enter");
  await expect(revoke).toContainText("Block");

  const email = `e2e-dropdown-${Date.now()}@example.com`;
  await page.getByLabel("Name", { exact: true }).fill("E2E Dropdown");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Initial password", { exact: true }).fill(TEST_USERS.VIEW_ONLY.password);
  await page.getByLabel("Confirm initial password").fill(TEST_USERS.VIEW_ONLY.password);
  try {
    const create = page.waitForResponse((response) =>
      response.url().endsWith("/api/admin/users") && response.request().method() === "POST"
    );
    await page.getByRole("button", { name: "Create account" }).click();
    expect((await create).ok()).toBe(true);

    const response = await page.request.get("/api/admin/users");
    expect(response.ok()).toBe(true);
    const data = await response.json();
    expect(data.users.find((user: { email: string }) => user.email === email)).toMatchObject({
      role: "VIEW_ONLY",
      permissionOverrides: {
        [PERMISSIONS.RMA_CREATE]: "GRANT",
        [PERMISSIONS.AUDIT_LOG_VIEW]: "REVOKE",
      },
    });
  } finally {
    await dbHelper.execute("DELETE FROM users WHERE email = $1", [email]);
  }
});
