import { expect } from "@playwright/test";
import type { MemberImportData } from "@data/models";
import { BasePage } from "./base.page";

/** Two-step CSV import: a zero-write preview, then an explicit apply (AC-051, AC-052). */
export class MemberImportPage extends BasePage {
  protected readonly path = "/members/import";

  async preview(data: MemberImportData): Promise<void> {
    await this.step("preview the CSV", async () => {
      await this.page.getByText("Paste the rows instead").click();
      await this.page.locator("#csv-text").fill(data.csv);
      await this.page.getByRole("button", { name: "Check the rows" }).click();
      // The first preview can wait on the CSV edge function's cold start (it fetches its npm dependencies).
      await expect(this.page.getByText(new RegExp(`Valid:\\s*${data.expectedValid}`))).toBeVisible({ timeout: 30_000 });
      await expect(this.page.getByText(new RegExp(`Errors:\\s*${data.expectedErrors}`))).toBeVisible();
    });
  }

  async applyValidRows(count: number): Promise<void> {
    await this.step(`apply ${count} valid rows`, async () => {
      await this.page.getByRole("button", { name: `Import ${count} members` }).click();
      await this.page.getByRole("button", { name: `Confirm import (${count} rows)` }).click();
      await expect(this.page.getByText(new RegExp(`Import completed:\\s*${count} created`))).toBeVisible();
    });
  }
}
