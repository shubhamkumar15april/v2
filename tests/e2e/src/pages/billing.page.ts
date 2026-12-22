import { expect } from "@playwright/test";
import { BasePage } from "./base.page";

export class BillingPage extends BasePage {
  protected readonly path = "/billing";

  /** Demo shortcut: records a sample manual payment. */
  async recordDemoPayment(): Promise<void> {
    await this.step("record a demo payment", async () => {
      await this.page.getByRole("button", { name: "Record" }).click();
      await expect(this.page.getByText(/Recorded demo payment/i)).toBeVisible();
    });
  }

  /** Manual payments are labeled as unverified (AC-087). */
  async expectManualPaymentDisclaimer(): Promise<void> {
    await expect(this.text(/Recorded manually\. Not verified by a bank or payment provider\./i)).toBeVisible();
  }
}
