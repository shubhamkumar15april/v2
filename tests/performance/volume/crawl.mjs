// Asks for every read once, the way a page does, and lists how long each took and how large the answer was.
//   node volume/crawl.mjs [filter]      needs volume.mjs serve and a fresh volume.mjs sessions
// With FORGE_VOLUME_ADMIN_URL it also resets pg_stat_statements first and prints the statements that cost most.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const base = `http://127.0.0.1:${process.env.FORGE_VOLUME_PORT ?? "3100"}/api/v1`;
const here = path.dirname(fileURLToPath(import.meta.url));
const sessions = JSON.parse(readFileSync(path.join(here, "../reports/volume-sessions.json"), "utf8"));
const branchId = sessions.find((s) => s.role === "manager").branchId;
const by = (role, extra = () => true) => sessions.find((s) => s.role === role && s.branchId === branchId && extra(s));
const who = {
  owner: by("owner"),
  manager: by("manager"),
  reception: by("reception"),
  trainer: by("trainer"),
  member: by("member"),
};
const managers = sessions.filter((s) => s.branchId === branchId && ["owner", "manager"].includes(s.role));
let turn = 0;
const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

async function call(role, url, runs = 2) {
  // Reports allow ten a minute for each person, so they are shared out and asked for once.
  const report = url.startsWith("/reports/");
  const s = report ? managers[turn++ % managers.length] : who[role];
  if (report) runs = 1;
  let last;
  for (let i = 0; i < runs; i++) {
    const started = performance.now();
    const response = await fetch(base + url, {
      headers: {
        cookie: Object.entries(s.cookies)
          .map(([k, v]) => `${k}=${v}`)
          .join("; "),
        "x-forge-branch": s.branchId,
      },
      signal: AbortSignal.timeout(60_000),
    }).catch((e) => ({ status: e.name, arrayBuffer: async () => new ArrayBuffer(0) }));
    const body = Buffer.from(await response.arrayBuffer());
    last = {
      role,
      url,
      status: response.status,
      first: last?.first ?? performance.now() - started,
      ms: performance.now() - started,
      kb: body.length / 1024,
      body,
    };
  }
  return last;
}
const json = async (role, url) => JSON.parse((await call(role, url, 1)).body.toString() || "{}");
const member = who.member.memberId;
const pick = async (url) => (await json("manager", url)).items?.[0]?.id;
const ids = {
  invoice: await pick(`/invoices?memberId=${member}`),
  payment: await pick(`/payments?memberId=${member}`),
  lead: await pick("/leads"),
  trainer: await pick("/trainers"),
  klass: await pick(`/classes?from=${day(1)}`),
  user: await pick("/users"),
};
const range = `from=${day(-30)}&to=${day(0)}`,
  year = `from=${day(-364)}&to=${day(0)}`;
