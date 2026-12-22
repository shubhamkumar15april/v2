import { cachedUrls, hasServiceWorkerController } from "@utils/browser-storage";
import { expect, test } from "@fixtures";

test.describe("Offline behaviour", { tag: ["@server", "@pwa"] }, () => {
  test("AC-049: offline notice, no cached business data, write controls disabled", async ({
    app,
    api,
    data,
    signIn,
    context,
  }) => {
    const member = data.get("Members", "enrolled");
    const fullName = `${member.firstName} ${member.lastName}`;
    await signIn();
    const profile = app.memberProfile.forMember(await api.findMemberId(`${member.firstName} ${member.lastName}`));

    await test.step("load the profile online and wait for the service worker", async () => {
      await profile.open();
      await profile.expectMember(fullName);
      await expect.poll(() => hasServiceWorkerController(app.page)).toBe(true);
    });

    await test.step("Cache Storage holds no API responses or business pages", async () => {
      for (const url of await cachedUrls(app.page)) {
        const { pathname } = new URL(url);
        expect(pathname).not.toContain("/api/");
        if (!pathname.startsWith("/_next/static/")) {
          expect(pathname).not.toContain("/members/");
          expect(pathname).not.toContain("/billing/");
        }
      }
    });

    await test.step("going offline shows the notice and disables writes", async () => {
      await context.setOffline(true);
      await app.page.evaluate(() => window.dispatchEvent(new Event("offline")));
      await expect(app.shell.offlineNotice).toBeVisible();
      if (await profile.cancelMembershipButton.isVisible()) {
        await expect(profile.cancelMembershipButton).toBeDisabled();
      }
    });

    await test.step("an offline navigation gets the static fallback, not member data", async () => {
      await app.page.goto(`/members/view?id=${profile.currentId()}`).catch(() => undefined);
      const text = await app.page.locator("body").innerText();
      expect(text).toContain("You are offline. This action needs a connection.");
      expect(text).not.toContain(fullName);
      await context.setOffline(false);
    });
  });
});
