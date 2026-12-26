import { expect, test } from "@fixtures";

test.describe("Demo customisation", { tag: ["@demo", "@customization"] }, () => {
  test("desk KPIs, role preset, view density and shell layout persist across reloads", async ({ app, page }) => {
    const desk = app.overview.desk;

    await test.step("hide a KPI card", async () => {
      await app.overview.open();
      await desk.open();
      await desk.expectOpen();
      await expect(desk.kpi("Revenue (Month)")).toBeChecked();
      await desk.kpi("Revenue (Month)").uncheck();
      await desk.done();
      await page.reload();
      await desk.open();
      await expect(desk.kpi("Revenue (Month)")).not.toBeChecked();
    });

    await test.step("role preset and compact members view", async () => {
      await desk.applyPreset(/Trainer & Floor Coach/i);
      await desk.done();
      await app.members.open();
      await app.members.view.open();
      await app.members.view.chooseCompact();
      await app.members.view.done();
      await page.reload();
      await app.members.view.open();
      await expect(app.members.view.compactButton).toHaveAttribute("aria-pressed", "true");
      await app.members.view.resetSection();
      await app.members.view.done();
    });

    await test.step("the header gear is the one way into the settings hub", async () => {
      await app.shell.openAccountMenu();
      await expect(page.getByRole("group", { name: "Color theme" })).toBeVisible();
      await expect(app.shell.settingsLink).toHaveCount(1);
      await page.keyboard.press("Escape");
      await app.shell.settingsLink.click();
      await app.settings.expectHub();
      await app.settings.openFromMenu("Appearance & menu");
      await expect(page).toHaveURL(/\/settings\/appearance$/);
    });

    await test.step("sidebar collapse, pin a module, reset", async () => {
      await app.shell.collapseSidebar();
      await page.reload();
      await expect(app.shell.expandSidebarButton).toBeVisible();
      await app.shell.expandSidebar();
      await app.settings.pinFirstModule();
      await app.settings.resetUiDefaults();
    });
  });
});
