import { sheetSchemas, type SheetName } from "@data/models";
import { expect, test } from "@fixtures";

test.describe("Test data workbook", { tag: "@data" }, () => {
  test("every worksheet loads, validates and has records", async ({ data }) => {
    for (const sheet of Object.keys(sheetSchemas) as SheetName[]) {
      expect(data.all(sheet).length, `${sheet} has no records`).toBeGreaterThan(0);
    }
  });

  test("records the suites depend on exist", async ({ data }) => {
    data.get("Users", "owner");
    data.get("Branches", "primary");
    data.get("Members", "enrolled");
    data.get("Leads", "funnel");
    data.get("MemberImports", "one-valid-one-invalid");
    for (const group of ["demo-refresh", "demo-mobile", "server-mobile", "a11y", "zoom-200", "health-notice"]) {
      expect(data.routes(group).length).toBeGreaterThan(0);
    }
  });

  test("placeholders resolve to fresh values", async ({ data, env }) => {
    expect(data.get("Branches", "isolation").name).toBe(`Isolation ${env.runId}`);
    expect(data.get("Members", "isolation").phone).toMatch(/^98\d{7}1$/);
    expect(data.get("Assets", "rower").maintenanceDueOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
