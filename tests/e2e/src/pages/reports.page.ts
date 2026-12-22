import { expect } from "@playwright/test";
import { BasePage } from "./base.page";

export class ReportsPage extends BasePage {
  protected readonly path = "/reports";

  override async expectLoaded(): Promise<void> {
    await expect(this.page.getByRole("heading", { name: "Reports & Exports" })).toBeVisible();
  }

  async refreshReport(): Promise<void> {
    await this.page.getByRole("button", { name: "Refresh report" }).click();
  }
}
