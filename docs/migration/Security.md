# Security

Security architecture, controls, audit findings and backlog.

Sections: Security architecture · Security audit.

## Security architecture

> **Status (2026-12-13):** Controls implemented as marked in §2. Since the audit: health-data encryption, manager MFA + MFA-reset UI, BOLA e2e test, CI supply-chain checks.

Security is priority 1. This document maps every required control to **what exists today** (TypeScript BFF in production, .NET foundation in `apps/api/`), with evidence, and lists the gaps in priority order. "Verified" means a test or a direct code reading, not intent.

_Reviewed 2026-12-12 at commit e687849._

### 1. Zero-trust model

| Principle | Implementation |
| --- | --- |
| Never trust the network | Every `/api/v1` request is authenticated, CSRF-checked (writes) and authorized per operation, whatever its origin. No internal "trusted" calls: the .NET API re-validates sessions even for traffic that came through nginx |
| Least privilege everywhere | DB roles per workload: `forge_runtime` (API, no UPDATE/DELETE on ledgers, cannot mint setup tokens, cannot read `auth`), `forge_importer` (CSV preview only), `forge_jobs` (worker), operator/migrator separate. Containers run as non-root with read-only filesystems |
| Assume breach | Append-only ledgers and audit trail; secrets encrypted at rest (connector keys, MFA secrets, Data Protection key ring); privacy tombstones survive restore; correlation IDs on every response |
| Verify explicitly | Session validated against the database on every request (or within 30 s in JWT mode); Supabase session cryptographically verified (JWKS) during coexistence |

### 2. Control matrix

Status: ✅ in place and verified · 🟡 partial · ❌ missing.

#### Authentication

| Requirement | Today (BFF) | .NET foundation | Status / gap |
| --- | --- | --- | --- |
| JWT access tokens | Supabase access JWT (cookie), verified per request | `forge_access` HS256 JWT in HttpOnly cookie, `kid` key ring, issuer/audience/lifetime checks; off until the Identity cutover | 🟡 .NET path tested end-to-end; enabled only after Identity moves |
| Refresh tokens + rotation | Supabase refresh tokens are single-use and rotated on refresh; Forge sessions slide (idle 30 min, absolute 12 h) | Bridge refreshes within 90 s of expiry and rotates cookies; concurrent requests share one refresh (no token-reuse races) | ✅ coexistence. ❌ a Forge-native refresh-token family (reuse detection → revoke the family) is needed at the Identity cutover |
| Session management | `forge.sessions`: hashed token id, idle + absolute expiry, revocation, active branch, owners list/revoke sessions per user | Same SQL; revocation honoured within the JWT recheck window (30 s) | ✅ |
| Device tracking | `client_summary` = User-Agent (180 chars) only | — | 🟡 Add IP prefix, first/last seen, device label; show "your sessions" to every user, not only owners |
| Secure logout | Revokes the Forge session, signs out the Supabase session, clears the cookie, rotates CSRF | — (Identity wave) | ✅ BFF. Global "sign out everywhere" exists for password changes |
| Password hashing: Argon2 | Supabase GoTrue (bcrypt); Forge pre-hashes > 72-byte passwords with SHA-384 | **Argon2id hasher with transparent bcrypt-Supabase fallback and rehash-on-login** (see §4) | 🟡 implemented and tested in .NET; used once Identity is ported |
| MFA / 2FA | TOTP for Owners (step-up for sensitive operations), hashed recovery codes, Owner-to-Owner reset API | MFA envelope crypto ported byte-exact and tested | 🟡 Owners only. Extend to managers (recommended) and add the missing MFA-reset UI (API exists, no screen) |
| Credential stuffing defence | DB-backed login throttle (`auth_throttles`), in-memory burst limit | Same burst limiter | 🟡 The in-memory limiter is **per Worker isolate** on Cloudflare, so it is weak there; the DB throttle is the real control. Use Cloudflare rate-limiting rules (or Redis when scaled out) |

#### Authorization

