import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const OWNER_EMAIL = "owner.e2e@example.com";
const OWNER_PASSWORD = "forge owner e2e passphrase 2026";

test.describe.serial("Milestone M3 Operations & WCAG A11y E2E Tests", () => {
  test("Owner signs in -> Leads funnel & convert -> Expenses + void -> Inventory -> Assets -> Announcements -> Insights -> Reports -> CSV Import -> Retention & Reconciliation", async ({
    page,
  }) => {
    await page.goto("/login");
    await page.getByLabel(/Email/i).fill(OWNER_EMAIL);
    await page.getByLabel(/Password/i).fill(OWNER_PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/overview$/);

    // Overview shows M3 counters + Add lead shortcut
    await expect(page.getByText("Lead follow-ups due today")).toBeVisible();
    await expect(page.getByText("Overdue equipment maintenance")).toBeVisible();
    await expect(page.getByRole("link", { name: /Add lead/i })).toBeVisible();

    // 1. Leads pipeline + conversion
    await page.goto("/leads");
    await page.locator("#ld-first").fill("Rohan");
    await page.locator("#ld-last").fill("Kulkarni");
    await page.locator("#ld-phone").fill("9811122334");
    await page.getByRole("button", { name: "Create lead" }).click();
    await expect(page.getByRole("link", { name: "Rohan Kulkarni" })).toBeVisible();
    await page.getByRole("link", { name: "Rohan Kulkarni" }).click();
    await expect(page).toHaveURL(/\/leads\/ld_/);

    await page.locator("#stage-sel").selectOption("contacted");
    await page.getByRole("button", { name: "Update stage" }).click();
    await expect(page.getByText(/contacted/i).first()).toBeVisible();

    await page.locator("#act-note").fill("Confirmed trial preference");
    await page.getByRole("button", { name: "Add activity" }).click();
    await expect(page.getByText("Confirmed trial preference")).toBeVisible();

    await page.getByRole("button", { name: "Convert lead" }).click();
    await page.getByRole("link", { name: "Open member profile" }).click();
    await expect(page).toHaveURL(/\/members\/mem_/);

    // 2. Expenses + append-only void reversal
    await page.goto("/expenses");
    await page.locator("#exp-cat").selectOption("Rent");
    await page.locator("#exp-amt").fill("1500");
    await page.locator("#exp-sup").fill("Landlord Co");
    await page.getByRole("button", { name: "Record expense" }).click();
    await expect(page.getByText("Landlord Co")).toBeVisible();
    await page.getByRole("button", { name: "Void" }).first().click();
    await page.locator("#void-exp-reason").fill("Duplicate invoice");
    await page.getByRole("button", { name: /^Void ₹|^Void expense/i }).click();
    await expect(page.getByText("Reversal", { exact: true }).first()).toBeVisible();

    // 3. Inventory create & stock movement
    await page.goto("/inventory");
    await page.locator("#inv-name").fill("Hydration Bottle");
    await page.locator("#inv-sup").fill("FitGear");
    await page.getByRole("button", { name: "Create item" }).click();
    await expect(page.getByRole("cell", { name: /Hydration Bottle/ })).toBeVisible();
    await page.locator("#mov-delta").fill("10");
    await page.getByRole("button", { name: "Record movement" }).click();
    await expect(page.getByRole("cell", { name: /10 pcs/ })).toBeVisible();

    // 4. Assets & Maintenance
    await page.goto("/assets");
    await page.locator("#ast-tag").fill("AST-E2E-01");
    await page.locator("#ast-name").fill("Concept2 Rower");
    await page.getByRole("button", { name: "Register asset" }).click();
    await expect(page.getByRole("cell", { name: "Concept2 Rower" })).toBeVisible();
    await page.locator("#mnt-desc").fill("Check damper chain");
    await page.locator("#mnt-due").fill("2020-01-01");
    await page.getByRole("button", { name: "Create task" }).click();
    await expect(page.getByText("Check damper chain").first()).toBeVisible();
    await expect(page.getByText("Overdue").first()).toBeVisible();
    await page.getByRole("button", { name: "Mark done" }).first().click();

    // 5. Announcements
    await page.goto("/announcements");
    await page.locator("#ann-title").fill("Holiday Hours Notice");
    await page.locator("#ann-body").fill("Gym opens 07:00 on Friday.");
    await page.getByRole("button", { name: "Publish announcement" }).click();
    await expect(page.getByText("Holiday Hours Notice").first()).toBeVisible();

    // 6. Inspect Insights (uses check-in already recorded by M2 E2E for chart + accessible data table, AC-042, AC-141)
    await page.goto("/insights");
    await expect(page.getByText(/As recorded in Forge/)).toBeVisible();
    await expect(page.getByText("Operational Attention List")).toBeVisible();
    await expect(page.getByRole("table").first()).toBeVisible();

    // 7. Reports
    await page.goto("/reports");
    await expect(page.getByRole("heading", { name: "Reports & Exports" })).toBeVisible();
    await page.getByRole("button", { name: "Refresh report" }).click();

    // 8. Two-step CSV Member Import (AC-051, AC-052)
    await page.goto("/members/import");
    await page
      .locator("#csv-text")
      .fill("first_name,last_name,phone,email\nPriya,Nair,9822233445,priya@example.com\nBad,,123,bad");
    await page.getByRole("button", { name: "Run preview (zero writes)" }).click();
    await expect(page.getByText(/Valid:\s*1/)).toBeVisible();
    await expect(page.getByText(/Errors:\s*1/)).toBeVisible();
    await page.getByRole("button", { name: "Apply 1 valid rows" }).click();
    await page.getByRole("button", { name: "Confirm import (1 rows)" }).click();
    await expect(page.getByText(/Import completed:\s*1 created/)).toBeVisible();

    // 9. Retention & Reconciliation admin pages + Non-medical D-24 notice on /workouts & /assessments (AC-098)
    await page.goto("/retention");
    await expect(page.getByRole("heading", { name: "Health Retention & Privacy" })).toBeVisible();

    await page.goto("/admin/reconciliation");
    await page.getByRole("button", { name: "Run check now" }).click();
    await expect(page.getByText(/Reconciliation scan complete/)).toBeVisible();

    for (const healthRoute of ["/workouts", "/assessments"]) {
      await page.goto(healthRoute);
      await expect(page.getByText(/non-medical.*do not constitute professional medical advice/i)).toBeVisible();
    }
  });

  test("AC-141: Zero serious or critical @axe-core/playwright WCAG 2.2 AA violations across viewports & 200% zoom", async ({
    page,
  }) => {
    await page.goto("/login");
    await page.getByLabel(/Email/i).fill(OWNER_EMAIL);
    await page.getByLabel(/Password/i).fill(OWNER_PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/overview$/);

    const routes = [
      "/overview",
      "/leads",
      "/expenses",
      "/inventory",
      "/assets",
      "/announcements",
      "/insights",
      "/reports",
      "/settings",
      "/members/import",
      "/retention",
      "/admin/reconciliation",
    ];

    const viewports = [
      { name: "desktop-1280", width: 1280, height: 800 },
      { name: "tablet-768", width: 768, height: 1024 },
      { name: "mobile-390", width: 390, height: 844 },
    ];

    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      for (const route of routes) {
        await page.goto(route);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
        );
        expect(overflow, `Horizontal overflow at ${vp.name} on ${route}`).toBe(false);

        const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag22aa"]).analyze();
        const blocking = axe.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
        expect(blocking, `Axe violations on ${route} @ ${vp.name}: ${JSON.stringify(blocking)}`).toEqual([]);
      }
    }

    // 200% zoom check (AC-047 / AC-141) on /overview and /insights
    await page.setViewportSize({ width: 1280, height: 800 });
    for (const route of ["/overview", "/insights"]) {
      await page.goto(route);
      await page.evaluate(() => {
        document.documentElement.style.zoom = "2";
      });
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      const overflow200 = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      );
      expect(overflow200, `Horizontal overflow at 200% zoom on ${route}`).toBe(false);
    }
  });

  test("M4: Owner TOTP MFA enrollment screen renders & generates Base32 setup secret cleanly", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel(/Email/i).fill(OWNER_EMAIL);
    await page.getByLabel(/Password/i).fill(OWNER_PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/overview$/);

    await page.goto("/my-account");
    await expect(page.getByRole("heading", { name: "My Account" })).toBeVisible();
    await expect(page.getByText("Owner Two-Factor Authentication (TOTP)")).toBeVisible();
    await page.getByRole("button", { name: "Set up TOTP MFA" }).click();
    await expect(page.getByText("Manual secret (Base32):")).toBeVisible();
    await expect(page.getByText(/otpauth:\/\/totp\/Forge:/)).toBeVisible();

    const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag22aa"]).analyze();
    const blocking = axe.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
    expect(blocking).toEqual([]);
  });

  test("Phase 3: Personal preferences sync to PostgreSQL across browser reloads without localStorage", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel(/Email/i).fill(OWNER_EMAIL);
    await page.getByLabel(/Password/i).fill(OWNER_PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/overview$/);

    await page.getByRole("button", { name: "Customize Desk" }).click();
    const putPromise = page.waitForResponse(
      (res) => res.url().includes("/api/v1/me/preferences") && res.request().method() === "PUT" && res.status() === 200,
    );
    await page.getByLabel("Revenue (Month)").uncheck();
    await putPromise;
    await page.getByRole("button", { name: "Done" }).click();

    // Clear browser localStorage completely to prove cross-device hydration comes from PostgreSQL
    await page.evaluate(() => window.localStorage.clear());
    const getPromise = page.waitForResponse(
      (res) => res.url().includes("/api/v1/me/preferences") && res.request().method() === "GET" && res.status() === 200,
    );
    await page.reload();
    await getPromise;

    await page.getByRole("button", { name: "Customize Desk" }).click();
    await expect(page.getByLabel("Revenue (Month)")).not.toBeChecked();

    // Reset via Settings so downstream tests stay clean
    await page.getByRole("button", { name: "Done" }).click();
    await page.goto("/settings");
    const delPromise = page.waitForResponse(
      (res) => res.url().includes("/api/v1/me/preferences") && res.request().method() === "DELETE" && res.status() === 200,
    );
    await page.getByRole("button", { name: "Reset UI defaults" }).click();
    await delPromise;
  });
});
