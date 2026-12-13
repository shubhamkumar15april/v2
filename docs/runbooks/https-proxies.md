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

## 3. Post-Deploy HTTPS Verification Checklist

1. **HTTP → HTTPS Redirect**: `curl -I http://forge.example.com/login` returns `301` or `308` to `https://`.
2. **Health & Security Headers**: `curl -I https://forge.example.com/api/health` includes:
   - `Strict-Transport-Security: max-age=31536000; includeSubDomains`
   - `Content-Security-Policy` and `X-Content-Type-Options: nosniff`
3. **Database Connectivity**: `curl -s https://forge.example.com/api/v1/health` reports `"database":"connected"`.
4. **Secure Cookies & CSRF**: Signing in sets `forge_session`, `forge_csrf`, and `forge_auth` with `HttpOnly; Secure; SameSite=Lax; Path=/`, and subsequent `POST` writes succeed without `403 csrf-validation-failed`.
5. **PWA / Service Worker**: DevTools → **Application → Service Workers** shows `/sw.js` activated cleanly under the `https://` origin.
