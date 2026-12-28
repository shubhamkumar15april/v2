import { expect } from "@playwright/test";
import type { ExpenseData } from "@data/models";
import { BasePage } from "./base.page";

/** Append-only expense ledger: voids add a negative reversal row. */
export class ExpensesPage extends BasePage {
  protected readonly path = "/expenses";

  async recordExpense(expense: ExpenseData): Promise<void> {
    await this.step(`record ${expense.category} expense from ${expense.supplier}`, async () => {
      await this.page.getByRole("button", { name: "Record expense", exact: true }).click();
      await this.page.locator("#exp-cat").selectOption(expense.category);
      await this.page.locator("#exp-amt").fill(String(expense.amountMajor));
      await this.page.locator("#exp-sup").fill(expense.supplier);
      await this.page.getByRole("button", { name: "Record expense" }).click();
      await expect(this.page.getByText(expense.supplier)).toBeVisible();
    });
  }

  async voidLatest(reason: string): Promise<void> {
    await this.step("void the latest expense", async () => {
      await this.page.getByRole("button", { name: "Void" }).first().click();
      await this.page.locator("#void-exp-reason").fill(reason);
      await this.page.getByRole("button", { name: /^Void ₹|^Void expense/i }).click();
      await expect(this.text("Reversal", true)).toBeVisible();
    });
  }
}
