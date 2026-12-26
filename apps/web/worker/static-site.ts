// Static-mode site handler (FORGE_RENDER_MODE=static, ADR 0005): pages and assets come from the `out/` export
// through the ASSETS binding; `/api/*` belongs to the Forge API (edge-proxy.ts forwards it when FORGE_API_ORIGIN
// is set, so reaching this handler means it is not). Old path-style detail links redirect to the `?id=` pages.

import type { EdgeEnv, EdgeHandler } from "./edge-proxy";
import { baseSecurityHeaders } from "../security-headers";
import { problem } from "./problem";

export interface StaticEnv extends EdgeEnv {
  ASSETS: { fetch(request: Request): Promise<Response> };
}

const DETAIL_ROUTES =
  /^\/(members|classes|leads|trainers|billing\/invoices|billing\/payments)\/([A-Za-z0-9_-]+)(\/history)?\/?$/;
const RESERVED = new Set(["new", "import", "inactive", "view", "history"]);

/** `/members/mem_1` → `/members/view?id=mem_1`; `/members/mem_1/history` → `/members/history?id=mem_1`. */
export function legacyDetailLocation(url: URL): string | null {
  const match = DETAIL_ROUTES.exec(url.pathname);
  if (!match) return null;
  const [, base, id, history] = match;
  if (!base || !id || RESERVED.has(id) || (history && base !== "members")) return null;
  const params = new URLSearchParams(url.search);
  params.set("id", id);
  return `/${base}/${history ? "history" : "view"}?${params.toString()}`;
}

/** Responses the Worker builds itself get the same browser headers `_headers` gives static assets. */
export function withSecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const { key, value } of baseSecurityHeaders(false)) if (!headers.has(key)) headers.set(key, value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

export const staticSite: EdgeHandler<StaticEnv> = {
  fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
      return withSecurityHeaders(
        problem(503, "service-unavailable", "The Forge API is not configured for this site.", url.pathname),
      );
    }
    const location = legacyDetailLocation(url);
    if (location) return withSecurityHeaders(new Response(null, { status: 308, headers: { Location: location } }));
    return env.ASSETS.fetch(request);
  },
};
