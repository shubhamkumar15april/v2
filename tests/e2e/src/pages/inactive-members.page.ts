import { expect } from "@playwright/test";
import { BasePage } from "./base.page";

/** Members without an active plan (expired, frozen, no plan) and active members who stopped visiting. */
export class InactiveMembersPage extends BasePage {
  protected readonly path = "/members/inactive";

  async showGroup(name: "Expired" | "Frozen" | "No plan" | "Not visiting"): Promise<void> {
    await this.step(`show ${name}`, async () => {
      const tab = this.page.getByRole("tab", { name: new RegExp(`^${name}`) });
      await tab.click();
      await expect(tab).toHaveAttribute("aria-selected", "true");
    });
  }

  /** Opens Add member for the member, on the Membership step. */
  async reEnroll(memberName: string): Promise<void> {
    await this.step(`re-enroll ${memberName}`, async () => {
      const row = this.page.getByRole("row").filter({ hasText: memberName });
      await row.getByRole("link", { name: "Re-enroll" }).click();
      await expect(this.page).toHaveURL(/\/members\/new\?memberId=/);
    });
  }
}
