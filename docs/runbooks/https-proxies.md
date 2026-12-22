# HTTPS Deployment Guide (Custom Domain & LAN Server)

Forge enforces strict origin, cookie, and proxy-header rules on its `/api/v1` BFF. Whether you deploy to **Cloudflare Workers**, expose a **gym LAN PC via Cloudflare Tunnel**, or run Node.js behind **Caddy** or **Nginx**, configure the reverse proxy and environment variables together so cookies, CSRF checks, rate limits, and CSV streaming work correctly over HTTPS.

---

## 1. Required Forge Environment Variables Behind Any Proxy

Add these to `apps/web/.env.local` (Node.js) or Cloudflare Worker secrets/vars whenever TLS terminates at a proxy:

```env
FORGE_TRUST_PROXY=true
FORGE_ALLOWED_ORIGINS=https://forge.example.com
```

Why Forge needs both:
- **`Secure` Session & CSRF Cookies (`apps/web/src/server/api/context.ts`)**: Over local proxy hops (`http://127.0.0.1:3000`), Forge sets `Secure` on `forge_session`, `forge_csrf`, and `forge_auth` when `FORGE_TRUST_PROXY=true` and `X-Forwarded-Proto: https` is present (or on non-localhost `production` requests).
- **CSRF Origin Validation (`apps/web/src/server/features/identity/session.ts`)**: `POST`/`PUT`/`PATCH`/`DELETE` requests check `Origin` against `FORGE_ALLOWED_ORIGINS` (comma-separated HTTPS origins) and the forwarded `Host` header.
- **Per-IP Rate Limiting (`apps/web/src/server/features/identity/credentials.ts`)**: Outside Cloudflare Workers, Forge extracts the **rightmost** hop of `X-Forwarded-For` when `FORGE_TRUST_PROXY=true` so clients cannot spoof rate-limit buckets.
- **Supabase Auth Site URL**: In Supabase Dashboard → **Authentication → URL Configuration**, set **Site URL** to your `https://` origin (`https://forge.example.com` or `https://forge.gym.local`).

---

## 2. Choose Your Deployment Pattern

### Option A — Cloudflare Workers (Recommended Public Custom Domain)
1. Deploy the Worker following [`SUPABASE_CLOUDFLARE.md`](supabase-cloudflare.md).
2. In Cloudflare Dashboard → **Workers & Pages → forge → Settings → Domains & Routes**, attach your custom domain (e.g. `forge.example.com`).
3. Under **SSL/TLS**:
   - Set encryption mode to **Full (strict)**.
   - Enable **Always Use HTTPS** and **Automatic HTTPS Rewrites**.
   - Set **Minimum TLS Version** to **TLS 1.2** (or **TLS 1.3**).
4. Set `FORGE_ALLOWED_ORIGINS=https://forge.example.com` in Worker runtime variables (optional if `Host` matches directly, recommended when using multiple custom hostnames).

### Option B — Cloudflare Tunnel (`cloudflared`) for On-Prem / Gym PC
Use [`infra/proxy/cloudflared/cloudflared-config.yml`](../../infra/proxy/cloudflared/cloudflared-config.yml) when running Forge on a gym desktop/VM (`npm run build && npm run start`) without opening firewall ports:
- `cloudflared` connects outbound to Cloudflare Edge and serves `https://forge.example.com` with valid public TLS certificates.
- Set `FORGE_TRUST_PROXY=true` and `FORGE_ALLOWED_ORIGINS=https://forge.example.com`.

