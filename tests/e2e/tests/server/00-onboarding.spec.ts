import { test } from "@fixtures";

/**
 * Runs first (Playwright project "server-onboarding"): initializes a fresh stack through the setup wizard and
 * creates the Owner, a plan and the enrolled member every later server spec relies on.
 */
test.describe("Server onboarding", { tag: ["@server", "@smoke"] }, () => {
  test("AC-053: setup wizard, Owner sign-in, first plan and enrollment, billing and mobile layout", async ({
    app,
    data,
    env,
  }) => {
    const owner = data.get("Users", "owner");
    const member = data.get("Members", "enrolled");
    const fullName = `${member.firstName} ${member.lastName}`;

    await app.setup.open();
    await app.setup.initialize(env.setupToken, data.get("Branches", "primary"), owner);
    await app.login.signIn(owner);
    await app.overview.expectLoaded();

    await test.step("AC-055: payments and devices start disconnected", async () => {
      await app.billing.openPayNowSetup();
      await app.billing.expectNotConnected();
      await app.attendance.openDevices();
      await app.attendance.expectNotConnected();
    });

    await app.plans.open();
    await app.plans.createPlan(data.get("Plans", "pro-monthly"));

    await test.step("AC-001 / AC-043: atomic enrollment survives a reload", async () => {
      await app.enroll.open();
      await app.enroll.enroll(member);
      await app.memberProfile.expectCreatedMember(fullName);
      await app.page.reload();
      await app.memberProfile.expectMember(fullName);
    });

    await test.step("AC-087: manual payments carry the unverified disclaimer", async () => {
      await app.billing.open();
      await app.billing.expectManualPaymentDisclaimer();
    });

    await test.step("AC-047: no horizontal overflow at 390 px", async () => {
      const mobile = data.get("Viewports", "mobile-390");
      await app.page.setViewportSize({ width: mobile.width, height: mobile.height });
      for (const path of data.routes("server-mobile")) {
        const route = await app.route(path).open();
        await route.expectNoHorizontalOverflow(`${path} @ ${mobile.key}`);
      }
    });
  });
});
