// Creates test-data/forge-e2e-data.xlsx: the seed workbook for the browser suites.
// The workbook is the source of truth once created; edit it in Excel (or LibreOffice) and commit it.
// Re-running this script OVERWRITES manual edits, so use it only to start over or after adding a sheet here.
//   node scripts/create-test-data.mjs [output.xlsx]
import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { strToU8, zipSync } from "fflate";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const output = path.resolve(root, process.argv[2] ?? "test-data/forge-e2e-data.xlsx");

/** @type {Record<string, (string | number)[][]>} first row = column names */
const sheets = {
  "Read me": [
    ["topic", "details"],
    ["Layout", "One worksheet per record type. Row 1 holds column names; every row needs a unique key."],
    ["Lookup", "Tests read rows by sheet and key, e.g. data.get('Members', 'enrolled')."],
    ["Notes", "Rows with an empty key are ignored, so you can leave notes between records."],
    ["{{run.id}}", "One id per test run, shared by all workers."],
    ["{{unique}}", "6 random letters/digits, new on every use (unique names, tags)."],
    ["{{digits:N}}", "N random digits (phone numbers)."],
    ["{{date:+N}}", "Today plus or minus N days as YYYY-MM-DD. {{date}} is today."],
    ["{{env:NAME}}", "Value of an environment variable."],
  ],
  Users: [
    ["key", "role", "displayName", "email", "password"],
    ["owner", "owner", "E2E Owner", "owner.e2e@example.com", "forge owner e2e passphrase 2026"],
  ],
  Branches: [
    ["key", "name"],
    ["primary", "Forge E2E Branch"],
    ["isolation", "Isolation {{run.id}}"],
  ],
  Plans: [
    ["key", "name", "description", "durationDays", "priceMinor"],
    ["pro-monthly", "Pro Monthly", "30-day access", 30, 300000],
    ["isolation", "Isolated plan {{unique}}", "Branch isolation probe", 30, 100000],
  ],
  Members: [
    ["key", "firstName", "lastName", "phone", "email"],
    ["enrolled", "Ananya", "Verma", "9876543210", "ananya.e2e@example.com"],
    ["demo-enrollee", "Demo", "Tester", "9000000001", "demo.tester@example.com"],
    ["isolation", "Isolated", "Member", "98{{digits:7}}1", "isolated.{{unique}}@example.com"],
  ],
  Leads: [
    ["key", "firstName", "lastName", "phone", "email", "stage", "activityNote"],
    [
      "funnel",
      "Rohan",
      "Kulkarni",
      "9811122334",
      "rohan.{{unique}}@example.com",
      "contacted",
      "Confirmed trial preference",
    ],
    [
      "isolation",
      "Isolated",
      "Lead",
      "97{{digits:7}}2",
      "isolated.lead.{{unique}}@example.com",
      "new",
      "Branch isolation probe",
    ],
  ],
  Trainers: [
    ["key", "name"],
    ["isolation", "Isolated trainer {{unique}}"],
  ],
  Expenses: [
    ["key", "category", "amountMajor", "supplier", "voidReason"],
    ["rent", "Rent", 1500, "Landlord Co", "Duplicate invoice"],
  ],
  Inventory: [
    ["key", "name", "supplier", "movementDelta", "unit"],
    ["bottle", "Hydration Bottle", "FitGear", 10, "pcs"],
  ],
  Assets: [
    ["key", "assetTag", "name", "maintenanceDescription", "maintenanceDueOn"],
    ["rower", "AST-{{unique}}", "Concept2 Rower", "Check damper chain", "{{date:-30}}"],
  ],
  Announcements: [
    ["key", "title", "body"],
    ["holiday", "Holiday Hours Notice", "Gym opens 07:00 on Friday."],
  ],
  MemberImports: [
    ["key", "csv", "expectedValid", "expectedErrors"],
    [
      "one-valid-one-invalid",
      "first_name,last_name,phone,email\nPriya,Nair,9822233445,priya@example.com\nBad,,123,bad",
      1,
      1,
    ],
  ],
  Classes: [
    ["key", "name", "format", "formatLabel", "meetingLink"],
    ["meet-online", "Live Stretch via Meet", "google_meet", "Google Meet", "https://meet.google.com/for-geui-tst"],
  ],
  Routes: [
    ["key", "group", "path"],
    ...[
      "/overview",
      "/members",
      "/members/new",
      "/members/view?id=m_01",
      "/members/history?id=m_01",
      "/enroll",
      "/attendance",
      "/classes",
      "/classes/new",
      "/classes/view?id=cls_02",
      "/renewals",
      "/billing",
      "/billing/invoices/view?id=inv_06",
      "/billing/payments/view?id=pay_09",
      "/plans",
      "/trainers",
      "/trainers/view?id=tr_01",
    ].map((p, i) => [`demo-refresh-${String(i + 1).padStart(2, "0")}`, "demo-refresh", p]),
    ...["/overview", "/members", "/attendance", "/classes", "/billing", "/plans", "/trainers"].map((p, i) => [
      `demo-mobile-${String(i + 1).padStart(2, "0")}`,
      "demo-mobile",
      p,
    ]),
    ...[
      "/overview",
      "/members",
      "/attendance",
      "/classes",
      "/billing",
      "/plans",
      "/accounts",
      "/settings",
      "/audit",
    ].map((p, i) => [`server-mobile-${String(i + 1).padStart(2, "0")}`, "server-mobile", p]),
    ...[
      "/overview",
      "/leads",
      "/expenses",
      "/inventory",
      "/assets",
      "/announcements",
      "/insights",
      "/reports",
      "/settings",
      "/members/import",
      "/retention",
      "/admin/reconciliation",
    ].map((p, i) => [`a11y-${String(i + 1).padStart(2, "0")}`, "a11y", p]),
    ["zoom-01", "zoom-200", "/overview"],
    ["zoom-02", "zoom-200", "/insights"],
    ["health-01", "health-notice", "/workouts"],
    ["health-02", "health-notice", "/assessments"],
  ],
  Viewports: [
    ["key", "width", "height"],
    ["desktop-1280", 1280, 800],
    ["tablet-768", 768, 1024],
    ["mobile-390", 390, 844],
  ],
  DemoFixtures: [
    ["key", "value"],
    ["profileMemberName", "Rohan Deshmukh"],
    ["profileMemberPath", "/members/view?id=m_01"],
    ["checkInSearch", "Kabir"],
    ["checkInMemberName", "Kabir Malhotra"],
    ["demoBanner", "Demo — fictional data. Nothing here is saved to a real system."],
  ],
};

