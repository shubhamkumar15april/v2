import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { auditMock, punchDataMock } = vi.hoisted(() => ({
  auditMock: vi.fn<(...args: unknown[]) => Promise<undefined>>(async () => undefined),
  punchDataMock: vi.fn(),
}));

vi.mock("@/server/services/audit", () => ({ audit: auditMock }));
vi.mock("@/server/features/identity/credentials", () => ({ throttle: vi.fn(async () => 0) }));
vi.mock("@/server/services/branches", () => ({
  branch: vi.fn(async () => ({ id: "br_flagship", name: "Forge Flagship", timeZone: "Asia/Kolkata" })),
  branchProjection: "b.id,b.name",
  defaultPolicies: {},
}));
vi.mock("@/server/platform/biometric-idms", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/platform/biometric-idms")>()),
  decryptApiKey: () => "test-key",
  idmsGetPunchData: punchDataMock,
}));

import { makeContext } from "@/server/api/context";
import { biometricPunchRoutes } from "@/server/features/biometric-punches";

const MAPPINGS: Record<string, string> = {
  "DEV1\u0000u1": "mem_a",
  "DEV1\u0000u2": "mem_b",
  "DEV2\u0000u1": "mem_a",
};

/** A small in-memory stand-in for the tables ingestPunches touches. */
function fakeDb() {
  const calls: Array<{ sql: string; values: unknown[] }> = [];
  const punchKeys = new Set<string>();
  const attendance: Array<{ memberId: string; at: Date }> = [];
  const record = (sql: string, values: unknown[] = []) => {
    calls.push({ sql, values });
  };
  const db = {
    transaction: async <T>(fn: () => Promise<T>) => fn(),
    one: vi.fn(async (sql: string, values: unknown[] = []) => {
      record(sql, values);
      if (sql.includes("FROM forge.biometric_connectors")) {
        return {
          branch_id: "br_flagship",
          base_url: "https://idms.test",
          api_key_ciphertext: "x",
          allow_lan_http: false,
          enabled: true,
        };
      }
      if (sql.includes("duplicateCheckInMinutes")) return { cooldown: 60 };
      if (sql.includes("forge.biometric_member_mappings")) {
        // Per-punch lookup shape used before batching; kept so the parity test also runs against it.
        const memberId = MAPPINGS[`${values[1]}\u0000${values[2]}`];
        return memberId ? { memberId, memberStatus: "active" } : undefined;
      }
      if (sql.includes("forge.member_access_status")) {
        // mem_a's membership had lapsed on the 12th, so the access answer must be keyed by day.
        return { status: values[1] === "mem_a" && values[2] === "2026-12-12" ? "expired" : "active" };
      }
      if (sql.includes("FROM forge.attendance")) {
        const [, memberId, until] = values as [string, string, Date];
        const prior = attendance
          .filter((a) => a.memberId === memberId && a.at <= until)
          .sort((l, r) => r.at.getTime() - l.at.getTime())[0];
        return prior ? { checked_in_at: prior.at } : undefined;
      }
      if (sql.includes("INSERT INTO forge.biometric_punch_events")) {
        const key = `${values[2]}|${values[4]}|${values[5]}`;
        if (punchKeys.has(key)) return undefined;
        punchKeys.add(key);
        return { id: values[0] };
      }
      return undefined;
    }),
    rows: vi.fn(async (sql: string, values: unknown[] = []) => {
      record(sql, values);
      if (sql.includes("JOIN forge.biometric_punch_events")) {
        const [, serials, users, times] = values as [string, string[], string[], string[]];
        return serials
          .map((s, i) => ({ s, u: users[i]!, t: times[i]! }))
          .filter(({ s, u, t }) => punchKeys.has(`${s}|${u}|${t}`));
      }
      if (sql.includes("FROM unnest(")) {
        const [, serials, users] = values as [string, string[], string[]];
        return serials.flatMap((serial, i) => {
          const memberId = MAPPINGS[`${serial}\u0000${users[i]}`];
          return memberId ? [{ deviceSerial: serial, externalUserId: users[i], memberId, memberStatus: "active" }] : [];
        });
      }
      if (/INSERT INTO forge\."?attendance/.test(sql)) {
        attendance.push({ memberId: values[2] as string, at: values[4] as Date });
      }
      return [];
    }),
  };
  return { db, calls };
}

