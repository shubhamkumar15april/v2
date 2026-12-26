import { expect } from "@playwright/test";
import type { MemberData } from "@data/models";
import { BasePage } from "./base.page";

/**
 * Enroll and pay (AC-001), one flow on /members/new: Member → Plan → Payment → Invoice & done, for a new member, an existing
 * member or a lead. Nothing is saved before a Save button; Save on Payment creates the member, membership and invoice
 * together and records the payment. The old /enroll addresses redirect here.
 */
export class EnrollPage extends BasePage {
  protected readonly path = "/members/new";

  /** Enrolls a new member on the first plan, collects the full fee, then opens their profile. */
  async enroll(member: MemberData): Promise<void> {
    await this.step(`enroll ${member.firstName} ${member.lastName}`, async () => {
      await this.fillDetails(member);
      await this.choosePlan();
      await this.payAndSave("Full payment");
      await this.openProfile();
    });
  }

  /** Enrolls a new member and pays online; the demo plays Razorpay's part. */
  async enrollPayingOnline(member: MemberData): Promise<void> {
    await this.step(`enroll ${member.firstName} ${member.lastName}, paying online`, async () => {
      await this.fillDetails(member);
      await this.choosePlan();
      await this.page.getByRole("button", { name: /^Pay now/ }).click();
      await expect(this.page.getByRole("img", { name: /QR code to pay/ })).toBeVisible();
      await this.page.getByRole("button", { name: /Simulate the payment/ }).click();
      await expect(this.page.getByText("Member enrolled")).toBeVisible();
    });
  }

  /** Step 1: a new member's details (mobile number and email are required). */
  async fillDetails(member: MemberData): Promise<void> {
    await this.step("fill in member details", async () => {
      await expect(this.page.getByRole("navigation", { name: "Enroll and pay steps" })).toBeVisible();
      await this.page.getByRole("button", { name: "Add new member" }).click();
      await this.page.getByLabel(/First name/i).fill(member.firstName);
      await this.page.getByLabel(/Last name/i).fill(member.lastName);
      await this.page.getByLabel(/^Mobile number/).fill(member.phone);
      await this.page.getByLabel(/^Email/i).fill(member.email);
      await this.page.getByRole("button", { name: "Continue to Plan" }).click();
    });
  }

  /** Step 2: the default plan and start date. */
  async choosePlan(): Promise<void> {
    await this.step("choose the plan", async () => {
      await this.page.getByRole("button", { name: "Continue to Payment" }).click();
    });
  }

  /** Step 3: how the fee is settled, then Save, which stores everything. */
  async payAndSave(option: "Full payment" | "Part payment" | "Pay later", amount?: string): Promise<void> {
    await this.step(`payment: ${option}`, async () => {
      await this.page.getByRole("radio", { name: new RegExp(`^${option}`) }).check();
      if (amount) await this.page.getByLabel(/^Amount now/).fill(amount);
      if (option !== "Pay later") {
        await this.page.getByRole("radio", { name: /^Paid another way/ }).check();
        await this.page.getByLabel("How was it paid?").selectOption("cash");
      }
      await expect(this.page.getByText("Nothing is saved until you press the last button.")).toBeVisible();
      await this.page.getByRole("button", { name: /^Save/ }).click();
      await expect(this.page.getByText("Member enrolled")).toBeVisible();
    });
  }

  /** Step 4: the created record's next actions. */
  async openProfile(): Promise<void> {
    await this.step("open the member profile", async () => {
      await this.page.getByRole("link", { name: "Open member profile" }).click();
    });
  }
}
