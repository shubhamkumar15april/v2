import assert from "node:assert/strict";
import type { HttpResult } from "./http-client.ts";

/** RFC 9457 problem body with the given status and Forge problem code, without internals. */
export function assertProblem(result: HttpResult, status: number, code?: string): void {
  assert.equal(result.status, status, `expected ${status}, got ${result.status}: ${result.text.slice(0, 300)}`);
  assert.match(
    result.headers.get("content-type") ?? "",
    /application\/problem\+json/,
    "problem responses use problem+json",
  );
  assert.ok(result.body, "problem body is JSON");
  if (code) assert.equal(String(result.body.type).split("/").at(-1), code);
  assertNoInternals(result);
}

/** No stack traces, SQL or framework internals in a response body. */
export function assertNoInternals(result: HttpResult): void {
  const leaks = [
    /\bat [\w$.<>]+ \(.+:\d+:\d+\)/, // JavaScript stack frame
    /\bat [\w.`<>]+\(.*\) in .+:line \d+/, // .NET stack frame
    /\b(SELECT|INSERT|UPDATE|DELETE)\b[\s\S]{0,80}\b(FROM|INTO|SET)\b/i,
    /\b(Npgsql|PostgresException|node_modules|webpack-internal|System\.\w+Exception)\b/,
  ];
  for (const leak of leaks)
    assert.doesNotMatch(result.text, leak, `response leaks internals: ${result.text.slice(0, 300)}`);
}
