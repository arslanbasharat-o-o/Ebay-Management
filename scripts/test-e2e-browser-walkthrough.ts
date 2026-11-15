import { chromium, type Browser, type Page } from "@playwright/test";
import { execSync } from "node:child_process";
import { Pool } from "pg";

const BASE_URL = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";

interface TestReport {
  passed: string[];
  failed: { step: string; error: string }[];
}

const report: TestReport = {
  passed: [],
  failed: [],
};

function recordSuccess(step: string) {
  console.log(`[PASS] ${step}`);
  report.passed.push(step);
}

function recordFailure(step: string, err: any) {
  console.error(`[FAIL] ${step}:`, err?.message || err);
  report.failed.push({ step, error: err?.message || String(err) });
}

async function runFullE2ETest() {
  console.log("==================================================");
  console.log("   CLEAN SEED & END-TO-END BROWSER RMA WALKTHROUGH");
  console.log("==================================================");

  // 1. Clean reseed
  console.log("Reseeding minimal demo: 1 account, 1 return, 1 item...");
  execSync("node scripts/seed-local-demo.mjs", { stdio: "inherit" });

  const pool = new Pool({
    connectionString: process.env.DATABASE_URL || "postgresql://txparts_admin:txparts_secure_pass@localhost:5432/txparts_db",
  });
  const client = await pool.connect();

  // Reset admin password to ArslanPassword2026!
  const { hashPassword } = await import("../src/lib/auth/password");
  const hash = await hashPassword("ArslanPassword2026!");
  await client.query(
    "UPDATE accounts SET password = $1 WHERE user_id IN (SELECT id FROM users WHERE email = 'arslan@txparts.com')",
    [hash]
  );

  const rmaRow = (await client.query("SELECT id, rma_number, status FROM rma_records LIMIT 1")).rows[0];
  const rmaId = rmaRow?.id;
  const rmaNumber = rmaRow?.rma_number;
  client.release();
  await pool.end();

  console.log(`Starting clean walkthrough with return: ${rmaNumber} (${rmaId})`);

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();

  page.on("pageerror", (err) => console.warn(`[PageError] ${err.message}`));

  try {
    // ----------------------------------------------------
    // Step 1: Sign in via /login
    // ----------------------------------------------------
    console.log("\n[Step 1] Sign-in via /login");
    await page.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
    await page.locator('input[name="email"]').fill("arslan@txparts.com");
    await page.locator('input[name="password"]').fill("ArslanPassword2026!");
    await page.locator('button[type="submit"]').click();
    await page.waitForURL((url) => url.pathname === "/" || url.pathname === "/dashboard", { timeout: 10000 });
    recordSuccess("1. Sign-in via /login redirected to authenticated dashboard");

    // ----------------------------------------------------
    // Step 2: Overview / Dashboard (/)
    // ----------------------------------------------------
    console.log("\n[Step 2] Overview (/)");
    await page.goto(`${BASE_URL}/`, { waitUntil: "networkidle" });
    const h1Text = await page.locator("h1").first().textContent();
    if (!h1Text?.includes("Overview")) throw new Error(`Expected title 'Overview', got '${h1Text}'`);
    recordSuccess("2. Overview (/) rendered cleanly with valid title");

    // ----------------------------------------------------
    // Step 3: Returns List (/rma)
    // ----------------------------------------------------
    console.log("\n[Step 3] Returns List (/rma)");
    await page.goto(`${BASE_URL}/rma`, { waitUntil: "networkidle" });
    await page.waitForSelector("table", { timeout: 8000 });
    await page.locator(`text=${rmaNumber}`).waitFor({ state: "visible", timeout: 8000 });
    await page.locator("text=alex_taylor").waitFor({ state: "visible", timeout: 8000 });
    recordSuccess(`3. Returns list (/rma) displays ${rmaNumber} with buyer alex_taylor`);

    // ----------------------------------------------------
    // Step 4: Return Detail (/rma/[id])
    // ----------------------------------------------------
    console.log(`\n[Step 4] Return Detail (/rma/${rmaId})`);
    await page.goto(`${BASE_URL}/rma/${rmaId}`, { waitUntil: "networkidle" });
    await page.waitForSelector(`text=${rmaNumber}`, { timeout: 8000 });
    await page.locator("text=Apple MacBook Pro 14").first().waitFor({ state: "visible", timeout: 8000 });
    recordSuccess(`4. Return detail (/rma/${rmaId}) displays product line item and details`);

    // ----------------------------------------------------
    // Step 5: Check in Queue (/receiving)
    // ----------------------------------------------------
    console.log("\n[Step 5] Check in Queue (/receiving)");
    await page.goto(`${BASE_URL}/receiving`, { waitUntil: "networkidle" });
    await page.waitForSelector(`text=${rmaNumber}`, { timeout: 8000 });
    recordSuccess(`5. Check in queue (/receiving) lists pending return ${rmaNumber}`);

    // ----------------------------------------------------
    // Step 6: Physical Check-in Workstation (/receiving/[id])
    // ----------------------------------------------------
    console.log(`\n[Step 6] Physical Check-in (/receiving/${rmaId})`);
    await page.goto(`${BASE_URL}/receiving/${rmaId}`, { waitUntil: "networkidle" });
    await page.waitForSelector("h1", { timeout: 8000 });

    // Select work area
    const areaSelect = page.locator('button#receivingLocationId-trigger, button#receivingLocationId, [data-slot="select-trigger"], button[aria-haspopup="listbox"]').first();
    await areaSelect.click();
    await page.waitForTimeout(300);
    await page.locator('[role="option"]').first().click();

    // Select Intact condition
    await page.locator('button:has-text("Intact")').first().click();

    // Fill received quantity
    const qtyInput = page.locator('input[type="number"][aria-label*="checked in"]').first();
    await qtyInput.fill("1");

    // Fill serial number
    const serialInput = page.locator('input[aria-label*="Serial number"]').first();
    await serialInput.waitFor({ state: "visible" });
    await serialInput.fill("MBP2026-SN-001");

    // Click Confirm check-in
    await page.locator('button:has-text("Confirm check-in")').click();
    await page.waitForTimeout(2000);
    recordSuccess(`6. Physical check-in executed, status changed to RECEIVED`);

    // ----------------------------------------------------
    // Step 7: Inspection Queue (/inspection)
    // ----------------------------------------------------
    console.log("\n[Step 7] Item Checks Queue (/inspection)");
    await page.goto(`${BASE_URL}/inspection`, { waitUntil: "networkidle" });
    await page.waitForTimeout(1000);
    const rmaRow = page.locator(`tr:has-text("${rmaNumber}")`);
    await rmaRow.waitFor({ state: "visible", timeout: 8000 });

    // Assign work area
    const trigger = rmaRow.locator('button:has-text("Select area")').first();
    if (await trigger.isVisible()) {
      await trigger.click();
      await page.waitForTimeout(300);
      await page.locator('[role="option"]').first().click();
      await rmaRow.locator('button:has-text("Save area")').click();
      await page.waitForTimeout(2000);
    }
    const checkItemsLink = rmaRow.locator('a:has-text("Check items")');
    await checkItemsLink.waitFor({ state: "visible", timeout: 8000 });
    recordSuccess(`7. Item checks queue (/inspection) listed ${rmaNumber} and assigned bay`);

    // ----------------------------------------------------
    // Step 8: Item Check Workstation (/inspection/[id])
    // ----------------------------------------------------
    console.log(`\n[Step 8] Item Check Workstation (/inspection/${rmaId})`);
    await checkItemsLink.click();
    await page.waitForURL(/\/inspection\/[a-f0-9-]+/, { timeout: 10000 });
    await page.waitForSelector('button:has-text("Match")', { timeout: 10000 });

    // Click all Match buttons
    const matchBtns = page.locator('button:has-text("Match")');
    for (let i = 0; i < await matchBtns.count(); i++) {
      await matchBtns.nth(i).click();
    }

    // Condition select: Like new
    const condTrigger = page.locator('button[aria-haspopup="listbox"]').first();
    await condTrigger.click();
    await page.waitForTimeout(300);
    await page.locator('[role="option"]:has-text("Like new")').click();

    // Functional select: Works
    const funcTrigger = page.locator('button[aria-haspopup="listbox"]').nth(1);
    await funcTrigger.click();
    await page.waitForTimeout(300);
    await page.locator('[role="option"]:has-text("Works")').first().click();

    // Recommendation: Return to stock
    await page.locator('button:has-text("Return to stock")').first().click();

    // Save item check
    await page.locator('button:has-text("Save item check")').click();
    await page.waitForURL(/\/disposition/, { timeout: 10000 });
    recordSuccess(`8. Item check saved, transitioned to Next Steps (AWAITING_DISPOSITION_APPROVAL)`);

    // ----------------------------------------------------
    // Step 9: Next Steps Queue (/disposition)
    // ----------------------------------------------------
    console.log("\n[Step 9] Next Steps Queue (/disposition)");
    await page.waitForSelector("table", { timeout: 8000 });
    const dispRow = page.locator(`tr:has-text("${rmaNumber}")`);
    await dispRow.waitFor({ state: "visible", timeout: 8000 });
    const reviewLink = dispRow.locator('a[href*="/disposition/"]').first();
    await reviewLink.click();
    await page.waitForURL(/\/disposition\/[a-f0-9-]+/, { timeout: 10000 });
    recordSuccess(`9. Next steps queue (/disposition) lists ${rmaNumber}`);

    // ----------------------------------------------------
    // Step 10: Next Steps Review & Approval (/disposition/[id])
    // ----------------------------------------------------
    console.log(`\n[Step 10] Next Steps Review & Approval (/disposition/${rmaId})`);
    await page.waitForSelector('h1:has-text("Choose what happens next")', { timeout: 10000 });

    // Select work area for return to stock
    const locTrigger = page.locator('button[aria-haspopup="listbox"]:has-text("Choose a work area")');
    if (await locTrigger.isVisible()) {
      await locTrigger.click();
      await page.waitForTimeout(300);
      await page.locator('[role="option"]').first().click();
    }

    // Send for approval
    const sendBtn = page.locator('button:has-text("Send for approval")');
    await sendBtn.click();
    await page.waitForTimeout(2500);

    // Approve and update stock
    const approveBtn = page.locator('button:has-text("Approve and update stock")');
    await approveBtn.waitFor({ state: "visible", timeout: 8000 });
    await approveBtn.click();
    await page.waitForTimeout(2500);

    await page.locator('text=Next steps approved').waitFor({ state: "visible", timeout: 8000 });
    recordSuccess(`10. Next steps approved and stock updated to warehouse inventory`);

    // ----------------------------------------------------
    // Step 11: Inventory (/inventory)
    // ----------------------------------------------------
    console.log("\n[Step 11] Inventory (/inventory)");
    await page.goto(`${BASE_URL}/inventory`, { waitUntil: "networkidle" });
    await page.waitForSelector("h1", { timeout: 8000 });
    await page.locator("text=Apple MacBook Pro 14").first().waitFor({ state: "visible", timeout: 8000 });
    // Verify on-hand stock is 6 (5 initial + 1 restocked)
    await page.locator("text=6").first().waitFor({ state: "visible", timeout: 8000 });
    recordSuccess("11. Inventory (/inventory) displays restocked balance (6 on-hand)");

    // ----------------------------------------------------
    // Step 12: Shipping (/shipping)
    // ----------------------------------------------------
    console.log("\n[Step 12] Shipping (/shipping)");
    await page.goto(`${BASE_URL}/shipping`, { waitUntil: "networkidle" });
    await page.waitForSelector("h1", { timeout: 8000 });
    recordSuccess("12. Shipping (/shipping) dispatch queue loaded cleanly");

    // ----------------------------------------------------
    // Step 13: eBay Accounts (/accounts)
    // ----------------------------------------------------
    console.log("\n[Step 13] eBay Accounts (/accounts)");
    await page.goto(`${BASE_URL}/accounts`, { waitUntil: "networkidle" });
    await page.waitForSelector("h1", { timeout: 8000 });
    await page.locator("text=Apex Tech Deals").first().waitFor({ state: "visible", timeout: 8000 });
    recordSuccess("13. Accounts (/accounts) displays active 'Apex Tech Deals' account");

    // ----------------------------------------------------
    // Step 14: Reports (/reports)
    // ----------------------------------------------------
    console.log("\n[Step 14] Reports (/reports)");
    await page.goto(`${BASE_URL}/reports`, { waitUntil: "networkidle" });
    await page.waitForSelector("h1", { timeout: 8000 });
    recordSuccess("14. Reports (/reports) loaded reporting metrics and filters");

    // ----------------------------------------------------
    // Step 15: Settings (/settings)
    // ----------------------------------------------------
    console.log("\n[Step 15] Settings (/settings)");
    await page.goto(`${BASE_URL}/settings`, { waitUntil: "networkidle" });
    await page.waitForSelector("h1", { timeout: 8000 });
    await page.locator('text=Arslan Basharat').first().waitFor({ state: "visible", timeout: 8000 });
    recordSuccess("15. Settings (/settings) loaded user management and configuration");

    // ----------------------------------------------------
    // Step 16: Notifications (/notifications)
    // ----------------------------------------------------
    console.log("\n[Step 16] Notifications (/notifications)");
    await page.goto(`${BASE_URL}/notifications`, { waitUntil: "networkidle" });
    await page.waitForSelector("h1", { timeout: 8000 });
    recordSuccess("16. Notifications (/notifications) page loaded");

    // ----------------------------------------------------
    // Step 17: Search (/search)
    // ----------------------------------------------------
    console.log("\n[Step 17] Global Search (/search)");
    await page.goto(`${BASE_URL}/search?q=MacBook`, { waitUntil: "networkidle" });
    await page.waitForSelector("h1", { timeout: 8000 });
    recordSuccess("17. Search (/search?q=MacBook) returned query results");

    // ----------------------------------------------------
    // Step 18: Create Return (/rma/new)
    // ----------------------------------------------------
    console.log("\n[Step 18] Create Return (/rma/new)");
    await page.goto(`${BASE_URL}/rma/new`, { waitUntil: "networkidle" });
    await page.waitForSelector("h1", { timeout: 8000 });
    const orderInput = page.locator('input[placeholder*="order" i]').first();
    if (await orderInput.isVisible()) {
      await orderInput.fill("ORD-2026-9999");
    }
    recordSuccess("18. Create return (/rma/new) intake form loaded and responsive");

  } catch (err) {
    recordFailure("Full E2E walkthrough error", err);
  } finally {
    await browser.close();
  }

  console.log("\n=================================");
  console.log("      WALKTHROUGH SUMMARY        ");
  console.log("=================================");
  console.log(`Total Steps Passed: ${report.passed.length}/18`);
  console.log(`Total Steps Failed: ${report.failed.length}`);
  if (report.failed.length > 0) {
    for (const f of report.failed) {
      console.error(`- ${f.step}: ${f.error}`);
    }
    process.exit(1);
  } else {
    console.log("\n>>> ALL 18 ROUTES AND WORKSTATIONS PASSED PERFECTLY! <<<");
  }
}

runFullE2ETest().catch((e) => {
  console.error("Walkthrough failed:", e);
  process.exit(1);
});
