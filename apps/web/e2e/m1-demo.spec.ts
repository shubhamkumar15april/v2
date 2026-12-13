import { test, expect } from "@playwright/test";

const M1_ROUTES = [
  "/overview",
  "/members",
  "/members/new",
  "/members/m_01",
  "/members/m_01/history",
  "/enroll",
  "/attendance",
  "/classes",
  "/classes/new",
  "/classes/cls_02",
  "/renewals",
  "/billing",
  "/billing/invoices/inv_06",
  "/billing/payments/pay_09",
  "/plans",
  "/trainers",
  "/trainers/tr_01",
];

test.describe("Milestone M1 Demo Acceptance Tests", () => {
  test("Custom theme colors and transparency persist independently in light and dark mode", async ({ page }) => {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-transparency", value: "no-preference" }],
    });
    await page.goto("/settings?section=appearance");
    const mode = page.getByLabel("Color mode", { exact: true });
    const transparency = page.getByRole("slider", { name: "Glass transparency" });
    const root = page.locator("html");
    const preview = page.locator("figure").filter({ hasText: "Live preview" }).locator(".glass-panel");

    await mode.selectOption("light");
    await expect(root).toHaveClass("light");
    await expect(preview).toHaveCSS("backdrop-filter", "blur(20px) saturate(1.35)");
    await page.getByText("Background & glass", { exact: true }).click();
    const background = page.getByLabel("Page background", { exact: true });
    await background.fill("#E0F2FE");
    await background.press("Enter");
    await expect(page.locator("body")).toHaveCSS("background-color", "rgb(224, 242, 254)");
    await transparency.fill("0");
    await expect.poll(() => preview.evaluate((node) => {
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = getComputedStyle(node).backgroundColor;
      ctx.fillRect(0, 0, 1, 1);
      return ctx.getImageData(0, 0, 1, 1).data[3];
    })).toBe(255);

    await mode.selectOption("dark");
    await expect(root).toHaveClass("dark");
    await expect(transparency).toHaveValue("56");
    await expect(background).not.toHaveValue("#E0F2FE");
    await background.fill("#151B29");
    await background.press("Enter");
    await expect(page.locator("body")).toHaveCSS("background-color", "rgb(21, 27, 41)");
    await page.getByRole("button", { name: "Standard Gym Desk", exact: false }).click();

    await page.reload();
    await expect(mode).toHaveValue("dark");
    await expect(page.locator("body")).toHaveCSS("background-color", "rgb(21, 27, 41)");
    await mode.selectOption("light");
    await expect(transparency).toHaveValue("0");
    await expect(page.locator("body")).toHaveCSS("background-color", "rgb(224, 242, 254)");
    await page.getByRole("button", { name: "Reset light customizations" }).click();
    await expect(transparency).toHaveValue("56");
    await expect(page.locator("body")).not.toHaveCSS("background-color", "rgb(224, 242, 254)");
    await mode.selectOption("dark");
    await expect(page.locator("body")).toHaveCSS("background-color", "rgb(21, 27, 41)");

    await cdp.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-transparency", value: "reduce" }],
    });
    await expect(transparency).toHaveValue("0");
    await expect(preview).toHaveCSS("backdrop-filter", "none");
    await transparency.fill("70");
    await expect(preview).toHaveCSS("backdrop-filter", "blur(20px) saturate(1.35)");
  });

  test("AC-043: Browser refresh reloads cleanly on every implemented M1 route", async ({ page }) => {
    for (const route of M1_ROUTES) {
      const response = await page.goto(route);
      expect(response?.status(), `Expected 200 on ${route}`).toBeLessThan(400);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await page.reload();
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    }
  });

  test("AC-044: Predictable browser Back/Forward across list and detail views", async ({ page }) => {
    await page.goto("/members");
    await page.getByRole("link", { name: "Rohan Deshmukh" }).click();
    await expect(page).toHaveURL(/\/members\/m_01$/);
    await expect(page.getByRole("heading", { name: "Rohan Deshmukh" })).toBeVisible();

    await page.goBack();
    await expect(page).toHaveURL(/\/members$/);

    await page.goForward();
    await expect(page).toHaveURL(/\/members\/m_01$/);
  });

  test("AC-045: Closing route-backed drawer restores parent list URL", async ({ page }) => {
    await page.goto("/members?status=active");
    await page.getByRole("button", { name: "Quick view" }).first().click();
    await expect(page).toHaveURL(/preview=/);
    await expect(page.getByRole("dialog")).toBeVisible();

    await page.getByRole("button", { name: "Close drawer" }).click();
    await expect(page).toHaveURL(/\/members\?status=active$/);
  });

  test("AC-046: Unknown route opens 404 page with links to Overview/Portal", async ({ page }) => {
    await page.goto("/this-route-does-not-exist");
    await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
    await expect(page.getByRole("main").getByRole("link", { name: "Overview" }).first()).toBeVisible();
    await expect(page.getByRole("main").getByRole("link", { name: "Portal" })).toBeVisible();
  });

  test("AC-047: Zero horizontal page overflow at 390 px width on main M1 pages", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    for (const route of ["/overview", "/members", "/attendance", "/classes", "/billing", "/plans", "/trainers"]) {
      await page.goto(route);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      );
      expect(overflow, `Horizontal overflow detected at 390px on ${route}`).toBe(false);
    }
  });

  test("AC-050: Core workflows in demo mode send zero write requests to server", async ({ page }) => {
    const serverWrites: string[] = [];
    page.on("request", (req) => {
      if (["POST", "PATCH", "PUT", "DELETE"].includes(req.method()) && req.url().includes("/api/")) {
        serverWrites.push(`${req.method()} ${req.url()}`);
      }
    });

    await page.goto("/overview");
    await expect(page.getByText("Demo — fictional data. Nothing here is saved to a real system.")).toBeVisible();

    // 1. Enroll new member
    await page.goto("/enroll");
    await page.getByLabel("First name (required)").fill("Demo");
    await page.getByLabel("Last name (required)").fill("Tester");
    await page.getByRole("button", { name: /Confirm enrollment/i }).click();
    await expect(page.getByRole("heading", { name: "Demo Tester" })).toBeVisible();

    // 2. Search & check in active member
    await page.goto("/attendance");
    await page.getByLabel("Lookup member for check-in").fill("Kabir");
    await page.getByRole("button", { name: /Kabir Malhotra/i }).first().click();
    await page.getByRole("button", { name: "Confirm check-in" }).click();
    await expect(page.getByText(/Checked in Kabir Malhotra/i)).toBeVisible();

    // 3. Record manual payment
    await page.goto("/billing");
    await page.getByRole("button", { name: "Record" }).click();
    await expect(page.getByText(/Recorded demo payment/i)).toBeVisible();

    expect(serverWrites).toEqual([]);
  });

  test("Online classes support Google Meet and Zoom links in Demo mode", async ({ page }) => {
    await page.goto("/classes/new");
    await page.getByLabel("Class name (required)").fill("Live Stretch via Meet");
    await page.getByLabel("Class format").selectOption("google_meet");
    await page.getByLabel("Meeting link (required)").fill("https://meet.google.com/for-geui-tst");
    await page.getByRole("button", { name: "Save class" }).click();

    await expect(page).toHaveURL(/\/classes\/cls_/);
    await expect(page.getByRole("link", { name: "Join Google Meet" })).toHaveAttribute(
      "href",
      "https://meet.google.com/for-geui-tst",
    );

    await page.goto("/classes");
    await page.getByRole("button", { name: "Agenda" }).click();
    await expect(page.getByRole("link", { name: "Join Zoom" }).first()).toBeVisible();
  });

  test("Customization: Desk KPI toggles, role preset, and ViewCustomizer persist across reloads in Demo mode", async ({ page }) => {
    await page.goto("/overview");
    await page.getByRole("button", { name: "Customize Desk" }).click();
    await expect(page.getByRole("heading", { name: "Customize Gym Desk" })).toBeVisible();

    // Hide a KPI card & apply Done
    const revCheckbox = page.getByLabel("Revenue (Month)");
    await expect(revCheckbox).toBeChecked();
    await revCheckbox.uncheck();
    await page.getByRole("button", { name: "Done" }).click();

    await page.reload();
    await page.getByRole("button", { name: "Customize Desk" }).click();
    await expect(page.getByLabel("Revenue (Month)")).not.toBeChecked();

    // Apply role preset and verify UI updates + ViewCustomizer persistence + reset works
    await page.getByRole("button", { name: /Trainer & Floor Coach/i }).click();
    await page.getByRole("button", { name: "Done" }).click();
    await page.goto("/members");
    await page.getByRole("button", { name: "Customize", exact: true }).click();
    await page.getByRole("button", { name: "Compact" }).click();
    await page.getByRole("button", { name: "Done" }).click();

    await page.reload();
    await page.getByRole("button", { name: "Customize", exact: true }).click();
    await expect(page.getByRole("button", { name: "Compact" })).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "Reset section" }).click();
    await page.getByRole("button", { name: "Done" }).click();

    // Unified Settings Hub rail & Pin sidebar module + top-right Account/Settings dropdown
    await page.getByRole("button", { name: "Account menu" }).click();
    await expect(page.getByRole("group", { name: "Color theme" })).toBeVisible();
    await expect(page.getByRole("link", { name: /Branch & Policies/ })).toBeVisible();
    await expect(page.getByRole("link", { name: /Locations & Branches/ })).toBeVisible();
    await expect(page.getByRole("link", { name: /Gym Desk Layout/ })).toBeVisible();
    await page.getByRole("link", { name: /Appearance & Menu/ }).click();
    await expect(page).toHaveURL(/\/settings\/appearance$/);
    await expect(page.getByRole("heading", { name: /Settings/ })).toBeVisible();
    await expect(page.getByLabel("Filter settings")).toBeVisible();

    // Desktop sidebar '<' / '>' collapse & expand persistence + Settings left rail collapse
    await page.getByRole("button", { name: "Collapse sidebar" }).click();
    await expect(page.getByRole("button", { name: "Expand sidebar" })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("button", { name: "Expand sidebar" })).toBeVisible();
    await page.getByRole("button", { name: "Expand sidebar" }).click();
    await expect(page.getByRole("button", { name: "Collapse sidebar" })).toBeVisible();

    await page.getByRole("button", { name: "Collapse settings menu" }).click();
    await expect(page.getByRole("button", { name: "Expand settings menu" })).toBeVisible();
    await page.getByRole("button", { name: "Expand settings menu" }).click();

    await page.getByRole("button", { name: "Pin" }).first().click();
    await expect(page.getByText("Pinned", { exact: true }).first()).toBeVisible();
    await page.getByRole("button", { name: "Reset UI defaults" }).click();
  });
});
