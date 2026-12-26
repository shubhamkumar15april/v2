import { expect, type Locator } from "@playwright/test";
import { tabUntilFocused } from "@utils/keyboard";
import { BasePage } from "./base.page";

/** Desk check-in. */
export class AttendancePage extends BasePage {
  protected readonly path = "/attendance";

  async openDevices(): Promise<void> {
    await this.open("/devices");
  }

  async expectNotConnected(): Promise<void> {
    await expect(this.text("Not connected", true)).toBeVisible();
  }

  memberResult(name: string): Locator {
    return this.page.getByRole("button", { name: new RegExp(name, "i") }).first();
  }

  get confirmCheckInButton(): Locator {
    return this.page.getByRole("button", { name: "Confirm check-in" });
  }

  async checkIn(search: string, memberName: string): Promise<void> {
    await this.step(`check in ${memberName}`, async () => {
      await this.page.getByLabel("Lookup member for check-in").fill(search);
      await this.memberResult(memberName).click();
      await this.confirmCheckInButton.click();
      await this.expectCheckedIn(memberName);
    });
  }

  /** Same journey with the keyboard only (AC-048). */
  async checkInWithKeyboard(search: string, memberName: string): Promise<void> {
    await this.step(`check in ${memberName} with the keyboard`, async () => {
      await tabUntilFocused(this.page, 'input[type="search"]');
      await this.page.keyboard.type(search);
      const result = this.memberResult(memberName);
      await expect(result).toBeVisible();
      await result.focus();
      await this.page.keyboard.press("Enter");
      await expect(this.confirmCheckInButton).toBeVisible();
      await this.confirmCheckInButton.focus();
      await this.page.keyboard.press("Enter");
      await this.expectCheckedIn(memberName);
    });
  }

  async expectCheckedIn(memberName: string): Promise<void> {
    await expect(this.page.getByText(new RegExp(`Checked in ${memberName}`, "i"))).toBeVisible();
  }
}
