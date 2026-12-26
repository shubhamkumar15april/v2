import { expect, test } from "@fixtures";

test.describe("Operations journey", { tag: ["@server", "@regression"] }, () => {
  test("leads, expenses, inventory, assets, announcements, insights, reports, CSV import, admin", async ({
    app,
    data,
  }) => {
    await app.login.open();
    await app.login.signIn(data.get("Users", "owner"));
    await app.overview.expectOperationalCounters();

    await test.step("lead funnel and conversion", async () => {
      const lead = data.get("Leads", "funnel");
      await app.leads.open();
      await app.leads.createLead(lead);
      await app.leads.openLead(lead);
      await app.leadDetail.moveToStage(lead.stage);
      await app.leadDetail.addActivity(lead.activityNote);
      await app.leadDetail.convertToMember();
    });

    await test.step("expense and append-only void", async () => {
      const expense = data.get("Expenses", "rent");
      await app.expenses.open();
      await app.expenses.recordExpense(expense);
      await app.expenses.voidLatest(expense.voidReason);
    });

    await test.step("inventory item and stock movement", async () => {
      const item = data.get("Inventory", "bottle");
      await app.inventory.open();
      await app.inventory.createItem(item);
      await app.inventory.recordMovement(item);
    });

    await test.step("asset and overdue maintenance", async () => {
      const asset = data.get("Assets", "rower");
      await app.assets.open();
      await app.assets.registerAsset(asset);
      await app.assets.scheduleMaintenance(asset);
      await app.assets.expectOverdueTask();
      await app.assets.markFirstTaskDone();
    });

    await test.step("announcement", async () => {
      await app.announcements.open();
      await app.announcements.publish(data.get("Announcements", "holiday"));
    });

    await test.step("AC-042: insights with an accessible data table", async () => {
      await app.insights.open();
      await app.insights.expectDashboard();
    });

    await test.step("reports", async () => {
      await app.reports.open();
      await app.reports.refreshReport();
    });

    await test.step("AC-051 / AC-052: two-step CSV import", async () => {
      const csv = data.get("MemberImports", "one-valid-one-invalid");
      await app.memberImport.open();
      await app.memberImport.preview(csv);
      await app.memberImport.applyValidRows(csv.expectedValid);
    });

    await test.step("retention, reconciliation, and health pages kept to trainers and members", async () => {
      await app.retention.open();
      await app.reconciliation.open();
      await app.reconciliation.runCheck();
      // Workout and assessment pages hold health data, which the API serves only to Trainers and Members, so an
      // Owner is turned away. Their AC-098 non-medical notice is checked in apps/web health-notice.test.tsx.
      for (const path of data.routes("health-notice")) {
        await app.route(path).open();
        await expect(app.page.getByRole("heading", { name: "You don't have access to this page" })).toBeVisible();
      }
    });
  });
});
