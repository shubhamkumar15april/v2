// Calls the BFF the way a browser does: through dispatch(), with cookies, the CSRF token and an Idempotency-Key.
// Every answer is compared with packages/api-contract/openapi.json, so any test that uses this client checks it.
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { dispatch } from "@/server/api/dispatch";
import { apiPrefix } from "@/server/api/paths";
import { routes } from "@/server/api/registry";
import { createRouteMatcher } from "@/server/api/router";
import { clearBurstThrottle } from "@/server/features/identity/credentials";
import { responseFaults } from "../../support/response-contract";
import type { TestDatabase } from "./test-database";

const origin = "http://localhost:3000";
const matchRoute = createRouteMatcher(routes);

/* eslint-disable-next-line @typescript-eslint/no-explicit-any -- responses are read loosely; send() checks them against the contract. */
export type Body = any;

export interface Answer {
  status: number;
  body: Body;
  text: string;
  headers: Headers;
}

/** Operations that answered 2xx at least once, as "METHOD /path/{id}". */
export const answered = new Set<string>();

export class Client {
  private readonly cookies = new Map<string, string>();
  private csrf = "";
  /** On for a test about the request limits; otherwise they start again with every request. */
  limits = false;

  constructor(private readonly database: TestDatabase) {}

  async send(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Answer> {
    // These tests are about SQL. The request limits have their own tests and would stop a long journey.
    clearBurstThrottle();
    if (!this.limits) await this.database.admin("DELETE FROM forge.auth_throttles");
    const request = new NextRequest(`${origin}/api/v1${path}`, {
      method,
      headers: {
        host: "localhost:3000",
        "content-type": "application/json",
        cookie: [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; "),
        ...(method === "GET" ? {} : { "x-csrf-token": this.csrf, "idempotency-key": randomUUID() }),
        ...headers,
      },
      ...(method === "GET" ? {} : { body: typeof body === "string" ? body : JSON.stringify(body ?? {}) }),
    });
    const response = await dispatch(request);
    for (const line of response.headers.getSetCookie()) {
      const [name, value] = (line.split(";")[0] ?? "").split(/=(.*)/s);
      if (!name) continue;
      if (value) this.cookies.set(name, value);
      else this.cookies.delete(name);
    }
    const text = await response.text();
    const isJson = response.headers.get("content-type")?.includes("json");
    const parsed: Body = isJson && text ? JSON.parse(text) : null;
    if (typeof parsed?.csrfToken === "string" && parsed.csrfToken) this.csrf = parsed.csrfToken;
    if (response.ok) answered.add(operationOf(method, path));
    const [, template = ""] = operationOf(method, path).split(" ");
    const contentType = response.headers.get("content-type");
    const wrong = responseFaults(method, `${apiPrefix}${template}`, response.status, contentType, parsed);
    if (wrong.length) {
      throw new Error(`${method} ${path} does not match openapi.json:\n${wrong.slice(0, 20).join("\n")}`);
    }
    return { status: response.status, body: parsed, text, headers: response.headers };
  }

  /** Sends a request that has to succeed and returns its body. */
  async ok(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<Body> {
    const answer = await this.send(method, path, body, headers);
    if (answer.status < 200 || answer.status > 299) {
      throw new Error(`${method} ${path} answered ${answer.status}: ${answer.text.slice(0, 400)}`);
    }
    return answer.body;
  }

  /** Changes a record the way a screen does: with the version it just read. */
  async change(method: string, path: string, version: number, body?: unknown): Promise<Body> {
    return this.ok(method, path, body, { "if-match": `"${version}"` });
  }

  async signIn(email: string, password: string): Promise<this> {
    await this.ok("GET", "/session");
    await this.ok("POST", "/auth/login", { email, password });
    return this;
  }
}

export function operationOf(method: string, path: string): string {
  const segments = (path.split("?")[0] ?? "").split("/").filter(Boolean);
  const match = matchRoute(method, segments);
  return match ? `${method} ${match.route.path}` : `${method} ${path} (no route)`;
}
