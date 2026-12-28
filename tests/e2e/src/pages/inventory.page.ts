import { expect } from "@playwright/test";
import type { InventoryData } from "@data/models";
import { BasePage } from "./base.page";

export class InventoryPage extends BasePage {
  protected readonly path = "/inventory";

  async createItem(item: InventoryData): Promise<void> {
    await this.step(`create item ${item.name}`, async () => {
      await this.page.getByRole("button", { name: "Add item", exact: true }).click();
      await this.page.locator("#inv-name").fill(item.name);
      await this.page.locator("#inv-sup").fill(item.supplier);
      await this.page.getByRole("dialog").getByRole("button", { name: "Add item" }).click();
      await expect(this.page.getByRole("cell", { name: new RegExp(item.name) })).toBeVisible();
    });
  }

  /** Records a movement on the selected item and checks the new stock level. */
  async recordMovement(item: InventoryData): Promise<void> {
    await this.step(`move ${item.movementDelta} ${item.unit}`, async () => {
      await this.page.getByRole("button", { name: "Stock movement", exact: true }).click();
      await this.page.locator("#mov-delta").fill(String(item.movementDelta));
      await this.page.getByRole("button", { name: "Record movement" }).click();
      await expect(
        this.page.getByRole("cell", { name: new RegExp(`${item.movementDelta} ${item.unit}`) }),
      ).toBeVisible();
    });
  }
}
