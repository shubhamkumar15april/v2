// One pooled connection runs one statement at a time: pg deprecates calling client.query() while a query is still
// running ("Calling client.query() when the client is already executing a query"), so withDatabase chains them.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { client, log } = vi.hoisted(() => {
  const log: string[] = [];
  let running = 0;
  const client = {
    overlaps: 0,
    query: vi.fn(async (sql: string) => {
      if (running > 0) client.overlaps += 1;
      running += 1;
      log.push(`start ${sql}`);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running -= 1;
      log.push(`end ${sql}`);
      if (sql === "fail") throw Object.assign(new Error("boom"), { code: "42P01" });
      return { rows: [{ sql }] };
    }),
    release: vi.fn(),
  };
  return { client, log };
});

vi.mock("server-only", () => ({}));
vi.mock("@opennextjs/cloudflare", () => ({ getCloudflareContext: () => ({ env: {} }) }));
vi.mock("pg-copy-streams", () => ({ to: vi.fn() }));
vi.mock("pg", () => ({
  Client: vi.fn(),
  Pool: vi.fn(function Pool() {
    return { connect: async () => client, on: vi.fn(), end: async () => undefined };
  }),
  types: { getTypeParser: () => String },
}));

import { withDatabase } from "@/server/platform/postgres";

const previousUrl = process.env.FORGE_DATABASE_URL;

beforeEach(() => {
  process.env.FORGE_DATABASE_URL = "postgres://test@localhost:6543/forge_test";
  delete (globalThis as Record<symbol, unknown>)[Symbol.for("forge.pg.pool")];
  client.overlaps = 0;
  client.query.mockClear();
  log.length = 0;
});

afterEach(() => {
  if (previousUrl === undefined) delete process.env.FORGE_DATABASE_URL;
  else process.env.FORGE_DATABASE_URL = previousUrl;
});

describe("withDatabase statement order", () => {
  it("runs parallel reads one after another, in call order", async () => {
    const results = await withDatabase((db) => Promise.all([db.rows("a"), db.one("b"), db.rows("c")]));
    expect(results).toEqual([[{ sql: "a" }], { sql: "b" }, [{ sql: "c" }]]);
    expect(client.overlaps).toBe(0);
    expect(log).toEqual(["start a", "end a", "start b", "end b", "start c", "end c"]);
  });

  it("serializes parallel reads inside a transaction without blocking it", async () => {
    await withDatabase((db) => db.transaction(() => Promise.all([db.rows("x"), db.rows("y")])));
    expect(client.overlaps).toBe(0);
    expect(client.query.mock.calls.map(([sql]) => sql)).toEqual([
      "BEGIN",
      "SET LOCAL statement_timeout = 30000",
      "SET LOCAL lock_timeout = 5000",
      "x",
      "y",
      "COMMIT",
    ]);
  });

  it("keeps going after a failed statement", async () => {
    const outcome = await withDatabase((db) =>
      Promise.allSettled([db.rows("fail"), db.rows("after")]).then((all) => all.map((r) => r.status)),
    );
    expect(outcome).toEqual(["rejected", "fulfilled"]);
    expect(client.overlaps).toBe(0);
  });
});
