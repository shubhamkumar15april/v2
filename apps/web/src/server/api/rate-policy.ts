import "server-only";

/**
 * The request limits, in one place. `rateClassOf` puts every operation in a class and `ratePolicy` holds the class's
 * limit a minute; dispatch.ts applies them. The contract carries the same class (`x-forge-rate-limit`) and the same
 * defaults (`x-forge-rate-limits`), and a test in each backend compares them. Mirrored by `RatePolicy` in .NET.
 *
 *   authentication, webhook   counted per client address
 *   read … export             counted per session
 *   tenant                    units a branch may use a minute, so one branch cannot take the server from the others
 *   apiKey                    the most any API key may send, checked before the database (the key's own limit is lower)
 *
 * `FORGE_RATE_LIMITS` changes single values, for example `read=240,tenant=12000`. Counts are kept per process; the
 * limits that must hold across instances (sign-in, API keys, costly operations) are counted in PostgreSQL.
 */
export const defaultRateLimits = {
  authentication: 30,
  read: 180,
  search: 120,
  write: 60,
  payment: 30,
  export: 20,
  webhook: 300,
  tenant: 6000,
  apiKey: 600,
} as const;

export type RateLimits = Record<keyof typeof defaultRateLimits, number>;
export type RateClass = Exclude<keyof RateLimits, "tenant" | "apiKey"> | "none";

/** What one request of a class takes from its branch's budget. */
const units: Partial<Record<RateClass, number>> = { read: 1, search: 3, write: 2, payment: 2, export: 20 };

/** Writes that move money or sell a membership. */
const payments: ReadonlySet<string> = new Set([
  "POST /approvals/{id}/decision",
  "POST /enrollments",
  "POST /invoices/{id}/online-payment",
  "POST /memberships/{id}/change-plan",
  "POST /memberships/{id}/renew",
  "POST /payments",
  "POST /payments/{id}/refunds",
  "POST /refund-requests/{id}/decision",
  "POST /sales",
]);

/** Operations that read or change a large part of a branch at once. */
const heavy: ReadonlySet<string> = new Set([
  "GET /branches/overview",
  "GET /insights/summary",
  "GET /members/{id}/export",
  "GET /portal/member/export",
  "GET /privacy-exports/{token}",
  "GET /reports/{name}",
  "POST /admin/reconciliation-incidents/run",
  "POST /billing/overdue-reminders",
  "POST /imports/members/preview",
  "POST /imports/{id}/apply",
  "POST /integrations/biometrics/devices/sync",
  "POST /integrations/biometrics/punches/ingest",
  "POST /integrations/biometrics/reconcile-all",
  "POST /integrations/reminders/dispatch",
  "POST /members/{id}/privacy-export",
  "POST /renewals/auto-run",
]);

export function rateClassOf(route: { method: string; path: string; access: unknown }): RateClass {
  if (route.path === "/health") return "none";
  if (route.access === "public") {
    if (route.path.startsWith("/auth/") || route.path.startsWith("/setup")) return "authentication";
    if (route.path.startsWith("/webhooks/")) return "webhook";
  }
  const operation = `${route.method} ${route.path}`;
  if (payments.has(operation)) return "payment";
  if (heavy.has(operation)) return "export";
  return route.method === "GET" ? "read" : "write";
}

/** A list read with a search text costs more than one without. */
export const requestClass = (rateClass: RateClass, query: URLSearchParams): RateClass =>
  rateClass === "read" && query.get("q")?.trim() ? "search" : rateClass;

export const tenantUnits = (rateClass: RateClass): number => units[rateClass] ?? 0;

/** Work that must go on when a branch has used its budget: only reads and heavy work wait. */
export const yieldsToTenant = (rateClass: RateClass): boolean =>
  rateClass === "read" || rateClass === "search" || rateClass === "export";

let parsed: { text: string; limits: RateLimits } | undefined;

/** The limits in force. An unknown name or a value that is not 1 to 1,000,000 is ignored, never read as "no limit". */
export function ratePolicy(): RateLimits {
  const text = process.env.FORGE_RATE_LIMITS ?? "";
  if (parsed?.text === text) return parsed.limits;
  const limits: RateLimits = { ...defaultRateLimits };
  for (const entry of text.split(",")) {
    const [name = "", value = ""] = entry.split("=").map((part) => part.trim());
    const amount = Number(value);
    if (Object.hasOwn(limits, name) && /^\d+$/.test(value) && amount >= 1 && amount <= 1_000_000)
      limits[name as keyof RateLimits] = amount;
  }
  parsed = { text, limits };
  return limits;
}
