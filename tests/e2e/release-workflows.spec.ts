import { test, expect } from "./fixtures";

test("release pages load on desktop and phone without page errors or horizontal overflow", async ({ adminPage: page }, testInfo) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
    for (const route of ["/", "/rma", "/rma/new", "/receiving", "/disposition", "/inventory", "/shipping", "/supplier-returns", "/refunds", "/accounts", "/vendors", "/reports", "/settings", "/notifications"]) {
      const response = await page.goto(route);
      expect(response?.status(), route).toBe(200);
      await expect(page.getByRole("main")).toBeVisible();
      await expect(page.locator("h1").first()).toBeVisible();
      await expect(page.getByText("Something went wrong", { exact: true })).toHaveCount(0);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
      expect(overflow, `${route} overflows at ${width}px`).toBe(false);
      if (["/", "/rma/new", "/settings", "/shipping"].includes(route)) await page.screenshot({ path: testInfo.outputPath(`${route.replaceAll("/", "_") || "dashboard"}-${width}.png`), fullPage: true });
    }
  }
  expect(errors).toEqual([]);
});

test("Settings offers 17TRACK credentials and shows a rejected key without saving it", async ({ adminPage: page }) => {
  await page.goto("/settings");
  await page.getByRole("tab", { name: "App status", exact: true }).click();
  const input = page.getByLabel("17TRACK API key", { exact: true });
  await expect(input).toHaveAttribute("type", "password");
  await expect(page.getByText(/AfterShip/)).toHaveCount(0);
  await input.fill("invalid key with spaces");
  const request = page.waitForResponse((response) => response.url().endsWith("/api/settings/integrations/17track") && response.request().method() === "POST");
  await page.getByRole("button", { name: "Save API key", exact: true }).click();
  expect((await request).status()).toBe(400);
  await expect(page.getByText(/Enter a valid 17TRACK API key/)).toBeVisible();
});

test("completed check-in opens next steps directly", async ({ adminPage: page }, testInfo) => {
  const { TEST_USERS, dbHelper } = await import("./fixtures");
  const run = `RELEASE-${Date.now()}`;
  const sku = `${run}-SKU`;
  const accountId = TEST_USERS.EBAY_STAFF.assignedAccounts![0];
  const create = await page.request.post("/api/rma", { data: {
    ebayAccountId: accountId, orderId: run, returnRequestId: run, buyerUsername: "release-workflow",
    reasonCategory: "OTHER", lineItems: [{ sku, title: "Release workflow item", expectedQuantity: 1 }],
  } });
  expect(create.status()).toBe(201);
  const rma = (await create.json()).data;
  try {
    await page.goto(`/receiving/${rma.id}`);
    await page.getByRole("button", { name: /^Intact:/ }).click();
    await page.getByLabel("Units checked in for item 1", { exact: true }).fill("1");
    await page.getByLabel("Serial number for item 1, item 1", { exact: true }).fill(`${run}-SERIAL`);
    await page.getByRole("button", { name: "Confirm check-in", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/disposition/${rma.id}$`));
    await expect(page.getByRole("heading", { name: "Choose next steps", exact: true })).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath("next-steps-after-checkin.png"), fullPage: true });
    const saved = await page.request.get(`/api/rma/${rma.id}`);
    expect((await saved.json()).data.status).toBe("AWAITING_DISPOSITION_APPROVAL");
  } finally {
    const lines = "SELECT id FROM rma_line_items WHERE rma_id = $1";
    await dbHelper.execute(`DELETE FROM inventory_movement_serialized_items WHERE serialized_unit_id IN (SELECT id FROM serialized_units WHERE rma_line_item_id IN (${lines}))`, [rma.id]);
    await dbHelper.execute(`DELETE FROM serialized_units WHERE rma_line_item_id IN (${lines})`, [rma.id]);
    await dbHelper.execute("DELETE FROM inventory_movements WHERE sku = $1", [sku]);
    await dbHelper.execute("DELETE FROM inventory_balances WHERE sku = $1", [sku]);
    await dbHelper.execute(`DELETE FROM inspection_sessions WHERE rma_line_item_id IN (${lines})`, [rma.id]);
    await dbHelper.execute(`DELETE FROM physical_receiving_items WHERE rma_line_item_id IN (${lines})`, [rma.id]);
    await dbHelper.execute("DELETE FROM physical_receiving_sessions WHERE rma_id = $1", [rma.id]);
    await dbHelper.execute("DELETE FROM rma_status_history WHERE rma_id = $1", [rma.id]);
    await dbHelper.execute("DELETE FROM rma_line_items WHERE rma_id = $1", [rma.id]);
    await dbHelper.execute("DELETE FROM rma_records WHERE id = $1", [rma.id]);
  }
});
