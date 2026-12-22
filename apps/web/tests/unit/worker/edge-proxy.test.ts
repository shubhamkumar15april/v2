import { describe, expect, it, vi } from "vitest";
import { createEdgeWorker, EDGE_HEADER, type EdgeEnv } from "../../../worker/edge-proxy";

const secret = "s".repeat(40);
const token = "t".repeat(43);
const signedIn = { Cookie: `forge_session=${"a".repeat(43)}` };
const env: EdgeEnv = { FORGE_API_ORIGIN: "https://api.forge.example", FORGE_EDGE_SECRET: secret };

function setup(response: Response | Error = new Response("{}", { status: 200 })) {
  const next = { fetch: vi.fn(async (request: Request) => new Response(request.method === "HEAD" ? null : "next")) };
  const upstream = vi.fn(async (input: RequestInfo | URL) => {
    void input;
    if (response instanceof Error) throw response;
    return response;
  });
  const worker = createEdgeWorker(next, upstream as unknown as typeof fetch);
  const sent = () => upstream.mock.calls[0]?.[0] as Request;
  return { next, upstream, worker, sent };
}

const browserPost = () =>
  new Request("https://forge.example/api/v1/leads?x=1", {
    method: "POST",
    body: JSON.stringify({ firstName: "Riya" }),
    headers: {
      "Content-Type": "application/json",
      Cookie: `forge_session=${"a".repeat(43)}; forge_csrf=${token}`,
      Origin: "https://forge.example",
      "X-CSRF-TOKEN": token,
      "If-Match": '"3"',
      "Idempotency-Key": "key-1",
      "CF-Connecting-IP": "203.0.113.7",
      "X-Forwarded-For": "6.6.6.6",
      "X-Forwarded-Host": "evil.example",
      [EDGE_HEADER]: "guess",
    },
  });

describe("edge proxy", () => {
  it("serves everything locally while FORGE_API_ORIGIN is unset (today's production)", async () => {
    const { next, upstream, worker } = setup();
    const response = await worker.fetch(new Request("https://forge.example/api/v1/members"), {}, {});
    expect(await response.text()).toBe("next");
    expect(next.fetch).toHaveBeenCalledOnce();
    expect(upstream).not.toHaveBeenCalled();
  });

  it("keeps pages and assets on the Next.js handler", async () => {
    const { next, upstream, worker } = setup();
    await worker.fetch(new Request("https://forge.example/members"), env, {});
    await worker.fetch(new Request("https://forge.example/apix"), env, {});
    expect(next.fetch).toHaveBeenCalledTimes(2);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("forwards /api/* with method, body and security headers, and sets forwarding headers itself", async () => {
    const { worker, sent } = setup();
    await worker.fetch(
      browserPost(),
      { ...env, FORGE_API_ACCESS_CLIENT_ID: "id", FORGE_API_ACCESS_CLIENT_SECRET: "sec" },
      {},
    );
    const request = sent();
    expect(request.url).toBe("https://api.forge.example/api/v1/leads?x=1");
    expect(request.method).toBe("POST");
    expect(await request.text()).toBe('{"firstName":"Riya"}');
    const h = request.headers;
    expect(h.get("cookie")).toBe(`forge_session=${"a".repeat(43)}; forge_csrf=${token}`);
    expect(h.get("origin")).toBe("https://forge.example");
    expect(h.get("x-csrf-token")).toBe(token);
    expect(h.get("if-match")).toBe('"3"');
    expect(h.get("idempotency-key")).toBe("key-1");
    expect(h.get("x-forwarded-for")).toBe("203.0.113.7");
    expect(h.get("x-forwarded-host")).toBe("forge.example");
    expect(h.get("x-forwarded-proto")).toBe("https");
    expect(h.get(EDGE_HEADER)).toBe(secret);
    expect(h.get("cf-connecting-ip")).toBeNull();
    expect(h.get("cf-access-client-id")).toBe("id");
    expect(h.get("cf-access-client-secret")).toBe("sec");
    expect(request.redirect).toBe("manual");
  });

  it("returns the API response untouched, every Set-Cookie included", async () => {
    const headers = new Headers({ "Content-Type": "application/json", ETag: '"1"' });
    headers.append("Set-Cookie", "forge_session=new; Path=/; HttpOnly");
    headers.append("Set-Cookie", "forge_csrf=new; Path=/; HttpOnly");
    const { worker } = setup(new Response('{"id":"ld_1"}', { status: 201, headers }));
    const response = await worker.fetch(browserPost(), env, {});
    expect(response.status).toBe(201);
    expect(response.headers.get("etag")).toBe('"1"');
    expect(response.headers.getSetCookie()).toHaveLength(2);
    expect(await response.text()).toBe('{"id":"ld_1"}');
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("serves a request the API sent back to its legacy BFF locally, without the marker", async () => {
    const { next, upstream, worker } = setup();
    const returning = new Request("https://forge.example/api/v1/members", { headers: { [EDGE_HEADER]: secret } });
    await worker.fetch(returning, env, {});
    expect(upstream).not.toHaveBeenCalled();
    expect(next.fetch).toHaveBeenCalledOnce();
    expect(next.fetch.mock.calls[0]?.[0].headers.has(EDGE_HEADER)).toBe(false);
  });

  it("does not treat a wrong or partial marker as a return trip", async () => {
    for (const marker of ["guess", secret.slice(0, 39), `${secret}x`]) {
      const { upstream, worker } = setup();
      await worker.fetch(
        new Request("https://forge.example/api/v1/members", { headers: { ...signedIn, [EDGE_HEADER]: marker } }),
        env,
        {},
      );
      expect(upstream).toHaveBeenCalledOnce();
    }
  });

  it("fails closed when the edge secret is missing", async () => {
    const { upstream, worker } = setup();
    const response = await worker.fetch(
      new Request("https://forge.example/api/v1/members"),
      { FORGE_API_ORIGIN: env.FORGE_API_ORIGIN },
      {},
    );
    expect(response.status).toBe(500);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("answers bad, anonymous and cross-site calls at the edge, without an API round trip", async () => {
    const { upstream, worker } = setup();
    const anonymous = await worker.fetch(new Request("https://forge.example/api/v1/members"), env, {});
    const unknown = await worker.fetch(
      new Request("https://forge.example/api/v1/wp-admin", { headers: signedIn }),
      env,
      {},
    );
    const crossSite = await worker.fetch(
      new Request("https://forge.example/api/v1/leads", {
        method: "POST",
        body: "{}",
        headers: { ...signedIn, Origin: "https://evil.example" },
      }),
      env,
      {},
    );
    expect([anonymous.status, unknown.status, crossSite.status]).toEqual([401, 404, 403]);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("answers 503 problem+json when the API host is unreachable", async () => {
    const { worker } = setup(new Error("connect ECONNREFUSED"));
    const response = await worker.fetch(new Request("https://forge.example/api/v1/session"), env, {});
    expect(response.status).toBe(503);
    expect(response.headers.get("content-type")).toContain("application/problem+json");
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.get("retry-after")).toBe("5");
    const body = (await response.json()) as Record<string, unknown>;
    expect(body.type).toBe("https://forge.invalid/problems/service-unavailable");
    expect(body.traceId).toBe(response.headers.get("x-correlation-id"));
  });

  it("passes API redirects through instead of following them", async () => {
    const { worker } = setup(new Response(null, { status: 302, headers: { Location: "/login" } }));
    const response = await worker.fetch(new Request("https://forge.example/api/v1/session"), env, {});
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/login");
  });
});
