import { describe, expect, it } from "vitest";
import { parseCsv, toCsv } from "@/shared/lib/csv";

describe("CSV in the browser", () => {
  it("reads quotes, quoted line breaks, blank lines and a byte order mark", () => {
    expect(parseCsv('\ufeffname,notes\r\n"Rao, Asha","said ""hi""\nthen left"\r\n\r\nKabir,\r\n')).toEqual({
      delimiter: ",",
      rows: [
        ["name", "notes"],
        ["Rao, Asha", 'said "hi"\nthen left'],
        ["Kabir", ""],
      ],
    });
  });

  it("recognises semicolons and tabs, and refuses an open quote", () => {
    expect(parseCsv("a;b\n1;2")).toEqual({
      delimiter: ";",
      rows: [
        ["a", "b"],
        ["1", "2"],
      ],
    });
    expect(parseCsv("a\tb\n1\t2")?.delimiter).toBe("\t");
    expect(parseCsv('a,b\n"1,2')).toBeNull();
  });

  it("writes what it can read back", () => {
    const rows = [["₹ 1,500", 'a "b"', "x\ny"]];
    expect(parseCsv(toCsv(rows))?.rows).toEqual(rows);
  });
});