| Requirement | Implementation | Status |
| --- | --- | --- |
| RBAC | Roles `owner`, `manager`, `reception`, `trainer`, `member`; role groups per operation (`owners`, `management`, `desk`, `staff`) | ✅ |
| Permission-based | UI permission keys per role returned in the session (`overview`, `refunds`, `accounts_limited` …) | 🟡 Server enforces role groups; permissions are a UI concept. Promote the permission keys to server policies when roles need customising |
| Policy-based | .NET: named authorization policies per role group, 401/403 rendered as BFF problems | ✅ (.NET) |
| Resource-level | Every query is scoped to the session's branch; trainers see only assigned members' assessments/plans (404, not 403); portal users only their own data | ✅ BFF. Must be re-verified per module during porting (authorization matrix tests, Api) |
| Object-level (BOLA) | Branch-scoped `WHERE branch_id = $session.branch` on every lookup by id | ✅ by convention. ❌ no automated test that sweeps every `{id}` route with a foreign-branch id. Add it as a parity-suite category |

#### API security

| Requirement | Implementation | Status |
| --- | --- | --- |
| Rate limiting / throttling | Burst tiers 30/60/180 per minute, DB login throttle, `Retry-After` | 🟡 see "credential stuffing" above |
| Security headers | CSP (`default-src 'self'`), HSTS, XFO DENY, nosniff, Referrer-Policy, Permissions-Policy (Next.js); API responses `private, no-store`, nosniff; nginx adds XFO/Referrer-Policy on `/api/v1` | ✅ (CSP still allows `'unsafe-inline'` scripts/styles: tighten with nonces later) |
| HTTPS only / TLS 1.3 | Cloudflare edge (TLS 1.3 by default); self-hosted via Caddy/Cloudflare Tunnel. Cookies `Secure` in production | 🟡 Compose stack is HTTP behind a TLS terminator by design. Set the minimum TLS version to 1.2+ (1.3 preferred) at the edge |
| Input validation | Field-by-field readers with exact messages, JSON size/depth/node limits, prototype-pollution and NUL rejection, path-parameter guard | ✅ (ported and tested in .NET) |
| Output encoding | JSON only; CSV exports neutralise formula prefixes; React escapes HTML | ✅ |
| Secure error handling | Problem+json with fixed messages; SQLSTATE mapped to generic texts; no stack traces, SQL or secrets; correlation id for support | ✅ |
| CORS hardening | Same-origin architecture: **no CORS headers are emitted at all**, so browsers block cross-origin reads; writes also need same Origin + CSRF token | ✅ Keep it that way: do not add `Access-Control-Allow-*` |
| SSRF | Outbound calls to user-configured hosts go through DNS-resolved allow/deny checks (`outbound-security.ts`) | ✅ BFF. ❌ .NET port pending (ConnectCallback-level guard, Integrations/Biometrics wave) |
| Mass assignment | Explicit field readers; unknown JSON properties ignored | ✅ |

#### Data protection

| Requirement | Implementation | Status |
| --- | --- | --- |
| Parameterized queries only | `$n` parameters everywhere; identifiers via `sqlName()`; .NET role passwords via server-side `format('%I','%L')` | ✅ |
| Encryption of sensitive data | AES-256-GCM for connector API keys (`frg_bio1/2`), MFA secrets (key ring), backups (`FRGBKP01`), .NET Data Protection keys, **health assessments (`frg_hd1`, since 2026-12-13)**; disk encryption by the provider | 🟡 Health data: new writes encrypted; rows written earlier stay plaintext until `apps/web/scripts/encrypt-health-data.mjs --apply` runs (operator). Member contact PII (phone, email) is not field-encrypted (searched and indexed; accepted) |
| Least-privilege DB access | Roles above; `forge` schema revoked from `anon`/`authenticated` | ✅ |
| Audit logging | `audit_events` in the same transaction, append-only, no PII in metadata | ✅ |
| Retention / erasure | Retention purge with legal holds, anonymisation, tombstones replayed after restore | ✅ |

#### Infrastructure

