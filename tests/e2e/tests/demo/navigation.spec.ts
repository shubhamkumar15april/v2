import { expect, test } from "@fixtures";

test.describe("Demo navigation", { tag: ["@demo", "@navigation"] }, () => {
  test("AC-043: every demo route reloads cleanly", { tag: "@smoke" }, async ({ app, data }) => {
    for (const path of data.routes("demo-refresh")) {
      const route = app.route(path);
      const response = await app.page.goto(path);
      expect(response?.status(), `status of ${path}`).toBeLessThan(400);
      await route.expectLoaded();
      await route.reloadAndExpectLoaded();
    }
  });

  test("AC-044: Back and Forward move between list and detail", async ({ app, data }) => {
    const name = data.demo("profileMemberName");
    await app.members.open();
    await app.members.openMember(name);
    await expect(app.page).toHaveURL(new RegExp(`${escapeRegExp(data.demo("profileMemberPath"))}$`));
    await app.memberProfile.expectMember(name);

    await app.page.goBack();
    await expect(app.page).toHaveURL(/\/members$/);
    await app.page.goForward();
    await expect(app.page).toHaveURL(new RegExp(`${escapeRegExp(data.demo("profileMemberPath"))}$`));
  });

  test("AC-045: closing the quick-view drawer restores the list URL", async ({ app }) => {
    await app.members.open("?status=active");
    await app.members.openFirstQuickView();
    await app.members.closeDrawer();
    await expect(app.page).toHaveURL(/\/members\?status=active$/);
  });

  test("an owner compares branches for a period and opens a gym desk", async ({ app, a11y }) => {
    await app.branches.open();
    await app.branches.openComparison();
    await app.branches.choosePeriod("Last 30 days");
    await a11y.expectNoBlockingViolations("branches comparison");
    await app.branches.openFirstDesk();
  });

  test("AC-046: an unknown route shows the 404 page with recovery links", async ({ app }) => {
    await app.notFound.open();
    await app.notFound.expectRecoveryLinks();
  });

  test("AC-047: no horizontal overflow at 390 px", async ({ app, data }) => {
    const mobile = data.get("Viewports", "mobile-390");
    await app.page.setViewportSize({ width: mobile.width, height: mobile.height });
    for (const path of data.routes("demo-mobile")) {
      const route = await app.route(path).open();
      await route.expectNoHorizontalOverflow(`${path} @ ${mobile.key}`);
    }
  });
});

/** Escapes a path (which may hold `?`) for use inside a RegExp. */
function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
