import type { Page } from "@playwright/test";

/** True when the document is wider than the viewport (horizontal scrolling, AC-047). */
export function hasHorizontalOverflow(page: Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
}

/** Simulates browser zoom by scaling the root element (200% zoom checks, AC-141). */
export async function setDocumentZoom(page: Page, factor: number): Promise<void> {
  await page.evaluate((zoom) => {
    document.documentElement.style.zoom = String(zoom);
  }, factor);
}
