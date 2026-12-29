import { expect } from "@playwright/test";
import type { UserData } from "@data/models";
import { tabUntilFocused } from "@utils/keyboard";
import { BasePage } from "./base.page";

export class LoginPage extends BasePage {
  protected readonly path = "/login";

  async signIn(user: Pick<UserData, "email" | "password">): Promise<void> {
    await this.step(`sign in as ${user.email}`, async () => {
      await this.page.getByLabel(/Email/i).fill(user.email);
      await this.page.getByLabel(/Password/i).fill(user.password);
      await this.page.getByRole("button", { name: "Sign in", exact: true }).click();
      await this.expectSignedIn();
    });
  }

  /** Signs in with Tab, typing and Enter only (AC-048). */
  async signInWithKeyboard(user: Pick<UserData, "email" | "password">): Promise<void> {
    await this.step(`sign in with the keyboard as ${user.email}`, async () => {
      await tabUntilFocused(this.page, "#login-email");
      await this.page.keyboard.type(user.email);
      await this.page.keyboard.press("Tab");
      await this.page.keyboard.type(user.password);
      await tabUntilFocused(this.page, 'button[type="submit"]');
      await this.page.keyboard.press("Enter");
      await this.expectSignedIn();
    });
  }

  async expectSignedIn(): Promise<void> {
    await expect(this.page).toHaveURL(/\/overview$/);
  }
}
