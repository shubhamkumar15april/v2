import { expect } from "@playwright/test";
import { BasePage } from "./base.page";

export class RetentionPage extends BasePage {
  protected readonly path = "/retention";

  override async expectLoaded(): Promise<void> {
    await expect(this.page.getByRole("heading", { name: "Health data & privacy" })).toBeVisible();
  }
}

export class ReconciliationPage extends BasePage {
  protected readonly path = "/admin/reconciliation";

  async runCheck(): Promise<void> {
    await this.step("run the reconciliation check", async () => {
      await this.page.getByRole("button", { name: "Run check now" }).click();
      await expect(this.page.getByText(/Reconciliation scan complete/)).toBeVisible();
    });
  }
}

export class MyAccountPage extends BasePage {
  protected readonly path = "/my-account";

  override async expectLoaded(): Promise<void> {
    await expect(this.page.getByRole("heading", { name: "My Account" })).toBeVisible();
  }

  /** Starts Owner TOTP enrollment and checks the manual secret and otpauth URI are shown. */
  async startTotpSetup(): Promise<void> {
    await this.step("start TOTP setup", async () => {
      await expect(this.text("Two-factor authentication (TOTP)", true)).toBeVisible();
      await this.page.getByRole("button", { name: "Set up TOTP MFA" }).click();
      await expect(this.text("Manual secret (Base32):")).toBeVisible();
      await expect(this.text(/otpauth:\/\/totp\/Forge:/)).toBeVisible();
    });
  }
}

export class NotFoundPage extends BasePage {
  protected readonly path = "/this-route-does-not-exist";

  override async expectLoaded(): Promise<void> {
    await expect(this.page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  }

  async expectRecoveryLinks(): Promise<void> {
    const main = this.page.getByRole("main");
    await expect(main.getByRole("link", { name: "Overview" }).first()).toBeVisible();
    await expect(main.getByRole("link", { name: "Portal" })).toBeVisible();
  }
}
