import type { Page } from "@playwright/test";

/** Presses Tab until the element matching `selector` has focus (keyboard-only journeys, AC-048). */
export async function tabUntilFocused(page: Page, selector: string, maxTabs = 60): Promise<void> {
  await page.locator(selector).first().waitFor({ state: "visible" });
  for (let i = 0; i < maxTabs; i++) {
    await page.keyboard.press("Tab");
    const focused = await page.evaluate((sel) => {
      const element = document.querySelector(sel);
      return element !== null && document.activeElement === element;
    }, selector);
    if (focused) return;
  }
  throw new Error(`Could not focus ${selector} with ${maxTabs} Tab presses.`);
}
