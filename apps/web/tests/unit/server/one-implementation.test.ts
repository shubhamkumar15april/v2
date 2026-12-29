// Every business rule and every kind of record has one authoritative implementation. This names the file that holds it and
// fails when a second one appears: use the function in that file instead of writing the SQL again.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "../../../src/server");
const files = readdirSync(root, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && entry.name.endsWith(".ts"))
  .map((entry) => join(entry.parentPath, entry.name))
  .map((path) => ({ name: relative(root, path).replaceAll("\\", "/"), text: readFileSync(path, "utf8") }));

const writes = (table: string) => new RegExp(`insert\\(\\s*[\\w.]+,\\s*"${table}"|INSERT INTO forge\\.${table}\\b`);

const owners: [what: string, pattern: RegExp, file: string][] = [
  ["the renewal window", /'renewalWindowDays'/, "services/renewal-rules.ts"],
  ["whether a plan was renewed", /NOT EXISTS[^)]*previous_membership_id=/, "services/renewal-rules.ts"],
  ["the grace days", /'graceDays'/, "services/member-records.ts"],
  // The ledger also adds it up, once, while it writes: it has to count the rows that same statement puts in.
  [
    "what is left to pay",
    /sum\([\w.]*amount_minor\)[\s\S]{0,60}payment_allocations\s+(\w+\s+)?WHERE (\w+\.)?invoice_id=\$?\{?\w+\}?\.id/,
    "services/balance-rules.ts",
  ],
  ["recording a payment", writes("payments"), "services/payment-ledger.ts"],
  ["putting a payment toward invoices", writes("payment_allocations"), "services/payment-ledger.ts"],
  ["moving stock", writes("inventory_movements"), "services/stock.ts"],
  ["recording an expense", writes("expenses"), "services/expenses.ts"],
  ["making an account", writes("users"), "services/accounts.ts"],
  ["ending a session", /UPDATE forge\.sessions SET revoked_at/, "services/sessions.ts"],
];

describe("one implementation of", () => {
  it.each(owners)("%s", (_, pattern, file) => {
    expect(files.filter(({ text }) => pattern.test(text)).map(({ name }) => name)).toEqual([file]);
  });
});
