// Load: the expected peak (FORGE_PERF_VUS desk users, default 20) held for 10 minutes. All A10.2 budgets must hold.
import type { SummaryData } from "../src/lib/summary.ts";
import { VUS } from "../src/config.ts";
import { summarize } from "../src/lib/summary.ts";
import { options as build } from "../src/scenario.ts";

export { anonymous, desk, setup } from "../src/scenario.ts";

export const options = build({
  desk: {
    executor: "ramping-vus",
    startVUs: 0,
    stages: [
      { duration: "2m", target: VUS },
      { duration: "10m", target: VUS },
      { duration: "1m", target: 0 },
    ],
    gracefulRampDown: "30s",
  },
});

export function handleSummary(data: SummaryData) {
  return summarize("load", data);
}
