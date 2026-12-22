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

    await test.step("account menu links into the settings hub", async () => {
      await app.shell.openAccountMenu();
      await expect(page.getByRole("group", { name: "Color theme" })).toBeVisible();
      for (const link of [/Branch & policies/, /Branches/, /Gym desk layout/]) {
        await expect(app.shell.accountMenuLink(link)).toBeVisible();
      }
      await app.shell.accountMenuLink(/Appearance & menu/).click();
      await expect(page).toHaveURL(/\/settings\/appearance$/);
      await app.settings.expectHub();
    });

    await test.step("sidebar and settings rail collapse, pin a module, reset", async () => {
      await app.shell.collapseSidebar();
      await page.reload();
      await expect(app.shell.expandSidebarButton).toBeVisible();
      await app.shell.expandSidebar();
      await app.settings.collapseRail();
      await app.settings.expandRail();
      await app.settings.pinFirstModule();
      await app.settings.resetUiDefaults();
    });
  });
});
