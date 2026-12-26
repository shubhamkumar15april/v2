import { expect, test } from "@fixtures";

test.describe("Demo workflows", { tag: ["@demo", "@workflows"] }, () => {
  test(
    "AC-050: enrol, check in and record a payment with zero server writes",
    { tag: "@smoke" },
    async ({ app, data, apiWrites }) => {
      await app.overview.open();
      await app.overview.expectDemoBanner(data.demo("demoBanner"));

      const member = data.get("Members", "demo-enrollee");
      await app.enroll.open();
      await app.enroll.enroll(member);
      await app.memberProfile.expectMember(`${member.firstName} ${member.lastName}`);

      await app.attendance.open();
      await app.attendance.checkIn(data.demo("checkInSearch"), data.demo("checkInMemberName"));

      await app.billing.open();
      await app.billing.recordDemoPayment();

      expect(apiWrites.recorded).toEqual([]);
    },
  );

  test("Pay now shows a QR code and finishes the enrollment by itself", async ({ app, data, apiWrites }) => {
    const member = data.get("Members", "demo-enrollee");
    await app.enroll.open();
    await app.enroll.enrollPayingOnline(member);
    await app.enroll.openProfile();
    await app.memberProfile.expectMember(`${member.firstName} ${member.lastName}`);
    expect(apiWrites.recorded).toEqual([]);
  });

  test("online classes link to Google Meet and Zoom", async ({ app, data }) => {
    const meetClass = data.get("Classes", "meet-online");
    await app.newClass.open();
    await app.newClass.createOnlineClass(meetClass);
    await app.newClass.expectJoinLink(meetClass);

    await app.classes.open();
    await app.classes.showAgenda();
    await expect(app.classes.joinLink("Zoom")).toBeVisible();
  });
});
