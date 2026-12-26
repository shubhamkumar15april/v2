// Client for the internal Python analytics service (apps/analytics, ADR 0009).
//
// Off unless FORGE_ANALYTICS_INSIGHTS=on and FORGE_ANALYTICS_URL / FORGE_ANALYTICS_TOKEN are set. The
// service is reached server-to-server only (one browser origin, no CORS); it trusts the scope sent here,
// which comes from the authenticated session. Every failure (network, timeout, non-200, missing or stale
// rollup, unexpected body) returns null so the caller keeps using its own SQL path.
import type { Session } from "../domain/access";

const TIMEOUT_MS = 2000;
const WORKBOOK_TIMEOUT_MS = 10_000;
/** Two years of days, months and check-in hours come to well under 1 MB. */
const MAX_WORKBOOK_BYTES = 5_242_880;

export type AnalyticsFeature = "insights";

export interface AnalyticsDailyTotals {
  grossPaymentsMinor: number;
  refundsMinor: number;
  netExpensesMinor: number;
  checkInsCount: number;
  attendanceSeries: { day: string; count: number }[];
  rolledUpAt: string;
}

/** One month's total of one kind; payments are split by method. Amounts are minor units. */
export interface MonthlyAccountFact {
  month: string;
  kind: "payment" | "refund" | "expense";
  method: string | null;
  amount: number;
}

function config(): { url: string; headers: Record<string, string> } | null {
  const url = process.env.FORGE_ANALYTICS_URL?.trim().replace(/\/+$/, "") ?? "";
  const token = process.env.FORGE_ANALYTICS_TOKEN?.trim() ?? "";
  if (!url || !token) return null;
  // A service behind Cloudflare Access also wants a service token (docs/runbooks/analytics-production.md).
  const accessId = process.env.FORGE_ANALYTICS_ACCESS_CLIENT_ID?.trim();
  const accessSecret = process.env.FORGE_ANALYTICS_ACCESS_CLIENT_SECRET?.trim();
  return {
    url,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(accessId && accessSecret ? { "CF-Access-Client-Id": accessId, "CF-Access-Client-Secret": accessSecret } : {}),
    },
  };
}

/** Whether a report should try the analytics service first. */
export function analyticsEnabled(feature: AnalyticsFeature): boolean {
  const flag = feature === "insights" ? process.env.FORGE_ANALYTICS_INSIGHTS : undefined;
  return flag?.trim().toLowerCase() === "on" && config() !== null;
}

const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const isMoney = (value: unknown): value is number => Number.isSafeInteger(value);
const isDay = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);

function dailyTotals(body: unknown, fromDay: string, toDay: string): AnalyticsDailyTotals | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  const series = b.attendanceSeries;
  if (
    b.fromDay !== fromDay ||
    b.toDay !== toDay ||
    !isMoney(b.grossPaymentsMinor) ||
    !isMoney(b.refundsMinor) ||
    !isMoney(b.netExpensesMinor) ||
    !isCount(b.checkInsCount) ||
    typeof b.rolledUpAt !== "string" ||
    !Array.isArray(series) ||
    !series.every((p) => p && typeof p === "object" && isDay(p.day) && isCount(p.count))
  ) {
    return null;
  }
  return {
    grossPaymentsMinor: b.grossPaymentsMinor,
    refundsMinor: b.refundsMinor,
    netExpensesMinor: b.netExpensesMinor,
    checkInsCount: b.checkInsCount,
    attendanceSeries: series.map((p: { day: string; count: number }) => ({ day: p.day, count: p.count })),
    rolledUpAt: b.rolledUpAt,
  };
}

