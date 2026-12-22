import { randomBytes, randomInt } from "node:crypto";

/**
 * Dynamic values for Excel cells, resolved when a workbook is loaded:
 *   {{run.id}}        one id per test run (shared by all workers)
 *   {{unique}}        6 random base-36 characters, new on every use
 *   {{digits:N}}      N random digits (phone numbers, codes)
 *   {{date:+N}}       today ± N days, YYYY-MM-DD (local time); {{date}} is today
 *   {{env:NAME}}      an environment variable (empty when unset)
 * Unknown tokens fail loudly so a typo in the workbook never becomes literal test input.
 */
export interface PlaceholderContext {
  readonly runId: string;
  readonly today?: Date;
  readonly env?: NodeJS.ProcessEnv;
}

const token = /\{\{\s*([a-z.]+)(?::([^}]*))?\s*\}\}/gi;

function isoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function resolveToken(name: string, argument: string | undefined, context: PlaceholderContext): string {
  switch (name.toLowerCase()) {
    case "run.id":
      return context.runId;
    case "unique":
      return randomBytes(6)
        .toString("base64url")
        .replace(/[^a-z0-9]/gi, "")
        .toLowerCase()
        .padEnd(6, "0")
        .slice(0, 6);
    case "digits": {
      const count = Number(argument);
      if (!Number.isInteger(count) || count < 1 || count > 18)
        throw new Error(`{{digits:${argument}}} needs 1–18 digits.`);
      return Array.from({ length: count }, () => randomInt(10)).join("");
    }
    case "date": {
      const offset = argument ? Number(argument) : 0;
      if (!Number.isInteger(offset)) throw new Error(`{{date:${argument}}} needs a whole number of days.`);
      const date = new Date(context.today ?? new Date());
      date.setDate(date.getDate() + offset);
      return isoDate(date);
    }
    case "env":
      if (!argument) throw new Error("{{env:NAME}} needs a variable name.");
      return (context.env ?? process.env)[argument] ?? "";
    default:
      throw new Error(`Unknown test-data placeholder {{${name}${argument === undefined ? "" : `:${argument}`}}}.`);
  }
}

export function resolvePlaceholders(value: string, context: PlaceholderContext): string {
  return value.replace(token, (_match, name: string, argument: string | undefined) =>
    resolveToken(name, argument?.trim(), context),
  );
}
