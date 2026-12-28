// Volume: a busy hour in five branches of 10,000 members, on the database that volume/volume.mjs makes. FORGE_PERF_SCALE
// multiplies every part of it. Desk staff work, members open the portal, the doors get their evening rush, a popular
// class opens for booking, people enroll and pay, and one branch exports reports while the others carry on.
// Sessions and records come from reports/volume-*.json, so nothing signs in. It writes: only to that database.
import http from "k6/http";
import { check, sleep } from "k6";
import exec from "k6/execution";
import { SharedArray } from "k6/data";
import type { Options } from "k6/options";
import type { SummaryData } from "../src/lib/summary.ts";
import { BASE_HEADERS, BASE_URL, ORIGIN } from "../src/config.ts";
import { pick, think, throttled } from "../src/lib/api.ts";
import type { PerfSession } from "../src/lib/session.ts";
import { summarize } from "../src/lib/summary.ts";

interface VolumeSession extends PerfSession {
  branchId: string;
}
interface Target {
  branchId: string;
  currency: string;
  planVersionId: string;
  members: string[];
  classes: string[];
}

if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(ORIGIN))
  throw new Error("The volume scenario runs only locally.");

const scale = Number(__ENV.FORGE_PERF_SCALE ?? "1");
const run = __ENV.FORGE_PERF_DURATION ?? "60s";
const file = <T>(name: string) => JSON.parse(open(`../reports/${name}.json`)) as T[];
/** One flat list, each branch's equal share after the other: a virtual user copies only the item it asks for. */
const shared = <T>(name: string, group: (target: Target) => T[]) =>
  new SharedArray(name, () => {
    const groups = file<Target>("volume-targets").map(group);
    const size = Math.min(...groups.map((g) => g.length));
    return groups.flatMap((g) => g.slice(0, size));
  });
const byRole = (...roles: string[]) =>
  shared(roles.join(), ({ branchId }) =>
    file<VolumeSession>("volume-sessions").filter((s) => s.branchId === branchId && roles.includes(s.role)),
  );
const desks = byRole("reception", "manager");
const managers = byRole("manager");
const portal = byRole("member");
const memberIds = shared("members", (t) => t.members);
const classIds = shared("classes", (t) => t.classes);
const plans = shared("plans", ({ currency, planVersionId }) => [{ currency, planVersionId }]);
const branches = plans.length;
const some = <T>(list: T[], branch: number, n = Math.floor(Math.random() * list.length)): T => {
  const size = list.length / branches;
  return list[branch * size + (n % size)];
};

const vus = (n: number) => Math.max(1, Math.round(n * scale));
const rate = (perMinute: number, exec: string, preAllocatedVUs = 10) => ({
  executor: "constant-arrival-rate" as const,
  rate: vus(perMinute),
  timeUnit: "1m",
  duration: run,
  preAllocatedVUs: vus(preAllocatedVUs),
  maxVUs: vus(preAllocatedVUs * 8),
  exec,
});

export const options: Options = {
  scenarios: {
    // 20 staff in each branch, a screen every 4 to 8 seconds.
    staff: { executor: "constant-vus", vus: vus(20 * branches), duration: run, exec: "staff" },
    // 500 members in each branch open the portal in the hour, most of them within a third of it.
    members: rate(125, "members"),
    // A third of the members visit in a day, a quarter of those in the busiest hour, and twice that rate at its peak.
    checkIns: rate(140, "checkIns"),
    // Ten people a minute join and pay across the branches.
    joining: rate(10, "joining"),
    // Twenty bookings at once for one class in each branch, each ten seconds.
    bookings: rate(6 * branches, "bookings", 10),
    // One branch's managers run year-long reports one after another, as fast as they are answered.
    reports: { executor: "constant-vus", vus: 2, duration: run, exec: "reports" },
  },
  discardResponseBodies: false,
  summaryTrendStats: ["avg", "med", "p(90)", "p(95)", "p(99)", "max"],
  thresholds: {
    checks: ["rate>0.99"],
    http_req_failed: ["rate<0.01"],
    forge_throttled: ["count<1"],
    "http_req_duration{kind:read}": ["p(95)<800", "p(99)<2000"],
    "http_req_duration{kind:write}": ["p(95)<800", "p(99)<2000"],
    "http_req_duration{endpoint:report}": ["p(95)<15000"],
    ...Object.fromEntries(
      ["dashboard", "memberSearch", "members", "member", "attendance", "invoices", "renewals", "classes", "portal"]
        .concat(["checkIn", "booking", "enroll", "payment", "memberAdd"])
        .map((endpoint) => [`http_req_duration{endpoint:${endpoint}}`, ["p(95)<800"]]),
    ),
  },
};

