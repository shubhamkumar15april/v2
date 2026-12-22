// Spike: from a quiet desk to 3x the peak in 15 seconds (class change-over, opening rush) and back. Checks recovery.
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
    startVUs: 1,
    stages: [
      { duration: "1m", target: 2 },
      { duration: "15s", target: VUS * 3 },
      { duration: "2m", target: VUS * 3 },
      { duration: "15s", target: 2 },
      { duration: "2m", target: 2 },
    ],
    gracefulRampDown: "30s",
  },
});

export function handleSummary(data: SummaryData) {
  return summarize("spike", data);
}
