# ADR 0005: Next.js frontend, static or server-rendered, on Cloudflare

- **Status:** Accepted
- **Date:** 2026-12-13

## Context

The frontend stays Next.js and is hosted on Cloudflare (free). Static export versus server rendering is decided later.

## Decision

Keep the UI render-mode agnostic: data only through the API client, no server-only Next APIs in UI code, ID routes as query-param pages, security headers from one source. `FORGE_RENDER_MODE=static|server` picks `output: "export"` (Workers static assets) or OpenNext.

## Consequences

One Worker entry forwards `/api/*` to the API, so the browser sees one origin: same cookies and CSRF, no CORS. Static files are free and unlimited; only API calls count toward the free 100k requests/day.
