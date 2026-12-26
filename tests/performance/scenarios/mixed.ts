// Mixed: 45 seconds of everything at once in up to two branches. Desk staff add members, enroll them, take payments and
// check them in while others read, programs call the public API with keys, and one program floods it far over its limit.
// It writes, so it runs only against this machine unless FORGE_PERF_ALLOW_WRITES=true names a disposable database.
import http from "k6/http";
import { check, sleep } from "k6";
import exec from "k6/execution";
import { Counter, Trend } from "k6/metrics";
import type { Options, Scenario } from "k6/options";
import type { SummaryData } from "../src/lib/summary.ts";
import { BASE_HEADERS, BASE_URL, FLOOD_RATE, ORIGIN, USERS } from "../src/config.ts";
import { read, throttled } from "../src/lib/api.ts";
import { openSessions, useSession, type PerfSession } from "../src/lib/session.ts";
import { summarize } from "../src/lib/summary.ts";

interface Desk extends PerfSession {
  planVersionId: string;
  currency: string;
}
interface Data {
  desks: Desk[];
  /** Keys at the highest limit a key can have, and one at the default limit for the flood. */
  keys: string[];
  floodKey: string;
}

const run = "45s";
const answered = new Counter("forge_flood_answered");
const refused = new Counter("forge_flood_refused");
const refusal = new Trend("forge_flood_refusal_ms");
const id = () => `perf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

const scenarios: Record<string, Scenario> = {
  desk: { executor: "constant-vus", vus: 9, duration: run, exec: "desk" },
  readers: { executor: "constant-vus", vus: 18, duration: run, exec: "readers" },
  clients: {
    executor: "constant-arrival-rate",
    rate: 24,
    duration: run,
    preAllocatedVUs: 20,
    exec: "clients",
  },
};
if (FLOOD_RATE > 0) {
  scenarios.flood = {
    executor: "constant-arrival-rate",
    rate: FLOOD_RATE,
    duration: run,
    preAllocatedVUs: 40,
    exec: "flood",
  };
}

export const options: Options = {
  scenarios,
  setupTimeout: "5m",
  summaryTrendStats: ["avg", "med", "p(90)", "p(95)", "p(99)", "max"],
  thresholds: {
    checks: ["rate>0.99"],
    http_req_failed: ["rate<0.01"],
    forge_throttled: ["count<1"],
    "http_req_duration{endpoint:memberAdd}": ["p(95)<800"],
    "http_req_duration{endpoint:enroll}": ["p(95)<800"],
    "http_req_duration{endpoint:payment}": ["p(95)<800"],
    "http_req_duration{endpoint:checkIn}": ["p(95)<800"],
    "http_req_duration{endpoint:members}": ["p(95)<800"],
    "http_req_duration{endpoint:memberSearch}": ["p(95)<300"],
    "http_req_duration{endpoint:attendance}": ["p(95)<800"],
    "http_req_duration{endpoint:apiKey}": ["p(95)<300"],
  },
};

function write(session: PerfSession, method: string, path: string, body: unknown, endpoint: string, status = 201) {
  const response = http.request(method, `${BASE_URL}/api/v1${path}`, JSON.stringify(body), {
    headers: {
      ...BASE_HEADERS,
      "Content-Type": "application/json",
      Origin: ORIGIN,
      "X-CSRF-TOKEN": session.csrf,
      "Idempotency-Key": id(),
    },
    tags: { endpoint, name: `${method} /api/v1${path}` },
  });
  if (response.status === 429) throttled.add(1, { endpoint });
  if (!check(response, { [`${endpoint}: ${status}`]: (r) => r.status === status }) && response.status !== 429)
    console.error(`${method} ${path}: ${response.status} ${String(response.body).slice(0, 200)}`);
  return response;
}

const items = (path: string) =>
  http.get(`${BASE_URL}/api/v1${path}`, { headers: BASE_HEADERS }).json("items") as Record<string, unknown>[];

export function setup(): Data {
  if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(ORIGIN) && __ENV.FORGE_PERF_ALLOW_WRITES !== "true")
    throw new Error("The mixed scenario writes: set FORGE_PERF_ALLOW_WRITES=true only for a disposable database.");
  if (!USERS.length) throw new Error("Set FORGE_PERF_EMAIL and FORGE_PERF_PASSWORD (an owner).");
  const sessions = openSessions();
  const keys: string[] = [];
  let floodKey = "";
  const newKey = (session: PerfSession, requestsPerMinute: number) =>
    String(
      write(
        session,
        "POST",
        "/api-keys",
        { name: "k6", currentPassword: USERS[0].password, requestsPerMinute, requestsPerDay: 100000, expiresInDays: 1 },
        "setup",
      ).json("secret"),
    );
  const desks = sessions.map((session, i): Desk => {
    useCookies(session);
    const other = items("/branches")[1];
    if (i % 3 === 2 && other) write(session, "POST", "/auth/switch-branch", { branchId: other.id }, "setup", 200);
    const plan = items("/plans").find((p) => p.active !== false) as Record<string, never> | undefined;
    const version = (plan?.currentVersion ?? plan?.versions?.[0]) as { id: string; currency: string } | undefined;
    if (!version) throw new Error("Each branch needs an active plan.");
    if (i < 3) keys.push(newKey(session, 600));
    if (i === 3) floodKey = newKey(session, 60);
    return { ...session, planVersionId: version.id, currency: version.currency };
  });
  return { desks, keys, floodKey: floodKey || keys[0] };
}

function useCookies(session: PerfSession): void {
  const jar = http.cookieJar();
  for (const [name, value] of Object.entries(session.cookies)) jar.set(BASE_URL, name, value);
}

/** A new member from first visit to the training floor: four writes and the page that shows them. */
export function desk({ desks }: Data): void {
  // In turn, not by worker: two workers on one session would pass its limit of 30 payments a minute.
  const session = desks[exec.scenario.iterationInTest % desks.length];
  useCookies(session);
  const digits = String(Math.floor(Math.random() * 1e8)).padStart(8, "0");
  const member = write(
    session,
    "POST",
    "/members",
    { firstName: "Perf", lastName: digits, phone: `97${digits}`, email: `perf.${id()}@example.test` },
    "memberAdd",
  ).json("id");
  sleep(1);
  const enrolled = write(
    session,
    "POST",
    "/enrollments",
    {
      memberId: member,
      member: null,
      planVersionId: session.planVersionId,
      startDate: new Date().toISOString().slice(0, 10),
      trainerId: null,
    },
    "enroll",
  );
  const invoiceId = enrolled.json("invoice.id");
  const amountMinor = enrolled.json("invoice.totalMinor");
  sleep(1);
  write(
    session,
    "POST",
    "/payments",
    {
      memberId: member,
      amountMinor,
      currency: session.currency,
      method: "upi_manual",
      receivedAt: null,
      externalReference: null,
      allocations: [{ invoiceId, amountMinor }],
    },
    "payment",
  );
  sleep(1);
  write(session, "POST", "/check-ins", { memberId: member, source: "desk" }, "checkIn");
  sleep(2 + Math.random());
}

export function readers({ desks }: Data): void {
  useSession(desks);
  read("/members?limit=25", "members");
  sleep(1);
  read("/members?q=an&limit=25", "memberSearch");
  sleep(1);
  read("/attendance?limit=25", "attendance");
  sleep(1);
}

const withKey = (key: string, endpoint: string) =>
  http.get(`${BASE_URL}/api/v1/api-keys/current`, {
    headers: { ...BASE_HEADERS, Authorization: `Bearer ${key}` },
    jar: new http.CookieJar(),
    tags: { endpoint, name: "GET /api/v1/api-keys/current" },
    responseCallback: http.expectedStatuses(200, ...(endpoint === "flood" ? [429] : [])),
  });

/** Programs that keep to their limit: none may be refused, whatever the flood does. */
export function clients({ keys }: Data): void {
  const response = withKey(keys[Math.floor(Math.random() * keys.length)], "apiKey");
  if (response.status === 429) throttled.add(1, { endpoint: "apiKey" });
  check(response, { "apiKey: 200": (r) => r.status === 200 });
}

export function flood({ floodKey }: Data): void {
  const response = withKey(floodKey, "flood");
  if (response.status === 200) answered.add(1);
  else {
    refused.add(1);
    refusal.add(response.timings.duration);
  }
  check(response, {
    "flood: answered, or refused with a time to retry": (r) =>
      r.status === 200 || (r.status === 429 && Number(r.headers["Retry-After"]) > 0),
  });
}

export function handleSummary(data: SummaryData) {
  const value = (name: string, stat: string) => Math.round(data.metrics[name]?.values[stat] ?? 0);
  const summary = summarize("mixed", data);
  const flood =
    `flood: ${value("forge_flood_answered", "count")} answered, ${value("forge_flood_refused", "count")} refused ` +
    `(p95 ${value("forge_flood_refusal_ms", "p(95)")} ms)\n`;
  return { ...summary, stdout: `${summary.stdout}${flood}` };
}