/** The months of `/v1/insights/monthly` as facts; null when a field is missing or the methods do not add up. */
function monthlyFacts(
  body: unknown,
  fromDay: string,
  toDay: string,
): { facts: MonthlyAccountFact[]; rolledUpAt: string } | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  if (b.fromDay !== fromDay || b.toDay !== toDay || typeof b.rolledUpAt !== "string" || !Array.isArray(b.months)) {
    return null;
  }
  const facts: MonthlyAccountFact[] = [];
  for (const m of b.months as Record<string, unknown>[]) {
    const month = m?.month;
    if (typeof month !== "string" || !/^\d{4}-\d{2}$/.test(month) || !Array.isArray(m.paymentMethods)) return null;
    if (!isMoney(m.grossPaymentsMinor) || !isMoney(m.refundsMinor) || !isMoney(m.netExpensesMinor)) return null;
    let paid = 0;
    for (const p of m.paymentMethods as Record<string, unknown>[]) {
      if (typeof p?.method !== "string" || !isMoney(p.amountMinor)) return null;
      paid += p.amountMinor;
      facts.push({ month, kind: "payment", method: p.method, amount: p.amountMinor });
    }
    if (paid !== m.grossPaymentsMinor) return null;
    facts.push({ month, kind: "refund", method: null, amount: m.refundsMinor });
    facts.push({ month, kind: "expense", method: null, amount: m.netExpensesMinor });
  }
  return { facts, rolledUpAt: b.rolledUpAt };
}

/** Period totals for the session branch from the daily rollups, or null to fall back to SQL. */
export function analyticsDailyTotals(session: Session, fromDay: string, toDay: string, traceId: string) {
  return read("daily-totals", dailyTotals, session, fromDay, toDay, traceId);
}

/** Money per month for the session branch from the daily rollups, or null to fall back to SQL. */
export function analyticsMonthlyAccounts(session: Session, fromDay: string, toDay: string, traceId: string) {
  return read("monthly", monthlyFacts, session, fromDay, toDay, traceId);
}

/** The service's address and token are set, whether or not the insights use it. */
export function analyticsConfigured(): boolean {
  return config() !== null;
}

/**
 * The Excel workbook of the monthly accounts for the session branch, or null when there is none to give (not set up,
 * down, too slow, an old or missing rollup, or not a workbook). There is no SQL version of it.
 */
export async function analyticsWorkbook(session: Session, fromDay: string, toDay: string, traceId: string) {
  return request("exports/summary.xlsx", session, fromDay, toDay, traceId, WORKBOOK_TIMEOUT_MS, async (response) => {
    const reader = response.body?.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (let next = await reader?.read(); next && !next.done; next = await reader?.read()) {
      size += next.value.byteLength;
      if (size > MAX_WORKBOOK_BYTES) {
        await reader?.cancel();
        return null;
      }
      chunks.push(next.value);
    }
    const file = new Uint8Array(size);
    let at = 0;
    for (const chunk of chunks) {
      file.set(chunk, at);
      at += chunk.byteLength;
    }
    // An xlsx file is a zip file, which starts with "PK".
    return file[0] === 0x50 && file[1] === 0x4b ? file : null;
  });
}

function read<T>(
  path: "daily-totals" | "monthly",
  parse: (body: unknown, fromDay: string, toDay: string) => T | null,
  session: Session,
  fromDay: string,
  toDay: string,
  traceId: string,
): Promise<T | null> {
  return request(`insights/${path}`, session, fromDay, toDay, traceId, TIMEOUT_MS, async (response) =>
    parse(await response.json(), fromDay, toDay),
  );
}

async function request<T>(
  path: string,
  session: Session,
  fromDay: string,
  toDay: string,
  traceId: string,
  timeoutMs: number,
  parse: (response: Response) => Promise<T | null>,
): Promise<T | null> {
  const target = config();
  if (!target) return null;
  const qs = new URLSearchParams({ from: fromDay, to: toDay });
  try {
    const response = await fetch(`${target.url}/v1/${path}?${qs.toString()}`, {
      method: "GET",
      headers: {
        ...target.headers,
        "X-Forge-Role": session.role,
        "X-Forge-Branch": session.branchId,
        "X-Correlation-ID": traceId,
      },
      // "manual": a redirect is a non-2xx answer, so it falls back instead of following it.
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      console.warn("Forge analytics fallback", { traceId, status: response.status });
      return null;
    }
    const answer = await parse(response);
    if (!answer) console.warn("Forge analytics fallback", { traceId, reason: "unexpected body" });
    return answer;
  } catch (error) {
    console.warn("Forge analytics fallback", { traceId, reason: error instanceof Error ? error.name : "error" });
    return null;
  }
}