| Requirement | Implementation | Status |
| --- | --- | --- |
| Docker hardening | Chiseled images (no shell), user `app`, read-only rootfs + tmpfs, no published DB port, `Server` header removed | ✅ (verified on a running stack) |
| Container isolation / internal networking | `edge` network (nginx ↔ web/api) and `egress` network; PostgreSQL only on the internal network; API trusts forwarded headers only from the edge subnet | ✅ |
| Secret management | Environment variables via `.env` (git-ignored) and platform secrets; options validated at startup | 🟡 Use Docker/Swarm secrets or a secret manager in production; rotate per RUNBOOK |
| Supply chain | Central package pins, vulnerable-package scan in CI, transitive pins, base images by tag | 🟡 Pin base images by digest; add SBOM + image scanning (Trivy) to CI |

### 3. OWASP API Security Top 10 (2023)

| Risk | Control | Status |
| --- | --- | --- |
| API1 Broken object-level authorization | Branch scoping on every query; trainer/portal ownership checks | ✅ convention, ❌ automated cross-branch sweep |
| API2 Broken authentication | Server sessions, MFA for owners, throttles, Supabase verification | 🟡 MFA owners only |
| API3 Broken object-property-level authorization | Explicit readers (no mass assignment); DTOs return selected columns | ✅ |
| API4 Unrestricted resource consumption | Body limits (256 KB JSON, 5 MiB CSV), pagination caps (`limit` ≤ 100), statement timeout 30 s, burst limits | 🟡 per-isolate limiter on Workers |
| API5 Broken function-level authorization | Role group on every route, enforced centrally | ✅ |
| API6 Unrestricted access to sensitive business flows | Idempotency keys on money/enrollment, Owner step-up for refunds/retention/imports | ✅ |
| API7 SSRF | DNS-resolved outbound guard | ✅ BFF, .NET pending |
| API8 Security misconfiguration | Startup validation, secure headers, no CORS, generic errors | ✅ |
| API9 Improper inventory management | [Api.md](Api.md); contract test in CI | ✅ |
| API10 Unsafe consumption of APIs | Bounded JSON reads from providers, HMAC-verified webhooks, redacted upstream errors | ✅ |

### 4. Password hashing decision (supersedes T-08)

- **Algorithm:** Argon2id, OWASP 2024 parameters: memory 19 MiB, iterations 2, parallelism 1, 16-byte salt, 32-byte hash, encoded in the PHC string format (`$argon2id$v=19$m=19456,t=2,p=1$…`).
- **Migration from Supabase:** hashes copied from `auth.users.encrypted_password` (bcrypt) verify through a fallback that first applies the BFF's `forge-h:` SHA-384 pre-hash rule for passwords over 72 bytes. A successful legacy verification returns "rehash needed", and the caller stores a fresh Argon2id hash in the same transaction. No password reset is required.
- **Why not PBKDF2:** Argon2id is memory-hard (GPU/ASIC resistant) and is OWASP's first choice; the CPU cost per login is acceptable on containers (not on the Workers free tier, which is another reason identity moves to .NET).
- **Implementation:** `apps/api/src/BuildingBlocks/Forge.Infrastructure/Security/Passwords/` with tests (TypeScript-generated pre-hash vectors, bcrypt fallback, rehash flag, tamper and parameter-downgrade cases).

### 5. Prioritised security backlog

| # | Item | Why | Wave |
| --- | --- | --- | --- |
| 1 | Cross-branch BOLA sweep | The most likely class of bug when porting 160 operations | ✅ BFF: `apps/web/e2e/m4-branch-isolation.spec.ts` (13 reads + 4 writes); reuse the same list for each .NET wave |
| 2 | Field encryption for health data (`assessments`) | Special-category personal data | ✅ BFF (`platform/health-crypto.ts`, §6); backfill pending (operator); .NET must match §6 in wave C |
| 3 | Edge rate limiting (Cloudflare rules or Redis) | In-memory limiter is per isolate/process | Now (config), Redis at scale-out |
| 4 | MFA for managers + MFA-reset UI | Managers can refund/void and manage accounts | ✅ Managers can enroll; Owners reset from Accounts. Making it mandatory for managers is an Owner policy decision |
| 5 | Forge-native refresh-token families with reuse detection | Replace Supabase refresh at the Identity cutover | Wave G |
| 6 | Device tracking (IP prefix, last seen, self-service session list) | Account takeover visibility | Wave G |
| 7 | CSP nonces (remove `'unsafe-inline'`) | XSS defence in depth | Deferred: nonces force dynamic rendering of every page (more Worker CPU per request); revisit when Next.js SRI (hash-based CSP) leaves experimental |
| 8 | Image digests, SBOM, Trivy in CI | Supply chain | 🟡 Trivy + SHA-pinned Actions + Dependabot done; digests and SBOM open |
| 9 | External penetration test | Independent verification | Phase 7 |

