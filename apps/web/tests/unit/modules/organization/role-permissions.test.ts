// Which permissions of a role can be switched for one person, and what is sent when they are.
import { describe, expect, it } from "vitest";
import { changeSummary, permissionChanges, permissionChoices } from "@/modules/organization/lib/role-permissions";
import type { Permission } from "@/generated/permissions";

const keys = (role: "manager" | "org_head") =>
  permissionChoices(role).flatMap((group) => group.choices.map((choice) => choice.key));
const startsOn = (role: "manager") =>
  new Set(permissionChoices(role).flatMap((g) => g.choices.filter((c) => c.starts).map((c) => c.key)));

describe("permissions of one person", () => {
  it("offers only what the role leaves open", () => {
    expect(keys("manager")).toContain("payments.refund");
    expect(keys("manager")).not.toContain("members.read_all");
    expect(keys("org_head"), "the Head has everything").toEqual([]);
  });

  it("sends only the differences, and null for going back to how the role starts", () => {
    const wanted = startsOn("manager");
    expect(permissionChanges("manager", {}, wanted)).toEqual({});
    const more = new Set<Permission>([...wanted, "payments.refund"]);
    expect(permissionChanges("manager", {}, more)).toEqual({ "payments.refund": true });
    expect(permissionChanges("manager", { "payments.refund": true }, more)).toEqual({});
    expect(permissionChanges("manager", { "payments.refund": true }, wanted)).toEqual({ "payments.refund": null });
  });

  it("says what differs from the role", () => {
    const [first] = startsOn("manager");
    expect(changeSummary("manager", {})).toBeNull();
    expect(changeSummary("manager", { "payments.refund": true })).toBe("1 permission added");
    expect(changeSummary("manager", { "payments.refund": true, [first!]: false })).toBe(
      "1 permission added, 1 removed",
    );
  });
});
