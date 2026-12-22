import type { Json } from "@api/forge-api-client";
import { expect, test } from "@fixtures";

/**
 * Cross-branch object access (BOLA), SecurityAudit S-06. Records are created in a second branch; back in the
 * home branch every `{id}` read and write must answer 404, exactly as for a record that does not exist.
 */
test.describe("Branch isolation", { tag: ["@server", "@security"] }, () => {
  test("records from another branch are invisible from the active branch", async ({ api, data, signIn }) => {
    await signIn();
    const home = String((await api.session()).branchId);
    expect(home).toMatch(/^br_/);

    const member = data.get("Members", "isolation");
    const plan = data.get("Plans", "isolation");
    const lead = data.get("Leads", "isolation");

    const ids = await test.step("create records in a second branch", async () => {
      const other = await api.create("/branches", { name: data.get("Branches", "isolation").name });
      await api.switchBranch(other);
      const created = {
        member: await api.create("/members", {
          firstName: member.firstName,
          lastName: member.lastName,
          phone: member.phone,
          email: member.email,
        }),
        plan: await api.create("/plans", {
          name: plan.name,
          durationDays: plan.durationDays,
          priceMinor: plan.priceMinor,
        }),
        trainer: await api.create("/trainers", { name: data.get("Trainers", "isolation").name }),
        lead: await api.create("/leads", {
          firstName: lead.firstName,
          lastName: lead.lastName,
          phone: lead.phone,
          email: lead.email,
        }),
      };
      expect((await api.get(`/members/${created.member}`)).status, "readable in its own branch").toBe(200);
      await api.switchBranch(home);
      expect(String((await api.session()).branchId)).toBe(home);
      return created;
    });

    const leaked: string[] = [];

    await test.step("every read answers 404", async () => {
      const reads = [
        ...[
          "",
          "/workspace",
          "/delete-check",
          "/history",
          "/export",
          "/messaging-consent",
          "/workout-plans",
          "/consents",
          "/assessments",
        ].map((suffix) => `/members/${ids.member}${suffix}`),
        `/plans/${ids.plan}`,
        `/trainers/${ids.trainer}`,
        `/trainers/${ids.trainer}/availability`,
        `/leads/${ids.lead}`,
      ];
      for (const path of reads) {
        const { status } = await api.get(path);
        if (status !== 404) leaked.push(`GET ${path} -> ${status}`);
      }
    });

    await test.step("every write answers 404", async () => {
      const writes: Array<[path: string, body: Json]> = [
        [`/members/${ids.member}`, { notes: "cross-branch write" }],
        [`/plans/${ids.plan}`, { description: "cross-branch write" }],
        [`/trainers/${ids.trainer}`, { specialty: "cross-branch write" }],
        [`/leads/${ids.lead}`, { notes: "cross-branch write" }],
      ];
      for (const [path, body] of writes) {
        const { status } = await api.send("PATCH", path, body, { "If-Match": '"1"' });
        if (status !== 404) leaked.push(`PATCH ${path} -> ${status}`);
      }
    });

    expect(leaked, "every cross-branch id must look like a missing record").toEqual([]);
  });
});
