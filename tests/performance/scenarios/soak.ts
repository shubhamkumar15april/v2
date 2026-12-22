// Soak: the peak held for FORGE_PERF_SOAK_DURATION (default 30m; use hours before a release) to expose leaks,
// connection-pool exhaustion and slow drift. Budgets must hold for the whole run.
import type { SummaryData } from "../src/lib/summary.ts";
import { SOAK_DURATION, VUS } from "../src/config.ts";
import { summarize } from "../src/lib/summary.ts";
import { options as build } from "../src/scenario.ts";

export { anonymous, desk, setup } from "../src/scenario.ts";

export const options = build({
  desk: {
    executor: "ramping-vus",
    startVUs: 0,
    stages: [
      { duration: "2m", target: VUS },
      { duration: SOAK_DURATION, target: VUS },
      { duration: "1m", target: 0 },
    ],
    gracefulRampDown: "30s",
  },
});

export function handleSummary(data: SummaryData) {
  return summarize("soak", data);
}
