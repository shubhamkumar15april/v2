import { test } from "@fixtures";

test.describe("Account security", { tag: ["@server", "@security"] }, () => {
  test("M4: Owner TOTP enrollment shows a Base32 secret and stays accessible", async ({ app, data, signIn, a11y }) => {
    await signIn();
    await app.myAccount.open();
    await app.myAccount.startTotpSetup(data.get("Users", "owner").password);
    await a11y.expectNoBlockingViolations("/my-account (TOTP setup)");
  });
});