const reads = [
  [
    "owner",
    [
      "/session?include=branches,preferences,overview,alerts,insights,renewals,classes,audit",
      "/branches/overview?period=30d",
      "/branches?counts=true",
      "/overview",
      "/audit",
      "/audit?q=payment",
      "/audit?q=nothinglikeit",
      `/audit?${range}&entity=payment`,
      "/admin/reconciliation-incidents",
      "/users",
      "/users?q=staff",
      "/api-keys",
      "/integrations/providers",
      "/integrations/biometrics",
      "/settings",
      `/users/${ids.user}/sessions`,
    ],
  ],
  [
    "manager",
    [
      "/session",
      "/alerts",
      "/insights/summary?period=30d",
      "/insights/summary?period=90d",
      ...[
        "cash_summary",
        "outstanding_balances",
        "lead_funnel",
        "membership_status",
        "renewals",
        "attendance",
        "class_bookings",
        "expenses",
      ].flatMap((r) => [`/reports/${r}?${range}`, `/reports/${r}?${year}`, `/reports/${r}?${year}&format=csv`]),
      `/reports/day_book?from=${day(-1)}&to=${day(-1)}`,
      `/reports/monthly_accounts?${year}`,
      "/expenses",
      "/expenses?q=rent",
      "/retention/due",
      "/members/deletion-requests",
      "/shifts",
      `/shifts?${range}`,
      `/members/${member}/export`,
      `/members/${member}/delete-check`,
    ],
  ],
  [
    "reception",
    [
      "/overview",
      "/members?include=trainers,overview",
      "/attendance?include=biometrics,members",
      "/renewals?include=inactive",
      `/members/${member}?include=trainers,plans,biometrics,biometricMappings`,
      "/session?include=overview,alerts,renewals,classes",
      "/members",
      "/members?limit=100",
      "/members?q=priya",
      "/members?q=Testwala%209876",
      "/members?q=90000123",
      "/members?q=zzzznobody",
      "/members?status=inactive",
      "/members?renewalDue=true",
      `/members?trainerId=${ids.trainer}`,
      `/members/${member}`,
      `/members/${member}/history`,
      "/members/inactive",
      "/members/inactive?days=30",
      "/attendance",
      `/attendance?${range}`,
      `/attendance?${year}`,
      "/attendance?q=priya",
      `/attendance?memberId=${member}`,
      "/attendance?source=biometric",
      "/renewals",
      "/renewals?window=overdue",
      "/renewals?window=30",
      "/invoices",
      "/invoices?status=open",
      "/invoices?status=overdue",
      "/invoices?q=INV-V-000123",
      "/invoices?q=priya",
      `/invoices?memberId=${member}`,
      `/invoices/${ids.invoice}`,
      "/payments",
      "/payments?q=VOL-1-77",
      "/payments?q=priya",
      `/payments?${range}`,
      `/payments/${ids.payment}`,
      "/classes",
      `/classes?from=${day(0)}&to=${day(7)}`,
      `/classes/${ids.klass}`,
      "/leads",
      "/leads?q=Lead77",
      "/leads?stage=new",
      "/leads?followUpDue=true",
      `/leads/${ids.lead}`,
      "/plans",
      "/trainers",
      `/trainers/${ids.trainer}`,
      "/inventory",
      "/maintenance",
      "/assets",
      "/complaints",
      "/complaints?status=open",
      "/cash-desk",
      "/announcements",
      `/enroll/workspace?memberId=${member}`,
      "/integrations/biometrics/mappings",
      "/integrations/biometrics/punches",
    ],
  ],
  [
    "trainer",
    ["/session", "/portal", "/portal?include=workouts,assessments", "/classes", "/members", "/announcements"],
  ],
  [
    "member",
    [
      "/session",
      "/portal",
      "/portal/member/export",
      `/classes?from=${day(0)}&to=${day(7)}`,
      "/invoices",
      "/announcements",
    ],
  ],
];
const admin = process.env.FORGE_VOLUME_ADMIN_URL && (await import("./stats.mjs"));
if (admin) await admin.reset();
const results = [];
for (const [role, urls] of reads)
  for (const url of urls) if (!process.argv[2] || url.includes(process.argv[2])) results.push(await call(role, url));
results.sort((a, b) => b.ms - a.ms);
console.log("role      status  first ms  again ms      KB  url");
for (const r of results)
  console.log(
    `${r.role.padEnd(10)}${String(r.status).padEnd(8)}${r.first.toFixed(0).padStart(8)}${r.ms.toFixed(0).padStart(10)}${r.kb.toFixed(1).padStart(8)}  ${r.url.replace(/mem_\w+/g, "{member}").replace(/_[0-9a-f]{32}/g, "_…")}`,
  );
if (admin) await admin.top(Number(process.env.TOP ?? 25));
if (admin) {
  // The branch comparison is the owner's one deliberate view across branches; it lists branches, never records.
  const { checked, foreign } = await admin.foreignIds(results, branchId);
  console.log(
    `\n${checked} record ids in the answers, ${foreign.length} from another branch${foreign.length ? `:\n${foreign.slice(0, 20).join("\n")}` : ""}`,
  );
  if (foreign.length) process.exitCode = 1;
}
