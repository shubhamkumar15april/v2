// Client for the internal Python analytics service (apps/analytics, ADR 0009).
//
// Off unless FORGE_ANALYTICS_INSIGHTS=on and FORGE_ANALYTICS_URL / FORGE_ANALYTICS_TOKEN are set. The
// service is reached server-to-server only (one browser origin, no CORS); it trusts the scope sent here,
// which comes from the authenticated session. Every failure (network, timeout, non-200, missing or stale
// rollup, unexpected body) returns null so the caller keeps using its own SQL path.
import type { Session } from "../domain/access";

const TIMEOUT_MS = 2000;

export type AnalyticsFeature = "insights";

export interface AnalyticsDailyTotals {
  grossPaymentsMinor: number;
  refundsMinor: number;
  netExpensesMinor: number;
  checkInsCount: number;
  attendanceSeries: { day: string; count: number }[];
  rolledUpAt: string;
}

function config(): { url: string; token: string } | null {
  const url = process.env.FORGE_ANALYTICS_URL?.trim().replace(/\/+$/, "") ?? "";
  const token = process.env.FORGE_ANALYTICS_TOKEN?.trim() ?? "";
  return url && token ? { url, token } : null;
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

/** Period totals for the session branch from the daily rollups, or null to fall back to SQL. */
export async function analyticsDailyTotals(
  session: Session,
  fromDay: string,
  toDay: string,
  traceId: string,
): Promise<AnalyticsDailyTotals | null> {
  const target = config();
  if (!target) return null;
  const qs = new URLSearchParams({ from: fromDay, to: toDay });
  try {
    const response = await fetch(`${target.url}/v1/insights/daily-totals?${qs.toString()}`, {
      method: "GET",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${target.token}`,
        "X-Forge-Role": session.role,
        "X-Forge-Branch": session.branchId,
        "X-Correlation-ID": traceId,
      },
      // "manual": a redirect is a non-2xx answer, so it falls back instead of following it.
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      console.warn("Forge analytics fallback", { traceId, status: response.status });
      return null;
    }
    const totals = dailyTotals(await response.json(), fromDay, toDay);
    if (!totals) console.warn("Forge analytics fallback", { traceId, reason: "unexpected body" });
    return totals;
  } catch (error) {
    console.warn("Forge analytics fallback", { traceId, reason: error instanceof Error ? error.name : "error" });
    return null;
  }
}
