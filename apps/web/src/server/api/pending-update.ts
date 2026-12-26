import "server-only";
import { describeError } from "./log";

const complaints = "Complaints need the latest database update first.";
const shifts = "Shifts need the latest database update first.";
const cashDesk = "The cash desk needs the latest database update first.";
const suspensions = "Suspending a member needs the latest database update first.";
const autoRenew = "Automatic renewal needs the latest database update first.";
const apiKeys = "API keys need the latest database update first.";
const salePrices = "Selling products needs the latest database update first.";

/** What 20261221000300_operational_workflows.sql and 20261225090000_api_keys.sql add, by the name PostgreSQL reports when it is not there. */
const waiting: ReadonlyMap<string, string> = new Map([
  ["forge.complaints", complaints],
  ["forge.staff_shifts", shifts],
  ["forge.cash_sessions", cashDesk],
  ["forge.member_suspensions", suspensions],
  ["forge.api_keys", apiKeys],
  ["auto_renew", autoRenew],
  ["sale_price_minor", salePrices],
]);

/**
 * The reason to show when a request failed only because the database is behind the migrations; null for any other
 * failure. PostgreSQL refuses such a statement before running it, so this costs nothing while the database is up to
 * date. A table or column that is not listed stays an internal error: it may be a mistake in our own SQL.
 */
export function pendingUpdateDetail(error: unknown): string | null {
  const missing = describeError(error).missing;
  if (!missing) return null;
  return waiting.get(missing) ?? waiting.get(missing.split(".").pop()!) ?? null;
}
