import { expect, type Locator } from "@playwright/test";
import type { LeadData } from "@data/models";
import { BasePage } from "./base.page";

export class LeadsPage extends BasePage {
  protected readonly path = "/leads";

  leadLink(lead: LeadData): Locator {
    return this.page.getByRole("link", { name: `${lead.firstName} ${lead.lastName}` });
  }

  async createLead(lead: LeadData): Promise<void> {
    await this.step(`create lead ${lead.firstName} ${lead.lastName}`, async () => {
      // Leads are added on the Add member form, switched to Lead; saving returns to the pipeline.
      await this.page.getByRole("link", { name: "Add lead" }).click();
      await expect(this.page.getByRole("button", { name: "Lead (enquiry)" })).toHaveAttribute("aria-pressed", "true");
      await this.page.locator("#first-name").fill(lead.firstName);
      await this.page.locator("#last-name").fill(lead.lastName);
      await this.page.locator("#phone").fill(lead.phone);
      await this.page.locator("#email").fill(lead.email);
      await this.page.getByRole("button", { name: "Save lead" }).click();
      await expect(this.page).toHaveURL(/\/leads/);
      await expect(this.leadLink(lead)).toBeVisible();
    });
  }

  async openLead(lead: LeadData): Promise<void> {
    await this.leadLink(lead).click();
    await expect(this.page).toHaveURL(/\/leads\/view\?id=ld_/);
  }
}

export class LeadDetailPage extends BasePage {
  protected readonly path = "/leads";

  async moveToStage(stage: string): Promise<void> {
    await this.step(`move to stage ${stage}`, async () => {
      await this.page.locator("#stage-sel").selectOption(stage);
      await this.page.getByRole("button", { name: "Update stage" }).click();
      await expect(this.text(new RegExp(stage, "i"))).toBeVisible();
    });
  }

  async addActivity(note: string): Promise<void> {
    await this.step("add an activity", async () => {
      await this.page.locator("#act-note").fill(note);
      await this.page.getByRole("button", { name: "Add activity" }).click();
      await expect(this.page.getByText(note)).toBeVisible();
    });
  }

  /** Converts the lead, which opens Add member for the new member on the Membership step. */
  async convertToMember(): Promise<void> {
    await this.step("convert to member", async () => {
      await this.page.getByRole("button", { name: /^(Convert & enroll|Link to .* & enroll)$/ }).click();
      await expect(this.page).toHaveURL(/\/members\/new\?memberId=mem_[^&]+&leadId=/);
      await expect(this.page.getByRole("navigation", { name: "Add member steps" })).toBeVisible();
    });
  }
}
