import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { auditMock, stepUpMock } = vi.hoisted(() => ({
  auditMock: vi.fn<(...args: unknown[]) => Promise<void>>(async () => undefined),
  stepUpMock: vi.fn<(context: unknown, input: unknown, scope: string) => Promise<void>>(async () => undefined),
}));
vi.mock("@/server/services/audit", () => ({ audit: auditMock }));
vi.mock("@/server/features/identity/mfa", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/features/identity/mfa")>()),
  verifyOwnerStepUp: stepUpMock,
}));

import { closedBranchProblem, refusedWhenClosed } from "@/server/api/closed-branch";
import { makeContext } from "@/server/api/context";
import { Problem } from "@/server/domain/problem";
import { routes } from "@/server/api/registry";

/** Branch `br_b`, managed by an Owner whose session is in `br_a`. */
function branchDb({ closed = false, anotherOpen = true } = {}) {
  const branch = {
    id: "br_b",
    name: "Forge South",
    timeZone: "Asia/Kolkata",
    currency: "INR",
    defaultCountryCode: "+91",
    financialYearStartMonth: 4,
    isDefault: false,
    version: 3,
  };
  const calls: { sql: string; values: unknown[] }[] = [];
  const answer = (sql: string, values: unknown[]): Record<string, unknown> | null => {
    calls.push({ sql, values });
    if (sql.includes('AS "isCurrent"')) return { ...branch, version: 4, isCurrent: false };
    if (sql.includes("b.id<>$1 AND NOT EXISTS")) return anotherOpen ? { ok: 1 } : null;
    if (sql.includes("lower(name)=lower($1)")) return null;
    if (sql.includes("b.time_zone")) return values[0] === "br_b" ? { ...branch } : null;
    if (sql.includes("? 'upi_vpa'")) return { ready: true };
    if (sql.includes("'upi_vpa'")) return { address: null, upiVpa: null, upiPayeeName: null };
    if (sql.includes("'closure'") && sql.trimStart().startsWith("SELECT"))
      return closed ? { closedAt: "2026-12-01T00:00:00.000Z" } : null;
    return null;
  };
  const db = {
    one: vi.fn(async (sql: string, values: unknown[] = []) => answer(sql, values)),
    rows: vi.fn(async (sql: string, values: unknown[] = []) => {
      const row = answer(sql, values);
      return row ? [row] : [];
    }),
    transaction: async <T>(fn: () => Promise<T>) => fn(),
  };
  return { db, calls };
}

