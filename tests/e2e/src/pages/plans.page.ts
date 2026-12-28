import { expect } from "@playwright/test";
import type { PlanData } from "@data/models";
import { BasePage } from "./base.page";

export class PlansPage extends BasePage {
  protected readonly path = "/plans";

  async createPlan(plan: PlanData): Promise<void> {
    await this.step(`create plan ${plan.name}`, async () => {
      await this.page.getByRole("button", { name: "New plan", exact: true }).click();
      await this.page.getByLabel("Plan name").fill(plan.name);
      await this.page.getByLabel("Plan description").fill(plan.description);
      await this.page.getByLabel("Duration days").fill(String(plan.durationDays));
      await this.page.getByLabel("Price (INR)").fill(String(plan.priceMinor / 100));
      await this.page.getByRole("button", { name: "Create", exact: true }).click();
      await expect(this.page.getByText("Plan created with version v1.")).toBeVisible();
    });
  }
}
