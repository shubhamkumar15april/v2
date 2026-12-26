// Matches the columns of a gym's own file to the ones the import accepts. Only names are matched, never values: a
// column nobody recognises is shown as left out, not guessed.
import { toCsv } from "@/shared/lib/csv";

export const MEMBER_FIELDS = [
  { id: "first_name", label: "First name", required: true },
  { id: "last_name", label: "Last name", required: true },
  { id: "phone", label: "Mobile number", required: true },
  { id: "email", label: "Email", required: true },
  { id: "notes", label: "Notes", required: false },
  { id: "legacy_reference", label: "Old member number", required: false },
] as const;

export type MemberField = (typeof MEMBER_FIELDS)[number]["id"];

/** For each field, the position of its column in the file; null when the file has none. */
export type ColumnMap = Record<MemberField, number | null>;

const OTHER_NAMES: Record<MemberField, readonly string[]> = {
  first_name: ["firstname", "givenname", "forename", "name", "fullname", "membername", "customername"],
  last_name: ["lastname", "surname", "familyname"],
  phone: [
    "phone",
    "phonenumber",
    "phoneno",
    "mobile",
    "mobilenumber",
    "mobileno",
    "contact",
    "contactnumber",
    "contactno",
    "whatsapp",
    "whatsappnumber",
  ],
  email: ["email", "emailaddress", "emailid", "mail"],
  notes: ["notes", "note", "remarks", "remark", "comments", "comment"],
  legacy_reference: [
    "legacyreference",
    "memberid",
    "memberno",
    "membernumber",
    "membercode",
    "membershipno",
    "membershipnumber",
    "oldid",
    "admissionno",
    "rollno",
  ],
};

const simple = (header: string) => header.toLowerCase().replace(/[^a-z0-9]/g, "");

export function matchColumns(headers: readonly string[]): ColumnMap {
  const names = headers.map(simple);
  const map = {} as ColumnMap;
  for (const { id } of MEMBER_FIELDS) {
    const found = OTHER_NAMES[id].map((name) => names.indexOf(name)).find((index) => index >= 0);
    map[id] = found ?? null;
  }
  // "Name" alone holds both names; the import splits it (see `memberRows`).
  if (map.last_name === null && isFullName(headers, map.first_name)) map.last_name = map.first_name;
  return map;
}

function isFullName(headers: readonly string[], index: number | null): boolean {
  const name = index === null ? "" : simple(headers[index] ?? "");
  return name === "name" || name.endsWith("fullname") || name === "membername" || name === "customername";
}

/** True when the file already has the import's own column names, so it is sent exactly as it is. */
export function isTemplate(headers: readonly string[], delimiter: string): boolean {
  const names = headers.map((header) => header.toLowerCase());
  return delimiter === "," && ["first_name", "last_name", "phone", "email"].every((name) => names.includes(name));
}

/** The file's rows in the import's own columns, in the same order, so the row numbers still agree. */
export function memberRows(rows: readonly (readonly string[])[], map: ColumnMap): string[][] {
  // First and last name from one column: the last word is the last name. A single word leaves it empty, which the
  // check then reports for that row.
  const oneName = map.first_name !== null && map.first_name === map.last_name;
  return rows.map((row) =>
    MEMBER_FIELDS.map(({ id }) => {
      const index = map[id];
      const value = index === null ? "" : (row[index] ?? "");
      if (!oneName || (id !== "first_name" && id !== "last_name")) return value;
      const words = value.split(/\s+/).filter(Boolean);
      if (words.length < 2) return id === "first_name" ? value : "";
      return id === "first_name" ? words.slice(0, -1).join(" ") : (words[words.length - 1] ?? "");
    }),
  );
}

export const memberCsv = (rows: readonly (readonly string[])[], map: ColumnMap) =>
  toCsv([MEMBER_FIELDS.map((field) => field.id), ...memberRows(rows, map)]);

/** The text of a chosen file, or why it cannot be read as a CSV. */
export function decodeCsvFile(bytes: ArrayBuffer): { text: string } | { problem: string } {
  const start = new Uint8Array(bytes.slice(0, 2));
  if (start[0] === 0x50 && start[1] === 0x4b) {
    return {
      problem:
        "This is an Excel workbook, not a CSV. In Excel choose File, Save as, CSV UTF-8 (Comma delimited), then choose that file here.",
    };
  }
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) };
  } catch {
    return {
      problem:
        "Some letters in this file cannot be read. In Excel choose File, Save as, CSV UTF-8 (Comma delimited), then choose that file here.",
    };
  }
}
