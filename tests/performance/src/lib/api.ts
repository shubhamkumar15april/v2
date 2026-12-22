import http, { type RefinedResponse } from "k6/http";
import { check } from "k6";
import { Counter } from "k6/metrics";
import { BASE_HEADERS, BASE_URL } from "../config.ts";

/** Requests refused with 429: the run is throttled, so its latency numbers no longer measure the app. */
export const throttled = new Counter("forge_throttled");

/** GET with the tags thresholds select on (`endpoint`, `kind`) and the standard checks. */
export function read(path: string, endpoint: string): RefinedResponse<"text"> {
  const response = http.get(`${BASE_URL}/api/v1${path}`, {
    headers: { ...BASE_HEADERS, Accept: "application/json" },
    tags: {
      endpoint,
      kind: "read",
      name: `GET /api/v1${path.split("?")[0].replace(/\/(mem|cls|ld)_[\w-]+/g, "/{id}")}`,
    },
  });
  if (response.status === 429) throttled.add(1, { endpoint });
  check(response, {
    [`${endpoint}: 200`]: (r) => r.status === 200,
    [`${endpoint}: JSON`]: (r) => String(r.headers["Content-Type"] ?? "").includes("json"),
  });
  return response;
}

export const pick = <T>(items: readonly T[]): T => items[Math.floor(Math.random() * items.length)];

/** Think time between screen loads, in seconds. */
export const think = (min = 1, max = 3) => min + Math.random() * (max - min);
