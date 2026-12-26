import { expect } from "@playwright/test";
import { BasePage } from "./base.page";

const GROUPS = {
  "All inactive members": "not_active",
  "Plan expired": "expired",
  Frozen: "frozen",
  "No plan": "none",
  "Not visiting": "not_visiting",
  "Left the gym": "inactive",
} as const;

/** The directory filtered to inactive members: a group in its status dropdown. */
export class InactiveMembersPage extends BasePage {
  protected readonly path = "/members?status=not_active";

  async showGroup(name: keyof typeof GROUPS): Promise<void> {
    await this.step(`show ${name}`, async () => {
      const status = this.page.getByLabel("Filter by status");
      await status.selectOption(GROUPS[name]);
      await expect(status).toHaveValue(GROUPS[name]);
    });
  }

  /** Opens Enroll and pay for the member, on the Plan step. */
  async reEnroll(memberName: string): Promise<void> {
    await this.step(`re-enroll ${memberName}`, async () => {
      const row = this.page.getByRole("row").filter({ hasText: memberName });
      await row.getByRole("link", { name: "Re-enroll" }).click();
      await expect(this.page).toHaveURL(/\/members\/new\?memberId=/);
    });
  }
}
