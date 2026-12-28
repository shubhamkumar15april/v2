import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import type { Role, Session } from "../domain/access";
import type { Database } from "../platform/postgres";
import { Problem } from "../domain/problem";
import { apiPrefix } from "./paths";

export interface Context {
  db: Database;
  request: NextRequest;
  headers: Headers;
  params: Record<string, string>;
  query: URLSearchParams;
  session: Session | null;
  csrfToken: string;
  traceId: string;
  respond: (body?: unknown, status?: number) => NextResponse;
  /** An answer that is written while it is sent. */
  respondWith: (body: ReadableStream<Uint8Array>) => NextResponse;
  finalize: (response: Response) => Response;
  cookie: (name: string, value: string, maxAge?: number) => void;
}

export type Handler = (context: Context) => Promise<unknown>;
export interface Route {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  /** "api-key" is for a program with a key and nobody else. */
  access: "public" | "session" | "api-key" | readonly Role[];
  /** Part of the public API, for keys with this scope (null: any key). Internal when left out. */
  publicApi?: { scope: string | null };
  handler: Handler;
}

export function identify(context: Context): Session {
  if (!context.session) throw new Problem(401, "unauthenticated", "Sign in to continue.");
  return context.session;
}

export function etag(context: Context, version: number): void {
  context.headers.set("ETag", `"${version}"`);
}

export function matchVersion(context: Context, version: number): void {
  const value = context.request.headers.get("if-match")?.trim();
  if (!value) throw new Problem(428, "precondition-required", "If-Match header is required.");
  if (!new RegExp(`^(?:W/)?(?:"${version}"|${version})$`).test(value)) {
    throw new Problem(412, "precondition-failed", "Resource version does not match If-Match header.");
  }
}

export function created(context: Context, location: string, response: unknown): Response {
  context.headers.set("Location", `${apiPrefix}${location}`);
  return context.respond(response, 201);
}

export function makeContext(request: NextRequest, db: Database, params: Record<string, string>): Context {
  const response = new NextResponse();
  const headers = new Headers({
    "Cache-Control": "private, no-store, no-cache, must-revalidate",
    Pragma: "no-cache",
    "X-Content-Type-Options": "nosniff",
  });
  const traceId = randomUUID();
  headers.set("X-Correlation-ID", traceId);
  return {
    db,
    request,
    headers,
    params,
    query: request.nextUrl.searchParams,
    session: null,
    csrfToken: "",
    traceId,
    respond(body, status = 200) {
      return status === 204
        ? new NextResponse(null, { status, headers })
        : NextResponse.json(body ?? null, { status, headers });
    },
    respondWith(body) {
      const response = new NextResponse(body, { status: 200, headers });
      response.headers.set("Content-Type", "application/json");
      return response;
    },
    finalize(result) {
      for (const value of response.headers.getSetCookie()) result.headers.append("Set-Cookie", value);
      return result;
    },
    cookie(name, value, maxAge) {
      const trustProxy = process.env.FORGE_TRUST_PROXY?.trim().toLowerCase() === "true";
      const forwardedProto = trustProxy
        ? request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase()
        : undefined;
      const isLocalHost = ["127.0.0.1", "localhost"].includes(request.nextUrl.hostname);
      response.cookies.set(name, value, {
        path: "/",
        httpOnly: true,
        sameSite: "lax",
        secure:
          request.nextUrl.protocol === "https:" ||
          forwardedProto === "https" ||
          (process.env.NODE_ENV === "production" && !isLocalHost),
        ...(maxAge === undefined ? {} : { maxAge }),
      });
    },
  };
}
