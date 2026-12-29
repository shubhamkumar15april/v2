// Work after the answer: the desk never waits for it, it has its own connection, and jobs do it on the spot.
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { after, withDatabase } = vi.hoisted(() => ({
  after: vi.fn<(work: () => Promise<void>) => void>(),
  withDatabase: vi.fn(async (run: (db: unknown) => unknown) => run("later-db")),
}));
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after,
}));
vi.mock("@/server/platform/postgres", () => ({ withDatabase, insert: vi.fn() }));

import { makeContext, type Context } from "@/server/api/context";
import { afterResponse } from "@/server/services/after-response";

const request = (userId: string): Context => ({
  ...makeContext(new NextRequest("http://localhost/api/v1/members"), "request-db" as never, {}),
  session: { userId, branchId: "br_1" } as Context["session"],
});

describe("afterResponse", () => {
  beforeEach(() => vi.resetAllMocks());
  afterEach(() => vi.unstubAllEnvs());

  it("does one request's work after the answer, in order, on one connection of its own", async () => {
    withDatabase.mockImplementation(async (run) => run("later-db"));
    const context = request("usr_1");
    const done: unknown[] = [];
    await afterResponse(context, async (later) => void done.push(["first", later.db, later.session?.branchId]));
    await afterResponse(context, async (later) => void done.push(["second", later.db]));
    expect(done).toEqual([]);
    expect(after).toHaveBeenCalledTimes(1);
    await after.mock.calls[0]![0]();
    expect(done).toEqual([
      ["first", "later-db", "br_1"],
      ["second", "later-db"],
    ]);
    expect(withDatabase).toHaveBeenCalledTimes(1);
  });

  it("names whose rows the later work may see, also when nobody is signed in", async () => {
    vi.stubEnv("FORGE_ROW_SECURITY", "on");
    const limitTo = vi.fn(async () => undefined);
    withDatabase.mockImplementation(async (run) => run({ limitTo }));
    await afterResponse(request("usr_1"), async () => undefined);
    await afterResponse({ ...request("usr_1"), session: null }, async () => undefined);
    for (const [work] of after.mock.calls) await work();
    expect(limitTo.mock.calls).toEqual([
      [{ purpose: "session", organizationId: null, branchIds: ["br_1"] }],
      [{ purpose: "sign-in" }],
    ]);
  });

  it("never fails after the answer when the database is gone", async () => {
    withDatabase.mockRejectedValue(new Error("no database"));
    await afterResponse(request("usr_1"), async () => undefined);
    await expect(after.mock.calls[0]![0]()).resolves.toBeUndefined();
  });

  it("does it at once for a scheduled job, and where nothing can follow the answer", async () => {
    const seen: unknown[] = [];
    await afterResponse(request("system:auto-renew"), async (context) => void seen.push(context.db));
    expect(after).not.toHaveBeenCalled();
    after.mockImplementation(() => {
      throw new Error("outside a request scope");
    });
    await afterResponse(request("usr_1"), async (context) => void seen.push(context.db));
    expect(seen).toEqual(["request-db", "request-db"]);
  });
});
