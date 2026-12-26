// CSV in the browser: reading a file the desk chose, and writing one to download.

/** Excel reads a CSV as UTF-8 only when it starts with this mark; without it "₹" and Indian names are garbled. */
export const CSV_BOM = "\ufeff";

const DELIMITERS = [",", ";", "\t"] as const;

/** The separator of the first line: Excel writes ";" where the comma is the decimal mark. */
function delimiterOf(text: string): string {
  const line = text.split(/\r?\n/, 1)[0] ?? "";
  const uses = (delimiter: string) => line.split(delimiter).length;
  return DELIMITERS.reduce<string>((best, next) => (uses(next) > uses(best) ? next : best), ",");
}

/** Rows of trimmed fields, blank lines left out. Null when a quote is never closed. */
export function parseCsv(input: string): { rows: string[][]; delimiter: string } | null {
  const text = input.replace(/^\ufeff/, "");
  const delimiter = delimiterOf(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let wasQuoted = false;
  const endField = () => {
    row.push(field.trim());
    field = "";
    wasQuoted = false;
  };
  const endRow = () => {
    const blank = row.length === 0 && !wasQuoted && field === "";
    endField();
    if (!blank) rows.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const char = text.charAt(i);
    if (quoted) {
      if (char !== '"') field += char;
      else if (text.charAt(i + 1) === '"') {
        field += '"';
        i++;
      } else quoted = false;
    } else if (char === '"' && field.trim() === "") {
      quoted = true;
      wasQuoted = true;
      field = "";
    } else if (char === delimiter) endField();
    else if (char === "\n") endRow();
    else if (char !== "\r" || text.charAt(i + 1) !== "\n") field += char;
  }
  if (quoted) return null;
  if (field !== "" || row.length > 0 || wasQuoted) endRow();
  return { rows, delimiter };
}

/** RFC 4180 text: every field quoted, CRLF line ends. */
export function toCsv(rows: readonly (readonly (string | number)[])[]): string {
  return rows.map((row) => row.map((value) => `"${String(value).replaceAll('"', '""')}"`).join(",") + "\r\n").join("");
}

/** A field a spreadsheet would run as a formula gets an apostrophe, as in the server's downloads. */
const plain = (value: string | number) =>
  typeof value === "string" && /^\s*[=+@-]|^[\t\r]/.test(value) ? `'${value}` : value;

export function downloadCsv(filename: string, rows: readonly (readonly (string | number)[])[]): void {
  const text = CSV_BOM + toCsv(rows.map((row) => row.map(plain)));
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
