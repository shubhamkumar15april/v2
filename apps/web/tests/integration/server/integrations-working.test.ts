// What each integration really does on the server: consent at sending time, and honest connection status.
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const audit = vi.fn(async () => undefined);
vi.mock("@/server/services/audit", () => ({ audit: (...args: unknown[]) => audit(...(args as [])) }));
vi.mock("@/server/features/identity/credentials", () => ({ throttle: vi.fn(async () => undefined) }));
vi.mock("@/server/platform/outbound-security", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/platform/outbound-security")>()),
  assertSafeOutboundTarget: vi.fn(async (url: string) => new URL(url)),
}));
vi.mock("@/server/platform/provider-crypto", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/platform/provider-crypto")>()),
  decryptProviderSecret: vi.fn(() => "relay-signing-secret-for-tests"),
}));
vi.mock("@/server/services/branches", async () => ({
  branch: vi.fn(async () => ({ id: "br_1", timeZone: "Asia/Kolkata", currency: "INR", version: 1 })),
  branchProfile: vi.fn(async () => ({ address: null, upiVpa: null, upiPayeeName: null })),
  branchProjection: "b.id,b.name",
  branchProfileProjection: "b.address",
  defaultPolicies: {},
}));

import { makeContext } from "@/server/api/context";
import { integrationRoutes } from "@/server/features/integrations";
import { adminRoutes } from "@/server/features/admin";

function context(path: string, db: unknown, method = "GET") {
  const ctx = makeContext(new NextRequest(`http://localhost/api/v1${path}`, { method }), db as never, {});
  ctx.session = {
    id: "sess_1",
    userId: "usr_1",
    role: "owner",
    branchId: "br_1",
    branchName: "Main",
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
const handler = (method: string, path: string) =>
  integrationRoutes.find((r) => r.method === method && r.path === path)!.handler;

const job = (id: string, attempts = 0) => ({
  id,
  member_id: "mem_1",
  channel: "sms",
  template_key: "invoice_overdue",
  recipient: "+919812345014",
  payload_json: {},
  attempt_count: attempts,
  max_attempts: 5,
});

function queueDb(optedOut: string[], due: ReturnType<typeof job>[]) {
  const writes: { sql: string; values: unknown[] }[] = [];
  return {
    writes,
    one: vi.fn(async () => ({
      enabled: true,
      provider: "webhook",
      endpoint_url: "https://relay.example.com/send",
      secret_ciphertext: "cipher",
    })),
    rows: vi.fn(async (sql: string, values: unknown[]) => {
      if (sql.includes("WITH due AS")) return due;
      writes.push({ sql, values });
      return sql.includes("skipped_opt_out") ? optedOut.map((id) => ({ id })) : [];
    }),
  };
}

describe("sending due messages", () => {
  const send = handler("POST", "/integrations/reminders/dispatch");
  const fetchMock = vi.fn();
  beforeEach(() => vi.stubGlobal("fetch", fetchMock));
  afterEach(() => {
    vi.unstubAllGlobals();
    fetchMock.mockReset();
  });
  const connectorWrites = (db: ReturnType<typeof queueDb>) =>
    db.writes.filter((w) => w.sql.includes("provider_connectors"));

  it("drops messages of members who opted out after queueing, before anything is sent", async () => {
    const db = queueDb(["rem_out"], []);
    expect(await send(context("/integrations/reminders/dispatch", db, "POST"))).toEqual({
      processed: 0,
      sent: 0,
      retried: 0,
      failed: 0,
      skipped: 1,
    });
    expect(fetchMock).not.toHaveBeenCalled();
    const skip = db.rows.mock.calls.findIndex(([sql]) => sql.includes("skipped_opt_out"));
    const claim = db.rows.mock.calls.findIndex(([sql]) => sql.includes("WITH due AS"));
    expect(skip).toBeGreaterThanOrEqual(0);
    expect(skip).toBeLessThan(claim);
    expect(connectorWrites(db)).toHaveLength(0); // nothing was sent, so nothing was verified
  });

  it("does not call the gateway verified when it refused every message, and keeps the reason", async () => {
    fetchMock.mockImplementation(async () => Response.json({ message: "Unknown sender" }, { status: 400 }));
    const db = queueDb([], [job("rem_1"), job("rem_2", 4)]);
    expect(await send(context("/integrations/reminders/dispatch", db, "POST"))).toMatchObject({
      sent: 0,
      retried: 1,
      failed: 1,
    });
    const [write, ...rest] = connectorWrites(db);
    expect(rest).toHaveLength(0);
    expect(write!.sql).not.toContain("last_verified_at");
    expect(write!.values).toEqual(["br_1", "Unknown sender"]);
  });

  it("stops at the first sign that the gateway is down and gives the other messages back untouched", async () => {
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));
    const db = queueDb([], [job("rem_1"), job("rem_2"), job("rem_3")]);
    expect(await send(context("/integrations/reminders/dispatch", db, "POST"))).toEqual({
      processed: 1,
      sent: 0,
      retried: 1,
      failed: 0,
      skipped: 0,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const back = db.writes.filter((w) => w.sql.includes("next_attempt_at=now() WHERE"));
    expect(back.map((w) => w.values)).toEqual([[["rem_2", "rem_3"]]]);
    expect(connectorWrites(db)[0]!.values).toEqual(["br_1", "fetch failed"]);
  });

  it("marks the gateway verified and clears the old error once a message is accepted", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ id: "d1" }), { status: 200 }));
    const db = queueDb([], [job("rem_1")]);
    expect(await send(context("/integrations/reminders/dispatch", db, "POST"))).toMatchObject({ sent: 1, skipped: 0 });
    expect(connectorWrites(db)[0]!.sql).toMatch(/last_verified_at=now\(\), last_error=NULL/);
  });
});

describe("GET /settings connection status", () => {
  it("tells switched on, verified and failed apart", async () => {
    const db = {
      one: vi.fn(async () => ({
        enabled: true,
        last_error: "iDMS rejected the API key",
        last_tested_at: new Date("2026-12-20T20:00:00Z"),
      })),
      rows: vi.fn(async (sql: string) =>
        sql.includes("provider_connectors")
          ? [
              { category: "payment", enabled: true, last_error: null, last_verified_at: null },
              {
                category: "messaging",
                enabled: true,
                last_error: null,
                last_verified_at: new Date("2026-12-20T20:00:00Z"),
              },
            ]
          : [],
      ),
    };
    const route = adminRoutes.find((r) => r.method === "GET" && r.path === "/settings")!;
    const body = (await route.handler(context("/settings", db))) as { integrations: { status: string }[] };
    // 20:00 UTC is already the next day in Asia/Kolkata.
    expect(body.integrations.map((i) => i.status)).toEqual([
      "Configured but not verified",
      "Connected and last verified on 2026-12-21",
      "Failed on 2026-12-21: iDMS rejected the API key",
    ]);
  });
});