### Option C — Caddy (Automatic Public TLS or Internal LAN CA)
- **Public domain (automatic Let's Encrypt)**: Use [`infra/proxy/caddy/Caddyfile.public`](../../infra/proxy/caddy/Caddyfile.public). Caddy automatically handles HTTPS certificates, HTTP → HTTPS redirects, and streaming (`flush_interval -1`).
- **Gym LAN server (`https://forge.gym.local`)**: Use [`infra/proxy/caddy/Caddyfile.lan`](../../infra/proxy/caddy/Caddyfile.lan). Caddy issues local certificates via `tls internal`. Run `caddy trust` on the host and install Caddy's root certificate on reception tablets so Service Worker caching (`sw.js`), PWA installation, and `Secure` cookies work cleanly on LAN hostnames.
- **Biometric TimeWatch iDMS over LAN**: Uncomment the `idms.gym.local` block in `Caddyfile.lan` to terminate HTTPS in front of an HTTP-only TimeWatch controller (`192.168.1.66:8001`), keeping `X-Api-Key` encrypted on the LAN.

### Option D — Nginx (Public Domain or LAN Server)
- **Public domain (Certbot or Cloudflare Origin CA)**: Use [`infra/proxy/nginx/forge-public.conf`](../../infra/proxy/nginx/forge-public.conf).
- **Gym LAN server (`mkcert`)**: Use [`infra/proxy/nginx/forge-lan.conf`](../../infra/proxy/nginx/forge-lan.conf).

Key Forge-specific directives already included in both Nginx templates:
- `client_max_body_size 6m;` — allows Forge's 5 MiB CSV import limit + multipart boundary (`imports.ts`) instead of hitting Nginx's default 1 MB `413` error.
- `proxy_buffering off;` + HTTP/1.1 keepalive — ensures streaming PostgreSQL `COPY` CSV exports flush immediately.
- `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;` + `X-Forwarded-Proto $scheme;` + `Host $http_host;`.

---

### Option E — Cloudflare edge in front of the .NET API (target, ADR 0005 and 0006)
The Worker (`apps/web/worker`) serves the UI and sends `/api/*` through Cloudflare Tunnel to the API host. It is off until `FORGE_API_ORIGIN` is set; without it the Worker keeps serving the built-in BFF.

Security layers, cheapest first. Each one stops traffic before the next, more expensive one sees it:

| Layer | Where | Cost | Stops |
| --- | --- | --- | --- |
| WAF managed free ruleset, Bot Fight Mode, one rate-limiting rule on `/api/v1/auth/*` | Cloudflare dashboard | free | Known exploits, bots, credential stuffing |
| Edge gate (`worker/api-gate.ts`) | Worker | free (no subrequest) | Unknown operations, malformed paths, cross-site or token-less writes, anonymous calls, bodies over 256 KB |
| Cloudflare Access service token | Tunnel hostname | free up to 50 users | Anyone calling the tunnel hostname directly |
| `Forge:Http:EdgeSecret` (`EdgeGuardMiddleware`) | API | one hash per request | Direct calls if Access is misconfigured |
| Rate limit → CSRF signature → session → password gate → role → branch scope | API | CPU, then the database | Everything else |

Steps:
1. Run the API stack (`infra/docker/compose.yaml`) and expose only the API through `cloudflared` on a separate hostname, for example `api.forge.example`.
2. In Cloudflare Zero Trust, create a **service token** and an Access application for that hostname with a *Service Auth* policy allowing only that token.
3. Generate an edge secret: `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`.
4. API settings: `Forge__Http__EdgeSecret=<secret>`, `Forge__Http__TrustProxy=true`, and `Forge__LegacyBff__BaseUrl=https://forge.example` (unported operations return to the Worker, which recognises its own marker and serves them from the built-in BFF).
5. Worker secrets (`npx wrangler secret put <NAME>` in `apps/web`): `FORGE_EDGE_SECRET`, `FORGE_API_ACCESS_CLIENT_ID`, `FORGE_API_ACCESS_CLIENT_SECRET`; variable `FORGE_API_ORIGIN=https://api.forge.example` (and `FORGE_ALLOWED_ORIGINS` if the API uses it).
6. Deploy (`npm run cf:build`, then `npm run cf:deploy`). Remove `FORGE_API_ORIGIN` to roll back to the built-in BFF.

## 3. Post-Deploy HTTPS Verification Checklist

1. **HTTP → HTTPS Redirect**: `curl -I http://forge.example.com/login` returns `301` or `308` to `https://`.
2. **Health & Security Headers**: `curl -I https://forge.example.com/api/health` includes:
   - `Strict-Transport-Security: max-age=31536000; includeSubDomains`
   - `Content-Security-Policy` and `X-Content-Type-Options: nosniff`
3. **Database Connectivity**: `curl -s https://forge.example.com/api/v1/health` reports `"database":"connected"`.
4. **Secure Cookies & CSRF**: Signing in sets `forge_session`, `forge_csrf`, and `forge_auth` with `HttpOnly; Secure; SameSite=Lax; Path=/`, and subsequent `POST` writes succeed without `403 csrf-validation-failed`.
5. **PWA / Service Worker**: DevTools → **Application → Service Workers** shows `/sw.js` activated cleanly under the `https://` origin.
