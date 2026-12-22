import { expect } from "@playwright/test";
import type { BranchData, UserData } from "@data/models";
import { BasePage } from "./base.page";

/** First-run wizard: creates the first branch and the Owner (AC-053). */
export class SetupPage extends BasePage {
  protected readonly path = "/setup";

  override async expectLoaded(): Promise<void> {
    await expect(this.page.getByRole("heading", { name: "Initial Forge Setup" })).toBeVisible();
  }

  async initialize(token: string, branch: BranchData, owner: UserData): Promise<void> {
    await this.step(`initialize "${branch.name}" with Owner ${owner.email}`, async () => {
      await this.page.getByLabel(/One-time setup token/i).fill(token);
      await this.page.getByLabel(/Branch name/i).fill(branch.name);
      await this.page.getByLabel(/Owner display name/i).fill(owner.displayName);
      await this.page.getByLabel(/Owner email/i).fill(owner.email);
      await this.page.getByLabel(/Owner password/i).fill(owner.password);
      await this.page.getByRole("button", { name: "Initialize Forge" }).click();
      await expect(this.page).toHaveURL(/\/login$/);
    });
  }
}
