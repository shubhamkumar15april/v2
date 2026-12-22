import { expect, type Locator } from "@playwright/test";
import { BasePage } from "./base.page";

/** Settings hub: section rail, filter, integrations, UI reset; plus the Appearance section controls. */
export class SettingsPage extends BasePage {
  protected readonly path = "/settings";

  // --- Hub ---------------------------------------------------------------------------------------------------
  get filter(): Locator {
    return this.page.getByLabel("Filter settings");
  }

  async openAppearance(): Promise<void> {
    await this.open("?section=appearance");
  }

  /** The hub or one of its sections: the Settings menu and the filter are on every Settings page. */
  async expectHub(): Promise<void> {
    await expect(this.page.getByRole("navigation", { name: "Settings menu" })).toBeVisible();
    await expect(this.filter).toBeVisible();
  }

  async expectIntegrationsNotConnected(): Promise<void> {
    await expect(this.text("Not connected")).toBeVisible();
  }

  async collapseRail(): Promise<void> {
    await this.page.getByRole("button", { name: "Collapse settings menu" }).click();
    await expect(this.page.getByRole("button", { name: "Expand settings menu" })).toBeVisible();
  }

  async expandRail(): Promise<void> {
    await this.page.getByRole("button", { name: "Expand settings menu" }).click();
  }

  async pinFirstModule(): Promise<void> {
    await this.page.getByRole("button", { name: "Pin" }).first().click();
    await expect(this.text("Pinned", true)).toBeVisible();
  }

  async resetUiDefaults(): Promise<void> {
    await this.page.getByRole("button", { name: "Reset UI defaults" }).click();
  }

  // --- Appearance --------------------------------------------------------------------------------------------
  get colorMode(): Locator {
    return this.page.getByLabel("Color mode", { exact: true });
  }

  get transparency(): Locator {
    return this.page.getByRole("slider", { name: "Glass transparency" });
  }

  get pageBackground(): Locator {
    return this.page.getByLabel("Page background", { exact: true });
  }

  get preview(): Locator {
    return this.page.locator("figure").filter({ hasText: "Live preview" }).locator(".glass-panel");
  }

  get body(): Locator {
    return this.page.locator("body");
  }

  async setColorMode(mode: "light" | "dark"): Promise<void> {
    await this.colorMode.selectOption(mode);
    await expect(this.page.locator("html")).toHaveClass(mode);
  }

  async showBackgroundControls(): Promise<void> {
    await this.page.getByText("Background & glass", { exact: true }).click();
  }

  async setPageBackground(hex: string): Promise<void> {
    await this.pageBackground.fill(hex);
    await this.pageBackground.press("Enter");
  }

  async setTransparency(percent: number): Promise<void> {
    await this.transparency.fill(String(percent));
  }

  async applyPreset(name: string): Promise<void> {
    await this.page.getByRole("button", { name, exact: false }).click();
  }

  async resetLightCustomizations(): Promise<void> {
    await this.page.getByRole("button", { name: "Reset light customizations" }).click();
  }

  /** Alpha (0–255) of the preview panel's computed background colour. */
  previewAlpha(): Promise<number | undefined> {
    return this.preview.evaluate((node) => {
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d");
      if (!context) return undefined;
      context.fillStyle = getComputedStyle(node).backgroundColor;
      context.fillRect(0, 0, 1, 1);
      return context.getImageData(0, 0, 1, 1).data[3];
    });
  }
}
