import { expect, type Locator } from "@playwright/test";
import { DeskCustomizer } from "@components/desk-customizer.component";
import { BasePage } from "./base.page";

export class OverviewPage extends BasePage {
  protected readonly path = "/overview";
  readonly desk = new DeskCustomizer(this.page);

  get addLeadLink(): Locator {
    return this.page.getByRole("link", { name: /Add lead/i });
  }

  async expectOperationalCounters(): Promise<void> {
    await expect(this.text("Lead follow-ups due today")).toBeVisible();
    await expect(this.text("Overdue equipment maintenance")).toBeVisible();
    await expect(this.addLeadLink).toBeVisible();
  }

  async expectDemoBanner(text: string): Promise<void> {
    await expect(this.page.getByText(text)).toBeVisible();
  }
}
