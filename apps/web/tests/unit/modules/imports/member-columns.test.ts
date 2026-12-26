import { describe, expect, it } from "vitest";
import { decodeCsvFile, isTemplate, matchColumns, memberCsv, memberRows } from "@/modules/imports/lib/member-columns";

const bytes = (...values: number[]) => new Uint8Array(values).buffer;

describe("member import columns", () => {
  it("matches the names gyms use, and leaves the rest unmatched", () => {
    expect(matchColumns(["Member ID", "Full Name", "Mobile No.", "E-mail", "Plan"])).toEqual({
      first_name: 1,
      last_name: 1,
      phone: 2,
      email: 3,
      notes: null,
      legacy_reference: 0,
    });
    expect(matchColumns(["First Name", "Surname"])).toMatchObject({ first_name: 0, last_name: 1, phone: null });
    // A first name alone is never split into two.
    expect(matchColumns(["First Name", "Phone"]).last_name).toBeNull();
  });

  it("splits one name column, keeps the row order, and leaves a single name for the check to report", () => {
    const map = matchColumns(["Name", "Phone", "Email"]);
    expect(
      memberRows(
        [
          ["Asha Devi Rao", "1", "a@x.in"],
          ["Kabir", "2", "k@x.in"],
          ["", "", ""],
        ],
        map,
      ),
    ).toEqual([
      ["Asha Devi", "Rao", "1", "a@x.in", "", ""],
      ["Kabir", "", "2", "k@x.in", "", ""],
      ["", "", "", "", "", ""],
    ]);
    expect(memberCsv([["Asha Rao", "1", "a@x.in"]], map)).toBe(
      '"first_name","last_name","phone","email","notes","legacy_reference"\r\n"Asha","Rao","1","a@x.in","",""\r\n',
    );
  });

  it("knows its own template", () => {
    expect(isTemplate(["first_name", "last_name", "phone", "email"], ",")).toBe(true);
    expect(isTemplate(["first_name", "last_name", "phone", "email"], ";")).toBe(false);
    expect(isTemplate(["Name", "Phone"], ",")).toBe(false);
  });

  it("says what to do with a workbook or letters it cannot read", () => {
    expect(decodeCsvFile(bytes(0x50, 0x4b, 3, 4))).toMatchObject({
      problem: expect.stringContaining("Excel workbook"),
    });
    expect(decodeCsvFile(bytes(0x41, 0xe9, 0x42))).toMatchObject({ problem: expect.stringContaining("CSV UTF-8") });
    expect(decodeCsvFile(bytes(0x41, 0x42))).toEqual({ text: "AB" });
  });
});
