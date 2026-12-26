import { expect } from "@playwright/test";
import { BasePage } from "./base.page";

/** Insights dashboard: chart with an accessible data table and the period's money (AC-042). */
export class InsightsPage extends BasePage {
  protected readonly path = "/insights";

  async expectDashboard(): Promise<void> {
    await expect(this.text(/As recorded in Forge/)).toBeVisible();
    const metrics = this.page.getByRole("region", { name: "Period metrics" });
    await expect(metrics.getByText("Net collected")).toBeVisible();
    await this.page.getByText("Show figures").click();
    await expect(this.page.getByRole("table", { name: "Daily check-ins data table" })).toBeVisible();
  }
}
