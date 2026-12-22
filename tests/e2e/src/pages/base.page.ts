import { expect, test, type Locator, type Page } from "@playwright/test";
import { hasHorizontalOverflow } from "@utils/layout";

/**
 * Base of every page object. A page object owns its route, its locators and the user actions on that screen;
 * tests never use raw selectors. Actions run inside named `test.step`s so reports read as user journeys.
 */
export abstract class BasePage {
  /** Route of the screen, relative to baseURL. */
  protected abstract readonly path: string;

  constructor(readonly page: Page) {}

  /** The screen's level-1 heading (every Forge screen has exactly one). */
  get heading(): Locator {
    return this.page.getByRole("heading", { level: 1 });
  }

  /** Opens the screen (optionally with a query string, e.g. `?status=active`) and waits for it to render. */
  async open(query = ""): Promise<this> {
    await this.step(`open ${this.path}${query}`, async () => {
      await this.page.goto(`${this.path}${query}`);
      await this.expectLoaded();
    });
    return this;
  }

  async expectLoaded(): Promise<void> {
    await expect(this.heading).toBeVisible();
  }

  async expectAt(): Promise<void> {
    await expect(this.page).toHaveURL(new RegExp(`${escapeRegExp(this.path.split("?")[0] ?? this.path)}(\\?.*)?$`));
  }

  /**
   * Polls until the layout settles: charts and resize observers re-measure after a viewport or zoom change, so a
   * single sample taken mid-reflow can report overflow that disappears a frame later.
   */
  async expectNoHorizontalOverflow(context = this.path): Promise<void> {
    await expect
      .poll(() => hasHorizontalOverflow(this.page), { message: `horizontal overflow on ${context}` })
      .toBe(false);
  }

  protected step<T>(title: string, body: () => Promise<T>): Promise<T> {
    return test.step(`${this.constructor.name}: ${title}`, body, { box: true });
  }

  /** Visible text anywhere on the screen. */
  text(value: string | RegExp, exact = false): Locator {
    return this.page.getByText(value, { exact }).first();
  }
}

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
