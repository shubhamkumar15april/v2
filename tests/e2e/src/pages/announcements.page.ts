import { expect } from "@playwright/test";
import type { AnnouncementData } from "@data/models";
import { BasePage } from "./base.page";

export class AnnouncementsPage extends BasePage {
  protected readonly path = "/announcements";

  async publish(announcement: AnnouncementData): Promise<void> {
    await this.step(`publish "${announcement.title}"`, async () => {
      await this.page.getByRole("button", { name: "New announcement", exact: true }).click();
      await this.page.locator("#ann-title").fill(announcement.title);
      await this.page.locator("#ann-body").fill(announcement.body);
      await this.page.getByRole("button", { name: "Publish announcement" }).click();
      await expect(this.text(announcement.title)).toBeVisible();
    });
  }
}
