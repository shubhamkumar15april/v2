// CSV exports must work through a transaction pooler: one transaction, SET LOCAL, and the connection given back however
// the download ends.
import { PassThrough } from "node:stream";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { state } = vi.hoisted(() => ({
  state: { log: [] as string[], rows: null as PassThrough | null, connect: async () => undefined as void },
}));

vi.mock("server-only", () => ({}));
vi.mock("pg-copy-streams", () => ({ to: (sql: string) => ({ copy: sql }) }));
vi.mock("pg", () => ({
  Client: vi.fn(function Client(this: Record<string, unknown>, options: Record<string, unknown>) {
    state.log.push(`query_timeout ${options.query_timeout ?? "none"}`);
    this.on = vi.fn();
    this.connect = () => state.connect();
    this.end = async () => void state.log.push("end");
    this.query = (sql: string | { copy: string }) => {
      if (typeof sql !== "string") {
        state.log.push(sql.copy);
        return state.rows;
      }
      state.log.push(sql);
      return Promise.resolve();
    };
  }),
}));

import { copyStream } from "@/server/platform/copy-stream";

const opened = ["query_timeout none", "BEGIN", "SET LOCAL statement_timeout = 60000", "COPY x"];

beforeEach(() => {
  state.log = [];
  state.rows = new PassThrough();
  state.connect = async () => undefined;
});

describe("copyStream", () => {
  it("runs the COPY in one transaction with a transaction-scoped timeout, and commits before the download ends", async () => {
    const closed = vi.fn();
    const text = new Response(copyStream("postgres://x", "COPY x", closed)).text();
    state.rows!.write("a,b\n");
    state.rows!.end("1,2\n");
    expect(await text).toBe("a,b\n1,2\n");
    expect(state.log).toEqual([...opened, "COMMIT", "end"]);
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it("rolls back and fails the download when the COPY fails", async () => {
    const closed = vi.fn();
    const text = new Response(copyStream("postgres://x", "COPY x", closed)).text();
    text.catch(() => undefined);
    await vi.waitFor(() => expect(state.log).toContain("COPY x"));
    state.rows!.destroy(new Error("canceling statement due to statement timeout"));
    await expect(text).rejects.toThrow("statement timeout");
    expect(state.log).toEqual([...opened, "ROLLBACK", "end"]);
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it("drops the connection when the browser stops the download", async () => {
    const closed = vi.fn();
    const reader = copyStream("postgres://x", "COPY x", closed).getReader();
    await vi.waitFor(() => expect(state.log).toContain("COPY x"));
    await reader.cancel();
    expect(state.log).toEqual([...opened, "end"]);
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it("reports a database it cannot reach", async () => {
    const closed = vi.fn();
    state.connect = async () => {
      throw new Error("no route");
    };
    await expect(new Response(copyStream("postgres://x", "COPY x", closed)).text()).rejects.toThrow("no route");
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it("stops reading while the download is slower than the database", async () => {
    const reader = copyStream("postgres://x", "COPY x").getReader();
    await vi.waitFor(() => expect(state.log).toContain("COPY x"));
    state.rows!.write(Buffer.alloc(8 * 1024 * 1024));
    await vi.waitFor(() => expect(state.rows!.isPaused()).toBe(true));
    await reader.read();
    await vi.waitFor(() => expect(state.rows!.isPaused()).toBe(false));
    await reader.cancel();
  });
});
