import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { handler, state } = vi.hoisted(() => ({
  handler: vi.fn(async (): Promise<unknown> => ({ ok: true })),
  state: { working: new Set<string>(), databaseCalls: 0, databaseDown: false },
}));

vi.mock("@/server/api/registry", () => ({
  routes: [
    { method: "GET", path: "/members/{id}", access: "session", handler },
    { method: "POST", path: "/expenses", access: "session", handler },
  ],
}));

vi.mock("@/server/features/identity/session", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/server/features/identity/session")>();
  return {
    ...original,
    authenticate: vi.fn(async (context: { session: unknown; request: NextRequest }) => {
      const raw = context.request.cookies.get("forge_session")?.value ?? "";
      context.session = state.working.has(raw)
        ? { id: "s1", userId: "usr_1", role: "owner", branchId: "br_a", mustChangePassword: false }
        : null;
    }),
  };
});

vi.mock("@/server/platform/capacity", () => ({
  capacityHeader: "X-Forge-Capacity",
  currentCapacity: async () => ({ level: "normal", reason: null }),
  capacityHeaderValue: () => null,
  writePaused: () => false,
  pausedDetail: () => "",
}));

vi.mock("@/server/platform/postgres", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/platform/postgres")>()),
  withDatabase: async (fn: (db: unknown) => unknown) => {
    state.databaseCalls += 1;
    if (state.databaseDown)
      throw Object.assign(new Error("connect ECONNREFUSED 10.0.0.5:5432"), { code: "ECONNREFUSED" });
    return fn({});
  },
}));

import { makeContext } from "@/server/api/context";
import { dispatch } from "@/server/api/dispatch";
import { json, jsonOrEmpty } from "@/server/api/input";
import { clearBurstThrottle } from "@/server/features/identity/credentials";
import { ApiProblemError } from "@/shared/api/client";

/** Session cookies are 43 base64url characters. */
const cookie = (seed: number) => `s${String(seed).padStart(42, "0")}`;
const guesser = "203.0.113.7";

function read(session: string | null, address = guesser, path = "/members/mem_secret") {
  return new NextRequest(`http://localhost:3000/api/v1${path}?q=asha@example.com`, {
    headers: { ...(session ? { cookie: `forge_session=${session}` } : {}), "x-forwarded-for": address },
  });
}

let errors: string[];
let warnings: string[];

