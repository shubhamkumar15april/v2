// The five-minute job: finds its work in one read, keeps branches apart and shows failures on the connection.
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { rows, sendDueMessages, fetchPunches, renewDueMemberships, checkPendingRefunds, refundRequestsReady } =
  vi.hoisted(() => ({
    checkPendingRefunds: vi.fn(),
    refundRequestsReady: vi.fn(async () => true),
    renewDueMemberships: vi.fn(),
    rows: vi.fn<(sql: string, values?: unknown[]) => Promise<unknown[]>>(async () => []),
    sendDueMessages: vi.fn(),
    fetchPunches: vi.fn(),
  }));
vi.mock("@/server/platform/postgres", () => ({
  withDatabase: (run: (db: unknown) => unknown) => run({ rows, one: vi.fn(), transaction: vi.fn() }),
}));
vi.mock("@/server/features/integrations", () => ({ sendDueMessages }));
vi.mock("@/server/features/biometrics", () => ({ fetchPunches }));

vi.mock("@/server/features/refunds", () => ({
  checkPendingRefunds,
  refundRequestsReady,
  REFUNDS_DUE: "refunds_due_sql",
}));
vi.mock("@/server/features/renewals", () => ({ renewDueMemberships }));
vi.mock("@/server/features/branches", () => ({
  branch: async (context: { session: { branchId: string } }) => ({ id: context.session.branchId }),
}));

import { POST } from "@/app/api/internal/jobs/route";
import { Problem } from "@/server/api/problem";
import { runScheduledJobs } from "@/server/features/scheduled-jobs";

const request = () => new NextRequest("https://forge.internal/api/internal/jobs", { method: "POST" });
/** Not the start of an hour, when renewals are looked for too. */
const betweenHours = new Date("2026-12-24T09:17:00Z");
const system = (branchId: string) => ({ userId: null, role: "anonymous", branchId });
const updates = () => rows.mock.calls.filter(([sql]) => sql.startsWith("UPDATE"));

function work(...branches: { id: string; messagesDue?: boolean; doorOn?: boolean; refundsDue?: boolean }[]) {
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
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-23T19:00:00Z")); // 00:30 on the 24th in Asia/Kolkata
    work({ id: "br_1", messagesDue: true }, { id: "br_2", doorOn: true });
    expect(await runScheduledJobs(request(), betweenHours)).toMatchObject({
      branches: 2,
      sent: 2,
      admitted: 3,
      failures: 0,
    });
    vi.useRealTimers();
    expect(sendDueMessages).toHaveBeenCalledExactlyOnceWith(expect.anything(), "br_1", system("br_1"), 24);
    expect(fetchPunches).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      expect.objectContaining({ id: "br_2" }),
      { fromDate: "2026-12-23", toDate: "2026-12-24", maxSkewMinutes: 5 },
      { actor: system("br_2"), recordedBy: "system:door-punches", auditEmpty: false },
    );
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
