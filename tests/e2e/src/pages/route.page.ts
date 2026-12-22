import { BasePage } from "./base.page";
import type { Page } from "@playwright/test";

/** Any route opened by path (route sweeps: refresh, overflow, accessibility). */
export class RoutePage extends BasePage {
  constructor(
    page: Page,
    protected readonly path: string,
  ) {
    super(page);
  }

  /** Reloads and waits for the heading again (AC-043). */
  async reloadAndExpectLoaded(): Promise<void> {
    await this.step(`reload ${this.path}`, async () => {
      await this.page.reload();
      await this.expectLoaded();
    });
  }
}
