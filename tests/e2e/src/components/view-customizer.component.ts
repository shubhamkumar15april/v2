import type { Locator, Page } from "@playwright/test";

/** Per-section "Customize" popover (density, default filter, page size). */
export class ViewCustomizer {
  constructor(private readonly page: Page) {}

  get compactButton(): Locator {
    return this.page.getByRole("button", { name: "Compact" });
  }

  async open(): Promise<void> {
    await this.page.getByRole("button", { name: "Customize", exact: true }).click();
  }

  async chooseCompact(): Promise<void> {
    await this.compactButton.click();
  }

  async resetSection(): Promise<void> {
    await this.page.getByRole("button", { name: "Reset section" }).click();
  }

  async done(): Promise<void> {
    await this.page.getByRole("button", { name: "Done" }).click();
  }
}
