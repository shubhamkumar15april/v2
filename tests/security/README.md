# Forge security tests

Black-box security checks against a running Forge (the Next.js BFF today, the .NET front door after the cutover), plus
OWASP ZAP scans and a dependency audit. Unit-level hardening stays where it is (`apps/web/tests/unit/server/api/security-hardening.test.ts`,
`apps/api/tests`); browser-level isolation stays in `tests/e2e` (`@security` tag). This suite checks what only a real
HTTP server can show.

## Layout

```
tests/security/
├── src/
│   ├── config.ts              environment, contract loader
│   ├── http-client.ts         browser-like client: cookie jar, Origin, double-submit CSRF token, 429 back-off
│   ├── assertions.ts          problem+json shape, no stack traces / SQL / framework internals
│   └── public-operations.ts   the reviewed list of operations reachable without a session
├── tests/                     node:test suites, run in file order (10 → 90)
│   ├── 10-security-headers    CSP, frame, sniffing, referrer, permissions, HSTS, no-store on API and signed-in HTML
│   ├── 20-cors                no CORS grant to any other origin (single-origin design)
│   ├── 30-csrf                token, cookie, Origin and Sec-Fetch-Site each required for writes
│   ├── 40-request-hardening   method override, NUL / markup in paths, 404/415/400 problems, prototype pollution, body size
│   ├── 50-access-control      every contract operation except the public list answers anonymous callers with 401
│   ├── 60-session-management  cookie flags, server-side logout, no account enumeration, strict input when signed in
│   ├── 70-offline-cache       the service worker is uncached and never caches /api or RSC payloads
│   └── 90-brute-force         failed sign-ins are throttled (429 + Retry-After); runs last
├── zap/rules.tsv              ZAP rule outcomes: FAIL breaks the scan, WARN reports, IGNORE is an accepted, explained finding
└── scripts/
    ├── run-tests.mjs          node --test, one file at a time, spec output + reports/junit.xml
    ├── run-zap.mjs            ZAP baseline (passive) or API scan (active, from openapi.json) in Docker
    └── audit-deps.mjs         npm audit (web, test frameworks) + dotnet vulnerable packages; fails on high/critical
```

## Running

Start a server-mode build (see `tests/e2e/README.md` or the `browser-acceptance` CI job), then from the repo root:

```powershell
npm ci --prefix tests/security
```

```powershell
$env:FORGE_SECURITY_BASE_URL = "http://127.0.0.1:3005"; npm run test:security
```

| Variable | Default | Purpose |
| --- | --- | --- |
| `FORGE_SECURITY_BASE_URL` | `http://127.0.0.1:3005` | Server under test |
| `FORGE_SECURITY_EMAIL` / `FORGE_SECURITY_PASSWORD` | – | An owner or manager account; without it the signed-in checks are skipped (reported as skipped) |
| `FORGE_SECURITY_BRUTE_FORCE` | `true` | `false` skips 90-brute-force, which locks the caller's address out of sign-in for a minute |
| `FORGE_SECURITY_BACKEND` | `bff` | `dotnet` when testing the .NET front door; with `bff`, .NET-only operations (`x-forge-backend: dotnet`) must answer 404 |
| `FORGE_ZAP_IMAGE` | `ghcr.io/zaproxy/zaproxy:stable` | ZAP image |

- `npm run security:zap` — passive baseline (spider + passive rules). Safe for any environment you own.
- `npm --prefix tests/security run zap:api` — active scan of every contract operation. **Local or test environments only**: it sends attack payloads and creates data.
- `npm run security:deps` — dependency audit of every manifest.

Reports (JUnit, ZAP HTML/JSON/Markdown) go to `tests/security/reports/` (git-ignored).

## Rules for changes

- A new **public** operation is a security decision: add it to `src/public-operations.ts` with the reason, and a test of
  how it authenticates the caller instead. The access-control sweep fails until you do.
- A new ZAP finding is fixed, or added to `zap/rules.tsv` as `IGNORE` with the reason. Never ignore an injection rule.
- Never point the suite, the brute-force check or the active ZAP scan at production.

## Coverage map

| Standard | Covered by |
| --- | --- |
| OWASP API Top 10 — API2 broken authentication | 30, 50, 60, 90 |
| API5 broken function-level authorization | 50 (anonymous); role and branch isolation in `tests/e2e` `@security` and `apps/api/tests` |
| API1 broken object-level authorization | 60 (clean 404 on foreign ids); branch isolation spec in `tests/e2e` |
| API4 unrestricted resource consumption | 40 (body size), 90 (sign-in throttling) |
| API8 security misconfiguration | 10, 20, 40, 70, ZAP baseline |
| ASVS V3 session management | 60 |
| ASVS V5 validation and injection | 40, 60, ZAP API scan |
| ASVS V14 configuration / dependencies | 10, `audit-deps.mjs` |
