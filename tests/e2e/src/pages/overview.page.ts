import { expect, type Locator } from "@playwright/test";
import { DeskCustomizer } from "@components/desk-customizer.component";
import { BasePage } from "./base.page";

export class OverviewPage extends BasePage {
  protected readonly path = "/overview";
  readonly desk = new DeskCustomizer(this.page);

  get leadsLink(): Locator {
    return this.page.getByRole("region", { name: "Quick actions" }).getByRole("link", { name: "Enquiries" });
  }

  async expectOperationalCounters(): Promise<void> {
    await expect(this.page.getByRole("region", { name: "Needs attention" })).toBeVisible();
    await expect(this.leadsLink).toBeVisible();
  }

  async expectDemoBanner(text: string): Promise<void> {
    await expect(this.page.getByText(text)).toBeVisible();
  }
}
