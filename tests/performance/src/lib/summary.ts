/** The parts of the data k6 passes to handleSummary() that this report reads (not exported by @types/k6). */
export interface SummaryData {
  metrics: Record<string, { values: Record<string, number>; thresholds?: Record<string, { ok: boolean }> }>;
}

const ms = (value: number | undefined) => (value === undefined ? "-" : `${value.toFixed(0)} ms`);

/**
 * End-of-run report: reports/<scenario>.json (full k6 data for dashboards and CI artifacts) and a compact console
 * table of the budgeted endpoints and every threshold.
 */
export function summarize(scenario: string, data: SummaryData): Record<string, string> {
  const lines = [`\nForge performance: ${scenario}`, ""];
  const { metrics } = data;
  const endpoints = Object.keys(metrics)
    .filter((name) => name.startsWith("http_req_duration{endpoint:"))
    .sort();
  lines.push("endpoint".padEnd(42) + "p95".padStart(10) + "p99".padStart(10) + "max".padStart(10));
  for (const name of endpoints) {
    const v = metrics[name].values;
    lines.push(
      name.slice(27, -1).padEnd(42) +
        ms(v["p(95)"]).padStart(10) +
        ms(v["p(99)"]).padStart(10) +
        ms(v.max).padStart(10),
    );
  }
  const requests = metrics.http_reqs?.values.count ?? 0;
  const failed = (metrics.http_req_failed?.values.rate ?? 0) * 100;
  lines.push(
    "",
    `requests: ${requests}   failed: ${failed.toFixed(2)}%   throttled (429): ${metrics.forge_throttled?.values.count ?? 0}`,
    "",
  );
  let breached = 0;
  for (const [metric, { thresholds }] of Object.entries(metrics)) {
    for (const [rule, { ok }] of Object.entries(thresholds ?? {})) {
      if (!ok) breached++;
      lines.push(`${ok ? "PASS" : "FAIL"}  ${metric}: ${rule}`);
    }
  }
  lines.push("", breached ? `${breached} threshold(s) breached` : "all thresholds met", "");
  return { stdout: lines.join("\n"), [`reports/${scenario}.json`]: JSON.stringify(data, null, 2) };
}
