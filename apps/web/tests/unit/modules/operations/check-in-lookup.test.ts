import { describe, expect, it } from "vitest";
import { exactLookup } from "@/modules/operations/lib/check-in-lookup";

const members = [
  { memberCode: "M-000001", phone: "+919812345678" },
  { memberCode: "M-000002", phone: "+919800000000" },
  { memberCode: "M-000003", phone: "+919800000000" },
  { memberCode: "M-000004", phone: null },
];

describe("exact check-in lookup", () => {
  it.each(["M-000001", " m-000001 ", "9812345678", "+91 98123 45678"])("picks the one member for %j", (typed) => {
    expect(exactLookup(typed, members)?.memberCode).toBe("M-000001");
  });

  it.each(["", "M-0000", "Asha", "45678", "9800000000"])("leaves %j to the desk", (typed) => {
    expect(exactLookup(typed, members)).toBeNull();
  });
});
