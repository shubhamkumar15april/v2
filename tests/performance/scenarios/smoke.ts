// Smoke: one desk user for a minute. Proves the scripts, accounts and budgets work before a bigger run (and in CI).
import type { SummaryData } from "../src/lib/summary.ts";
import { summarize } from "../src/lib/summary.ts";
import { options as build } from "../src/scenario.ts";

export { anonymous, desk, setup } from "../src/scenario.ts";

export const options = build({ desk: { executor: "constant-vus", vus: 1, duration: "1m" } });

export function handleSummary(data: SummaryData) {
  return summarize("smoke", data);
}
