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
      // The page's New enquiry button opens the form; saving returns to the pipeline.
      await this.page.getByRole("link", { name: "New enquiry", exact: true }).click();
      await expect(this.page).toHaveURL(/\/leads\/new/);
      await this.page.locator("#first-name").fill(lead.firstName);
      await this.page.locator("#last-name").fill(lead.lastName);
      await this.page.locator("#phone").fill(lead.phone);
      await this.page.getByRole("button", { name: "Add Email and personal details" }).click();
      await this.page.locator("#email").fill(lead.email);
      await this.page.getByRole("button", { name: "Save enquiry" }).click();
      await expect(this.page).toHaveURL(/\/leads\?created=/);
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

  /** Enrolls the lead on the first plan through Enroll and pay; saving makes it a member. */
  async convertToMember(): Promise<void> {
    await this.step("convert to member", async () => {
      await this.page.getByRole("link", { name: "Enroll and pay" }).last().click();
      await expect(this.page).toHaveURL(/\/members\/new\?leadId=/);
      await expect(this.page.getByRole("button", { name: "Choose someone else" })).toBeVisible();
      await this.page.getByRole("button", { name: "Continue to Plan" }).click();
      await this.page.getByRole("button", { name: "Continue to Payment" }).click();
      await this.page.getByRole("radio", { name: /^Paid another way/ }).check();
      await this.page.getByLabel("How was it paid?").selectOption("cash");
      await this.page.getByRole("button", { name: /^Save and collect/ }).click();
      await expect(this.page.getByText("Member enrolled")).toBeVisible();
    });
  }
}