beforeEach(() => {
  vi.stubEnv("FORGE_APP_SECRET", "q5h2k9cX1wQe7m0Yb3Zt8LrNfVu4jSaPdGo6iHlKyEw");
  vi.stubEnv("FORGE_TRUST_PROXY", "true");
  clearBurstThrottle();
  handler.mockReset().mockResolvedValue({ ok: true });
  state.working = new Set([cookie(1)]);
  state.databaseCalls = 0;
  state.databaseDown = false;
  errors = [];
  warnings = [];
  vi.spyOn(console, "error").mockImplementation((...args) => void errors.push(args.map(String).join(" ")));
  vi.spyOn(console, "warn").mockImplementation((...args) => void warnings.push(args.map(String).join(" ")));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("made-up session cookies (S-02)", () => {
  it("are refused before the database once an address has failed too often, sparing its working session", async () => {
    expect((await dispatch(read(cookie(1)))).status).toBe(200);
    for (let i = 0; i < 120; i++) expect((await dispatch(read(cookie(1000 + i)))).status).toBe(401);
    const before = state.databaseCalls;
    const refused = await dispatch(read(cookie(5000)));
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect(state.databaseCalls).toBe(before);
    expect((await dispatch(read(cookie(1)))).status).toBe(200);
    expect((await dispatch(read(cookie(5001), "203.0.113.8"))).status).toBe(401);
  });

  it("never block anyone when the client address is unknown", async () => {
    vi.stubEnv("FORGE_TRUST_PROXY", "false");
    for (let i = 0; i < 130; i++) expect((await dispatch(read(cookie(1000 + i)))).status).toBe(401);
  });

  it("share the address limit when they are malformed", async () => {
    let limited = false;
    for (let i = 0; i < 200 && !limited; i++) limited = (await dispatch(read(`junk-${i}`))).status === 429;
    expect(limited).toBe(true);
    expect(state.databaseCalls).toBe(0);
  });
});

describe("failure log and request id (S-11)", () => {
  const line = (text: string | undefined) => JSON.parse(text ?? "null") as Record<string, unknown>;

  it("writes one JSON line with code, route template and request id, and nothing personal", async () => {
    handler.mockRejectedValue(
      Object.assign(new Error("column b.upi_vpa does not exist"), { code: "42703", detail: "asha@example.com" }),
    );
    const response = await dispatch(read(cookie(1)));
    expect(response.status).toBeGreaterThanOrEqual(500);
    const body = (await response.json()) as { traceId: string; detail: string };
    expect(errors).toHaveLength(1);
    expect(line(errors[0])).toEqual({
      event: "Forge API request failed",
      traceId: body.traceId,
      method: "GET",
      route: "/members/{id}",
      code: expect.any(String),
      status: response.status,
      error: "Error",
      sqlState: "42703",
      missing: "b.upi_vpa",
    });
    expect(response.headers.get("X-Correlation-ID")).toBe(body.traceId);
    expect(errors.join()).not.toMatch(/asha|mem_secret|203\.0\.113/);
    expect(JSON.stringify(body)).not.toContain("upi_vpa");
  });

  it("does not copy an unexpected error's message into the log", async () => {
    handler.mockRejectedValue(new TypeError("Cannot read Asha Rao +919800000001"));
    await dispatch(read(cookie(1)));
    expect(line(errors[0])).toMatchObject({ error: "TypeError", status: 500 });
    expect(errors.join()).not.toMatch(/Asha|9198/);
  });

  it("logs a database outage by its error code only", async () => {
    state.databaseDown = true;
    const response = await dispatch(read(cookie(1)));
    expect(response.status).toBe(503);
    expect(response.headers.get("Retry-After")).toBe("5");
    const body = (await response.json()) as { traceId: string };
    expect(line(errors[0])).toMatchObject({
      event: "Forge database connection failed",
      traceId: body.traceId,
      errorCode: "ECONNREFUSED",
      status: 503,
    });
    expect(errors.join()).not.toContain("10.0.0.5");
  });

  it("logs refusals made before the session is read, with the id the client got", async () => {
    const response = await dispatch(read(null));
    expect(response.status).toBe(401);
    const body = (await response.json()) as { traceId: string };
    expect(line(warnings[0])).toEqual({
      event: "Forge security event",
      traceId: body.traceId,
      method: "GET",
      route: "/members/{id}",
      code: "unauthenticated",
      status: 401,
    });
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(response.headers.get("X-Correlation-ID")).toBe(body.traceId);
  });

  it.each([
    ["55P03", "5"],
    ["25006", "60"],
  ])("says when to come back after SQLSTATE %s", async (code, seconds) => {
    handler.mockRejectedValue(Object.assign(new Error("x"), { code }));
    const response = await dispatch(read(cookie(1)));
    expect([response.status, response.headers.get("Retry-After")]).toEqual([503, seconds]);
  });

  it("shows people the start of the request id on server errors only", () => {
    const traceId = "0f8fad5b-d9cb-469f-a165-70867728950e";
    expect(new ApiProblemError(500, { detail: "Something went wrong.", traceId }).message).toBe(
      "Something went wrong. (reference 0f8fad5b)",
    );
    expect(new ApiProblemError(422, { detail: "Invalid name.", traceId }).message).toBe("Invalid name.");
    expect(new ApiProblemError(503, { detail: "Forge is temporarily unavailable." }).message).toBe(
      "Forge is temporarily unavailable.",
    );
  });
});

describe("body media type (S-09)", () => {
  const context = (body: string | undefined, type: string | null) => {
    const request = new NextRequest("http://localhost/api/v1/expenses", {
      method: "POST",
      ...(body === undefined ? {} : { body: new TextEncoder().encode(body) }),
      headers: type === null ? {} : { "content-type": type },
    });
    return makeContext(request, {} as never, {});
  };

  it("accepts application/json with parameters", async () => {
    await expect(json(context('{"a":1}', "application/json; charset=utf-8"))).resolves.toEqual({ a: 1 });
    await expect(json(context('{"a":1}', "Application/JSON"))).resolves.toEqual({ a: 1 });
  });

  it.each([["text/plain; charset=application/json"], ["text/plain"], [null]])("refuses %s", async (type) => {
    await expect(json(context('{"a":1}', type))).rejects.toMatchObject({
      status: 415,
      message: "Request Content-Type must be application/json.",
    });
  });

  it("keeps the message for a missing body, which an optional body may omit", async () => {
    await expect(json(context(undefined, null))).rejects.toMatchObject({ message: "A JSON body is required." });
    await expect(jsonOrEmpty(context(undefined, null))).resolves.toEqual({});
    await expect(jsonOrEmpty(context("{not json", "application/json"))).rejects.toMatchObject({ status: 400 });
  });
});
