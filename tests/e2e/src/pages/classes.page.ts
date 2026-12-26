import { expect, type Locator } from "@playwright/test";
import type { ClassData } from "@data/models";
import { BasePage } from "./base.page";

export class ClassesPage extends BasePage {
  protected readonly path = "/classes";

  async showAgenda(): Promise<void> {
    await this.page.getByRole("button", { name: "Agenda" }).click();
  }

  joinLink(provider: string): Locator {
    return this.page.getByRole("link", { name: `Join ${provider}` }).first();
  }
}

export class NewClassPage extends BasePage {
  protected readonly path = "/classes/new";

  /** Creates an online class and lands on its detail page. */
  async createOnlineClass(cls: ClassData): Promise<void> {
    await this.step(`create online class ${cls.name}`, async () => {
      await this.page.getByLabel("Class name").fill(cls.name);
      await this.page.getByLabel("Class format").selectOption(cls.format);
      await this.page.getByLabel("Capacity").fill("12");
      await this.page.getByLabel("Meeting link").fill(cls.meetingLink);
      await this.page.getByRole("button", { name: "Save class" }).click();
      await expect(this.page).toHaveURL(/\/classes\/view\?id=cls_/);
    });
  }

  async expectJoinLink(cls: ClassData): Promise<void> {
    await expect(this.page.getByRole("link", { name: `Join ${cls.formatLabel}` })).toHaveAttribute(
      "href",
      cls.meetingLink,
    );
  }
}
