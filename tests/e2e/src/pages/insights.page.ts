import { expect } from "@playwright/test";
import { BasePage } from "./base.page";

/** Insights dashboard: chart with an accessible data table and the attention list (AC-042). */
export class InsightsPage extends BasePage {
  protected readonly path = "/insights";

  async expectDashboard(): Promise<void> {
    await expect(this.text(/As recorded in Forge/)).toBeVisible();
    await expect(this.text("Operational attention list")).toBeVisible();
    await expect(this.page.getByRole("table").first()).toBeVisible();
  }
}
