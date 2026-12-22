import { test } from "@fixtures";

test.describe("Keyboard-only desk", { tag: ["@server", "@a11y"] }, () => {
  test("AC-048: sign in, find a member and check in without a mouse", async ({ app, data }) => {
    const member = data.get("Members", "enrolled");
    await app.login.open();
    await app.login.signInWithKeyboard(data.get("Users", "owner"));
    await app.attendance.open();
    await app.attendance.checkInWithKeyboard(member.firstName, `${member.firstName} ${member.lastName}`);
  });
});