function call(db: unknown, method: string, path: string, body?: unknown, ifMatch = '"3"', id = "br_b", query = "") {
  const request = new NextRequest(`http://localhost/api/v1${path}${query}`, {
    method,
    headers: { "content-type": "application/json", "if-match": ifMatch },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const context = makeContext(request, db as never, { id });
  context.session = { id: "s", userId: "usr_owner", role: "owner", branchId: "br_a", branchClosed: false } as never;
  const route = routes.find((r) => r.method === method && r.path === path)!;
  return Promise.resolve(route.handler(context));
}
const patch = (db: unknown, body: unknown, ifMatch?: string, id?: string) =>
  call(db, "PATCH", "/branches/{id}", body, ifMatch, id);
const actions = () => auditMock.mock.calls.map((args) => args[1]);

beforeEach(() => {
  auditMock.mockClear();
  stepUpMock.mockReset();
  stepUpMock.mockResolvedValue(undefined);
});

describe("closed branches", () => {
  it("refuses exactly the operations the contract marks, all of which exist", () => {
    const contract = JSON.parse(
      readFileSync(join(process.cwd(), "../../packages/api-contract/openapi.json"), "utf8"),
    ) as { paths: Record<string, Record<string, Record<string, unknown>>> };
    const marked = Object.entries(contract.paths).flatMap(([path, methods]) =>
      Object.entries(methods)
        .filter(([, operation]) => operation["x-forge-closed-branch"] === "refused")
        .map(([method]) => `${method.toUpperCase()} ${path.replace("/api/v1", "")}`),
    );
    expect([...refusedWhenClosed].sort()).toEqual(marked.sort());
    const known = new Set(routes.map((r) => `${r.method} ${r.path}`));
    expect([...refusedWhenClosed].filter((operation) => !known.has(operation))).toEqual([]);
  });

  it("refuses new business only while the branch is closed, and never reads or wind-down work", () => {
    const sale = { method: "POST", path: "/sales" } as const;
    expect(closedBranchProblem(sale, { branchClosed: true })).toMatchObject({ status: 409, code: "branch-closed" });
    expect(closedBranchProblem(sale, { branchClosed: false })).toBeNull();
    expect(closedBranchProblem(sale, null)).toBeNull();
    for (const [method, path] of [
      ["GET", "/members"],
      ["POST", "/payments"],
      ["POST", "/payments/{id}/refunds"],
      ["POST", "/memberships/{id}/cancel"],
      ["PATCH", "/branches/{id}"],
    ] as const) {
      expect(closedBranchProblem({ method, path }, { branchClosed: true }), `${method} ${path}`).toBeNull();
    }
  });
});

describe("PATCH /branches/{id}", () => {
  it("closes another branch with a reason and the Owner's password, recorded against that branch", async () => {
    const { db, calls } = branchDb();
    await patch(db, { closed: true, closeReason: "Lease ended", currentPassword: "x" });
    expect(stepUpMock).toHaveBeenCalledWith(expect.anything(), expect.anything(), "branch.close");
    const written = calls.find((c) => c.sql.includes("INSERT INTO forge.settings"))!;
    expect(written.values.slice(0, 2)).toEqual(["br_b", "closure"]);
    expect(JSON.parse(written.values[2] as string)).toMatchObject({ reason: "Lease ended" });
    expect(actions()).toEqual(["branch.closed"]);
    expect(auditMock.mock.calls[0]![5]).toMatchObject({ branchId: "br_b", userId: "usr_owner" });
  });

  it("writes nothing when the password is refused, the reason is missing or the version is old", async () => {
    const { db, calls } = branchDb();
    await expect(patch(db, { closed: true })).rejects.toMatchObject({ status: 422 });
    await expect(patch(db, { closed: "yes" })).rejects.toThrow("closed must be true or false.");
    await expect(patch(db, { closed: true, closeReason: "x" }, '"2"')).rejects.toMatchObject({ status: 412 });
    await expect(patch(db, {}, '"3"', "br_missing")).rejects.toMatchObject({ status: 404 });
    stepUpMock.mockRejectedValue(new Problem(403, "step-up-required", "no"));
    await expect(patch(db, { closed: true, closeReason: "x" })).rejects.toMatchObject({ code: "step-up-required" });
    expect(calls.filter((c) => /INSERT|UPDATE|DELETE/.test(c.sql))).toEqual([]);
    expect(auditMock).not.toHaveBeenCalled();
  });

  it("keeps the last open branch open", async () => {
    const { db, calls } = branchDb({ anotherOpen: false });
    await expect(patch(db, { closed: true, closeReason: "x" })).rejects.toMatchObject({
      status: 409,
      code: "last-open-branch",
    });
    expect(calls.some((c) => c.sql.includes("INSERT INTO forge.settings"))).toBe(false);
  });

  it("reopens with the password, and asks for none when nothing about the closure changes", async () => {
    const { db, calls } = branchDb({ closed: true });
    await patch(db, { closed: true });
    expect(stepUpMock).not.toHaveBeenCalled();
    expect(auditMock).not.toHaveBeenCalled();
    await patch(db, { closed: false, currentPassword: "x" });
    expect(stepUpMock.mock.calls[0]![2]).toBe("branch.reopen");
    expect(calls.some((c) => c.sql.startsWith("DELETE FROM forge.settings") && c.values[0] === "br_b")).toBe(true);
    expect(actions()).toEqual(["branch.reopened"]);
  });

  it("asks for the password when who receives UPI payments changes, not for a new name", async () => {
    const { db } = branchDb();
    await patch(db, { name: "Forge Uptown" });
    expect(stepUpMock).not.toHaveBeenCalled();
    await patch(db, { upiVpa: "forge@okaxis", currentPassword: "x" });
    expect(stepUpMock.mock.calls[0]![2]).toBe("branch.payment_payee");
    expect(auditMock.mock.calls.map((args) => args[4])).toEqual([
      { changedFields: ["name"] },
      { changedFields: ["upiVpa"] },
    ]);
  });
});

describe("the reads behind the Branches page", () => {
  it("are for Owners only", () => {
    for (const path of ["/branches/overview", "/branches/{id}/history"])
      expect(routes.find((r) => r.method === "GET" && r.path === path)?.access, path).toEqual(["owner"]);
  });

  it("take the branches from the database, never from the request", async () => {
    const { db, calls } = branchDb();
    const read = (query: string) => call(db, "GET", "/branches/overview", undefined, undefined, "", query);
    await expect(read("?branchId=br_b")).rejects.toMatchObject({ status: 400 });
    await expect(read("?period=decade")).rejects.toThrow("Invalid period.");
    await expect(read("")).resolves.toMatchObject({ period: "this-month" });
    const figures = calls.filter(({ sql }) => sql.includes("window_days"));
    expect(figures).toHaveLength(1);
    // The last value limits the branches once assignments decide; until then an Owner compares them all.
    expect(figures[0]!.values.slice(1)).toEqual(["this-month", "br_a", null]);
  });

  it("answers 404 for the history of a branch that does not exist", async () => {
    const { db } = branchDb();
    const read = call(db, "GET", "/branches/{id}/history", undefined, undefined, "br_missing");
    await expect(read).rejects.toMatchObject({ status: 404 });
  });
});
