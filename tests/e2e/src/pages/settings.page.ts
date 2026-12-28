import { expect, type Locator } from "@playwright/test";
import { BasePage } from "./base.page";

/** Settings hub: section bar, filter, UI reset; plus the Appearance section controls. */
export class SettingsPage extends BasePage {
  protected readonly path = "/settings";

  // --- Hub ---------------------------------------------------------------------------------------------------
  get filter(): Locator {
    return this.page.getByLabel("Filter settings");
  }

  async openAppearance(): Promise<void> {
    await this.open("?section=appearance");
  }

  async openFromMenu(section: string): Promise<void> {
    const menu = this.page.getByRole("navigation", { name: "Settings menu" });
    await menu.getByRole("link", { name: section }).click();
  }

  /** The hub or one of its sections: the Settings menu and the filter are on every Settings page. */
  async expectHub(): Promise<void> {
    await expect(this.page.getByRole("navigation", { name: "Settings menu" })).toBeVisible();
    await expect(this.filter).toBeVisible();
  }

  async pinFirstModule(): Promise<void> {
    await this.page.getByRole("button", { name: "Pin" }).first().click();
    await expect(this.text("Pinned", true)).toBeVisible();
  }

  async resetUiDefaults(): Promise<void> {
    await this.page.getByRole("button", { name: "Reset look and layout" }).click();
    await this.page.getByRole("dialog").getByRole("button", { name: "Reset to defaults" }).click();
  }

  // --- Appearance --------------------------------------------------------------------------------------------
  colorMode(mode: "light" | "dark"): Locator {
    const name = mode === "light" ? "Studio Light" : "Obsidian Dark";
    return this.page.getByRole("group", { name: "Color mode" }).getByRole("radio", { name });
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

  /** The preview navigation bar: bars blur what moves behind them, cards do not. */
  get previewBar(): Locator {
    return this.page.locator("figure").filter({ hasText: "Live preview" }).locator(".glass-navigation");
  }

  get body(): Locator {
    return this.page.locator("body");
  }

  async setColorMode(mode: "light" | "dark"): Promise<void> {
    // The radio itself is visually hidden: its card is what people click.
    await this.colorMode(mode).check({ force: true });
    // <html> carries the font classes too, so look for the mode among them, and for the other one to be gone.
    await expect(this.page.locator("html")).toContainClass(mode);
    await expect(this.page.locator("html")).not.toContainClass(mode === "light" ? "dark" : "light");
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
