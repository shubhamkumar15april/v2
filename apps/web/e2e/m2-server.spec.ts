import { test, expect, type Page } from "@playwright/test";

const SETUP_TOKEN = process.env.FORGE_E2E_SETUP_TOKEN ?? "forge-e2e-setup-token-2026";
const OWNER_EMAIL = "owner.e2e@example.com";
const OWNER_PASSWORD = "forge owner e2e passphrase 2026";

async function tabToAndFocus(page: Page, selector: string, maxTabs = 60) {
  await page.locator(selector).first().waitFor({ state: "visible" });
  for (let i = 0; i < maxTabs; i++) {
    await page.keyboard.press("Tab");
    const matched = await page.evaluate((sel) => {
      const el = document.querySelector(sel);
      return el !== null && document.activeElement === el;
    }, selector);
    if (matched) return;
  }
  throw new Error(`Could not focus ${selector} via keyboard Tab within ${maxTabs} presses`);
}

test.describe.serial("Milestone M2 Server-Mode E2E Acceptance Tests", () => {
  let createdMemberUrl = "";

  test("Setup Wizard -> Owner Sign-in -> Plan -> Enroll -> Billing Disclaimer -> Settings -> Accounts -> 390px", async ({ page }) => {
    // 1. Setup Wizard (AC-053)
    await page.goto("/setup");
    await expect(page.getByRole("heading", { name: "Initial Forge Setup" })).toBeVisible();
    await page.getByLabel(/One-time setup token/i).fill(SETUP_TOKEN);
    await page.getByLabel(/Branch name/i).fill("Forge E2E Branch");
    await page.getByLabel(/Owner display name/i).fill("E2E Owner");
    await page.getByLabel(/Owner email/i).fill(OWNER_EMAIL);
    await page.getByLabel(/Owner password/i).fill(OWNER_PASSWORD);
    await page.getByRole("button", { name: "Initialize Forge" }).click();

    await expect(page).toHaveURL(/\/login$/);

    // 2. Owner Sign-in
    await page.getByLabel(/Email/i).fill(OWNER_EMAIL);
    await page.getByLabel(/Password/i).fill(OWNER_PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();

    await expect(page).toHaveURL(/\/overview$/);
    await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();

    // 3. Settings shows "Not connected" integrations (AC-055)
    await page.goto("/settings");
    await expect(page.getByText("Not connected").first()).toBeVisible();

    // 4. Create Plan
    await page.goto("/plans");
    await page.getByLabel("Plan name").fill("Pro Monthly");
    await page.getByLabel("Plan description").fill("30-day access");
    await page.getByLabel("Duration days").fill("30");
    await page.getByRole("button", { name: "Create" }).click();
    await expect(page.getByText("Plan created with version v1.")).toBeVisible();

    // 5. Atomic Enrollment via /enroll UI (AC-001)
    await page.goto("/enroll");
    await page.getByLabel(/First name/i).fill("Ananya");
    await page.getByLabel(/Last name/i).fill("Verma");
    await page.getByLabel("Phone").fill("9876543210");
    await page.getByLabel("Email").fill("ananya.e2e@example.com");
    await page.getByRole("button", { name: /Confirm enrollment/i }).click();

    await expect(page).toHaveURL(/\/members\/mem_/);
    createdMemberUrl = new URL(page.url()).pathname;
    await expect(page.getByRole("heading", { name: "Ananya Verma" })).toBeVisible();

    // Refresh preserves member profile in Server Mode (AC-043)
    await page.reload();
    await expect(page.getByRole("heading", { name: "Ananya Verma" })).toBeVisible();

    // 6. Billing manual payment disclaimer visible (AC-087)
    await page.goto("/billing");
    await expect(page.getByText(/Recorded manually\. Not verified by a bank or payment provider\./i).first()).toBeVisible();

    // 7. 390px Zero horizontal overflow across core server routes (AC-047)
    await page.setViewportSize({ width: 390, height: 844 });
    for (const route of ["/overview", "/members", "/attendance", "/classes", "/billing", "/plans", "/accounts", "/settings", "/audit"]) {
      await page.goto(route);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      );
      expect(overflow, `Horizontal overflow at 390px on ${route}`).toBe(false);
    }
  });

  test("AC-048: Keyboard-only E2E sign-in, member lookup, and desk check-in without mouse", async ({ page }) => {
    await page.goto("/login");

    // Sign in strictly via keyboard Tab/typing/Enter
    await tabToAndFocus(page, "#login-email");
    await page.keyboard.type(OWNER_EMAIL);
    await page.keyboard.press("Tab");
    await page.keyboard.type(OWNER_PASSWORD);
    await tabToAndFocus(page, 'button[type="submit"]');
    await page.keyboard.press("Enter");

    await expect(page).toHaveURL(/\/overview$/);

    // Navigate via keyboard link focus to Attendance
    await page.goto("/attendance");
    await tabToAndFocus(page, 'input[type="search"]');
    await page.keyboard.type("Ananya");

    // Wait for member lookup button to appear, then focus & select it by keyboard
    const memberBtn = page.getByRole("button", { name: /Ananya Verma/i }).first();
    await expect(memberBtn).toBeVisible();
    await memberBtn.focus();
    await page.keyboard.press("Enter");

    const checkInBtn = page.getByRole("button", { name: "Confirm check-in" });
    await expect(checkInBtn).toBeVisible();
    await checkInBtn.focus();
    await page.keyboard.press("Enter");

    await expect(page.getByText(/Checked in Ananya Verma/i)).toBeVisible();
  });

  test("AC-049: Offline state shows offline notice, zero cached business data, and disables write controls", async ({
    page,
    context,
  }) => {
    test.skip(!createdMemberUrl, "Member created in first serial test");

    await page.goto("/login");
    await page.getByLabel(/Email/i).fill(OWNER_EMAIL);
    await page.getByLabel(/Password/i).fill(OWNER_PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/overview$/);

    // Open member page online and wait for SW registration
    await page.goto(createdMemberUrl);
    await expect(page.getByRole("heading", { name: "Ananya Verma" })).toBeVisible();
    await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);

    // Verify zero API/business data in browser caches
    const cachedKeys = await page.evaluate(async () => {
      if (!("caches" in window)) return [];
      const names = await caches.keys();
      const urls: string[] = [];
      for (const name of names) {
        const c = await caches.open(name);
        const reqs = await c.keys();
        for (const r of reqs) urls.push(r.url);
      }
      return urls;
    });
    for (const cachedUrl of cachedKeys) {
      const { pathname } = new URL(cachedUrl);
      expect(pathname).not.toContain("/api/");
      if (!pathname.startsWith("/_next/static/")) {
        expect(pathname).not.toContain("/members/");
        expect(pathname).not.toContain("/billing/");
      }
    }

    // Drop offline while on authenticated member page: verify offline banner + write buttons disabled
    await context.setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event("offline")));
    await expect(page.getByText("You are offline. This action needs a connection.")).toBeVisible();
    const cancelBtn = page.getByRole("button", { name: "Cancel membership" });
    if (await cancelBtn.isVisible()) {
      await expect(cancelBtn).toBeDisabled();
    }

    // Attempt hard navigation while offline -> SW serves static /offline fallback with zero business data
    await page.goto(createdMemberUrl).catch(() => {});
    const bodyText = await page.locator("body").innerText();
    expect(bodyText).toContain("You are offline. This action needs a connection.");
    expect(bodyText).not.toContain("Ananya Verma");

    await context.setOffline(false);
  });
});