### 6. Health-data envelope (`frg_hd1`)

Implemented in `apps/web/src/server/platform/health-crypto.ts` (BFF) and `apps/web/scripts/encrypt-health-data.mjs` (backfill). A .NET port of the Training/Portal module must read and write exactly this format.

- Column: `forge.assessments.measures` (jsonb) holds `{"frg_hd1":"<keyId>.<base64url(nonce[12] ‖ tag[16] ‖ ciphertext)>"}`; `notes` is NULL for encrypted rows.
- Cipher: AES-256-GCM. Plaintext: UTF-8 JSON `{"m":"<measures as jsonb::text>","n":<notes or null>}`.
- AAD: `forge-health:<branchId>:<memberId>:<assessmentId>`.
- Keys: id `app` = HKDF-SHA256(ikm = base64url-decoded `FORGE_APP_SECRET`, salt = empty, info = `forge-health-data-v1`, 32 bytes). Other ids come from `FORGE_HEALTH_KEYS` (JSON of base64url 32-byte keys); writes use `FORGE_HEALTH_KEY_ID` (default `app`).
- Reads: a row that is not a single-field `frg_hd1` object is legacy plaintext and is returned as stored. A row that fails to decrypt is returned as stored and logged with its id only.
- Not encrypted: `assessed_on`, assessor, consent link (needed for queries and retention).

---

## Security audit

> **Status (2026-12-13):** S-01 root cause fixed (confirm on GitHub), S-02 done (backfill pending), S-04 done (optional enforcement), S-06 done (BFF), S-07 done, S-10 done. Operator: S-03, S-05. Deferred: S-09. Accepted: S-08.

_Date: 2026-12-13. Findings only; the control design and full matrix live in [Security.md](Security.md)._

Scope: the production BFF (`apps/web/src/server`), the .NET foundation (`apps/api/`), containers (`infra/proxy/`), CI (`.github/workflows`), and the repository itself.

### 1. Scores by area

| Area | Score | Basis |
| --- | --- | --- |
| Authentication | 7/10 | Server-side sessions with idle + absolute expiry and revocation; Owner TOTP; DB login throttle; Supabase verification. No MFA for managers; Argon2id built but not yet in use |
| Authorization | 8/10 | Central role-group checks; branch scoping on every query; 404 for non-assigned trainers. No automated cross-branch (BOLA) sweep |
| Input/output handling | 9/10 | Strict field readers, size/depth limits, prototype-pollution and NUL rejection, CSV formula neutralisation, parameterized SQL |
| Session / CSRF / CORS | 9/10 | HMAC double-submit CSRF + Origin check; no CORS headers at all; HttpOnly SameSite=Lax cookies |
| Data protection | 6/10 | Connector keys, MFA secrets, backups and the key ring are encrypted. **Health assessments and member PII are not field-encrypted** |
| Secrets management | 6/10 | Git-ignored `.env` files; startup validation; no secret manager; the CI token is embedded in the remote URL during checkout (then reset) |
| Logging and audit | 9/10 | Append-only audit trail in the same transaction; correlation ids; no bodies, credentials or SQL in logs |
| Container security | 8/10 | Chiseled, non-root, read-only rootfs, internal network, trusted proxy subnet. Images by tag, not digest; no image scanning |
| Supply chain / CI | 5/10 | Vulnerable-package gate (.NET). GitHub Actions pinned by tag, not SHA; Node 20 actions deprecated; **e2e gate permanently red**, so regressions can merge |
| Rate limiting / abuse | 5/10 | Burst limits exist but are **per Worker isolate / per process**; the DB login throttle is the only shared control |

