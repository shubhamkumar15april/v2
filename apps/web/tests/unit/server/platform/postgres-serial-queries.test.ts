// One pooled connection runs one statement at a time: pg deprecates calling client.query() while a query is still
// running ("Calling client.query() when the client is already executing a query"), so withDatabase chains them.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { client, connect, log } = vi.hoisted(() => {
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
      if (sql === "locked") throw Object.assign(new Error("canceling statement"), { code: "55P03" });
      if (sql === "slow") throw new Error("Query read timeout");
      return { rows: [{ sql }] };
    }),
    release: vi.fn(),
  };
  return { client, connect: vi.fn(async () => client), log };
});

vi.mock("server-only", () => ({}));
vi.mock("@opennextjs/cloudflare", () => ({ getCloudflareContext: () => ({ env: {} }) }));
vi.mock("pg-copy-streams", () => ({ to: vi.fn() }));
vi.mock("pg", () => ({
  Client: vi.fn(),
  Pool: vi.fn(function Pool() {
    return { connect, on: vi.fn(), end: async () => undefined };
  }),
  types: { getTypeParser: () => String },
}));

import { DatabaseUnavailable, withDatabase } from "@/server/platform/postgres";

const previousUrl = process.env.FORGE_DATABASE_URL;

beforeEach(() => {
  process.env.FORGE_DATABASE_URL = "postgres://test@localhost:6543/forge_test";
  delete (globalThis as Record<symbol, unknown>)[Symbol.for("forge.pg.pool")];
  client.overlaps = 0;
  client.query.mockClear();
  client.release.mockClear();
  connect.mockClear();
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
      "BEGIN; SET LOCAL statement_timeout = 14500; SET LOCAL lock_timeout = 5000",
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

describe("withDatabase and the pool", () => {
  const held = () => connect.mock.calls.length - client.release.mock.calls.length;

  it("holds no connection between statements, such as while a door device answers", async () => {
    await withDatabase(async (db) => {
      await db.rows("a");
      expect(held()).toBe(0);
      await db.rows("b");
      expect(held()).toBe(0);
    });
    expect(connect).toHaveBeenCalledTimes(2);
  });

  it("keeps one connection for a whole transaction, nested ones included, then gives it back", async () => {
    await withDatabase(async (db) => {
      await db.transaction(async () => {
        await db.rows("x");
        await db.transaction(() => db.rows("y"));
        expect(held()).toBe(1);
      });
      expect(held()).toBe(0);
    });
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it("says so when the database is gone in the middle of a request", async () => {
    connect.mockResolvedValueOnce(client).mockRejectedValueOnce(new Error("timeout exceeded when trying to connect"));
    const run = withDatabase(async (db) => {
      await db.rows("a");
      await db.rows("b");
    });
    await expect(run).rejects.toBeInstanceOf(DatabaseUnavailable);
    expect(held()).toBe(1); // the failed attempt never got one
  });
});

describe("withDatabase under load", () => {
  const statements = () => client.query.mock.calls.map(([sql]) => sql);

  it("keeps the connection after a lock timeout, and rolls back", async () => {
    await expect(withDatabase((db) => db.transaction(() => db.rows("locked")))).rejects.toThrow("canceling statement");
    expect(statements().at(-1)).toBe("ROLLBACK");
    expect(client.release).toHaveBeenCalledWith(false);
  });

  it("closes a connection whose statement never came back, without waiting for a rollback behind it", async () => {
    await expect(withDatabase((db) => db.transaction(() => db.rows("slow")))).rejects.toThrow("Query read timeout");
    expect(statements()).not.toContain("ROLLBACK");
    expect(client.release).toHaveBeenCalledWith(true);
  });

  it("does not queue a second time when every connection stayed busy", async () => {
    connect.mockRejectedValueOnce(new Error("timeout exceeded when trying to connect"));
    await expect(withDatabase((db) => db.rows("a"))).rejects.toThrow("timeout exceeded");
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it("tries once more when the connection itself broke", async () => {
    connect.mockRejectedValueOnce(Object.assign(new Error("reset"), { code: "ECONNRESET" }));
    await expect(withDatabase((db) => db.rows("a"))).resolves.toEqual([{ sql: "a" }]);
    expect(connect).toHaveBeenCalledTimes(2);
  });
});