const id = () => `vol-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

function send(
  session: VolumeSession,
  method: string,
  path: string,
  endpoint: string,
  body?: unknown,
  expected = [200],
) {
  const response = http.request(method, `${BASE_URL}/api/v1${path}`, body ? JSON.stringify(body) : null, {
    headers: {
      ...BASE_HEADERS,
      Accept: "application/json",
      "X-Forge-Branch": session.branchId,
      // The server trusts its proxy for the visitor's address; without this every person here would share one.
      "X-Forwarded-For": `10.${exec.vu.idInTest >> 8}.${exec.vu.idInTest & 255}.1`,
      Cookie: Object.entries(session.cookies)
        .map(([name, value]) => `${name}=${value}`)
        .join("; "),
      ...(body
        ? { "Content-Type": "application/json", Origin: ORIGIN, "X-CSRF-TOKEN": session.csrf, "Idempotency-Key": id() }
        : {}),
    },
    tags: {
      endpoint,
      kind: endpoint === "report" ? "report" : body ? "write" : "read",
      name: `${method} /api/v1${path.split("?")[0].replace(/\/[a-z]+_[0-9a-f]{32}/g, "/{id}")}`,
    },
    responseCallback: http.expectedStatuses(...expected),
    timeout: "30s",
  });
  if (response.status === 429) throttled.add(1, { endpoint });
  const ok = check(response, { [`${endpoint}: answered`]: (r) => expected.includes(r.status) });
  if (!ok) console.error(`${method} ${path.slice(0, 60)}: ${response.status} ${String(response.body).slice(0, 160)}`);
  return response;
}

const anyBranch = () => Math.floor(Math.random() * branches);
const today = () => new Date().toISOString().slice(0, 10);
const names = ["priya", "aarav", "VOL-1-77", "98", "sharma", "an"];

export function staff(): void {
  const branch = exec.vu.idInTest % branches;
  const session = some(desks, branch, Math.floor(exec.vu.idInTest / branches));
  const get = (path: string, endpoint: string) => {
    send(session, "GET", path, endpoint);
    sleep(think(4, 8));
  };
  sleep(Math.random() * 6 * Number(exec.vu.iterationInScenario === 0));
  get("/session?include=overview,alerts,renewals,classes", "dashboard");
  get(`/members?q=${pick(names)}&limit=25`, "memberSearch");
  get(`/members/${some(memberIds, branch)}?include=trainers,plans`, "member");
  get("/attendance?limit=50", "attendance");
  get("/invoices?status=outstanding&limit=50", "invoices");
  get("/renewals", "renewals");
  get(`/classes?from=${today()}`, "classes");
  get("/members?limit=50", "members");
}

export function members(): void {
  send(some(portal, anyBranch()), "GET", "/portal", "portal");
}

export function checkIns(): void {
  const branch = anyBranch();
  // 409: this member was already checked in a moment ago.
  send(
    some(desks, branch),
    "POST",
    "/check-ins",
    "checkIn",
    { memberId: some(memberIds, branch), source: "desk" },
    [200, 201, 409],
  );
}

export function bookings(): void {
  // The same class for ten seconds, so everyone wants the same seats.
  const branch = anyBranch();
  const classId = some(classIds, branch, Math.floor(Date.now() / 10_000));
  const requests = Array.from({ length: 4 }, () => some(memberIds, branch));
  for (const memberId of requests)
    send(some(desks, branch), "POST", "/bookings", "booking", { classId, memberId }, [200, 201, 409]);
}

export function joining(): void {
  const branch = anyBranch();
  const { currency, planVersionId } = plans[branch];
  const session = some(desks, branch);
  const digits = String(Math.floor(Math.random() * 1e8)).padStart(8, "0");
  const person = { firstName: "Volume", lastName: digits, phone: `97${digits}`, email: `${id()}@example.test` };
  const member = send(session, "POST", "/members", "memberAdd", person, [201]).json("id");
  const enrollment = { memberId: member, member: null, planVersionId, startDate: today(), trainerId: null };
  const enrolled = send(session, "POST", "/enrollments", "enroll", enrollment, [201]);
  const amountMinor = enrolled.json("invoice.totalMinor");
  const allocations = [{ invoiceId: enrolled.json("invoice.id"), amountMinor }];
  const payment = {
    memberId: member,
    amountMinor,
    currency,
    method: "upi_manual",
    receivedAt: null,
    externalReference: null,
    allocations,
  };
  send(session, "POST", "/payments", "payment", payment, [201]);
}

export function reports(): void {
  const from = new Date(Date.now() - 364 * 86_400_000).toISOString().slice(0, 10);
  const name = pick(["attendance", "class_bookings", "outstanding_balances", "cash_summary", "membership_status"]);
  // 429: ten reports a minute for one person is the limit, and this one asks for more.
  send(
    some(managers, 0, exec.vu.idInTest),
    "GET",
    `/reports/${name}?from=${from}&to=${today()}`,
    "report",
    undefined,
    [200, 429],
  );
  sleep(5);
}

export function handleSummary(data: SummaryData) {
  return summarize("volume", data);
}
