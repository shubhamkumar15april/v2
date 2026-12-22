import { expect } from "@playwright/test";
import type { MemberData } from "@data/models";
import { BasePage } from "./base.page";

/**
 * Add member (AC-001), one flow on /members/new: Member details → Membership → Payment → Review → Complete. Nothing is
 * saved before Review; confirming there creates the member, membership and invoice together and records the payment.
 * The old /enroll addresses redirect here.
 */
export class EnrollPage extends BasePage {
  protected readonly path = "/members/new";

  /** Adds and enrolls the member on the first plan, collects the full fee, then opens their profile. */
  async enroll(member: MemberData): Promise<void> {
    await this.step(`add and enroll ${member.firstName} ${member.lastName}`, async () => {
      await this.fillDetails(member);
      await this.chooseMembership();
      await this.choosePayment("Collect payment");
      await this.confirm("Create member & enroll");
      await this.openProfile();
    });
  }

  /** Step 1: the person's details (mobile number and email are required). */
  async fillDetails(member: MemberData): Promise<void> {
    await this.step("fill in member details", async () => {
      await expect(this.page.getByRole("navigation", { name: "Add member steps" })).toBeVisible();
      await this.page.getByLabel(/First name/i).fill(member.firstName);
      await this.page.getByLabel(/Last name/i).fill(member.lastName);
      await this.page.getByLabel(/Mobile number/i).fill(member.phone);
      await this.page.getByLabel(/^Email/i).fill(member.email);
      await this.page.getByRole("button", { name: "Next: Membership" }).click();
    });
  }

  /** Step 2: enroll now on the default plan and start date. */
  async chooseMembership(): Promise<void> {
    await this.step("choose the membership", async () => {
      const enrollNow = this.page.getByRole("radio", { name: /Enroll now/ });
      if (await enrollNow.isVisible()) await enrollNow.check();
      await this.page.getByRole("button", { name: "Next: Payment" }).click();
    });
  }

  /** Step 3: how the fee is settled. */
  async choosePayment(option: "Collect payment" | "Record partial payment" | "Pay later", amount?: string) {
    await this.step(`payment: ${option}`, async () => {
      await this.page.getByRole("radio", { name: new RegExp(`^${option}`) }).check();
      if (amount) await this.page.getByLabel(/^Amount received/).fill(amount);
      await this.page.getByRole("button", { name: "Next: Review" }).click();
    });
  }

  /** Step 4: confirms the summary, which saves everything. */
  async confirm(label: "Create member & enroll" | "Confirm enrollment" | "Create member"): Promise<void> {
    await this.step("confirm on review", async () => {
      await expect(this.page.getByText("Nothing is saved until you confirm.")).toBeVisible();
      await this.page.getByRole("button", { name: label }).click();
      await expect(this.page.getByText(/^Member (enrolled|created)$/)).toBeVisible();
    });
  }

  /** Step 5: the created record's next actions. */
  async openProfile(): Promise<void> {
    await this.step("open the member profile", async () => {
      await this.page.getByRole("link", { name: "Open member profile" }).click();
    });
  }
}