const xml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const column = (i) => {
  let name = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
};

function sheetXml(rows) {
  const body = rows
    .map((row, r) => {
      const cells = row
        .map((value, c) => {
          const ref = `${column(c)}${r + 1}`;
          const style = r === 0 ? ' s="1"' : "";
          return typeof value === "number"
            ? `<c r="${ref}"${style}><v>${value}</v></c>`
            : `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${xml(value)}</t></is></c>`;
        })
        .join("");
      return `<row r="${r + 1}">${cells}</row>`;
    })
    .join("");
  const widths = rows[0]
    .map((_, c) => {
      const longest = Math.max(
        ...rows.map((row) =>
          String(row[c] ?? "")
            .split("\n")
            .reduce((m, l) => Math.max(m, l.length), 0),
        ),
      );
      return `<col min="${c + 1}" max="${c + 1}" width="${Math.min(Math.max(longest + 2, 10), 80)}" customWidth="1"/>`;
    })
    .join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths}</cols><sheetData>${body}</sheetData></worksheet>`;
}

const names = Object.keys(sheets);
const files = {
  "[Content_Types].xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${names
    .map(
      (_, i) =>
        `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    )
    .join("")}</Types>`,
  "_rels/.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  "xl/workbook.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names
    .map((name, i) => `<sheet name="${xml(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
    .join("")}</sheets></workbook>`,
  "xl/_rels/workbook.xml.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names
    .map(
      (_, i) =>
        `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
    )
    .join(
      "",
    )}<Relationship Id="rId${names.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
  "xl/styles.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf/><xf fontId="1" applyFont="1"/></cellXfs></styleSheet>`,
};
names.forEach((name, i) => (files[`xl/worksheets/sheet${i + 1}.xml`] = sheetXml(sheets[name])));

// Fixed timestamps keep the file byte-identical between runs (clean diffs).
const mtime = new Date("2026-01-01T00:00:00Z");
const zip = zipSync(
  Object.fromEntries(Object.entries(files).map(([name, text]) => [name, [strToU8(text), { mtime }]])),
  { level: 9 },
);
writeFileSync(output, zip);
console.log(`Wrote ${path.relative(process.cwd(), output)} (${names.length} sheets)`);
