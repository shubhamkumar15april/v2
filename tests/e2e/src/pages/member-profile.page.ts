import { expect, type Locator, type Page } from "@playwright/test";
import { BasePage } from "./base.page";

/** A member's profile. Open it by id (`/members/view?id=<id>`) or arrive from a list or a create flow. */
export class MemberProfilePage extends BasePage {
  protected path: string;

  constructor(page: Page, memberId = "") {
    super(page);
    this.path = `/members/view?id=${memberId}`;
  }

  forMember(memberId: string): MemberProfilePage {
    return new MemberProfilePage(this.page, memberId);
  }

  nameHeading(fullName: string): Locator {
    return this.page.getByRole("heading", { name: fullName });
  }

  get editModeSwitch(): Locator {
    return this.page.getByRole("switch", { name: "Edit mode" });
  }

  /** Turns Edit mode on: changes to the saved record need it. */
  async startEditing(): Promise<void> {
    await this.step("turn Edit mode on", async () => {
      await this.editModeSwitch.click();
      await expect(this.editModeSwitch).toHaveAttribute("aria-checked", "true");
    });
  }

  get cancelMembershipButton(): Locator {
    return this.page.getByRole("button", { name: "Cancel membership" });
  }

  async expectMember(fullName: string): Promise<void> {
    await expect(this.nameHeading(fullName)).toBeVisible();
  }

  /** A member just created on the server (ids start with mem_). */
  async expectCreatedMember(fullName: string): Promise<void> {
    await expect(this.page).toHaveURL(/\/members\/view\?id=mem_/);
    await this.expectMember(fullName);
  }

  /** The member id in the current URL. */
  currentId(): string {
    const url = new URL(this.page.url());
    const id = url.pathname === "/members/view" ? url.searchParams.get("id") : null;
    if (!id) throw new Error(`Not on a member profile: ${this.page.url()}`);
    return id;
  }
}