**Overall: 72/100.**

### 2. OWASP Top 10 (2021), application view

| Risk | Status |
| --- | --- |
| A01 Broken access control | ✅ central role checks and branch scoping; ❌ no automated BOLA sweep |
| A02 Cryptographic failures | ✅ AES-256-GCM, HMAC, TLS at the edge; 🟡 PII and health data not field-encrypted |
| A03 Injection | ✅ parameterized SQL only, server-side identifier quoting, no dynamic SQL from input |
| A04 Insecure design | ✅ idempotency on money flows, append-only ledgers, step-up for sensitive Owner actions |
| A05 Security misconfiguration | ✅ startup validation, secure headers; 🟡 CSP still allows `'unsafe-inline'` |
| A06 Vulnerable components | ✅ .NET scan in CI (0 findings); 🟡 no `npm audit` gate; base images not digest-pinned |
| A07 Identification and authentication failures | 🟡 MFA for Owners only; rate limiting per isolate |
| A08 Software and data integrity failures | ✅ HMAC-verified webhooks; 🟡 Actions not SHA-pinned |
| A09 Logging and monitoring failures | 🟡 good logs and audit, but **no log shipping, alerting or dashboards** |
| A10 SSRF | ✅ BFF outbound guard; ❌ not yet ported to .NET (needed before Integrations/Biometrics) |

The OWASP API Top 10 mapping is in Security.md §3. New findings since that review:

### 3. Findings

| # | Severity | Finding | Recommendation |
| --- | --- | --- | --- |
| S-01 | High | **CI e2e gate has never passed** since the Next.js/Supabase migration; security regressions in UI flows (login, MFA, branch isolation) are not caught | Fix the browser-acceptance job (logs need GitHub sign-in); make it required before merge |
| S-02 | High | Health data (`assessments.measures`, `notes`) is stored in plaintext | Envelope encryption with a key ring (same pattern as MFA) when Training/Portal is ported |
| S-03 | Medium | Rate limits are per Worker isolate (BFF) / per process (.NET) | Cloudflare rate-limiting rules on `/api/v1/auth/*` now; Redis-backed limiter only when .NET scales out |
| S-04 | Medium | Managers can void invoices, manage accounts and see financial data without MFA | Extend TOTP to managers |
| S-05 | Medium | If the Supabase project signs JWTs with HS256, every request makes a network call to GoTrue (availability + latency) | Switch to asymmetric signing keys (local JWKS verification) |
| S-06 | Medium | No automated BOLA test (foreign-branch ids on every `{id}` route) | Add to the parity suite before Wave B |
| S-07 | Medium | GitHub Actions referenced by tag (`@v4`), and Node-20 based (deprecation warning on every run) | Pin by commit SHA; move to the current major versions |
| S-08 | Low | Repository is public and now contains security reviews with accepted weaknesses | Accept (the app code is already public) or move reviews to a private location |
| S-09 | Low | CSP allows `'unsafe-inline'` scripts | Nonce-based CSP |
| S-10 | Low | No `npm audit` / Dependabot for the frontend | Add Dependabot for npm, NuGet and Actions |
| S-11 | Info | Hangfire dashboard: management-only, antiforgery, loopback-only in nginx, off by default | Keep |
| S-12 | Info | No CORS by design (same-origin) | Keep; never add `Access-Control-Allow-*` |

### 4. Zero-trust check

| Principle | Result |
| --- | --- |
| Verify explicitly | ✅ every request re-authenticated against the database (BFF) or within a 30 s JWT window (.NET, after cutover) |
| Least privilege | ✅ per-workload DB roles; non-root containers; API trusts forwarded headers only from the proxy subnet |
| Assume breach | 🟡 audit trail and encrypted secrets, but plaintext health data, and no alerting means a breach would be noticed late |
