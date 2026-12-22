import { expect, type Locator, type Page } from "@playwright/test";

/** Navigation shell around every signed-in screen: sidebar, account menu, offline notice. */
export class AppShell {
  constructor(private readonly page: Page) {}

  get collapseSidebarButton(): Locator {
    return this.page.getByRole("button", { name: "Collapse sidebar" });
  }

  get expandSidebarButton(): Locator {
    return this.page.getByRole("button", { name: "Expand sidebar" });
  }

  get offlineNotice(): Locator {
    return this.page.getByText("You are offline. This action needs a connection.");
  }

  async collapseSidebar(): Promise<void> {
    await this.collapseSidebarButton.click();
    await expect(this.expandSidebarButton).toBeVisible();
  }

  async expandSidebar(): Promise<void> {
    await this.expandSidebarButton.click();
    await expect(this.collapseSidebarButton).toBeVisible();
  }

  async openAccountMenu(): Promise<void> {
    await this.page.getByRole("button", { name: "Account menu" }).click();
  }

  accountMenuLink(name: string | RegExp): Locator {
    return this.page.getByRole("link", { name });
  }
}
