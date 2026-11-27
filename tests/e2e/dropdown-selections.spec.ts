import { test, expect, TEST_USERS, dbHelper, loginViaUI } from "./fixtures";
import { PERMISSIONS, PERMISSION_LABELS } from "../../src/lib/rbac/roles";

const permissionName = (permission: keyof typeof PERMISSION_LABELS) =>
  `${PERMISSION_LABELS[permission]} access`;

test("a role and permission overrides can be selected and saved from the user dialog", async ({ page }) => {
  await loginViaUI(page, TEST_USERS.ADMIN);
  await page.goto("/settings");
  await page.getByRole("tab", { name: "Users" }).click();
  await page.getByRole("button", { name: "Add user" }).click();

  const role = page.getByRole("button", { name: "User role", exact: true });
  await expect(role).toContainText("View Only");
  await role.click();
  await page.getByRole("option", { name: "Label Creator", exact: true }).click();
  await expect(role).toContainText("Label Creator");
  await role.click();
  await page.getByRole("option", { name: "View Only", exact: true }).click();
  await expect(role).toContainText("View Only");
  await expect(page.getByText("Warehouse work areas", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Customize permissions", exact: true }).click();
  await page.locator("summary").filter({ hasText: /^Returns/ }).click();
  await page.locator("summary").filter({ hasText: /^People and reports/ }).click();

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
    const created = await create;
    expect(created.ok(), await created.text()).toBe(true);

    const response = await page.request.get("/api/admin/users");
    expect(response.ok()).toBe(true);
    const data = await response.json();
    expect(data.users.find((user: { email: string }) => user.email === email)).toMatchObject({
      role: "VIEW_ONLY",
      roles: ["VIEW_ONLY"],
      permissionOverrides: {
        [PERMISSIONS.RMA_CREATE]: "GRANT",
        [PERMISSIONS.AUDIT_LOG_VIEW]: "REVOKE",
      },
    });
  } finally {
    await dbHelper.execute("DELETE FROM users WHERE email = $1", [email]);
  }
});

test("the Work areas filter matches warehouse location activity", async ({ page }) => {
  await loginViaUI(page, TEST_USERS.ADMIN);
  const locationId = TEST_USERS.WAREHOUSE_STAFF.assignedLocation;
  const response = await page.request.get("/api/locations");
  expect(response.ok()).toBe(true);
  const data = await response.json();
  const location = data.locations.find((row: { id: string }) => row.id === locationId);
  expect(location).toBeDefined();
  const update = await page.request.patch(`/api/locations/${locationId}`, {
    data: { name: location.name },
  });
  expect(update.ok()).toBe(true);

  await page.goto("/logs");
  const category = page.getByRole("button", { name: "Category", exact: true });
  await category.click();
  const workAreas = page.getByRole("option", { name: "Work areas", exact: true });
  await expect(workAreas).toHaveCount(1);
  await workAreas.click();

  await page.getByRole("button", { name: "Action", exact: true }).click();
  await page.getByRole("option", { name: "Update work area", exact: true }).click();
  await expect(page.getByRole("row").filter({ hasText: locationId! }).first()).toContainText("Work area updated");
});
