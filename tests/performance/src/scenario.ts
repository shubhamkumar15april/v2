import type { Options, Scenario } from "k6/options";
import { BUDGETS, USERS } from "./config.ts";
import { anonymousJourney } from "./journeys/anonymous.ts";
import { deskJourney } from "./journeys/desk.ts";
import { openSessions, useSession, type PerfSession } from "./lib/session.ts";

export interface Profile {
  /** The executor for signed-in desk traffic. */
  desk: Scenario;
  /** Stress and spike runs look for the breaking point: they report breaches without aborting. */
  abortOnFail?: boolean;
  /** Share of throttled (429) requests tolerated before the run is invalid. */
  maxThrottledRate?: number;
}

/**
 * k6 options for a profile: the desk scenario (only when accounts are configured), a light anonymous scenario and
 * thresholds from the A10.2 budgets. Without accounts the run measures the anonymous endpoints only.
 */
export function options(profile: Profile): Options {
  const abortOnFail = profile.abortOnFail ?? true;
  const budget = (rule: string) => ({ threshold: rule, abortOnFail, delayAbortEval: "30s" });
  const scenarios: Record<string, Scenario> = {
    anonymous: {
      executor: "constant-arrival-rate",
      rate: 1,
      timeUnit: "2s",
      duration: duration(profile.desk),
      preAllocatedVUs: 2,
      exec: "anonymous",
    },
  };
  if (USERS.length) scenarios.desk = { ...profile.desk, exec: "desk" };
  return {
    scenarios,
    setupTimeout: "5m",
    summaryTrendStats: ["avg", "med", "p(90)", "p(95)", "p(99)", "max"],
    thresholds: {
      checks: [budget("rate>0.99")],
      http_req_failed: [budget(`rate<${profile.maxThrottledRate ?? 0.01}`)],
      forge_throttled: [{ threshold: `count<${profile.maxThrottledRate ? 1e9 : 1}`, abortOnFail: false }],
      "http_req_duration{endpoint:health}": [budget(`p(95)<${BUDGETS.health.p95}`)],
      "http_req_duration{endpoint:memberSearch}": [budget(`p(95)<${BUDGETS.memberSearch.p95}`)],
      "http_req_duration{endpoint:overview}": [budget(`p(95)<${BUDGETS.overview.p95}`)],
      "http_req_duration{kind:read}": [budget(`p(95)<${BUDGETS.read.p95}`), budget(`p(99)<${BUDGETS.read.p99}`)],
      // Listed so the summary reports them; budgets apply through kind:read.
      "http_req_duration{endpoint:members}": [],
      "http_req_duration{endpoint:classes}": [],
      "http_req_duration{endpoint:leads}": [],
      "http_req_duration{endpoint:renewals}": [],
      "http_req_duration{endpoint:plans}": [],
      "http_req_duration{endpoint:attendance}": [],
      "http_req_duration{endpoint:insights}": [],
      "http_req_duration{endpoint:session}": [],
    },
  };
}

/** Total wall time of an executor, so the anonymous trickle runs exactly as long as the desk traffic. */
function duration(scenario: Scenario): string {
  const s = scenario as { duration?: string; stages?: { duration: string }[] };
  if (s.duration) return s.duration;
  const seconds = (s.stages ?? []).reduce((total, stage) => total + toSeconds(stage.duration), 0);
  return `${Math.max(seconds, 10)}s`;
}

function toSeconds(value: string): number {
  const match = /^(\d+)(s|m|h)$/.exec(value);
  if (!match) return 0;
  return Number(match[1]) * { s: 1, m: 60, h: 3600 }[match[2] as "s" | "m" | "h"];
}

export function setup(): PerfSession[] {
  return USERS.length ? openSessions() : [];
}

export function desk(sessions: PerfSession[]): void {
  const session = useSession(sessions);
  if (session) deskJourney(session);
}

export function anonymous(): void {
  anonymousJourney();
}
