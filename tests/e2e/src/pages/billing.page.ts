import { expect } from "@playwright/test";
import { BasePage } from "./base.page";

export class BillingPage extends BasePage {
  protected readonly path = "/billing";

  async openPayNowSetup(): Promise<void> {
    await this.open("/pay-now");
  }

  async expectNotConnected(): Promise<void> {
    await expect(this.text("Not connected", true)).toBeVisible();
  }

  /** Opens the first unpaid invoice and records cash for it: the desk has to say how it was paid. */
  async recordDemoPayment(): Promise<void> {
    await this.step("record a cash payment on an unpaid invoice", async () => {
      await this.page.locator('a[href^="/billing/invoices/view"]:visible').first().click();
      await this.page
        .getByRole("button", { name: /Pay now/ })
        .first()
        .click();
      await this.page.getByRole("radio", { name: /^Paid another way/ }).check();
      await this.page.getByLabel("How was it paid?").selectOption("cash");
      await this.page.getByRole("button", { name: "Record payment" }).click();
      await expect(this.page.getByText("Payment recorded. The invoice below is updated.")).toBeVisible();
    });
  }

  /** A payment the desk recorded says it is unverified (AC-087). Needs one recorded payment in the list. */
  async expectManualPaymentDisclaimer(): Promise<void> {
    await this.page.locator('a[href^="/billing/payments/view"]:visible').first().click();
    await expect(this.text(/Recorded manually\. Not verified by a bank or payment provider\./i)).toBeVisible();
  }
}
