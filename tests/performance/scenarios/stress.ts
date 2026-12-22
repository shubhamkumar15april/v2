// Stress: steps to 1x, 2x, 3x and 4x the peak to find where latency or errors break the budgets. Breaches are
// reported, not aborted; throttling (429) is expected once sessions exceed their per-minute allowance.
import type { SummaryData } from "../src/lib/summary.ts";
import { VUS } from "../src/config.ts";
import { summarize } from "../src/lib/summary.ts";
import { options as build } from "../src/scenario.ts";

export { anonymous, desk, setup } from "../src/scenario.ts";

export const options = build({
  abortOnFail: false,
  maxThrottledRate: 0.2,
  desk: {
    executor: "ramping-vus",
    startVUs: 0,
    stages: [1, 2, 3, 4]
      .flatMap((step) => [
        { duration: "2m", target: VUS * step },
        { duration: "3m", target: VUS * step },
      ])
      .concat([{ duration: "2m", target: 0 }]),
    gracefulRampDown: "30s",
  },
});

export function handleSummary(data: SummaryData) {
  return summarize("stress", data);
}
