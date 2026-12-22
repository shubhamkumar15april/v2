import { expect, type Locator, type Page } from "@playwright/test";

/** "Customize Desk" dialog on the overview (KPI cards and role presets). */
export class DeskCustomizer {
  constructor(private readonly page: Page) {}

  kpi(label: string): Locator {
    return this.page.getByLabel(label);
  }

  async open(): Promise<void> {
    await this.page.getByRole("button", { name: "Customize Desk" }).click();
  }

  async expectOpen(): Promise<void> {
    await expect(this.page.getByRole("heading", { name: "Customize Gym Desk" })).toBeVisible();
  }

  async applyPreset(name: string | RegExp): Promise<void> {
    await this.page.getByRole("button", { name }).click();
  }

  async done(): Promise<void> {
    await this.page.getByRole("button", { name: "Done" }).click();
  }
}
