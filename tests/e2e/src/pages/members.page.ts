import { expect, type Locator } from "@playwright/test";
import { ViewCustomizer } from "@components/view-customizer.component";
import { BasePage } from "./base.page";

export class MembersPage extends BasePage {
  protected readonly path = "/members";
  readonly view = new ViewCustomizer(this.page);

  memberLink(name: string): Locator {
    return this.page.getByRole("link", { name });
  }

  get drawer(): Locator {
    return this.page.getByRole("dialog");
  }

  async openMember(name: string): Promise<void> {
    await this.step(`open ${name}`, () => this.memberLink(name).click());
  }

  /** Opens the first row's route-backed quick-view drawer (AC-045). */
  async openFirstQuickView(): Promise<void> {
    await this.step("open the first quick view", async () => {
      await this.page.getByRole("button", { name: "Quick view" }).first().click();
      await expect(this.page).toHaveURL(/preview=/);
      await expect(this.drawer).toBeVisible();
    });
  }

  async closeDrawer(): Promise<void> {
    await this.page.getByRole("button", { name: "Close drawer" }).click();
  }
}
