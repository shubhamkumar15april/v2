// The same passwords as IdentityRulesTests in the .NET API: both must judge them alike.
import { describe, expect, it } from "vitest";
import { easyToGuess } from "@/server/domain/password";
import cases from "../../../../../packages/api-contract/passwords.json";

describe("easy passwords", () => {
  it.each(cases.easy)("refuses %s", (password) => expect(easyToGuess(password, cases.about)).toBe(true));
  it.each(cases.strong)("accepts %s", (password) => expect(easyToGuess(password, cases.about)).toBe(false));
  it("minds the name only of the person it belongs to", () => {
    expect(easyToGuess("Kapoor-Kapoor-1", ["Asha Rao"])).toBe(false);
  });
});
