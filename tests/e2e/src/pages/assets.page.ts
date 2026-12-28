import { expect } from "@playwright/test";
import type { AssetData } from "@data/models";
import { BasePage } from "./base.page";

/** Equipment register and maintenance tasks. */
export class AssetsPage extends BasePage {
  protected readonly path = "/assets";

  async registerAsset(asset: AssetData): Promise<void> {
    await this.step(`register ${asset.name}`, async () => {
      await this.page.getByRole("button", { name: "Add equipment", exact: true }).click();
      await this.page.locator("#ast-tag").fill(asset.assetTag);
      await this.page.locator("#ast-name").fill(asset.name);
      await this.page.getByRole("dialog").getByRole("button", { name: "Add equipment" }).click();
      await expect(this.page.getByRole("cell", { name: asset.name })).toBeVisible();
    });
  }

  /** Schedules maintenance on the selected asset; a past due date shows as overdue. */
  async scheduleMaintenance(asset: AssetData): Promise<void> {
    await this.step(`schedule "${asset.maintenanceDescription}"`, async () => {
      await this.page.getByRole("button", { name: "Schedule maintenance", exact: true }).click();
      await this.page.locator("#mnt-desc").fill(asset.maintenanceDescription);
      await this.page.locator("#mnt-due").fill(asset.maintenanceDueOn);
      await this.page.getByRole("dialog").getByRole("button", { name: "Schedule maintenance" }).click();
      await expect(this.text(asset.maintenanceDescription)).toBeVisible();
    });
  }

  async expectOverdueTask(): Promise<void> {
    await expect(this.text("Overdue")).toBeVisible();
  }

  async markFirstTaskDone(): Promise<void> {
    await this.page.getByRole("button", { name: "Mark done" }).first().click();
  }
}
