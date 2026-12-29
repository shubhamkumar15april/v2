// Opens every page in a real browser, the way a person does, and lists the API requests each one sends.
//   node volume/pages.mjs [filter]      needs volume.mjs serve and a fresh volume.mjs sessions
// Reports per page: requests, repeated requests, bytes, the time until nothing is loading any more, and refusals. Exits
// with 1 when a page repeats a request, stays loading, or gets an error. Playwright comes from the browser suite.
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const { chromium } = createRequire(path.join(here, "../../e2e/package.json"))("playwright");
const origin = `http://127.0.0.1:${process.env.FORGE_VOLUME_PORT ?? "3100"}`;
const reports = path.join(here, "../reports");
const sessions = JSON.parse(readFileSync(path.join(reports, "volume-sessions.json"), "utf8"));
const branchId = sessions.find((s) => s.role === "manager").branchId;
const by = (role) => sessions.filter((s) => s.role === role && s.branchId === branchId);
const filter = process.argv[2] ?? "";

const ask = async (session, address) => {
  const response = await fetch(`${origin}/api/v1${address}`, {
    headers: {
      cookie: Object.entries(session.cookies)
        .map(([name, value]) => `${name}=${value}`)
        .join("; "),
      "x-forge-branch": session.branchId,
    },
  });
  if (!response.ok) throw new Error(`${address}: ${response.status}`);
  return response.json();
};
const owner = by("owner")[0];
const first = async (address) => (await ask(owner, address)).items?.[0]?.id;
const [member, invoice, payment, lead, trainer, gymClass] = await Promise.all(
  ["/members", "/invoices", "/payments", "/leads", "/trainers", "/classes"].map((a) => first(a).catch(() => null)),
);
const withId = (page, id) => (id ? [`${page}?id=${encodeURIComponent(id)}`] : []);

const pages = {
  owner: [
    ...["/overview", "/members", "/members/new", "/members/inactive", "/members/import"],
    ...withId("/members/view", member),
    ...withId("/members/history", member),
    ...["/enroll", "/renewals", "/attendance", "/attendance/devices", "/attendance/punches", "/shifts"],
    ...["/billing", "/counter", "/expenses", "/inventory", "/assets", "/complaints", "/plans", "/classes"],
    ...withId("/billing/invoices/view", invoice),
    ...withId("/billing/payments/view", payment),
    ...withId("/classes/view", gymClass),
    ...["/classes/new", "/leads", "/leads/new", ...withId("/leads/view", lead), "/trainers"],
    ...withId("/trainers/view", trainer),
    ...["/insights", "/reports", "/messages", "/announcements", "/workouts", "/assessments", "/branches"],
    ...["/accounts", "/audit", "/retention", "/settings", "/settings/roles", "/admin/reconciliation", "/my-account"],
  ],
  reception: ["/overview", "/members", "/attendance", "/billing", "/classes", "/leads"],
  trainer: ["/overview", "/classes", "/workouts", "/assessments"],
  member: ["/portal"],
};

// FORGE_VOLUME_BROWSER: another installed browser, when Playwright's own is not downloaded.
const browser = await chromium.launch({ executablePath: process.env.FORGE_VOLUME_BROWSER || undefined });
const rows = [];
/** One page in a tab of its own, so nothing another page read is still remembered. */
async function open(role, page, session, n) {
  const context = await browser.newContext({
    extraHTTPHeaders: { "X-Forwarded-For": `10.9.${n >> 8}.${n & 255}` },
    serviceWorkers: "block",
  });
  await context.addCookies(
    Object.entries(session.cookies).map(([name, value]) => ({ name, value, domain: "127.0.0.1", path: "/" })),
  );
  const tab = await context.newPage();
  const requests = [];
  const answers = [];
  tab.on("request", (r) => {
    if (r.url().includes("/api/")) requests.push(`${r.method()} ${r.url().slice(origin.length)}`);
  });
  tab.on("response", (r) => {
    if (!r.url().includes("/api/")) return;
    answers.push(
      r.body().then(
        (body) => ({ status: r.status(), bytes: body.length }),
        () => ({ status: r.status(), bytes: 0 }),
      ),
    );
  });
  const started = Date.now();
  await tab.goto(origin + page, { waitUntil: "load" });
  // Settled: nothing says it is loading, and half a second passed without a new request.
  let settled = null;
  let quietSince = Date.now();
  let count = -1;
  while (Date.now() - started < 20_000) {
    const loading = await tab.evaluate(() => {
      const text = [...document.querySelectorAll('[role="status"], [aria-busy="true"]')];
      return text.some((e) => e.getAttribute("aria-busy") === "true" || /^Loading /.test(e.textContent ?? ""));
    });
    if (loading || requests.length !== count) {
      count = requests.length;
      quietSince = Date.now();
    } else if (Date.now() - quietSince >= 500 && requests.length) {
      settled = quietSince - started;
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  // Expired sessions would record the sign-in page once for every page and find nothing wrong.
  if (new URL(tab.url()).pathname === "/login") {
    console.error("signed out: make new sessions with `node volume/volume.mjs sessions`");
    process.exit(1);
  }
  const heading = await tab
    .locator("h1")
    .first()
    .textContent({ timeout: 1000 })
    .catch(() => "");
  const done = await Promise.all(answers);
  rows.push({
    role,
    page: page.split("?")[0],
    heading,
    requests,
    repeated: requests.filter((r, i) => requests.indexOf(r) !== i),
    kilobytes: Math.round(done.reduce((sum, a) => sum + a.bytes, 0) / 102.4) / 10,
    settled,
    refused: done.filter((a) => a.status >= 400).map((a) => a.status),
  });
  await context.close();
}

let n = 0;
const work = Object.entries(pages).flatMap(([role, list]) =>
  // Managers of one branch are many and its owner is one, but only the owner may open every page.
  list
    .filter((page) => page.includes(filter))
    .map((page, i) => () => open(role, page, by(role)[i % by(role).length], ++n)),
);
await Promise.all(
  Array.from({ length: Number(process.env.FORGE_VOLUME_TABS ?? 2) }, async () => {
    for (let next = work.shift(); next; next = work.shift()) await next();
  }),
);
await browser.close();

rows.sort((a, b) => a.role.localeCompare(b.role) || b.requests.length - a.requests.length);
console.table(
  rows.map((r) => ({
    role: r.role,
    page: r.page,
    heading: r.heading?.slice(0, 24),
    requests: r.requests.length,
    repeated: r.repeated.length,
    kB: r.kilobytes,
    ms: r.settled ?? "still loading",
    refused: r.refused.join(),
  })),
);
for (const r of rows.filter((x) => x.requests.length > 1 || x.repeated.length || x.refused.length)) {
  console.log(`${r.role} ${r.page}\n  ${r.requests.join("\n  ")}`);
}
writeFileSync(path.join(reports, "volume-pages.json"), JSON.stringify(rows, null, 1));
const bad = rows.filter((r) => r.repeated.length || r.refused.length || r.settled === null);
console.log(
  `${rows.length} pages, ${rows.reduce((s, r) => s + r.requests.length, 0)} requests, ${bad.length} to look at`,
);
process.exit(bad.length ? 1 : 0);