function context(db: unknown) {
  const req = new NextRequest("http://127.0.0.1:3000/api/v1/integrations/biometrics/punches/ingest", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ fromDate: "2026-12-12", toDate: "2026-12-13" }),
  });
  const ctx = makeContext(req, db as never, {});
  ctx.session = {
    id: "sess_1",
    userId: "usr_1",
    role: "owner",
    branchId: "br_flagship",
    branchName: "Forge Flagship",
    branchCurrency: "INR",
    branchTimeZone: "Asia/Kolkata",
    branchClosed: false,
    displayName: "Owner",
    email: "owner@example.com",
    expiresAt: new Date(Date.now() + 3600_000),
    mustChangePassword: false,
    memberId: null,
    trainerId: null,
    authUserId: "auth_1",
    authSessionId: "asess_1",
  };
  return ctx;
}

const ingest = biometricPunchRoutes.find(
  (r) => r.method === "POST" && r.path === "/integrations/biometrics/punches/ingest",
)!.handler;

describe("biometric punch ingestion batching", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-13T12:00:00Z")); // 17:30 in Asia/Kolkata
    auditMock.mockClear();
    punchDataMock.mockResolvedValue({
      message: "ok",
      punches: [
        { DeviceID: "DEV1", UserID: "u1", PunchTime: "2026-12-13 08:00:00" },
        { DeviceID: "DEV1", UserID: "u1", PunchTime: "2026-12-13 08:30:00" }, // cooldown after 08:00 in the same batch
        { DeviceID: "DEV1", UserID: "u2", PunchTime: "2026-12-13 09:00:00" },
        { DeviceID: "DEV2", UserID: "u1", PunchTime: "2026-12-13 10:00:00" }, // same member, other device
        { DeviceID: "DEV1", UserID: "u9", PunchTime: "2026-12-13 11:00:00" }, // unmapped
        { DeviceID: "DEV1", UserID: "u1", PunchTime: "2026-12-12 20:00:00" }, // previous day: membership expired
        { DeviceID: "DEV1", UserID: "u1", PunchTime: "2026-12-13 08:00:00" }, // replay of the first punch
        { DeviceID: "DEV1", UserID: "", PunchTime: "2026-12-13 08:05:00" }, // incomplete, ignored
      ],
    });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("classifies every punch exactly as before", async () => {
    const { db } = fakeDb();
    const result = await ingest(context(db));
    expect(result).toMatchObject({
      fetched: 8,
      inserted: 6,
      replayedSkipped: 1,
      admitted: 3,
      cooldownDuplicates: 1,
      needsReview: 2,
    });
    expect(auditMock).toHaveBeenCalledWith(
      expect.anything(),
      "biometric.punches_ingested",
      "branch",
      "br_flagship",
      expect.objectContaining({ admitted: 3, needsReview: 2 }),
      expect.objectContaining({ userId: "usr_1" }),
    );
  });

  it("loads mappings once, reconciles each member once and checks access once per member and day", async () => {
    const { db, calls } = fakeDb();
    await ingest(context(db));

    const mappingQueries = calls.filter((c) => c.sql.includes("forge.biometric_member_mappings"));
    expect(mappingQueries).toHaveLength(1);
    expect(mappingQueries[0]!.sql).toContain("unnest(");
    expect(mappingQueries[0]!.values[1]).toHaveLength(4); // DEV1/u1, DEV1/u2, DEV2/u1, DEV1/u9

    const reconciles = calls.filter((c) => c.sql.includes("forge.reconcile_member"));
    expect(reconciles.map((c) => c.values[1])).toEqual(["mem_a", "mem_b"]);
    expect(reconciles.every((c) => c.values[2] === "2026-12-13")).toBe(true);

    const access = calls.filter((c) => c.sql.includes("forge.member_access_status"));
    expect(access.map((c) => `${c.values[1]}|${c.values[2]}`).sort()).toEqual([
      "mem_a|2026-12-12",
      "mem_a|2026-12-13",
      "mem_b|2026-12-13",
    ]);

    // The prior check-in lookup stays per mapped punch so in-batch admissions count for cooldown.
    expect(calls.filter((c) => c.sql.includes("FROM forge.attendance"))).toHaveLength(6);
  });

  it("serializes ingest per branch before reading the duplicate-window policy", async () => {
    const { db, calls } = fakeDb();
    await ingest(context(db));
    const lock = calls.findIndex((c) => c.sql.includes("pg_advisory_xact_lock"));
    expect(lock).toBeGreaterThanOrEqual(0);
    expect(calls[lock]!.values).toEqual(["br_flagship"]);
    expect(calls[lock]!.sql).toContain("'bio-ingest:'");
    expect(lock).toBeLessThan(calls.findIndex((c) => c.sql.includes("duplicateCheckInMinutes")));
  });

  it("row-locks the mapped members once, in id order, before reconciling them", async () => {
    const { db, calls } = fakeDb();
    await ingest(context(db));
    const locks = calls.filter((c) => c.sql.includes("FROM forge.members") && c.sql.includes("FOR UPDATE"));
    expect(locks).toHaveLength(1);
    expect(locks[0]!.values).toEqual(["br_flagship", ["mem_a", "mem_b"]]);
    expect(calls.indexOf(locks[0]!)).toBeLessThan(calls.findIndex((c) => c.sql.includes("forge.reconcile_member")));
  });

  it("drops punches already stored with one read, so a repeated fetch costs almost nothing", async () => {
    const { db, calls } = fakeDb();
    await ingest(context(db));
    calls.length = 0;
    expect(await ingest(context(db))).toMatchObject({ fetched: 8, inserted: 0, replayedSkipped: 7, admitted: 0 });
    expect(calls.filter((c) => c.sql.includes("JOIN forge.biometric_punch_events"))).toHaveLength(1);
    expect(calls.some((c) => c.sql.includes("INSERT INTO forge.biometric_punch_events"))).toBe(false);
    expect(calls.some((c) => c.sql.includes("FROM forge.attendance"))).toBe(false);
  });

  it("saves a long list in parts, each with its audit row, and adds the parts up", async () => {
    const at = (n: number) =>
      `2026-12-13 ${String(8 + Math.floor(n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}:00`;
    const punches = Array.from({ length: 450 }, (_, n) => ({ DeviceID: "DEV1", UserID: "u9", PunchTime: at(n) }));
    punchDataMock.mockResolvedValue({ message: "ok", punches });
    const { db, calls } = fakeDb();
    expect(await ingest(context(db))).toMatchObject({
      fetched: 450,
      inserted: 450,
      replayedSkipped: 0,
      needsReview: 450,
    });
    expect(calls.filter((c) => c.sql.includes("pg_advisory_xact_lock"))).toHaveLength(3);
    const audited = auditMock.mock.calls.map((call) => (call as unknown[])[4] as { fetched: number; inserted: number });
    expect(audited.map((row) => [row.fetched, row.inserted])).toEqual([
      [450, 200],
      [0, 200],
      [0, 50],
    ]);
  });

  it("skips the mapping query when the device returned nothing usable", async () => {
    punchDataMock.mockResolvedValue({ message: "ok", punches: [{ DeviceID: "", UserID: "u1", PunchTime: "x" }] });
    const { db, calls } = fakeDb();
    const result = await ingest(context(db));
    expect(result).toMatchObject({ fetched: 1, inserted: 0 });
    expect(calls.some((c) => c.sql.includes("forge.biometric_member_mappings"))).toBe(false);
    expect(calls.some((c) => c.sql.includes("forge.reconcile_member"))).toBe(false);
  });
});
