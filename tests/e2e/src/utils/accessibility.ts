import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

const wcagTags = ["wcag2a", "wcag2aa", "wcag22aa"];

/** axe-core WCAG 2.2 AA audit; fails on serious or critical violations (AC-141). */
export class AccessibilityAuditor {
  constructor(private readonly page: Page) {}

  async expectNoBlockingViolations(label = this.page.url()): Promise<void> {
    const result = await new AxeBuilder({ page: this.page }).withTags(wcagTags).analyze();
    const blocking = result.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
    const summary = blocking.map((v) => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      targets: v.nodes.slice(0, 3).map((n) => n.target.join(" ")),
    }));
    expect(summary, `axe on ${label}`).toEqual([]);
  }
}
