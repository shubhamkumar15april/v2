// The five-minute job: finds its work in one read, keeps branches apart and shows failures on the connection.
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const {
  rows,
  sendDueMessages,
  fetchPunches,
  renewDueMemberships,
  checkPendingRefunds,
  refundRequestsReady,
  checkOpenPayments,
  onlinePaymentsReady,
  catchUpDoors,
  finishIdentityErasures,
  connections,
} = vi.hoisted(() => ({
  connections: { open: 0, most: 0 },
  checkOpenPayments: vi.fn(),
  onlinePaymentsReady: vi.fn(async () => true),
  catchUpDoors: vi.fn(),
  finishIdentityErasures: vi.fn(async () => 0),
  checkPendingRefunds: vi.fn(),
  refundRequestsReady: vi.fn(async () => true),
  renewDueMemberships: vi.fn(),
  rows: vi.fn<(sql: string, values?: unknown[]) => Promise<unknown[]>>(async () => []),
  sendDueMessages: vi.fn(),
  fetchPunches: vi.fn(),
}));
vi.mock("@/server/platform/postgres", () => ({
  withDatabase: async (run: (db: unknown) => unknown) => {
    connections.most = Math.max(connections.most, (connections.open += 1));
    try {
      return await run({ rows, one: vi.fn(), transaction: vi.fn() });
    } finally {
      connections.open -= 1;
    }
  },
}));
vi.mock("@/server/features/integrations", () => ({ sendDueMessages }));
vi.mock("@/server/features/biometric-punches", () => ({ fetchPunches }));
vi.mock("@/server/services/door-access", () => ({ catchUpDoors, doorWorkDue: async () => "door_work_due_sql" }));
vi.mock("@/server/services/auth-erasure", () => ({ finishIdentityErasures }));

vi.mock("@/server/features/refunds", () => ({
  checkPendingRefunds,
  refundRequestsReady,
  REFUNDS_DUE: "refunds_due_sql",
}));
vi.mock("@/server/features/online-payments", () => ({
  checkOpenPayments,
  onlinePaymentsReady,
  PAYMENTS_DUE: "payments_due_sql",
}));
vi.mock("@/server/features/renewals", () => ({ renewDueMemberships }));
vi.mock("@/server/services/branches", () => ({
  branch: async (context: { session: { branchId: string } }) => ({ id: context.session.branchId }),
}));

import { POST } from "@/app/api/internal/jobs/route";
import { Problem } from "@/server/domain/problem";
import { runScheduledJobs } from "@/server/features/scheduled-jobs";

const request = () => new NextRequest("https://forge.internal/api/internal/jobs", { method: "POST" });
/** Not the start of an hour, when renewals are looked for too. */
const betweenHours = new Date("2026-12-24T09:17:00Z");
const system = (branchId: string) => ({ userId: null, role: "anonymous", branchId });
const updates = () => rows.mock.calls.filter(([sql]) => sql.startsWith("UPDATE"));

function work(
  ...branches: { id: string; messagesDue?: boolean; doorOn?: boolean; refundsDue?: boolean; paymentsDue?: boolean }[]
) {
  rows.mockImplementation(async (sql) =>
    sql.includes("messagesDue")
      ? branches.map((b) => ({ timeZone: "Asia/Kolkata", messagesDue: false, doorOn: false, refundsDue: false, ...b }))
      : [],
  );
}

