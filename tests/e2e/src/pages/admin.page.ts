import { expect } from "@playwright/test";
import { BasePage } from "./base.page";

export class RetentionPage extends BasePage {
  protected readonly path = "/retention";

  override async expectLoaded(): Promise<void> {
    await expect(this.page.getByRole("heading", { name: "Health data & privacy" })).toBeVisible();
  }
}

export class BranchesPage extends BasePage {
  protected readonly path = "/branches";

  override async expectLoaded(): Promise<void> {
    await expect(this.page.getByRole("heading", { level: 1, name: "Branches" })).toBeVisible();
  }

  async openComparison(): Promise<void> {
    await this.step("open the comparison", async () => {
      await this.page.getByRole("tab", { name: "Compare" }).click();
      await expect(this.page).toHaveURL(/\/branches\?tab=compare$/);
      await expect(this.page.getByRole("table")).toBeVisible();
    });
  }

  async choosePeriod(name: string): Promise<void> {
    await this.step(`compare ${name}`, async () => {
      const period = this.page.getByRole("button", { name, exact: true });
      await period.click();
      await expect(period).toHaveAttribute("aria-pressed", "true");
    });
  }

  /** Opens the gym desk of the first branch in the comparison. */
  async openFirstDesk(): Promise<void> {
    await this.step("open the first branch's gym desk", async () => {
      await this.page
        .getByRole("button", { name: /^Open the gym desk of/ })
        .first()
        .click();
      await expect(this.page).toHaveURL(/\/overview$/);
    });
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

  /** Starts Owner TOTP enrollment and checks the QR code and the key to type are shown. */
  async startTotpSetup(password: string): Promise<void> {
    await this.step("start TOTP setup", async () => {
      await expect(this.text("Two-step sign-in", true)).toBeVisible();
      await this.page.getByLabel("Your current password").fill(password);
      await this.page.getByRole("button", { name: "Set up two-step sign-in" }).click();
      await expect(this.page.getByRole("img", { name: "QR code for your authenticator app" })).toBeVisible();
      await expect(this.page.getByRole("link", { name: "Open it in your authenticator app" })).toHaveAttribute(
        "href",
        /^otpauth:\/\/totp\/Forge:/,
      );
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
