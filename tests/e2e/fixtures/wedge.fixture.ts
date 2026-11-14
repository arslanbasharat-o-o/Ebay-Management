import { Locator, Page } from "@playwright/test";

export interface WedgeScanOptions {
  /** Inter-keystroke delay in milliseconds (default: 5ms for rapid wedge scanner) */
  interKeyDelayMs?: number;
  /** Whether to append an Enter keypress after barcode characters (default: true) */
  appendEnter?: boolean;
  /** Custom selector if target is Page instead of Locator */
  selector?: string;
}

/**
 * Simulates a physical USB keyboard-wedge barcode scanner.
 * Emulates high-speed consecutive keystrokes followed by an optional carriage return / Enter.
 * Supports targeted input fields or direct window keystroke broadcast.
 */
export async function simulateBarcodeScan(
  target: Page | Locator,
  barcode: string,
  options: WedgeScanOptions = {}
): Promise<void> {
  const { interKeyDelayMs = 5, appendEnter = true, selector } = options;

  let inputLocator: Locator | null = null;
  if ("locator" in target && selector) {
    inputLocator = (target as Page).locator(selector).first();
  } else if ("fill" in target) {
    inputLocator = target as Locator;
  } else {
    const candidate = (target as Page).locator('input[data-barcode-input="true"], input[name="barcode"], input[type="text"]').first();
    const isVis = await candidate.isVisible({ timeout: 1000 }).catch(() => false);
    if (isVis) {
      inputLocator = candidate;
    }
  }

  if (inputLocator) {
    await inputLocator.scrollIntoViewIfNeeded().catch(() => {});
    await inputLocator.focus().catch(() => {});
    await inputLocator.fill("").catch(() => {});
    const page = "page" in inputLocator ? (inputLocator as any).page() : (target as Page);
    for (const char of barcode) {
      await page.keyboard.type(char, { delay: interKeyDelayMs });
    }
    if (appendEnter) {
      await page.keyboard.press("Enter");
    }
  } else {
    const page = target as Page;
    for (const char of barcode) {
      await page.keyboard.type(char, { delay: interKeyDelayMs });
    }
    if (appendEnter) {
      await page.keyboard.press("Enter");
    }
  }
}