describe("scheduled jobs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    sendDueMessages.mockResolvedValue({ sent: 2 });
    fetchPunches.mockResolvedValue({ admitted: 3 });
  });

  it("costs one query when there is nothing to do", async () => {
    work();
    expect(await runScheduledJobs(request(), betweenHours)).toMatchObject({ branches: 0, sent: 0, admitted: 0 });
    expect(rows).toHaveBeenCalledTimes(1);
  });

  it("leaves the door of a closed branch alone, since it takes no check-ins", async () => {
    work();
    await runScheduledJobs(request(), betweenHours);
    expect(rows.mock.calls[0]![0]).toMatch(
      /c\.enabled\)\s+AND NOT EXISTS \(SELECT 1 FROM forge\.settings.*key='closure'\) AS "doorOn"/,
    );
  });

  it("runs only what each branch has on, as the system, and leaves messages older than a day alone", async () => {
    work({ id: "br_1", messagesDue: true }, { id: "br_2", doorOn: true });
    expect(await runScheduledJobs(request(), betweenHours)).toMatchObject({
      branches: 2,
      sent: 2,
      admitted: 3,
      failures: 0,
    });
    expect(sendDueMessages).toHaveBeenCalledExactlyOnceWith(expect.anything(), "br_1", system("br_1"), 24, false);
    expect(fetchPunches).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      expect.objectContaining({ id: "br_2" }),
      { fromDate: "2026-12-24", toDate: "2026-12-24", maxSkewMinutes: 5 },
      { actor: system("br_2"), recordedBy: "system:door-punches", auditEmpty: false },
    );
  });

  it("fetches yesterday's punches once an hour and all through the gym's first hour, a day per request", async () => {
    work({ id: "br_1", doorOn: true });
    const days = async (at: string) => {
      fetchPunches.mockClear();
      await runScheduledJobs(request(), new Date(at));
      return fetchPunches.mock.calls.map(([, , window]) => [window.fromDate, window.toDate]);
    };
    const both = [
      ["2026-12-23", "2026-12-23"],
      ["2026-12-24", "2026-12-24"],
    ];
    expect(await days("2026-12-24T09:02:00Z")).toEqual([both[1]]);
    expect(await days("2026-12-24T09:07:00Z")).toEqual(both);
    expect(await days("2026-12-24T09:12:00Z")).toEqual([both[1]]);
    expect(await days("2026-12-23T19:17:00Z")).toEqual(both); // 00:47 on the 24th in Asia/Kolkata
    expect(await days("2026-12-23T19:32:00Z")).toEqual([both[1]]); // 01:02
  });

  it("still fetches today when yesterday's answer was unusable, but not from a silent gateway", async () => {
    work({ id: "br_1", doorOn: true });
    fetchPunches.mockRejectedValueOnce(new Problem(502, "biometric-gateway-error", "Unreadable."));
    const hourly = new Date("2026-12-24T09:07:00Z");
    expect(await runScheduledJobs(request(), hourly)).toMatchObject({ failures: 1 });
    expect(fetchPunches).toHaveBeenCalledTimes(2);
    expect(updates().map(([, values]) => values)).toEqual([["br_1", "Unreadable."]]);
    fetchPunches.mockClear().mockRejectedValueOnce(new Problem(502, "biometric-gateway-unreachable", "Silent."));
    await runScheduledJobs(request(), hourly);
    expect(fetchPunches).toHaveBeenCalledTimes(1);
  });

  it("lets a gym with a slow gateway hold up nobody else, three gyms at a time", async () => {
    work(...["slow", "a", "b", "c", "d", "e"].map((id) => ({ id, messagesDue: true })));
    let answer!: () => void;
    const slow = new Promise<void>((resolve) => (answer = resolve));
    const finished: string[] = [];
    connections.most = 0;
    sendDueMessages.mockImplementation(async (_context, id: string) => {
      if (id === "slow") await slow;
      finished.push(id);
      if (finished.length === 5) answer();
      return { sent: 1 };
    });
    expect(await runScheduledJobs(request(), betweenHours)).toMatchObject({ sent: 6, failures: 0 });
    expect(finished.at(-1)).toBe("slow");
    expect(connections.most).toBe(3);
  });

  it("asks about open payment links before anything else, and only once the database knows them", async () => {
    work({ id: "br_1", paymentsDue: true, refundsDue: true }, { id: "br_2", paymentsDue: true });
    checkOpenPayments.mockRejectedValueOnce(new Error("private detail")).mockResolvedValueOnce(1);
    checkPendingRefunds.mockResolvedValueOnce(1);
    expect(await runScheduledJobs(request(), betweenHours)).toMatchObject({ payments: 1, refunds: 1, failures: 1 });
    expect(rows.mock.calls[0]![0]).toContain('payments_due_sql AS "paymentsDue"');
    onlinePaymentsReady.mockResolvedValueOnce(false);
    await runScheduledJobs(request(), betweenHours);
    expect(rows.mock.calls.at(-1)![0]).toContain('false AS "paymentsDue"');
  });

  it("records a failure on its connection and still runs the rest", async () => {
    work({ id: "br_1", messagesDue: true, doorOn: true }, { id: "br_2", messagesDue: true });
    sendDueMessages.mockRejectedValueOnce(new Error("private detail"));
    fetchPunches.mockRejectedValueOnce(new Problem(502, "biometric-gateway-unreachable", "Could not reach it."));
    expect(await runScheduledJobs(request(), betweenHours)).toMatchObject({ sent: 2, failures: 2 });
    expect(updates().map(([, values]) => values)).toEqual([
      ["br_1", "Sending messages failed."],
      ["br_1", "Could not reach it."],
    ]);
  });

  it("asks about refunds on their way, and one branch's failure leaves the others alone", async () => {
    work({ id: "br_1", refundsDue: true, messagesDue: true }, { id: "br_2", refundsDue: true }, { id: "br_3" });
    checkPendingRefunds.mockRejectedValueOnce(new Error("private detail")).mockResolvedValueOnce(2);
    expect(await runScheduledJobs(request(), betweenHours)).toMatchObject({ refunds: 2, sent: 2, failures: 1 });
    expect(checkPendingRefunds.mock.calls.map(([, branchId]) => branchId)).toEqual(["br_1", "br_2"]);
  });

  it("does not look for refunds before the database knows them", async () => {
    refundRequestsReady.mockResolvedValueOnce(false);
    work();
    await runScheduledJobs(request(), betweenHours);
    expect(rows.mock.calls[0]![0]).toContain('false AS "refundsDue"');
  });

  it("reports daily jobs that are late or failing once an hour, one log line each", async () => {
    rows.mockImplementation(async (sql) =>
      sql.includes("job_checkpoints")
        ? [
            { branchId: "br_1", job: "membership_lifecycle", state: "failing", lastError: "23514 mem_1" },
            { branchId: "br_2", job: "ledger_reconciliation", state: "late", lastError: null },
          ]
        : [],
    );
    expect(await runScheduledJobs(request(), betweenHours)).toMatchObject({ lateJobs: 0 });
    expect(console.error).not.toHaveBeenCalled();
    expect(await runScheduledJobs(request(), new Date("2026-12-24T09:02:00Z"))).toMatchObject({ lateJobs: 2 });
    const logged = JSON.stringify(vi.mocked(console.error).mock.calls);
    expect(logged).toContain("background-job-failing");
    expect(logged).toContain("background-job-late");
  });

  it("renews once an hour as the system, one branch's failure leaving the others alone (WF-18)", async () => {
    rows.mockImplementation(async (sql) =>
      sql.includes("previous_membership_id") ? [{ id: "br_1" }, { id: "br_2" }] : [],
    );
    renewDueMemberships.mockRejectedValueOnce(new Error("private detail"));
    renewDueMemberships.mockResolvedValueOnce({ renewed: [{}, {}], skipped: [] });
    const onTheHour = await runScheduledJobs(request(), new Date("2026-12-24T09:02:00Z"));
    expect(onTheHour).toMatchObject({ renewed: 2, failures: 1 });
    expect(renewDueMemberships.mock.calls.map(([context]) => context.session)).toMatchObject([
      { userId: "system:auto-renew", role: "manager", branchId: "br_1" },
      { userId: "system:auto-renew", role: "manager", branchId: "br_2" },
    ]);
    await runScheduledJobs(request(), new Date("2026-12-24T09:07:00Z"));
    expect(renewDueMemberships).toHaveBeenCalledTimes(2);
  });

  it("finishes door work, comparing every device with the records on the quarter hour", async () => {
    rows.mockImplementation(async (sql) =>
      sql.includes("messagesDue") ? [{ id: "br_1", timeZone: "UTC", doorWork: true }] : [],
    );
    catchUpDoors.mockResolvedValue(3);
    expect(await runScheduledJobs(request(), betweenHours)).toMatchObject({ doors: 3, failures: 0 });
    expect(rows.mock.calls[0]![0]).toContain('c.enabled) AS "doorWork"');
    await runScheduledJobs(request(), new Date("2026-12-24T09:22:00Z"));
    expect(rows.mock.calls.at(-1)![0]).toContain('door_work_due_sql AS "doorWork"');
    expect(catchUpDoors.mock.calls.map(([, b, options]) => [b.id, options.compare])).toEqual([
      ["br_1", true],
      ["br_1", false],
    ]);
  });

  it("retries the sign-in identities of erased members once an hour", async () => {
    work();
    finishIdentityErasures.mockResolvedValueOnce(2);
    expect(await runScheduledJobs(request(), new Date("2026-12-24T09:02:00Z"))).toMatchObject({ erased: 2 });
    await runScheduledJobs(request(), betweenHours);
    expect(finishIdentityErasures).toHaveBeenCalledTimes(1);
  });

  it("does nothing while writes are paused", async () => {
    vi.stubEnv("FORGE_WRITE_LOCK", "true");
    work({ id: "br_1", messagesDue: true, doorOn: true });
    expect(await runScheduledJobs(request(), betweenHours)).toMatchObject({ postponed: 1, sent: 0 });
    vi.unstubAllEnvs();
    expect(sendDueMessages).not.toHaveBeenCalled();
    expect(fetchPunches).not.toHaveBeenCalled();
  });

  it("answers 404 to anyone without the timer's signature", async () => {
    vi.stubEnv("FORGE_APP_SECRET", Buffer.alloc(32, 7).toString("base64url"));
    expect((await POST(request())).status).toBe(404);
    expect(rows).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });
});
