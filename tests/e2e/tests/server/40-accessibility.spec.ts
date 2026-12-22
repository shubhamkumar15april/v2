import { setDocumentZoom } from "@utils/layout";
import { test } from "@fixtures";

test.describe("Accessibility", { tag: ["@server", "@a11y"] }, () => {
  test("AC-141: no serious or critical WCAG 2.2 AA violations across viewports and at 200% zoom", async ({
    app,
    data,
    signIn,
    a11y,
  }) => {
    // Routes x viewports full axe scans plus zoom checks; well beyond the default timeout.
    test.setTimeout(5 * 60_000);
    await signIn();

    for (const viewport of data.all("Viewports")) {
      await test.step(`${viewport.key}`, async () => {
        await app.page.setViewportSize({ width: viewport.width, height: viewport.height });
        for (const path of data.routes("a11y")) {
          const route = await app.route(path).open();
          await route.expectNoHorizontalOverflow(`${path} @ ${viewport.key}`);
          await a11y.expectNoBlockingViolations(`${path} @ ${viewport.key}`);
        }
      });
    }

    await test.step("200% zoom", async () => {
      const desktop = data.get("Viewports", "desktop-1280");
      await app.page.setViewportSize({ width: desktop.width, height: desktop.height });
      for (const path of data.routes("zoom-200")) {
        const route = await app.route(path).open();
        await setDocumentZoom(app.page, 2);
        await route.expectLoaded();
        await route.expectNoHorizontalOverflow(`${path} @ 200%`);
      }
    });
  });
});
