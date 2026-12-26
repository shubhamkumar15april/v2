import { appStartResponse, preferencesSaved } from "@utils/network";
import { expect, test } from "@fixtures";

test.describe("Personal preferences", { tag: ["@server", "@customization"] }, () => {
  test("preferences sync to PostgreSQL and survive cleared localStorage", async ({ app, page, signIn }) => {
    const desk = app.overview.desk;
    await signIn();
    await app.overview.open();

    await test.step("hiding a KPI is saved on the server", async () => {
      await desk.open();
      const saved = preferencesSaved(page);
      await desk.kpi("Revenue (Month)").uncheck();
      await saved;
      await desk.done();
    });

    await test.step("a fresh browser state hydrates from the server", async () => {
      await page.evaluate(() => window.localStorage.clear());
      const loaded = appStartResponse(page);
      await page.reload();
      await loaded;
      await desk.open();
      await expect(desk.kpi("Revenue (Month)")).not.toBeChecked();
      await desk.done();
    });

    await test.step("reset UI defaults clears them", async () => {
      await app.settings.open();
      const cleared = preferencesSaved(page);
      await app.settings.resetUiDefaults();
      await cleared;
    });
  });
});
