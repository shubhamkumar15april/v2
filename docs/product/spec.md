# Forge — Complete Specification

> Current deployment and server architecture are documented in the [architecture](../architecture/overview.md) and [deployment guide](../runbooks/supabase-cloudflare.md). The implementation references below describe the original project baseline.
>
> The process ledgers this spec asks for (`docs/DECISIONS.md`, `docs/STATUS.md`, `docs/ACCEPTANCE.md`, the traceability matrix) belonged to the removed ASP.NET backend and were deleted on 2026-12-13; they remain in git history (commit `e687849`). Current status: `docs/migration/tracker.md`; open policy defaults: `docs/architecture/domains.md`.

- **Document:** Single source of truth for building Forge
- **Version:** 1.4 (modernized implementation-ready unified specification)
- **Prepared:** 30 November 2026
- **Source baseline:** Forge Complete Specification v1.2 (uploaded source)
- **File to save in the repository:** `docs/FORGE_SPEC.md`

## How to use this document

This file is the complete, self-contained specification for Forge. It has two parts, read together, and replaces all earlier separate files and drafts. Version 1.4 builds on v1.3 and the uploaded v1.2 source. It preserves the existing product scope, business rules, financial model, API semantics, and all `FR-`, `D-`, `AC-`, and `OV-` identifiers while intentionally modernizing the frontend technology baseline and clarifying its integration with the existing ASP.NET Core backend. The v1.3 cross-cutting acceptance tests `AC-131`–`AC-145` remain in force. Version 1.4 adds frontend-platform architecture controls without changing business acceptance-test identifiers. The change log distinguishes clarifications from new controls.

**Part 1 — Architecture and implementation contract** governs *how* Forge is built: stack, hosting, security, sessions, offline rules, data integrity, database roles, testing, repository layout, milestone gates, and the agent prompt.

**Part 2 — Product specification** governs *what* Forge does: business goals, roles, policies, functional requirements (`FR-`), business rules (`D-`), acceptance tests (`AC-`), the route map, the API contract, the domain model, and the milestone plan.

### Step by step

1. **Put the file in the repository.** Save this file as `docs/FORGE_SPEC.md`. Keep no other copies of either part, because a second copy will drift.
2. **Owner review, before any build.** Read Part 2 sections 1, 2, and 5. Approve, change, or reject each policy in Part 2 section 5, then sign Appendix A. Until you sign, the listed `DEFAULT` applies, and the team records its use in `docs/DECISIONS.md`.
3. **Start the agent with one prompt.** Copy the prompt in Part 1 section A29 into any IDE or coding agent. Its first response must be a plan with no code. Check the plan against Part 1 section A28 and Part 2 section 17, then approve it.
4. **Build one milestone at a time.** Start with M0 (Foundation). Do not start M1 until the M0 gate in Part 1 section A28 passes, and continue through M5. Each milestone needs its own evidence.
5. **Track status honestly.** The agent maintains `docs/STATUS.md` using the labels in Part 2 section 22.1. An item counts as verified only when a check ran in the current session and passed.
6. **Before live use.** Complete the M4 gates in Part 1 section A28 and the go-live checklist in Part 2 section 18.4. Do not use Forge with real members until both are complete and signed.
7. **Resolve v1.3 and v1.4 decisions explicitly.** Review the new clarification rules in sections 8.3, 9.7, 10.7, 11.9, 12.2, 13.3 and 18.7. They are engineering controls unless explicitly labelled as Owner policy. Any unresolved business-policy choice remains governed by section 5 and Appendix A.

### Reading the references

- "Section AN" refers to a section of Part 1 (for example, `section A28`).
- "Section N" refers to a section of Part 2 (for example, `section 6.2`).
- Across parts, write `Part 1 section AN` or `Part 2 section N`.
- Identifiers `FR-`, `D-`, and `AC-` always belong to Part 2. Identifiers `OV-` belong to Part 1.
- Milestones M0 to M5 are defined in Part 2 section 17, with their architecture gates in Part 1 section A28.

### Where to find things

| You need | Look in |
|---|---|
| Technology stack and versions | Part 1 section A2; Part 2 section 15.1 |
| Repository layout | Part 1 section A26.2 |
| Security, CSRF, sessions, and roles | Part 1 sections A6 and A7; Part 2 sections 3 and 11 |
| Business policies and default values | Part 2 section 5 and Appendix A |
| Data model, append-only ledger, and constraints | Part 2 section 6; Part 1 sections A8 and A19 |
| Screens and routes | Part 2 section 9 |
| API endpoints, idempotency, and request rules | Part 2 section 8; Part 1 section A20 |
| Offline and PWA rules | Part 1 section A5; Part 2 section 14 |
| Test layers and the integration-test wrapper | Part 1 section A9 |
| Acceptance tests and traceability | Part 2 section 16 and Appendices B and C |
| Milestones and architecture gates | Part 1 section A28; Part 2 section 17 |
| Agent prompt | Part 1 section A29 |
| v1.3 implementation clarifications and v1.4 platform decisions | Part 1 section A34; Part 2 sections 8.3, 9.7, 10.7, 11.9, 12.2, 13.3 and 18.7 |
| New hardening tests | Appendix C, `AC-131`–`AC-145` |
| Status labels and completion report | Part 2 section 22 |

### What this file does not contain

It contains no source code, no provider credentials, and no test results. Nothing in it is a claim that a feature already works. It is completely self-contained and does not depend on any earlier draft, photograph, or legacy archive.

### Maintaining the file

Change this one file. When you change a policy, update Part 2 section 5 and Appendix A, and record the change in Appendix D of this file. Keep no separate copy of either part.

## Contents

- [Part 1 — Architecture and implementation contract](#part-1--architecture-and-implementation-contract)
  - [Precedence](#precedence)
  - [Where moved sections now live](#where-moved-sections-now-live)
  - [Initial engineering defaults (confirm before M0/M4)](#initial-engineering-defaults-confirm-before-m0m4)
  - [A1. Project objective](#a1-project-objective)
  - [A2. Approved technology architecture](#a2-approved-technology-architecture)
  - [A3. Architecture decisions and boundaries](#a3-architecture-decisions-and-boundaries)
  - [A4. Hosting topology and environment configuration](#a4-hosting-topology-and-environment-configuration)
  - [A5. PWA and offline behaviour](#a5-pwa-and-offline-behaviour)
  - [A6. Authentication, sessions and security](#a6-authentication-sessions-and-security)
  - [A7. Roles, permissions and branch scope](#a7-roles-permissions-and-branch-scope)
  - [A8. Database, migrations and data integrity](#a8-database-migrations-and-data-integrity)
  - [A9. Testing and integration-test environment](#a9-testing-and-integration-test-environment)
  - [A10. Performance and operational targets](#a10-performance-and-operational-targets)
  - [A11. Logging, audit and observability](#a11-logging-audit-and-observability)
  - [A12. External providers and optional capabilities](#a12-external-providers-and-optional-capabilities)
  - [A13. Installation and platform behaviour](#a13-installation-and-platform-behaviour)
  - [A15. Application navigation and page structure](#a15-application-navigation-and-page-structure)
  - [A19. Logical data model](#a19-logical-data-model)
  - [A20. API contract and transaction rules](#a20-api-contract-and-transaction-rules)
  - [A21. Product analytics and reporting](#a21-product-analytics-and-reporting)
  - [A22. Devices, reminders and provider integrations](#a22-devices-reminders-and-provider-integrations)
  - [A24. Design system and interaction quality](#a24-design-system-and-interaction-quality)
  - [A26. Rebuild setup on another computer](#a26-rebuild-setup-on-another-computer)
  - [A27. Historical implementation notes — reference only](#a27-historical-implementation-notes--reference-only)
  - [A28. Delivery milestones and architecture gates](#a28-delivery-milestones-and-architecture-gates)
  - [A29. Copy-ready agent instructions](#a29-copy-ready-agent-instructions)
  - [A30. Required project documentation](#a30-required-project-documentation)
  - [A31. Required final deliverables](#a31-required-final-deliverables)
  - [A32. Acceptance checklist](#a32-acceptance-checklist)
  - [A33. Final implementation principle](#a33-final-implementation-principle)
  - [A34. Version 1.3 implementation controls](#a34-version-13-implementation-controls)
- [Part 2 — Product specification](#part-2--product-specification)
  - [0. How to use Part 2](#0-how-to-use-part-2)
  - [1. Executive summary](#1-executive-summary)
  - [2. Scope](#2-scope)
  - [3. Users and roles](#3-users-and-roles)
  - [4. Glossary and metric definitions](#4-glossary-and-metric-definitions)
  - [5. Business policies and decisions](#5-business-policies-and-decisions)
  - [6. Domain model](#6-domain-model)
  - [7. Functional requirements](#7-functional-requirements)
  - [8. API contract](#8-api-contract)
    - [8.3 Complete command and response contract](#83-complete-command-and-response-contract)
  - [9. User interface](#9-user-interface)
    - [9.7 Screen-level interaction contract](#97-screen-level-interaction-contract)
  - [10. Business logic details](#10-business-logic-details)
    - [10.7 Lifecycle recovery and delayed execution](#107-lifecycle-recovery-and-delayed-execution)
  - [11. Security and privacy](#11-security-and-privacy)
    - [11.9 Privacy lifecycle, exports and backup copies](#119-privacy-lifecycle-exports-and-backup-copies)
  - [12. Data integrity, transactions, and concurrency](#12-data-integrity-transactions-and-concurrency)
    - [12.2 Transaction, idempotency and recovery contract](#122-transaction-idempotency-and-recovery-contract)
  - [13. Non-functional requirements](#13-non-functional-requirements)
    - [13.3 Operational resilience and security controls](#133-operational-resilience-and-security-controls)
  - [14. Demo mode and PWA](#14-demo-mode-and-pwa)
  - [15. Technical baseline](#15-technical-baseline)
  - [16. Verification and acceptance criteria](#16-verification-and-acceptance-criteria)
  - [17. Delivery milestones](#17-delivery-milestones)
  - [18. Operations](#18-operations)
    - [18.7 Production operations runbook requirements](#187-production-operations-runbook-requirements)
  - [19. Integrations](#19-integrations)
  - [20. AI features policy](#20-ai-features-policy)
  - [21. Risks and mitigations](#21-risks-and-mitigations)
  - [22. Status register and reporting](#22-status-register-and-reporting)
  - [Appendix A — Owner sign-off](#appendix-a--owner-sign-off)
  - [Appendix B — Requirement traceability](#appendix-b--requirement-traceability)
  - [Appendix C — Acceptance tests not tied to a single requirement](#appendix-c--acceptance-tests-not-tied-to-a-single-requirement)
  - [Appendix D — Change history (informational, not requirements)](#appendix-d--change-history-informational-not-requirements)
  - [Appendix E — Version 1.3 traceability and change classification](#appendix-e--version-13-traceability-and-change-classification)
  - [Appendix F — Version 1.4 platform migration and verification](#appendix-f--version-14-platform-migration-and-verification)

---

## Part 1 — Architecture and implementation contract

This part governs how Forge is built: architecture, security, hosting, data integrity, database roles, testing, delivery gates, and agent operation. Part 1 sections use an `A` prefix (`A1` to `A34`), so they cannot be confused with Part 2 section numbers. Sections `A14`, `A16`–`A18`, `A23`, and `A25` moved to Part 2; those numbers are omitted so cross-references stay stable.

### Precedence

Part 1 governs technical method. Part 2 governs business behaviour: functional requirements (`FR-`), business policies (`D-`), acceptance tests (`AC-`), the route map, and the role matrix. Where the parts disagree about business behaviour, Part 2 wins. Where they disagree about technical method, Part 1 wins. Record each conflict in `docs/DECISIONS.md` and stop before building the affected feature. Earlier drafts are superseded and must not be used.

### Where moved sections now live

| Former architecture section number | Now in Part 2 |
|---|---|
| 14. Product goals and default assumptions | Sections 2 and 5 |
| 16. Home page and analytics | Sections 4.1, 9.4, and 10.3 |
| 17. Core modules and workflows | Sections 6 and 7 |
| 18. Member and trainer portals | Sections 3.2 and 7.15 |
| 23. AI and future capabilities | Section 20 |
| 25. Demo data and demo mode | Section 14.1 |

### Initial engineering defaults (confirm before M0/M4)

This specification is self-contained and requires no external source images. The table below lists technical defaults that the engineering team confirms and records in `docs/DECISIONS.md` at the indicated milestone.

| Code | Item | Governing default | Confirm by |
|---|---|---|---|
| OV-01 | Local development ports | Next.js `3000`, ASP.NET Core API `5000` | M0 |
| OV-02 | Integration-test commands | `dotnet test server/tests/Forge.Api.Tests` and `dotnet test server/tests/Forge.Database.Tests` | M2 |
| OV-03 | Node.js LTS pin | Node.js 24 LTS, pinned in `.nvmrc` and `package.json` `engines` | M0 |
| OV-04 | .NET solution and project names | `server/Forge.sln` and projects in section A26.2 | M0 |
| OV-05 | Frontend operating-mode variable | `NEXT_PUBLIC_FORGE_MODE` (`demo` or `server`) | M0 |
| OV-06 | Response-time thresholds | Proposed p95 targets in section A10.2 (owner approval required before M4) | M4 |
| OV-07 | Design token colour palette | Starter semantic tokens in section A24.1 | M0 |

---

### A1. Project objective

Build **Forge**, a professional business-management application for gym and fitness-centre operations. It must be a usable, installable web application with real backend persistence, secure authentication, and role-based authorization.

The application must not be a static mock-up or a frontend-only demonstration presented as a complete product. It must support the agreed workflows end to end, provide clear feedback, and expose limitations honestly.

#### A1.1 Expected operating modes

1. **Demo mode:** provides realistic fictional data and workflows in the browser for evaluation. It must be clearly labelled as demo data and must never call server write endpoints.
2. **Local/server mode:** connects to the ASP.NET Core backend and PostgreSQL database.
3. **Installed PWA mode:** provides an installable application shell and only the offline capabilities that are explicitly implemented and tested.

A demo or offline interface must never pretend that a real payment, booking, attendance event, message, or other server-side action succeeded when it has not reached the authoritative backend.

### A2. Approved technology architecture

#### A2.1 Baseline stack

| Layer | Approved baseline |
|---|---|
| Web framework | Next.js 16.x (active LTS line at the time of this revision), App Router; use a currently supported patched release |
| UI runtime | React version required by the selected supported Next.js 16 release (React 19.x); do not independently force an incompatible React version |
| Language | TypeScript with `strict: true`, `noUncheckedIndexedAccess: true` where practical |
| Rendering | React Server Components by default; Client Components only for browser APIs, interactive controls, and client-side state |
| Styling | Tailwind CSS 4 with design tokens in CSS variables and the documented theme layer |
| Component system | shadcn/ui components built on accessible Radix primitives; components are copied into the repository and must be reviewed/owned by Forge |
| Forms and validation | React Hook Form for complex client forms; Zod for client-side shape validation; ASP.NET Core remains authoritative for all validation |
| Server-state cache | TanStack Query only for interactive client-managed server state that needs refetching, polling, optimistic UI, or cache invalidation; do not duplicate Next.js server rendering caches without a defined policy |
| Tables | TanStack Table for complex sortable/filterable/paginated grids; server-side pagination and filtering remain authoritative |
| Charts | Recharts for standard dashboards; keep chart datasets aggregated and permission-filtered by the API |
| API client | OpenAPI-generated TypeScript types/client (for example `openapi-typescript` plus a typed fetch wrapper); do not manually maintain a second API schema |
| Icons | Lucide |
| Font | Inter, bundled locally, with a system-font fallback |
| Backend | ASP.NET Core 10 Web API (LTS baseline) |
| Backend language | C# |
| Data access | Entity Framework Core 10 with a compatible Npgsql provider |
| Database | PostgreSQL 18 (supported stable baseline) with `btree_gist`; PostgreSQL 19 may be adopted only after Npgsql, EF Core, extension, backup/restore, and migration compatibility tests pass |
| Authentication | Server-issued secure cookies and server-side sessions owned by ASP.NET Core |
| CSRF protection | ASP.NET Core `IAntiforgery`; HttpOnly antiforgery cookie plus request token returned by the session bootstrap endpoint and sent in `X-CSRF-TOKEN` |
| Testing | Vitest (unit/component), Playwright (browser end-to-end), xUnit (.NET domain/API/database), Testcontainers for disposable PostgreSQL, and Storybook for shared component review where useful |
| Runtime | Node.js 24 LTS pinned in `.nvmrc` and `package.json` `engines` (section A26.1); .NET 10 SDK pinned with `global.json` |
| Observability | OpenTelemetry-compatible traces/metrics, structured server logs, correlation IDs, and health/readiness endpoints; exporters are deployment-configurable |
| Packaging/deployment | Docker Compose for the initial deployment: Next.js web server, ASP.NET Core API, PostgreSQL, and HTTPS reverse proxy (Caddy or nginx, chosen in M4) |
| PWA | Web app manifest and service worker with static-shell-only caching rules; use Serwist only after a compatibility spike against the selected Next.js release, otherwise use a minimal standards-based service worker |

Use compatible, supported package versions. Verify exact versions available in the target environment before installation. Record installed versions in `docs/ARCHITECTURE.md` and commit lockfiles. Never use floating `latest` tags in production container images.

#### A2.2 Architecture shape

```text
Browser / Installed PWA
        |
        | HTTPS (single public origin)
        v
Reverse proxy (Caddy or nginx)
        |
        +---- /       -> Next.js 16 App Router (Node.js web server)
        |                  |  Server Components: read-only, request-scoped API fetches
        |                  |  Client Components: interactive UI
        |                  |  Route Handlers: limited web/BFF concerns only; no domain authority
        |                  |
        +---- /api/*  -> ASP.NET Core 10 Web API (authoritative; DB role: forge_app)
                              |
                              v
                       EF Core 10 / Npgsql
                              |
                              v
                  PostgreSQL 18 (private network)
```

The production reverse proxy serves the frontend and forwards `/api/*` requests to the backend under one HTTPS origin. The database remains on a private network and is never exposed directly to the public internet.

#### A2.3 Backend authority

The backend is authoritative for:

- Authentication and session state
- User identity and role/permission checks
- Branch and tenant scope
- Membership and subscription state
- Booking and attendance records
- Invoices, payment allocations, refunds, and financial records
- Inventory and operational transactions
- Audit history and reporting data

The frontend may hide unavailable actions for usability, but UI visibility is not authorization. Every protected API endpoint must independently enforce authorization and branch scope.

### A3. Architecture decisions and boundaries

#### A3.1 Frontend framework

Use Next.js 16 App Router with TypeScript. Organize the frontend by product feature under `client/src/features/`, with route entry points under `client/src/app/`. Use Server Components by default and add `"use client"` only to the smallest interactive boundary that requires browser APIs, event handlers, or client state. Keep API access behind typed adapters in `client/src/lib/api/` and `client/src/lib/data/`; the demo and server adapters must implement the same feature-facing contracts without duplicating business rules.

Next.js Server Components may perform authenticated, read-only data fetching against the ASP.NET Core API. Forward only the current request's required session cookie to the internal API; never place session cookies or private data in shared caches. Set personalized API fetches and pages to an explicit no-store/request-scoped policy unless a reviewed cache design proves tenant/user isolation. Client Components call the same-origin `/api/*` path through the reverse proxy. Next.js Route Handlers may handle narrowly scoped web/BFF concerns (for example, health passthrough or safe proxying) but must not become a second business API, session authority, or transaction layer. Do not use Next.js Server Actions for business mutations in the initial release; submit commands to the ASP.NET Core API so authorization, CSRF, idempotency, auditing, and transaction rules remain centralized.

Use App Router layouts, loading UI, error boundaries, `not-found` pages, and route-level metadata. Direct navigation, refresh, browser Back/Forward, and opening a copied deep link must work for authorized routes.

#### A3.2 Backend framework

Use ASP.NET Core 10 Web API. Separate HTTP endpoints (`Forge.Api`), application commands/queries/transactions (`Forge.Application`), pure domain rules and state machines (`Forge.Domain`), and EF Core/Npgsql persistence (`Forge.Infrastructure`). Validate all inputs on the server.

#### A3.3 Database

Use PostgreSQL as the authoritative relational database with EF Core/Npgsql versioned migrations. Enforce foreign keys, check constraints, exclusion constraints (`btree_gist`), partial unique indexes, transactions, and row-level locking in PostgreSQL—not merely in C# application code.

#### A3.4 Do not introduce competing authorities

Do not create a second independent authentication system, duplicate business database, separate membership ledger, or client-side source of truth. Do not create parallel mechanisms that can disagree about payment, membership, attendance, or authorization state.

#### A3.5 Optional services

Optional integrations must be isolated behind interfaces/adapters and must not be required for core startup. If credentials are absent, core functions must continue normally and Settings must display the integration as `Not connected`.

#### A3.6 Next.js security and cache isolation

- The ASP.NET Core API remains the only authority for authentication, authorization, CSRF validation, branch scope, business validation, audit records, idempotency, and database transactions.
- Next.js Server Components must never use a process-wide/shared cache for authenticated member, trainer, attendance, invoice, payment, refund, assessment, or branch-specific data. Use request-scoped fetches with explicit no-store semantics unless a reviewed cache key includes every relevant authorization dimension and has invalidation tests.
- Never serialize session cookies, antiforgery cookies, secrets, internal connection strings, or unmasked sensitive records into HTML, RSC payloads, client props, logs, or error messages.
- Server-only modules must be marked/imported using Next.js server-only boundaries where supported. Client Components must not import database, secrets, or server-only API modules.
- Every Next.js route and layout must fail closed when the API session is unavailable. Hiding a navigation item is not access control.
- Use Next.js middleware/proxy features only for coarse routing or redirects; never treat them as the final authorization check. ASP.NET Core must re-check every protected API operation.
- Configure security headers at the reverse proxy and/or Next.js layer consistently with Part 1 A6; test CSP against the production build.

#### A3.7 Advanced technology policy

Adopt technologies only when they solve a measured requirement. Do not introduce microservices, Kubernetes, Kafka, Redis, a second ORM, a second database, or a separate identity provider in the initial release. Redis may be proposed later for measured distributed caching or rate-limit coordination, but PostgreSQL and ASP.NET Core remain authoritative. Real-time updates may use ASP.NET Core SignalR only when a named workflow requires them. All optional infrastructure requires an ADR, threat review, operational owner, backup/recovery plan, and measurable acceptance criteria.

### A4. Hosting topology and environment configuration

#### A4.1 Required topology

- **Production:** frontend and API served through one HTTPS origin; API under `/api/*`; PostgreSQL on a private network.
- **Development:** Next.js development server (`http://localhost:3000`); `/api/*` is routed through the local reverse-proxy/dev rewrite to ASP.NET Core (`http://localhost:5000`).
- **Build/preview:** run the production Next.js build and `next start` on port 3000 behind the local reverse proxy. Never expose the development server publicly.

#### A4.2 Local development URLs (OV-01)

| Purpose | Default local URL |
|---|---|
| Development frontend | `http://localhost:3000` |
| Production-like local frontend | `http://localhost:3000` (`next start`) |
| Local backend API | `http://localhost:5000` |

#### A4.3 Configuration and secrets

- Keep secrets in environment variables or a secure secret store.
- Never commit populated `.env` files, passwords, API keys, connection strings, or signing secrets.
- Supply `.env.example` with placeholder values (`REPLACE_LOCALLY`) only.
- Use unique, strong database passwords for both `forge_migrator` and `forge_app` roles (section A8.1).
- Create the first Owner account through the setup flow (section A26.4), never through an environment variable.
- Distinguish client-visible variables (`NEXT_PUBLIC_*` only; never secrets) from server-only variables (`ConnectionStrings__*`, `Forge__*`). Next.js public variables are embedded in the browser bundle at build time; never place credentials, private API URLs that reveal internal topology, or secrets in them.

#### A4.4 Production requirements

Production must use HTTPS, a private database service, persistent database and key storage, secure secret management, controlled migrations, encrypted backups, rehearsed restore procedures, health checks, structured logs, monitoring, and rollback procedures.

### A5. PWA and offline behaviour

#### A5.1 Installability

Provide a valid web app manifest with:

- Application name (`Forge`) and short name (`Forge`)
- Start URL (`/`) and configured scope
- Display mode (`standalone`)
- Theme and background colours aligned to section A24.1
- Required platform icons (192×192, 512×512, maskable, Apple touch icon)

Keep manifest identity stable across releases; document any deliberate change in `docs/DECISIONS.md`.

#### A5.2 Service worker

The service worker must:

- Register only in production/installed builds (not in Next.js development mode).
- Cache only explicitly approved static assets and a non-personalized offline shell (bundled JS/CSS, local Inter font, icons, manifest, `/offline` page). Never cache personalized HTML, React Server Component (RSC) payloads, route responses, session bootstrap responses, or `/api/*` responses.
- Use explicit versioned cache names and delete obsolete caches on activation.
- **Never** cache `/api/*` responses, authenticated payloads, member data, or financial records.
- Show an honest offline notice when navigation or API calls fail without network connectivity.
- Prompt or activate updates cleanly on the next navigation so an open session is never disrupted mid-form.

#### A5.3 Offline data rules

- Demo fixtures run in-memory/session storage strictly in demo mode and are isolated from server mode.
- Server business data must never be copied into browser storage (`localStorage`, `IndexedDB`, Cache Storage) as an offline cache or competing database.
- Offline mode shows the static application shell and an unavailable notice only.
- Offline writes are disabled in the first release (Part 2 section 14.3). Reconsidering queued offline writes requires an approved M5 design covering queuing, deduplication, and conflict reconciliation.

### A6. Authentication, sessions and security

#### A6.1 Authentication and CSRF model

- Use server-issued secure cookies (`HttpOnly`, `Secure` in all non-local environments, `SameSite=Lax`, `Path=/`) backed by server-side session records. Never store reusable credentials or bearer tokens in `localStorage` or `sessionStorage`.
- **CSRF protection:** Use the ASP.NET Core `IAntiforgery` service and its paired cookie/request-token model. The antiforgery cookie is `HttpOnly`, `Secure` in every non-local environment, `SameSite=Lax`, and scoped to `/`. The server calls `GetAndStoreTokens` (or the equivalent supported framework API) during `GET /api/v1/session` and returns the resulting **request token** in the JSON field `csrfToken`; it does not expose the cookie token to JavaScript. The frontend keeps the request token in memory and sends it as `X-CSRF-TOKEN` on every state-changing request (`POST`, `PATCH`, `PUT`, `DELETE`). Refresh the request token after login, logout, session rotation, and any antiforgery-token renewal. The server validates the cookie/request-token pair through `IAntiforgery.ValidateRequestAsync`; do not implement a second, custom token validator. Missing, invalid, or mismatched tokens return `403` with problem type `csrf-validation-failed` (AC-126, AC-131). Safe methods must not mutate business state. Same-origin deployment is required; if cross-origin operation is ever approved, it requires a separate security review and explicit credentialed CORS allowlist.
- Configure and test a strict Content Security Policy (CSP) blocking inline scripts (`script-src 'self'`), `object-src 'none'`, and `frame-ancestors 'none'`.

#### A6.2 Session lifecycle

Sessions are stored in the `sessions` table: `id` (cryptographically random token stored as a SHA-256 hash), `user_id`, `created_at`, `last_seen_at`, `idle_expires_at`, `absolute_expires_at`, `revoked_at`, `revoke_reason`, and `client_summary`.

- Every authenticated request validates both the session row (not revoked, neither idle nor absolute expiry elapsed) and the user's current `security_stamp` and `status == 'active'`.
- The raw session cookie contains at least 256 bits of cryptographically secure randomness; only a SHA-256 hash of the token is stored in the database. Compare token hashes in constant time where application-level comparison is required.
- On successful authentication, create a fresh session token and revoke any pre-authentication/anonymous session identifier; never upgrade an attacker-controlled pre-login session in place. Rotate the session token after authentication, MFA completion, password change, role/permission change, and other privilege elevation.
- Valid requests slide `last_seen_at` and `idle_expires_at` (never exceeding `absolute_expires_at`).
- Logout marks the current session revoked server-side (`revoked_at`, `revoke_reason = 'logout'`) and clears the cookie (AC-128).
- **Bulk revocation:** Password change, account disable, and role change rotate `users.security_stamp` and mark all active sessions for that user revoked in the same transaction (AC-027, AC-028, AC-110).
- Owner accounts can list a user's active sessions and revoke any session individually (FR-ACC-08, AC-111). Session listings expose only safe metadata (created/last-seen time, expiry, coarse client summary), never the cookie or token hash.
- Timeout values follow Part 2 `D-20` until changed by the Owner.
- A session revocation or security-stamp change takes effect on the next request; no cached authorization decision may outlive that check. A revoked session cookie is cleared on the response.

#### A6.3 Password handling

- Hash passwords with Argon2id (or ASP.NET Core Identity's current PBKDF2/Argon2id default if recorded in `docs/DECISIONS.md`).
- Never log or return passwords, temporary passwords after creation, reset tokens, or hashes.
- Enforce `D-21` password policy on the server.
- Users with `must_change_password = true` (FR-ACC-01) may call only `/api/v1/session`, `/api/v1/auth/logout`, and `/api/v1/auth/change-password`; all other business endpoints return `403` with problem type `password-change-required` until the password is changed (AC-056).
- Self-service email password recovery and MFA are not shown as working until implemented (MFA in M4; email recovery in M5).

#### A6.4 Authorization

- Enforce authorization on every protected endpoint via centralized policy attributes/metadata; an automated test fails the build if any non-public endpoint omits a policy declaration (AC-034).
- Enforce `branch_id` scope in the data-access path using the authenticated user's branch assignments, never trusting client-supplied branch IDs (FR-BRN-01, AC-107–AC-109).
- Return `404 Not Found` (not `403`) for out-of-scope object IDs so record existence is not disclosed (Part 2 section 11.3).
- Unknown roles and missing permissions fail closed (AC-033).

#### A6.5 Security baseline

Apply least privilege, parameterized queries only, output encoding, server-side input validation, IP rate limiting on authentication (AC-127), RFC 7807 safe error responses (no stack traces or internal details), dependency vulnerability scanning in CI, secret scanning, and structured audit logging.

### A7. Roles, permissions and branch scope

The five primary roles are **Owner**, **Manager**, **Reception**, **Trainer**, and **Member**.

#### A7.1 Permission principles

- **Owner:** organization-wide administration, financial approvals (refunds, anonymization, retention deletion), staff accounts, audit log, and policy settings.
- **Manager:** operational management, invoicing/voids, reporting, and limited staff management (Reception, Trainer, Member only).
- **Reception:** front-desk member lookup, check-in, enrollment, renewals, bookings, and recording manual payments.
- **Trainer:** own schedule, assigned members, workouts and assessments for assigned members, and updating assigned maintenance tasks.
- **Member:** read-only self-service portal for own membership, invoices, bookings, attendance, workouts, and assessments (self-booking deferred to M5).

These descriptions are a summary only. The authoritative, action-by-action permission matrix is **Part 2 section 3.2**. Implement it as server-enforced policies and cover both allowed and denied cases in automated tests.

#### A7.2 Branch isolation

Even though the first release operates a single branch (`D-03`), every core table carries `branch_id` and every query, command, report, export, and background job enforces branch scope. Cross-branch negative tests (AC-107 to AC-109, AC-118, AC-119) seed two branches in the test database to verify isolation.

### A8. Database, migrations and data integrity

#### A8.1 Migration policy and database roles

- **Two PostgreSQL roles are mandatory** in both production and integration tests:
  1. `forge_migrator` — schema owner used exclusively to run EF Core migrations and database test setup.
  2. `forge_app` — runtime role used by `Forge.Api`. Granted `SELECT, INSERT, UPDATE, DELETE` on mutable operational tables, and granted **`SELECT, INSERT` ONLY (no `UPDATE`, no `DELETE`)** on append-only tables: `payments`, `payment_allocations`, `refunds`, `expenses`, `attendance`, `membership_events`, `lead_activities`, `inventory_movements`, `audit_events`, and `privacy_action_tombstones`. This enforces immutability at the database level (AC-019).
- Create one complete, reviewed initial EF Core migration. Never call `EnsureCreated` in production.
- **PostgreSQL extensions and exclusion constraints:** EF Core Fluent API does not generate `EXCLUDE USING gist` constraints natively. Migrations must explicitly execute `CREATE EXTENSION IF NOT EXISTS btree_gist;` and create all exclusion constraints and partial unique indexes via raw SQL (`migrationBuilder.Sql(...)`) in the migration file, verified by `Forge.Database.Tests`.
- Test all migrations from an empty database. Test an in-place upgrade from a prior schema only if an existing legacy database upgrade is explicitly in scope (section A28).
- Never execute historical SQL fragments as a schema.

#### A8.2 Transactions and concurrency

- Every multi-table business command runs inside a single PostgreSQL transaction.
- Financial commands (payment, allocation, de-allocation, refund, invoice void) lock affected `payments` and `invoices` rows with `SELECT ... FOR UPDATE` in deterministic ID order to prevent deadlocks.
- Booking and cancellation/waitlist commands lock the parent `classes` row with `SELECT ... FOR UPDATE`.
- Check-in locks the `members` row with `SELECT ... FOR UPDATE` while evaluating the duplicate window (`D-08`).
- Inventory movements lock the `inventory_items` row with `SELECT ... FOR UPDATE` while validating non-negative stock (AC-037).
- Owner protection (`D-23`, AC-030) locks active Owner rows (or uses a serializable/advisory lock on the branch) so the last active Owner cannot be disabled or demoted concurrently.
- Retryable commands use the `idempotency_records` table (Part 2 section 12).

#### A8.3 Financial data

Store all monetary amounts as `bigint` integers in the currency's minor unit (for INR, paise) alongside an explicit ISO 4217 `currency` code. Never use floating-point types (`float`, `double`). Preserve immutable financial history: settled payments, allocations, refunds, and expenses are never updated or deleted; corrections use explicit reversal rows with audit traceability.

#### A8.4 Time handling

Store all event instants as `timestamptz` in UTC. Store business calendar dates (membership start/end dates, check-in `gym_day`, invoice issue/due dates, expense dates) as PostgreSQL `date` values derived using the branch's configured IANA time zone (`branches.time_zone`). Never trust the browser's local clock for authoritative event time.

### A9. Testing and integration-test environment

#### A9.1 Required test layers

1. **Domain unit tests** (`Forge.Domain.Tests`): state machines, freeze math, allocation invariants, time-zone boundary logic.
2. **Frontend unit/component tests** (Vitest): formatting, validation, state handling, demo-mode isolation.
3. **API contract & authorization tests** (`Forge.Api.Tests`): positive/negative RBAC, cross-branch isolation, CSRF, rate limiting, `If-Match`, idempotency, RFC 7807 errors.
4. **PostgreSQL database tests** (`Forge.Database.Tests`): clean-DB migration apply, `forge_app` append-only privilege enforcement, `btree_gist` exclusion constraints, concurrent transactions (refunds, bookings, inventory, last-owner).
5. **Browser end-to-end tests** (Playwright): critical workflows, 390 px responsive check, keyboard navigation, PWA offline behaviour, demo zero-write check.
6. **Build, migration, and deployment checks:** CI lint/typecheck/Next.js production build, dependency and secret audits, Docker Compose startup, health/readiness checks, and verification that authenticated pages are not served from a shared cache.

#### A9.2 PostgreSQL integration test wrapper

Provide a reproducible test runner (Testcontainers or `deploy/test/docker-compose.test.yml`) that:

1. Starts a uniquely named disposable PostgreSQL container and volume.
2. Provisions both `forge_migrator` and `forge_app` roles.
3. Applies the complete EF Core migration chain as `forge_migrator`.
4. Starts the API test host connected as `forge_app` with generated test-only credentials.
5. Runs `dotnet test server/tests/Forge.Api.Tests` and `dotnet test server/tests/Forge.Database.Tests` (OV-02).
6. Runs Playwright E2E tests where configured.
7. Captures logs and results, then destroys the disposable container and volumes.
8. Never targets a shared development or production database.

#### A9.3 Test data

Use deterministic, isolated fictional fixtures. Phone numbers in automated tests use a shared fixture list accepted by the test environment's validator configuration. Never run mutation tests against customer data.

#### A9.4 Evidence

Record exact commands, exit codes, environment details, pass/fail/skip totals, and blocked checks in `docs/STATUS.md`. A test not run in the current session is never reported as passed.

### A10. Performance and operational targets

#### A10.1 Planning volumes (governing synthetic dataset)

These single-gym stress volumes are the governing basis for M4 load testing and index design:

- **5,000** members
- **1,500** attendance events per day (~**550,000** rows for 1 year of history)
- **15,000** invoices and **20,000** payment/allocation rows
- **20,000** class bookings per year
- **500** total user accounts (**100** concurrent active sessions under peak load)

Performance datasets must match these volumes, including at least one full year of attendance history.

#### A10.2 Response-time targets (proposed, OV-06)

These targets become contractual once approved by the Owner in `docs/DECISIONS.md` (and Appendix A):

| Operation | Proposed p95 target |
|---|---|
| Member search (`GET /api/v1/members?q=...`) | ≤ 300 ms |
| Check-in member lookup | ≤ 300 ms |
| Overview load (`GET /api/v1/overview`) | ≤ 500 ms |
| Check-in write (`POST /api/v1/check-ins`) | ≤ 500 ms |
| Payment or booking write | ≤ 500 ms |
| 30-day report generation | ≤ 3 s |

Run load tests on reference hardware documented in `docs/ARCHITECTURE.md` against the section A10.1 dataset and record exact concurrency and hardware conditions alongside results (AC-130).

#### A10.3 Performance principles

- Cursor-paginate all lists on the server (max 100 items per page).
- Never load full tables into memory to compute dashboard totals; use indexed SQL aggregates and projections.
- Add explicit indexes for `branch_id`, member search (`pg_trgm` or normalized prefix/exact indexes on name, phone, email, member code), `(branch_id, gym_day)` on attendance, and `(branch_id, status, due_date)` on invoices.
- Avoid N+1 queries.
- Run scheduled expiry, retention, and nightly reconciliation jobs in background workers protected by PostgreSQL advisory locks.

#### A10.4 Reliability and recovery

Proposed defaults pending Owner sign-off in Appendix A: daily encrypted off-host backups, 30-day retention, **RPO 24 hours**, **RTO 4 hours**. Backups are verified via monthly isolated restore rehearsals recorded in `docs/RUNBOOK.md`.

### A11. Logging, audit and observability

- Emit structured JSON logs with a `traceId` / correlation ID on every request.
- Never log passwords, session tokens, CSRF tokens, full phone numbers, full email addresses, or health/assessment data.
- `audit_events` captures actor, role, action, entity type/ID, branch scope, `traceId`, IP address, and **non-sensitive metadata only** (never raw health measures, workout content, or unmasked member PII; see Part 2 section 11.5–11.6).
- Expose `GET /api/v1/health` (liveness + database connectivity check without leaking connection details).

### A12. External providers and optional capabilities

Optional integrations (payment gateways, SMS/WhatsApp/email, AI/LLM services, biometric/door devices, object storage) are **M5 only** and disconnected by default.

#### A12.1 Provider integration rules

- Isolate every provider behind an adapter interface; keep credentials in server-side secret configuration.
- Verify webhook signatures, deduplicate provider events, persist provider references, implement retry/backoff, and reconcile against the ledger.
- Never report success from an unverified client callback or disabled provider.

#### A12.2 Payments

Never mark an invoice paid on an unverified client signal. Before M5, payments are explicitly labelled manual staff records.

#### A12.3 Notifications

Never send external messages until provider configuration, consent tracking, opt-out handling, and delivery-status persistence are approved in M5.

### A13. Installation and platform behaviour

Provide a responsive, installable PWA on modern desktop and mobile browsers (Chrome, Edge, Firefox, Safari, Android Chrome, iOS Safari). Do not claim every browser displays an install prompt, and never represent PWA installation as native biometric hardware, payment terminal, or guaranteed background execution support.

---

### A15. Application navigation and page structure

#### A15.1 Main navigation groups

Organize the staff sidebar around these permission-filtered groups (matching Part 2 section 9.2):

- **Pinned:** Overview
- **Operations:** Members, Attendance, Classes, Announcements
- **Revenue:** Billing, Plans, Renewals, Expenses
- **Growth:** Leads
- **Trainers:** Trainers, Workouts, Assessments
- **Assets:** Inventory, Assets
- **Analytics:** Insights, Reports
- **Administration:** Accounts, Settings, Audit, Retention, Reconciliation
- **Footer:** Signed-in name and role, My account, Sign out

Members use the dedicated `/portal` shell (with read-only schedule access via `/classes`) rather than the staff sidebar.

#### A15.2 Dedicated routes

The canonical route map and role permissions live exclusively in **Part 2 section 9.1**. Rules for all routes:

- Exactly one canonical route per feature; no duplicate aliases.
- Lowercase noun paths with record IDs as the final segment (for example `/members/:id`), except Member/Trainer self-service portal endpoints/routes which never expose user/member IDs in the URL (FR-PRT-03).
- Superseded route names (`/dashboard`, `/payments`, `/bookings`, `/account`) must not be used.

#### A15.3 Navigation behaviour

- Every screen has a stable URL, matching page heading, and predictable Back navigation.
- Direct links, page refresh, and browser Back/Forward work on all authorized routes.
- Preserve list search/filter query parameters in the URL where helpful.
- Show clear loading, empty, error (with retry), and permission-denied states. Zero dead links or placeholder pages.

### A19. Logical data model

#### A19.1 Core entities and architectural enforcement

Full column definitions and state machines live in **Part 2 section 6**. Architecture must enforce:

| Entity | Architecture requirement |
|---|---|
| `branches` | Every core table carries `branch_id`; enforced in data-access layer. Stores `time_zone`, `currency`, `default_country_code`, `financial_year_start_month`. |
| `users`, `sessions` | Server-side hashed session IDs with revocation. `must_change_password` enforced in middleware. `security_stamp` rotates on password change, disable, and role change. |
| `members` | Phone in E.164; partial unique index on `(branch_id, phone) WHERE status <> 'anonymized' AND allow_duplicate_phone = false AND phone IS NOT NULL`. Partial unique index on `(branch_id, legacy_reference)`. Removal is anonymization (`phone`/`email`/`notes` set to `NULL`), never hard delete. |
| `plans`, `plan_versions` | Versions immutable once referenced. Memberships and invoices snapshot price and currency. |
| `memberships`, `membership_events` | Supports `scheduled`, `active`, `frozen`, `cancelled`, `expired`. Overlaps prevented by PostgreSQL `btree_gist` exclusion constraint where `status <> 'cancelled'`. Events table is append-only (`forge_app` insert-only). |
| `freezes` | Requires `planned_resume_date` within plan and branch caps (`D-04`). At most one `scheduled` or `active` freeze per membership (partial unique index). Auto-resumes via daily job. |
| `renewal_follow_ups` | At most one renewal per `previous_membership_id` (unique partial index). At most one open follow-up per membership. |
| `invoices`, `invoice_lines`, `invoice_sequences` | Server-computed totals. Sequential per-branch, per-FY numbering via locked `invoice_sequences`. Immutable after issue; voidable only when net allocations equal 0. |
| `payments`, `payment_allocations`, `refunds` | Append-only (`forge_app` insert-only). `payment_allocations` supports positive allocations and negative de-allocations/reversals. Checked under row locks (`SELECT ... FOR UPDATE`). |
| `classes`, `bookings` | Trainer overlap prevented by `btree_gist` exclusion constraint. `classes` row locked during booking/cancellation. Unique partial index on `(class_id, member_id)` for `booked`/`waitlisted` and on `(class_id, waitlist_seq)` for `waitlisted`. Skipped waitlist rows record `status = 'skipped'` and `skip_reason`. |
| `trainer_assignments` | Partial unique index for at most one open assignment per member. History retained. |
| `attendance` | Append-only. Duplicate window (`D-08`) enforced under per-member row lock. `gym_day` derived in branch time zone. |
| `trainers`, `trainer_availability` | Availability overlaps prevented by `btree_gist` exclusion constraint. |
| `leads`, `lead_activities` | Conversion unique (`converted_member_id` unique when set). Activities append-only. |
| `consents`, `assessments`, `workout_plans`, `workout_plan_versions` | Active consent required before creating assessments; withdrawal hides records immediately. Published workout versions immutable. |
| `inventory_items`, `inventory_movements` | Movements append-only. Quantity derived under item row lock; never negative. |
| `assets`, `maintenance_tasks` | `asset_tag` unique per branch. |
| `expenses` | Append-only. Voids are reversal rows linked via unique `reverses_expense_id`. |
| `announcements` | Audience and publish/expiry window enforced server-side. |
| `audit_events` | Append-only (`forge_app` insert-only). Metadata only—no secrets, no health payloads, no unmasked member PII. |
| `idempotency_records` | Scoped to `(branch_id, user_id, key)`. Stores `request_hash`, status, and response for 24 hours. Payload mismatch returns `409 Conflict`. |
| `reconciliation_incidents`, `deletion_requests`, `settings` | Per-branch operational governance tables. |

#### A19.2 Entities deferred to M5

Documents, staff commissions, referral/reward ledgers, device enrollment/events, payment-provider webhooks, notification delivery logs, credit-based personal-training packages, and nutrition records are excluded until approved in M5.

#### A19.3 Data modelling rules

- Store money as `bigint` minor units with explicit `currency` (section A8.3).
- Enforce foreign keys, check constraints, exclusion constraints, and partial unique indexes in PostgreSQL.
- Use explicit transactions and row locks for shared balances, capacity, stock, and status transitions.
- Preserve immutable history for financial, attendance, membership event, inventory movement, and audit records.

### A20. API contract and transaction rules

The canonical endpoint inventory and request rules live in **Part 2 section 8**. Architectural rules:

- Validate shape, lengths, ranges, enums, CSRF token, authentication, RBAC, and branch scope independently on the server.
- Return RFC 7807 `application/problem+json` errors with `traceId` and never leak stack traces.
- Cursor-paginate all collections (default 25, max 100); reject unknown query parameters with `400`.
- Require `Idempotency-Key` on money, enrollment, renewal, booking, conversion, and import apply commands.
- Require `If-Match` (ETag) on `PATCH` resource updates; return `412 Precondition Failed` on stale versions (AC-125).
- Use explicit command endpoints for actions that write ledger rows, need an idempotency key or belong to a different role (`/void`, `/refunds`, `/renew`). A state change of one record is a named field of its `PATCH` or `PUT` (`freeze`, `stage`, `status`, `suspended`), never an unnamed toggle (owner decision, 2026-12-23).

### A21. Product analytics and reporting

- Compute all insights and reports from authoritative PostgreSQL queries scoped to the user's branch and permissions.
- Every chart, card, and export displays date range, branch scope, filters, unit, source, and limitations.
- Record an audit event for every export containing personal data (FR-RPT-03, AC-117).

### A22. Devices, reminders and provider integrations

All features in this section are **M5 only**. Nothing here is built in M0–M4.

- **Device ingestion:** requires per-device revocable credentials, member mapping, replay protection, offline buffering/reconciliation, clock-skew policy, and manual correction review. Never present a browser simulator as a connected biometric device.
- **Durable reminders:** requires persistent job queue, per-channel consent/opt-out tracking, provider delivery IDs, and retry backoff.
- **Payment providers:** requires webhook signature verification, idempotent ingestion, and ledger reconciliation.

### A24. Design system and interaction quality

#### A24.1 Visual direction and starter tokens (OV-07)

Use a calm, high-legibility operational SaaS interface with restrained neutral surfaces, crisp tabular numerals (`font-variant-numeric: tabular-nums`) for money and counts, and one consistent accent. Baseline starter CSS tokens (all body/label pairings verified ≥ 4.5:1 WCAG 2.2 AA; customize in `docs/DECISIONS.md` at M0 if desired):

```css
:root {
  --color-bg-canvas: #F8FAFC;
  --color-bg-surface: #FFFFFF;
  --color-bg-subtle: #F1F5F9;
  --color-border: #E2E8F0;
  --color-text-primary: #0F172A;
  --color-text-secondary: #475569;
  --color-accent: #1D4ED8;
  --color-accent-hover: #1E40AF;
  --color-success: #15803D;
  --color-warning: #B45309;
  --color-danger: #B91C1C;
  --font-sans: 'Inter', system-ui, -apple-system, sans-serif;
}
```

#### A24.2 Required reusable components

- Application shell, collapsible sidebar, mobile bottom nav, and drawer
- Top bar and global member search
- Page header with predictable Back control
- Metric/stat card (with period, unit, source, limitation metadata)
- Chart frame and exact-value data table with cursor pagination
- Status badge (always icon + text, never colour alone)
- Member identity summary header
- Route-backed drawer, modal, and destructive confirmation dialog (showing consequence and amount)
- Accessible form fields with inline validation states
- Toast notifications, loading skeletons, empty states, and retryable error states

#### A24.3 Accessibility and responsive behaviour

- WCAG 2.2 AA contrast (≥ 4.5:1 normal text, ≥ 3:1 large text and UI boundaries).
- Full keyboard operability with visible focus rings and proper focus trapping/restoration in dialogs and drawers.
- Minimum 44×44 px touch targets on mobile.
- Tested at 390 px (mobile), 768 px (tablet), and 1280 px+ (desktop) with zero horizontal page scroll.

### A26. Rebuild setup on another computer

#### A26.1 Prerequisites

- Node.js 24 LTS, pinned in `.nvmrc` and `package.json` `engines` (OV-03); record exact patch version in `docs/ARCHITECTURE.md`.
- npm (matching Node LTS).
- .NET 10 SDK.
- Git.
- Docker Engine/Desktop with Compose (for PostgreSQL and disposable integration tests).

#### A26.2 Project layout (OV-04)

Create this exact layout in M0. Change only via an ADR in `docs/DECISIONS.md`.

```text
forge/
├── package.json
├── package-lock.json
├── .nvmrc
├── client/                         # Next.js 16 App Router + React + TypeScript
│   ├── src/
│   │   ├── app/                    # App Router layouts, route pages, loading/error states, route handlers
│   │   ├── features/               # Feature modules and feature-level UI/data contracts
│   │   ├── components/             # Shared shadcn/ui-based components owned by Forge
│   │   ├── lib/
│   │   │   ├── api/                # OpenAPI-generated types and typed API transport
│   │   │   ├── data/               # Demo/server adapters and server-only data access
│   │   │   ├── auth/               # Frontend session helpers; backend remains authoritative
│   │   │   └── validation/         # Zod schemas for UX-level validation only
│   │   ├── demo/                   # Demo-only fixtures and in-browser demo adapter
│   │   └── styles/                 # Tailwind v4 entry point and design tokens
│   ├── public/                     # Manifest, icons, approved static assets
│   ├── e2e/                        # Browser tests (Playwright)
│   ├── next.config.ts
│   └── tsconfig.json
├── server/
│   ├── Forge.Api/                  # HTTP endpoints, CSRF, auth, validation
│   ├── Forge.Application/          # Commands, queries, transaction boundaries
│   ├── Forge.Domain/               # Pure business rules and state machines (no I/O)
│   ├── Forge.Infrastructure/       # EF Core, Npgsql, migrations, clock, background jobs
│   ├── Forge.sln
│   └── tests/
│       ├── Forge.Domain.Tests/
│       ├── Forge.Api.Tests/        # Authorization, contract, CSRF, negative tests
│       └── Forge.Database.Tests/   # Migrations, DB roles, constraints, concurrency
├── deploy/
│   ├── docker-compose.yml          # Application, PostgreSQL, HTTPS reverse proxy
│   ├── proxy/                      # Reverse proxy configuration (Caddy or nginx, M4)
│   └── test/                       # Disposable integration-test Compose definition
├── scripts/                        # Seed, reset, backup, and restore helpers
├── docs/
│   ├── FORGE_SPEC.md               # This combined specification
│   ├── ARCHITECTURE.md             # ADRs, installed versions, reference hardware
│   ├── DECISIONS.md                # Owner decisions, defaults used, conflicts
│   ├── ACCEPTANCE.md               # Index of acceptance tests (criteria in Part 2)
│   ├── STATUS.md                   # Honest status register
│   └── RUNBOOK.md                  # Operations, backup, restore, incidents
├── .env.example
└── README.md
```

#### A26.3 Initial setup sequence

1. Verify installed Node 24 LTS, .NET 10 SDK, and Docker versions; pin .NET SDK with `global.json`.
2. Scaffold the section A26.2 layout and lockfiles using the supported Next.js 16 App Router starter.
3. Start local PostgreSQL 18 with `forge_migrator` and `forge_app` roles provisioned.
4. Create local environment files from `.env.example` (never commit populated `.env*` files).
5. Create and apply the initial EF Core migration using `ConnectionStrings__MigrationConnection`.
6. Start `Forge.Api` using `ConnectionStrings__DefaultConnection` (`forge_app` role) on port 5000.
7. Start Next.js in development mode on port 3000 with same-origin `/api/*` routing to `http://localhost:5000`; set `NEXT_PUBLIC_FORGE_MODE=server`.
8. Complete first-run setup using the console setup token, run automated tests, and record exact commands and results in `docs/STATUS.md`.

#### A26.4 Environment variables and first-owner setup

Use placeholders only in `.env.example`:

```dotenv
# Server (.NET / ASP.NET Core)
ASPNETCORE_ENVIRONMENT=Development
ConnectionStrings__DefaultConnection=Host=localhost;Port=5432;Database=forge;Username=forge_app;Password=REPLACE_LOCALLY
ConnectionStrings__MigrationConnection=Host=localhost;Port=5432;Database=forge;Username=forge_migrator;Password=REPLACE_LOCALLY
Forge__SessionIdleMinutes=30
Forge__SessionAbsoluteHours=12

# Frontend (Next.js - public non-secret configuration only)
NEXT_PUBLIC_FORGE_MODE=server
# Server-only internal API URL for authenticated Server Component data reads
FORGE_INTERNAL_API_BASE_URL=http://localhost:5000
```

**First-owner setup flow (`FR-SET-01`):** On first start against an initialized empty database (zero branches), the server generates a cryptographically random one-time `setupToken`, stores only its SHA-256 hash with a 24-hour expiry, and prints the token once to the server console. `GET /api/v1/setup/status` returns `{ "initialized": false }`. The operator submits `setupToken`, branch settings (name, time zone, currency, default country code, financial year start month), and first Owner credentials to `POST /api/v1/setup`. Once completed, the token is invalidated and `/api/v1/setup` permanently returns `409 Conflict` / `404` (AC-053). Owner passwords must never be placed in environment files, shell history, or source control.

#### A26.5 Frontend operating mode (OV-05)

`NEXT_PUBLIC_FORGE_MODE` controls whether the frontend boots the in-browser demo adapter (`demo`) or the real HTTP API client (`server`). It is public configuration, not a secret, and is embedded at build time. Demo mode must completely detach all server write adapters and display the persistent demo banner. Never mix demo and server state. The internal API base URL is server-only and must not use the `NEXT_PUBLIC_` prefix.

### A27. Historical implementation notes — reference only

Earlier prototypes suffered from: full-table loads on dashboard endpoints, freezes that failed to extend expiry, missing settlement/allocation ledgers, incomplete additive SQL scripts, and unimplemented branch isolation/RBAC/MFA. Treat all earlier notes and SQL fragments strictly as warnings—never reuse historical SQL scripts or copy past test counts.

### A28. Delivery milestones and architecture gates

The delivery plan is **Part 2 section 17 (M0 to M5)**. Every milestone must pass both its Part 2 acceptance tests and the architecture gate below before closing.

| Milestone | Scope (summary) | Architecture gate |
|---|---|---|
| M0 Foundation | Repository layout, lockfiles, CI, `.env.example`, PostgreSQL dual-role setup (`forge_migrator`/`forge_app`), initial empty migration, `/health`, auth/CSRF skeleton, app shell, design tokens, typed API client interface | Clean clone builds and passes unit/lint checks. CI passes. `.env.example` reviewed. `STATUS.md` created. OV-01, OV-03, OV-04, OV-05, OV-07 recorded in `DECISIONS.md`. |
| M1 Demo | Core workflow screens (overview, members, enroll, check-in, classes, billing, renewals, plans, trainers, shell/403/404/offline) running on demo adapter + fixtures | All M1 acceptance tests (`AC-043`–`AC-047`, `AC-050`) pass. Demo makes zero server writes. Demo banner visible. Zero server secrets in client bundle. |
| M2 Server core | Setup, accounts, sessions, CSRF, rate limiting, members, trainers & assignments, plans & versions, enrollment, membership lifecycle (scheduled/active/freeze/resume/cancel/expiry job), invoices, manual payments & signed allocations, refunds & voids, check-in, classes, bookings & waitlist skipping, member export, audit log | Initial migration applies to empty DB as `forge_migrator`. App runs as `forge_app` with DB-enforced append-only restrictions. All M2 acceptance tests pass against disposable PostgreSQL (OV-02). Negative RBAC, cross-branch, CSRF, concurrency, and idempotency tests pass. |
| M3 Operations | Leads & conversion, renewal list & follow-ups, workouts & assessments (with consent + withdrawal), expenses (append-only reversals), inventory, assets & maintenance, announcements, insights, reports & exports, CSV import, retention job, reconciliation admin view, read-only member & trainer portals | All M3 acceptance tests (including full-screen UI/accessibility test `AC-141`) pass. Reports reconcile with raw SQL queries. Export scope and audit tests pass. Consent withdrawal and zero-PII audit checks pass. Import idempotency tests pass. `D-25` approved before release. |
| M4 Production readiness | Owner MFA, encrypted backup & isolated restore rehearsal, HTTPS reverse proxy (Caddy/nginx), observability, planning-dataset load test (`AC-130`), backup key recovery (`AC-143`), secret rotation/database interruption (`AC-144`), web security review, migration rollback rehearsal, `RUNBOOK.md` | Restore rehearsal recorded with date/duration. Load test on section A10.1 dataset meets approved section A10.2 targets (`AC-130`); backup key recovery and secret rotation/database interruption tests pass (`AC-143`, `AC-144`). Security findings closed or accepted in writing. Go-live checklist (Part 2 section 18.4) signed. |
| M5 Optional | Member self-booking, credit-based plans, payment gateway, automated reminders, email password reset, biometric/door devices, public booking, documents, commissions, referrals, multi-branch operations, forecasting, AI features, native apps, third-party API | Each feature approved separately with its own requirements, migrations, tests, and disable switch. |

**Exit rule for every milestone:** Every claimed item in `docs/STATUS.md` has fresh command/test evidence from the current session.

**Upgrade migrations:** Required only if an existing legacy database must be upgraded in place. If CSV import (FR-IMP-01) is used instead, record `Not applicable` in `docs/DECISIONS.md`.

### A29. Copy-ready agent instructions

Save `docs/FORGE_SPEC.md` in the repository before pasting this prompt into any IDE or coding agent.

```text
You are the implementation engineer for Forge, a gym business-management application.

GOVERNING DOCUMENTS
- Part 1 of docs/FORGE_SPEC.md (sections A1–A34) governs HOW Forge is built.
- Part 2 of docs/FORGE_SPEC.md (sections 1–22 and Appendices A–C) governs WHAT Forge does, including all FR-, D-, and AC- identifiers, domain schemas, API contracts, and the route map.
- If Part 1 and Part 2 conflict about business behaviour, follow Part 2. If they conflict about technical method, follow Part 1. Record any conflict in docs/DECISIONS.md and stop before building the affected feature.
- Appendix D is historical information only; never implement requirements from it.

FIRST RESPONSE (no code yet)
1. Confirm you read docs/FORGE_SPEC.md (version 1.4).
2. Inspect the repository and installed runtimes (Node 24 LTS, .NET 10 SDK, Docker, PostgreSQL 18) and report exact versions.
3. List any environment blockers, open OV- items, or unapproved D- defaults to record in docs/DECISIONS.md.
4. Confirm the repository layout in Part 1 section A26.2.
5. Present the M0–M5 execution plan with the architecture gate and acceptance-test count for each milestone.
6. List optional M5 providers that remain disconnected.
7. Identify any unresolved Owner decisions and any v1.3 implementation clarifications and v1.4 platform decisions that need a written decision.
8. For each planned feature, map related FR/D/AC IDs, entities/migrations, API DTOs, permissions, UI states, transaction rules, and tests before implementation.
9. Wait for approval before writing code.

RULES FOR EVERY SESSION
1. Preserve existing files; explain any destructive change before making it.
2. Pin all dependencies in lockfiles; never use floating "latest" container tags.
3. Never invent credentials, provider accounts, external services, or test results.
4. Keep secrets out of source control and out of NEXT_PUBLIC_* browser variables.
5. Enforce authentication, CSRF, RBAC, and branch_id scope on the server in the data-access path.
6. Keep demo mode isolated; demo must never call server write endpoints.
7. Store money as bigint minor units with an explicit ISO currency code.
8. Enforce append-only tables (payments, payment_allocations, refunds, expenses, attendance, membership_events, lead_activities, inventory_movements, audit_events) at the PostgreSQL role level (forge_app has SELECT/INSERT only).
9. Never store raw health data, workout content, secrets, or unmasked member PII inside audit_events.
10. Apply versioned EF Core migrations using forge_migrator; include raw SQL for btree_gist exclusion constraints and partial unique indexes; test against an empty disposable PostgreSQL database.
11. Work strictly one milestone at a time; do not start the next milestone until all assigned AC- tests and architecture gates pass.
12. Report any check not executed in the current session as unverified or blocked—never as passed.
13. Never infer missing business rules. Stop and ask for a recorded decision when the specification is silent or contradictory.
14. For lifecycle jobs, implement effective-date catch-up and per-entity reconciliation as defined in Part 2 section 10.7.
15. For CSRF, use the ASP.NET Core IAntiforgery request-token contract in Part 1 section A6.1; do not expose the antiforgery cookie token to JavaScript.
16. For refunds, de-allocate exactly the required amount and follow the examples and invariants in Part 2 sections 8.3 and 10.4.
17. Before a migration, financial workflow, lifecycle change, security change, or milestone closure, show the review evidence required by Part 1 section A34.

STATUS
Maintain docs/STATUS.md using only the labels in Part 2 section 22.1 (implemented, verified, unverified, blocked, future, disconnected) and report results using Part 2 section 22.3.
```

### A30. Required project documentation

- `README.md` — prerequisites, local setup, test commands, and deployment steps.
- `docs/ARCHITECTURE.md` — ADRs, exact installed versions, reference hardware for load testing.
- `docs/DECISIONS.md` — confirmed OV- defaults, D- policy defaults used, and any conflicts resolved.
- `docs/ACCEPTANCE.md` — index mapping `AC-001`–`AC-145` to automated test class/method names.
- `docs/FORGE_SPEC.md` — this specification.
- `docs/RUNBOOK.md` — backups, restore rehearsals, production migrations, owner recovery, incident handling.
- `docs/STATUS.md` — current milestone status register.
- `.env.example` — safe placeholder variables only.

### A31. Required final deliverables

1. Complete source code, lockfiles, and `.nvmrc`.
2. Frontend (`client/`) and backend (`server/`) projects following section A26.2.
3. Versioned EF Core migrations with `btree_gist` exclusion constraints, partial unique indexes, and dual-role (`forge_migrator`/`forge_app`) provisioning script.
4. Server-enforced authentication, CSRF, RBAC, branch scope, and API endpoints.
5. Responsive accessible UI and static-shell PWA manifest/service worker.
6. Automated unit, API, PostgreSQL database, and Playwright browser tests covering `AC-001`–`AC-145`.
7. Docker Compose and HTTPS reverse-proxy configuration (`deploy/`).
8. `.env.example` without secrets.
9. All documentation in section A30.
10. Honest completion report (Part 2 section 22.3) with exact commands, exit codes, and remaining owner sign-offs.

### A32. Acceptance checklist

#### Application and navigation

- [ ] Production build starts using documented commands.
- [ ] Direct links, refresh, and browser Back/Forward work on all supported routes.
- [ ] Responsive layouts work at 390 px, 768 px, and 1280 px+ without horizontal page overflow.
- [ ] Loading, empty, error, and permission-denied states are implemented.
- [ ] No dead links or fake-success interactions exist.

#### Data and workflows

- [ ] Member creation, updates, E.164 normalization, and Owner anonymization work end to end.
- [ ] Membership lifecycle (scheduled, active, freeze/auto-resume, scheduled cancel, expiry job, renewal) enforces all invariants.
- [ ] Attendance deduplication and overrides work under concurrency.
- [ ] Class capacity, trainer overlap, and waitlist eligibility/skipping work under concurrency.
- [ ] Invoices, manual payments, signed allocations/de-allocations, refunds, and voids reconcile cleanly.
- [ ] Append-only expenses, inventory movements, and audit events are DB-enforced (`forge_app` cannot `UPDATE`/`DELETE`).
- [ ] Reports reconcile with raw SQL queries and enforce explicit scope.
- [ ] Load test on the section A10.1 planning dataset meets approved section A10.2 targets (`AC-130`).

#### Security

- [ ] Server-side sessions, `HttpOnly`/`Secure`/`SameSite=Lax` cookies, and `X-CSRF-TOKEN` protection tested.
- [ ] Every protected endpoint declares an authorization policy (verified at build/test time, `AC-034`).
- [ ] Branch scope enforced in queries, commands, reports, exports, and background jobs.
- [ ] No secrets committed or exposed in `NEXT_PUBLIC_*` variables.
- [ ] Service worker caches static shell only; zero business records cached offline.
- [ ] Negative RBAC, cross-branch, CSRF, rate-limit, and `If-Match` tests pass.
- [ ] Sessions revoked on logout, idle/absolute expiry, password change, disable, and role change.
- [ ] `audit_events` stores zero secrets, zero health payloads, and zero unmasked member PII.

#### Database and testing

- [ ] Clean-database migration runs as `forge_migrator`; runtime runs as `forge_app`.
- [ ] Legacy in-place upgrade tested if in scope, otherwise recorded `Not applicable` in `docs/DECISIONS.md`.
- [ ] Integration and database tests run exclusively against disposable PostgreSQL instances.
- [ ] Exact commands, exit codes, and totals recorded in `docs/STATUS.md`.

#### PWA and operations

- [ ] Valid manifest, icons, static-shell service worker, and safe update prompt verified.
- [ ] Encrypted backup and isolated restore rehearsal completed and logged in `docs/RUNBOOK.md`.
- [ ] Health endpoint, structured logs, nightly reconciliation check, and HTTPS reverse proxy operational.

#### Completion report

- [ ] Implemented, verified, unverified, blocked, future, and disconnected items honestly separated.
- [ ] Remaining owner sign-offs and M5 provider prerequisites clearly listed.

### A33. Final implementation principle

Build a trustworthy, durable operational product. Prefer data integrity, clear accounting math, strict server-side authorization, and honest feedback over decorative complexity. Never claim that an unfinished feature, unverified test, or disconnected provider is production-ready.

### A34. Version 1.3 implementation controls

This section adds cross-cutting controls without changing the product scope or replacing existing identifiers. Part 2 remains authoritative for business policy.

#### A34.1 Required design checkpoint before coding a feature

Before implementing any feature, the agent must produce a short feature contract in `docs/FEATURES/<feature>.md` or the milestone plan containing:

1. Related `FR-`, `D-`, and `AC-` identifiers, including tests that prove denial and failure paths.
2. Affected entities, columns, constraints, indexes, migration impact, and append-only implications.
3. API routes, HTTP methods, authorization policies, branch scope, request/response DTOs, validation, error codes, idempotency, and ETag requirements.
4. UI routes, role visibility, loading/empty/error/success states, field validation, destructive-action confirmation, keyboard behaviour, and mobile behaviour.
5. Transaction boundaries, lock order, retry/recovery behaviour, audit event content, and reconciliation impact.
6. Test cases and the exact command that will run them.

If any required behaviour is not defined by this specification, the agent must identify it as an open decision and stop the affected implementation. It must not invent a business rule. The Owner may approve a default through Appendix A and `docs/DECISIONS.md`.

#### A34.2 Mandatory review checkpoints

- **Before schema work:** show the proposed entity/column/index/constraint diff and generated migration SQL; verify append-only permissions and downgrade/forward-recovery strategy.
- **Before financial code:** provide worked examples for allocation, refund, de-allocation, void, and reconciliation; prove every invariant algebraically and with database tests.
- **Before lifecycle code:** provide a transition table, effective-date ordering, missed-job recovery design, and idempotency tests.
- **Before API implementation:** publish the DTO and endpoint contract; do not let frontend types define server authority.
- **Before milestone closure:** attach test command output, migration evidence, security negative tests, and manual UI evidence to `docs/STATUS.md`.
- **Before architecture changes:** create an ADR in `docs/decisions/` (or `docs/DECISIONS.md` if the repository uses the single-file decision log), explain alternatives and consequences, and obtain Owner approval.
- **Before the next milestone:** present the milestone completion report and wait for explicit approval.

#### A34.3 Definition of implementation-ready

A feature is implementation-ready only when its business outcomes, authorization, branch scope, data model, API contract, UI states, failure handling, audit requirements, and proving tests are defined. A screen mock-up or a list of endpoint names alone is not an implementation-ready contract.

#### A34.4 Version and dependency governance

Pin exact package and container image versions in committed lockfiles/manifests. Record the .NET SDK, ASP.NET Core runtime, EF Core, Npgsql provider, PostgreSQL image, Node.js, browser test versions, and migration tool versions in `docs/ARCHITECTURE.md`. Upgrade only through a reviewed change with a clean build, complete test run, migration review, and dependency scan.

#### A34.5 Data and evidence safeguards

Use synthetic or explicitly anonymized fixtures outside production. Never copy production data into a developer workstation, AI coding agent context, issue tracker, test report, or support bundle. Redact PII and secrets from logs and evidence. A green test result is valid only for the exact commit, environment, and command recorded in `docs/STATUS.md`.

---

## Part 2 — Product specification

### 0. How to use Part 2

Part 2 is the product specification. Read Part 1 first, then Part 2.

- **Owner:** review sections 1, 2, 5, and 21, then sign Appendix A.
- **Developer or coding agent:** follow sections 6 to 17 and Appendices B and C. Match each milestone in section 17 with its architecture gate in Part 1 section A28.
- **Agent prompt:** use the single prompt in Part 1 section A29.

### 1. Executive summary

Forge helps a gym owner and staff run daily operations from one application: finding members, checking them in, enrolling and renewing memberships, recording manual payments and refunds, managing trainers and class bookings/waitlists, following up on leads and expiring memberships, and viewing trustworthy operational reports.

Forge is built for a **single gym first**, with a branch-ready relational model. It rests on four principles:

- **Trustworthy numbers.** Every figure states its period, unit, source, and limitations, and reconciles to underlying records.
- **Safe money handling.** Financial tables are append-only at the database level. Manual payments are clearly labelled as staff-entered records, never as bank-verified settlements.
- **Server-enforced access.** Owners, managers, reception staff, trainers, and members see and act only within server-checked role and branch boundaries.
- **Fast daily work.** Common front-desk actions take few clicks with immediate, honest feedback.

---

### 2. Scope

#### 2.1 In scope for the first full release (Milestones M0–M3)

- Single-branch operation with branch-ready data model (`branch_id` on all core tables)
- First-run setup and policy settings
- Five user roles with server-enforced RBAC, session management, and CSRF protection
- Members, E.164 phone normalization, Owner anonymization, and member data export
- Trainers, trainer profiles, availability, and member trainer-assignment history (M2)
- Membership plans, immutable plan versions, enrollment, renewal, freeze/auto-resume, and immediate/scheduled cancellation
- Invoices, sequential per-FY numbering, manual payment recording, signed allocations/de-allocations, Owner-approved refunds, and voids
- Front-desk check-in with duplicate protection and audited overrides
- Class schedule, bookings, capacity, FIFO waitlists with eligibility checks and skip tracking
- Leads with stage state machine, follow-ups, and atomic conversion (M3)
- Renewal list with follow-up outcomes (M3)
- Versioned workout plans and consent-gated assessments with retention job (M3)
- Append-only expenses (reversal voids), inventory movements, assets, and maintenance tasks (M3)
- Audience-targeted announcements (M3)
- Insights, reconcilable reports, and audited exports (M3)
- CSV member import with dry-run preview and idempotency (M3)
- Read-only member portal and trainer portal (M3; see `D-26`)
- Nightly financial reconciliation check and admin incident view (M3)
- Browser-only demo mode with clearly labelled fictional data
- Metadata-only append-only audit log

#### 2.2 Out of scope for the first full release (Milestone M5, separately approved)

- Payment gateway or card processing
- Automated SMS, WhatsApp, or email reminders
- Email-based self-service password reset
- Door access, biometric, or fingerprint hardware
- Public online booking and marketing pages
- Member self-service booking or plan changes
- Credit-based packages and personal-training credits
- Referral, loyalty rewards, and staff commissions
- Document storage and sharing
- Multi-branch operation, branch transfers, and consolidated group reporting
- Forecasting, machine-learning, and AI assistant features
- Native mobile apps and public third-party APIs

#### 2.3 Definition of a usable first release

A fresh machine can clone Forge, run the demo with fictional data, and run all automated tests against disposable PostgreSQL. In server mode, staff sign in and complete every in-scope workflow with server-enforced integrity, and `docs/STATUS.md` honestly reflects what is verified versus future.

---

### 3. Users and roles

#### 3.1 Roles

| Role | Who | Summary |
|---|---|---|
| Owner | Business owner | Full operational, financial, account, audit, retention, and settings authority |
| Manager | Operations manager | Day-to-day operations, invoicing/voids, reports, and managing Reception/Trainer/Member accounts |
| Reception | Front-desk staff | Members, check-in, enrollment, renewals, bookings, leads, and recording manual payments |
| Trainer | Personal or group trainer | Own schedule, assigned members, workouts/assessments for assigned members, assigned maintenance tasks |
| Member | Gym member | Read-only self-service portal for own membership, invoices, bookings, attendance, workouts, and assessments |

Legacy import note: map an imported role named `Admin` to `Owner`. Any unrecognized role value fails closed (AC-033).

#### 3.2 Permission matrix

Key: **RW** read and write; **R** read only; **Own** only records linked to the signed-in user; **Assigned** only members or tasks assigned to the signed-in trainer; **—** no access.

| Area | Owner | Manager | Reception | Trainer | Member |
|---|---|---|---|---|---|
| Overview / dashboard | RW | RW | RW (operational cards only) | Own schedule (via `/portal`) | Own summary (via `/portal`) |
| Members list and profile | RW | RW | RW | Assigned R | Own (via `/portal`) |
| Request member deletion | RW | — | — | — | Own request (D-29) |
| Approve & anonymize member | Yes (section 11.6) | — | — | — | — |
| Enroll and renew | RW | RW | RW | — | — |
| Freeze / resume membership | RW | RW | RW | — | — |
| Cancel membership | RW | RW | — | — | — |
| Check-in | RW | RW | RW | — | — |
| Manual check-in override | RW | RW (with reason) | — | — | — |
| Membership plans and prices | RW | R | R | — | — |
| Classes and bookings | RW | RW | RW | Own classes R | Schedule R; Own bookings R (self-booking M5) |
| Leads | RW | RW | RW | — | — |
| View invoices and payments | R | R | R | — | Own R |
| Create invoices | RW | RW | RW | — | — |
| Record manual payments | RW | RW | RW | — | — |
| Void invoices | Yes | Yes | — | — | — |
| Approve and create refunds | Yes | — | — | — | — |
| Renewal list and follow-ups | RW | RW | RW | — | — |
| Trainers (profiles, availability, assignments) | RW | RW | R | Own profile R | — |
| Workouts and assessments | — (unless assigned trainer, D-24) | — (unless assigned trainer, D-24) | — | Assigned RW | Own R |
| Expenses | RW | RW | — | — | — |
| Inventory | RW | RW | R | — | — |
| Assets | RW | RW | R | — | — |
| Maintenance tasks | RW | RW | R | Assigned R + status update (`in_progress`, `done`) | — |
| Announcements | RW | RW | R | R | R |
| Insights and reports | RW | RW | — | — | — |
| Exports | Yes | Yes (within own scope) | — | — | Own data only (via `/portal`) |
| User accounts & password reset | RW | Create, disable, and reset Reception, Trainer, Member only | — | — | — |
| Session listing & revocation | RW (all users) | Own logout only | Own logout only | Own logout only | Own logout only |
| Settings | RW | R | — | — | — |
| Audit log, Retention deletion, Reconciliation incidents | R / Approve | — | — | — | — |

Rules enforced on top of the matrix:

- No user can change their own role (AC-057).
- Managers cannot create, edit, disable, or reset passwords for Owners **or other Managers** (AC-025, AC-026, AC-060).
- Every API endpoint enforces role and branch scope independently on the server.

---

### 4. Glossary and metric definitions

| Term | Definition |
|---|---|
| Branch | A physical gym location. Single branch in M0–M4 (`D-03`), branch-scoped everywhere. |
| Gym day | A calendar date (`YYYY-MM-DD`) in `branches.time_zone`. All "today" and date-boundary logic uses the gym day, never UTC. |
| Membership | A member's time-based right to access the gym for a date range under one `plan_version`. |
| Plan version | An immutable snapshot of a plan's duration, price, currency, and freeze rules. |
| Freeze | A bounded pause of an active membership (`start_date` to `planned_resume_date`, capped by `D-04`). Access is blocked while active; remaining days are preserved and applied on resume (section 6.4). |
| Invoice | An immutable payment request whose `total_minor` equals the sum of its lines. |
| Payment | An append-only record of money received and entered manually by staff (never bank-verified before M5). |
| Allocation | An append-only signed ledger entry linking a payment to an invoice. Positive values allocate funds; negative values reverse/de-allocate funds (for example during a refund). |
| Refund | An append-only money-out record linked to a payment, approved by the Owner. Any portion covering already-allocated funds writes corresponding negative allocation entries in the same transaction. |
| Void | Marking an invoice `void` when its net allocated amount equals zero (`SUM(allocations) == 0`). |
| Check-in | An append-only attendance event recording member entry (check-out and duration are not tracked in MVP). |
| Lead | A prospective member tracked through stages until `won` (converted to member) or `lost`. |
| Attention list | A transparent, rule-based operational follow-up list (section 10.3), never a machine-learning prediction. |

#### 4.1 Metric definitions

Every displayed number must show its period, unit, source, and limitations.

| Metric | Definition | Source records | Limitations to show |
|---|---|---|---|
| Check-ins today | Successful check-ins where `gym_day = today` | `attendance` | Excludes rejected attempts |
| Active members | Distinct non-anonymized members with an `active` membership covering today's gym day | `memberships` | Counts recorded memberships only |
| Classes today | Non-cancelled classes whose start time falls on today's gym day | `classes` | — |
| Outstanding balance | `SUM(invoice.total_minor - net_allocated_minor)` across all non-void invoices, where `net_allocated_minor = SUM(payment_allocations.amount_minor)` | `invoices`, `payment_allocations` | "As recorded in Forge; not bank-reconciled" |
| Cash collected (period) | `SUM(payments.amount_minor)` in period minus `SUM(refunds.amount_minor)` in period | `payments`, `refunds` | "Manual records; not bank-reconciled" |
| Invoiced (period) | `SUM(invoices.total_minor)` for non-void invoices issued in period | `invoices` | Invoice value is not cash received |
| Renewals due | Active or recently expired memberships within the `D-06` window with no renewal and no scheduled cancellation | `memberships` | Window is configurable |
| Check-in trend | Check-ins per gym day or week | `attendance` | Recorded check-ins only; overrides counted separately |
| Trainer utilization | Booked scheduled class hours divided by available hours in period | `classes`, `trainer_availability` | Shows "Not available" when availability is not configured |
| Lead conversion rate | Leads reaching `won` divided by leads created in the same period | `leads`, `lead_activities` | Small sample sizes flagged |

---

### 5. Business policies and decisions

Status legend: **APPROVED** (signed off by Owner in Appendix A), **PROPOSED** (recommended baseline, pending sign-off), **OPEN** (awaiting Owner decision). For `PROPOSED` and `OPEN` items, the `DEFAULT` applies and its use is recorded in `docs/DECISIONS.md`.

| ID | Topic | DEFAULT (applies until changed) | Status |
|---|---|---|---|
| D-01 | Currency | INR (`bigint` paise), display locale `en-IN`. Stored per record with currency code. No tax/legal rule inferred. | OPEN |
| D-02 | Gym time zone | Required during first-run setup; no production default. Demo uses `Asia/Kolkata`. | OPEN |
| D-03 | Branches | One branch created at setup; `branch_id` enforced on every core table. | PROPOSED |
| D-04 | Freeze length and frequency | Maximum 30 days per freeze (bounded by `planned_resume_date` and the plan version's `max_freeze_days`, whichever is smaller). At most 2 non-cancelled freezes per membership in any rolling 365-day window, counted from `freezes`. | OPEN |
| D-05 | Freeze and expiry | Freezing pauses the expiry clock. On resume (manual or auto-resume on `planned_resume_date`), `end_date = R + remaining_days - 1` (section 6.4). No charge during freeze. A membership cannot be frozen while `scheduled`, if it has a scheduled cancellation, or if any later non-cancelled membership exists for the member; a frozen membership cannot be renewed. | OPEN |
| D-06 | Renewal window | Memberships ending within 14 days (or expired within the last 14 days) with no renewal appear in the renewal list. | OPEN |
| D-07 | Grace period | 0 days. Check-in is blocked after `end_date`. | OPEN |
| D-08 | Duplicate check-in | A second check-in for the same member within 60 minutes is rejected, showing the first check-in's timestamp. | OPEN |
| D-09 | Check-in without active membership | Blocked. Owner or Manager may override with a required written reason; audited. | OPEN |
| D-10 | Unpaid balance and access | Check-in is **not** blocked by unpaid balance; front desk displays a balance warning. | OPEN |
| D-11 | Class booking window | Staff can book up to 14 days ahead. Member self-booking is M5 (`D-26`). | OPEN |
| D-12 | Class cancellation | Cancellations allowed until 2 hours before class start; later cancellations are flagged `late_cancel = true`. No credits restored in MVP (`D-30`). | OPEN |
| D-13 | Waitlist | FIFO by `waitlist_seq`. On cancellation, the first eligible waitlisted member is promoted automatically; ineligible entries are marked `skipped` with a recorded `skip_reason`. Promotions and skips are audited. | OPEN |
| D-14 | Refunds | Owner only. Full or partial up to `payment.amount_minor - total_refunded`. De-allocating invoice payments happens atomically in the refund transaction. | OPEN |
| D-15 | Corrections | Invoices are immutable after issue; mistakes are corrected by voiding (once net allocations = 0) or reversing allocations via refund, then reissuing. | PROPOSED |
| D-16 | Invoice numbering & financial year | Sequential per branch and per financial year (e.g. `INV-2026-000001`), never reused, generated from `invoice_sequences`. Financial year start month required at setup (default `4` for April–March). | OPEN |
| D-17 | Tax | Not calculated in MVP; entered prices are final. Deferred pending owner jurisdiction review. | OPEN |
| D-18 | Price changes | Editing a plan price creates a new immutable `plan_version` applying only to new enrollments and renewals. | OPEN |
| D-19 | Trial memberships | None in MVP. Leads may book a trial class, not a membership. | OPEN |
| D-20 | Session timeout | Idle timeout 30 minutes; absolute lifetime 12 hours. Configurable via settings/env. | APPROVED |
| D-21 | Password policy | Minimum 12 characters; no forced character-class rules; breached-password check where available. | OPEN |
| D-22 | Login lockout | 5 failed attempts within 15 minutes locks the account for 15 minutes; audited. | OPEN |
| D-23 | Owner protection | At least one active Owner must always exist, enforced transactionally. | PROPOSED |
| D-24 | Health and body data visibility | Assessments and workouts visible only to the member and their assigned trainer. Owners and managers cannot read assessments unless they are the assigned trainer; `audit_events` never stores assessment content. | OPEN |
| D-25 | Health and body data retention | Kept 3 years after the member's last membership ends, then flagged by the retention job for Owner-confirmed deletion/anonymization. Requires legal review before M3 release. | OPEN |
| D-26 | Member portal scope | Read-only in M3 (membership, invoices, bookings, attendance, schedule, own workouts/assessments). Member self-booking is M5. | OPEN |
| D-27 | Reminders and messages | Disabled until provider and consent model are approved in M5. | PROPOSED |
| D-28 | Member import | CSV import with mapping, dry-run validation, explicit error listing, and Owner confirmation. | OPEN |
| D-29 | Member data deletion | Members may request export and deletion. Deletion anonymizes personal fields (`NULL` phone/email/notes) while keeping linked financial/attendance records under legal retention; requires Owner approval. | OPEN |
| D-30 | Bookings and credits | MVP plans are time-based only; bookings do not consume credits. Credit plans are M5. | PROPOSED |
| D-31 | Attendance scope | Check-in only in MVP; no check-out or visit duration tracking. | PROPOSED |
| D-32 | Device access hardware | Out of scope until M5 design approval. | PROPOSED |
| D-33 | AI features | None in MVP. Rule-based lists are explicitly labelled as rules. | PROPOSED |
| D-34 | Default country code for phone numbers | Required at setup per branch (e.g. `+91` for India; no value assumed automatically in production). Used only to normalize numbers entered without a country code. | OPEN |

---

### 6. Domain model

#### 6.1 Core principles

- Money stored as `bigint` minor units alongside `currency` (ISO 4217).
- Business calendar dates stored as `date` in the branch time zone; event instants stored as `timestamptz` (UTC).
- **Append-only tables** (`payments`, `payment_allocations`, `refunds`, `expenses`, `attendance`, `membership_events`, `lead_activities`, `inventory_movements`, `audit_events`, `privacy_action_tombstones`): runtime DB role `forge_app` has `SELECT, INSERT` permissions only (no `UPDATE`, no `DELETE`).
- Prices and currencies are snapshotted onto `memberships` and `invoices` at creation.
- State changes occur only via explicit commands, never generic field overwrites.
- Every table carries a primary key, `created_at` (`timestamptz`), and `created_by` where user-initiated.

#### 6.2 Entities

**branches**: `id`, `name`, `time_zone` (IANA string, required), `currency` (ISO 4217, default `INR`), `default_country_code` (required, e.g. `+91`, `D-34`), `financial_year_start_month` (smallint `1..12`, default `4`, `D-16`), `is_default`, `created_at`.

**users**: `id`, `email` (unique, case-insensitive), `password_hash`, `role` (`owner`, `manager`, `reception`, `trainer`, `member`), `status` (`active`, `disabled`), `must_change_password` (boolean, default `false`), `failed_login_count`, `locked_until`, `security_stamp`, `member_id` (nullable, unique when set), `trainer_id` (nullable, unique when set), `mfa_enabled` (boolean, default `false`), `created_at`, `last_login_at`.

**user_branches**: `user_id`, `branch_id` (composite PK).

**sessions**: `id` (SHA-256 hash of random cookie token), `user_id`, `created_at`, `last_seen_at`, `idle_expires_at`, `absolute_expires_at`, `revoked_at`, `revoke_reason`, `client_summary`.

**job_checkpoints**: `id`, `branch_id`, `job_type` (`membership_lifecycle`, `retention`, `reconciliation`), `effective_through_gym_day` (date, nullable), `updated_at`, `last_successful_run_id` (nullable). Unique `(branch_id, job_type)`. Mutable checkpoint updated only after all required work for the effective day is complete.

**job_runs**: `id`, `branch_id`, `job_type`, `started_at`, `completed_at` (nullable), `effective_from_gym_day`, `effective_through_gym_day`, `status` (`running`, `completed`, `partial_failure`, `failed`), `processed_count`, `failed_count`, `safe_error_summary` (nullable). Append-only run history except the active run row may be updated to its terminal state; do not store PII or secrets.

**privacy_action_tombstones** *(append-only)*: `id`, `branch_id`, `target_type`, `target_id` (opaque internal identifier), `action_type` (`anonymize_member`, `delete_assessment`, `withdraw_assessment_consent`, `complete_deletion_request`), `effective_at`, `reason_code` (controlled code, not free text), `created_by`, `created_at`. Contains no name, phone, email, health measurement, or free-text note. Restricted to Owner/authorized privacy operators. Every production action is covered by the continuous encrypted WAL/PITR archive. The tombstone table is included in database snapshots and replayed with WAL; a separate export of tombstones may be retained as a recovery aid, but it does not replace WAL/PITR.

**members**: `id`, `branch_id`, `member_code` (unique per branch), `first_name`, `last_name`, `phone` (nullable E.164), `allow_duplicate_phone` (boolean, default `false`), `duplicate_phone_reason` (nullable, Owner-only), `email` (nullable), `notes` (nullable), `legacy_reference` (nullable), `status` (`active`, `anonymized`), `version` (for ETag/`If-Match`), `created_at`, `anonymized_at`.
- Partial unique index: `(branch_id, phone) WHERE status <> 'anonymized' AND allow_duplicate_phone = false AND phone IS NOT NULL`.
- Partial unique index: `(branch_id, legacy_reference) WHERE legacy_reference IS NOT NULL`.
- Access status is derived from `memberships`, never stored as a separate flag.

**deletion_requests**: `id`, `branch_id`, `member_id`, `requested_by_user_id`, `reason`, `status` (`pending`, `approved`, `rejected`), `reviewed_by_user_id` (nullable), `reviewed_at` (nullable), `created_at`. Partial unique index on `(member_id) WHERE status = 'pending'`.

**trainers**: `id`, `branch_id`, `name`, `specialty`, `phone`, `email`, `status` (`active`, `inactive`), `version`, `created_at`.

**trainer_availability**: `id`, `branch_id`, `trainer_id`, `starts_at` (UTC), `ends_at` (UTC), `created_at`. Check `ends_at > starts_at`. Exclusion constraint (`btree_gist`) preventing overlapping intervals per `trainer_id`.

**trainer_assignments**: `id`, `branch_id`, `member_id`, `trainer_id`, `assigned_from` (date), `assigned_to` (date, nullable), `assigned_by`, `created_at`. Partial unique index on `(member_id) WHERE assigned_to IS NULL` (at most one active assignment). History never deleted.

**plans**: `id`, `branch_id`, `name`, `description`, `active` (boolean), `version`, `created_at`.

**plan_versions**: `id`, `plan_id`, `version_no`, `duration_days` (`> 0`), `price_minor` (`>= 0`), `currency`, `freeze_allowed` (boolean), `max_freeze_days` (`>= 0`), `effective_from` (date), `created_at`. Unique `(plan_id, version_no)`. Immutable once created.

**memberships**: `id`, `branch_id`, `member_id`, `plan_version_id`, `previous_membership_id` (nullable), `start_date`, `end_date` (inclusive last day), `status` (`scheduled`, `active`, `frozen`, `cancelled`, `expired`), `cancel_effective_date` (nullable), `price_minor` (snapshot), `currency` (snapshot), `created_by`, `created_at`.
- Check: `end_date >= start_date`.
- Exclusion constraint (`btree_gist`): no overlapping `daterange(start_date, end_date, '[]')` per `member_id` `WHERE status <> 'cancelled'`.
- Partial unique index on `(previous_membership_id) WHERE previous_membership_id IS NOT NULL` (at most one renewal per prior membership).

**membership_events** *(append-only)*: `id`, `branch_id`, `membership_id`, `event_key` (unique idempotency key for the effective transition), `type` (`created`, `activated`, `freeze_scheduled`, `frozen`, `resumed`, `freeze_cancelled`, `cancel_scheduled`, `cancelled`, `expired`, `renewed`, `correction`), `occurred_on` (gym day), `actor_user_id` (nullable for system jobs), `payload` (JSON, non-PII business metadata only), `created_at`.

**freezes**: `id`, `branch_id`, `membership_id`, `start_date` (gym day), `planned_resume_date` (gym day, required), `remaining_days` (integer, populated when freeze becomes active), `resumed_on` (date, nullable), `new_end_date` (date, nullable), `status` (`scheduled`, `active`, `resumed`, `cancelled`), `reason` (required), `created_by`, `created_at`.
- Check: `planned_resume_date > start_date`.
- Partial unique index on `(membership_id) WHERE status IN ('scheduled', 'active')` (at most one open/scheduled freeze per membership).
- Rolling 365-day freeze count (`D-04`) counts rows with `status <> 'cancelled'`.

**invoice_sequences**: `branch_id`, `financial_year` (integer, e.g. `2026`), `last_number` (integer, default `0`). Composite PK `(branch_id, financial_year)`. Locked with `SELECT ... FOR UPDATE` when issuing an invoice.

**invoices**: `id`, `branch_id`, `member_id`, `membership_id` (nullable), `number` (unique per branch), `issue_date`, `due_date`, `status` (`open`, `partially_paid`, `paid`, `void`), `total_minor` (`>= 0`), `currency`, `void_reason` (nullable), `voided_by` (nullable), `voided_at` (nullable), `created_by`, `created_at`.
- `allocated_minor` = `SUM(payment_allocations.amount_minor)` for the invoice.
- `outstanding_minor` = `0` if `void`, else `total_minor - allocated_minor`.
- Status recalculated inside the transaction whenever any allocation, de-allocation, or void occurs: `open` (`allocated_minor == 0`), `partially_paid` (`0 < allocated_minor < total_minor`), `paid` (`allocated_minor == total_minor`), `void` (allowed only when `allocated_minor == 0`).

**invoice_lines**: `id`, `invoice_id`, `description`, `quantity` (`> 0`), `unit_price_minor` (`>= 0`), `amount_minor` (`>= 0`), `plan_version_id` (nullable). Server enforces `amount_minor = quantity * unit_price_minor` and `invoices.total_minor = SUM(amount_minor)`.

**payments** *(append-only)*: `id`, `branch_id`, `member_id`, `amount_minor` (`> 0`), `currency`, `method` (branch-configurable list; defaults `cash`, `card_manual`, `bank_transfer`, `upi_manual`, `other`), `received_at` (UTC), `external_reference` (nullable), `recorded_by`, `created_at`.
- Partial unique index: `(branch_id, method, external_reference) WHERE external_reference IS NOT NULL`.
- `net_allocated_minor` = `SUM(payment_allocations.amount_minor)` for the payment.
- `refunded_minor` = `SUM(refunds.amount_minor)` for the payment.
- `unallocated_minor` = `amount_minor - net_allocated_minor - refunded_minor` (always `>= 0`).

**payment_allocations** *(append-only)*: `id`, `branch_id`, `payment_id`, `invoice_id`, `amount_minor` (signed integer, `<> 0`: positive allocates, negative de-allocates/reverses), `refund_id` (nullable FK to `refunds.id` when reversing for a refund), `reason` (required when `amount_minor < 0`), `created_by`, `created_at`.
- Invariants enforced under row locks on `payments` and `invoices`:
  - `0 <= invoice.net_allocated_minor <= invoice.total_minor`
  - `0 <= payment.net_allocated_minor <= payment.amount_minor - payment.refunded_minor`

**refunds** *(append-only)*: `id`, `branch_id`, `payment_id`, `amount_minor` (`> 0`), `reason` (required), `approved_by`, `created_by`, `created_at`.
- Total refunds for a payment cannot exceed `payment.amount_minor`.
- If `amount_minor > payment.unallocated_minor`, the same transaction must insert negative `payment_allocations` rows (linked via `refund_id`) totaling at least `amount_minor - payment.unallocated_minor` so `unallocated_minor` never goes negative and affected invoices recalculate `outstanding_minor` and `status` cleanly (AC-123).

**classes**: `id`, `branch_id`, `name`, `trainer_id` (nullable), `starts_at` (UTC), `ends_at` (UTC), `capacity` (`> 0`), `status` (`scheduled`, `cancelled`), `version`, `created_by`, `created_at`.
- Check: `ends_at > starts_at` and `capacity > 0`.
- Exclusion constraint (`btree_gist`): no overlapping `tstzrange(starts_at, ends_at)` per `trainer_id` `WHERE status = 'scheduled' AND trainer_id IS NOT NULL`.

**bookings**: `id`, `branch_id`, `class_id`, `member_id`, `status` (`booked`, `waitlisted`, `skipped`, `cancelled`), `waitlist_seq` (integer, nullable; assigned in transaction when `waitlisted`), `skip_reason` (nullable, required when `status = 'skipped'`), `late_cancel` (boolean, default `false`), `created_by`, `created_at`, `cancelled_at` (nullable).
- Partial unique index on `(class_id, member_id) WHERE status IN ('booked', 'waitlisted')`.
- Partial unique index on `(class_id, waitlist_seq) WHERE status = 'waitlisted'`.

**attendance** *(append-only)*: `id`, `branch_id`, `member_id`, `checked_in_at` (UTC), `gym_day` (date in branch time zone), `source` (`desk`, `manual_override`, `device` [M5]), `recorded_by`, `override_reason` (required when `source = 'manual_override'`), `created_at`. Duplicate check (`D-08`) runs under per-member row lock.

**leads**: `id`, `branch_id`, `first_name`, `last_name`, `phone` (E.164), `email`, `source`, `stage` (`new`, `contacted`, `trial_booked`, `won`, `lost`), `trial_at` (nullable), `follow_up_on` (date, nullable), `owner_user_id`, `lost_reason` (nullable), `converted_member_id` (nullable, unique when set), `version`, `created_at`.

**lead_activities** *(append-only)*: `id`, `branch_id`, `lead_id`, `type`, `note`, `occurred_at`, `actor_user_id`.

**renewal_follow_ups**: `id`, `branch_id`, `membership_id`, `status` (`open`, `closed`), `outcome` (`contacted`, `will_renew`, `declined`, `no_answer`, `not_reachable`, `renewed`), `note`, `follow_up_on` (date, nullable), `created_by`, `created_at`, `closed_at` (nullable). Partial unique index on `(membership_id) WHERE status = 'open'`.

**workout_plans** and **workout_plan_versions**: header (`id`, `branch_id`, `member_id`, `trainer_id`, `title`, `created_at`) and versions (`id`, `plan_id`, `version_no` unique per plan, `content` JSON, `created_by`, `created_at`, `published_at` nullable). Published versions are immutable; edits create a new draft version.

**consents**: `id`, `branch_id`, `member_id`, `purpose` (e.g. `assessments`), `granted_at`, `withdrawn_at` (nullable), `evidence_note`, `recorded_by`, `created_at`.

**assessments**: `id`, `branch_id`, `member_id`, `assessed_on` (date), `assessor_user_id`, `measures` (JSON), `notes`, `consent_id` (required FK), `deleted_at` (nullable, set only via `FR-RET-01` Owner retention deletion), `created_at`. Creation blocked if member has no active (non-withdrawn) consent for `assessments`.

**expenses** *(append-only)*: `id`, `branch_id`, `category`, `amount_minor` (signed non-zero: positive for recorded expense, negative for reversal), `currency`, `expense_date`, `supplier`, `reference`, `reverses_expense_id` (nullable FK to `expenses.id`, unique when set), `reversal_reason` (required when `reverses_expense_id` is set), `created_by`, `created_at`. Original expense row is never mutated (AC-093).

**inventory_items**: `id`, `branch_id`, `name`, `category`, `unit`, `reorder_threshold` (`>= 0`), `supplier`, `unit_cost_minor`, `currency`, `version`, `created_at`. On-hand quantity is derived from `SUM(inventory_movements.delta)`.

**inventory_movements** *(append-only)*: `id`, `branch_id`, `item_id`, `delta` (non-zero integer), `reason` (`received`, `issued`, `damaged`, `count_adjustment`), `note`, `created_by`, `created_at`. Checked under item row lock so on-hand quantity is never `< 0` (AC-036, AC-037).

**assets**: `id`, `branch_id`, `asset_tag` (unique per branch), `name`, `serial_number`, `purchase_date`, `warranty_until`, `location`, `status` (`in_service`, `out_of_service`, `retired`), `version`, `created_at`.

**maintenance_tasks**: `id`, `branch_id`, `asset_id`, `description`, `due_on` (date), `status` (`open`, `in_progress`, `done`), `assignee_user_id` (nullable), `completed_at` (nullable), `version`, `created_by`, `created_at`.

**announcements**: `id`, `branch_id`, `title`, `body`, `audience` (`all_staff`, `trainers`, `members`), `publish_at` (UTC), `expires_at` (UTC, nullable), `version`, `created_by`, `created_at`.

**audit_events** *(append-only)*: `id`, `occurred_at` (UTC), `actor_user_id` (nullable for system jobs), `actor_role`, `action`, `entity_type`, `entity_id`, `branch_id`, `metadata` (JSON: changed field names and non-sensitive business identifiers/values only—**never** secrets, health/assessment payloads, workout content, or unmasked member PII), `request_id`, `ip_address`.

**reconciliation_incidents**: `id`, `branch_id`, `detected_at` (UTC), `category`, `entity_type`, `entity_id`, `details` (JSON, no PII), `status` (`open`, `resolved`), `resolved_by` (nullable), `resolved_at` (nullable), `resolution_note` (nullable).

**settings**: `branch_id`, `key`, `value` (JSON), `version`, `updated_by`, `updated_at`. Composite PK `(branch_id, key)`.

**idempotency_records**: `branch_id`, `user_id`, `key`, `request_hash`, `status` (`in_progress`, `completed`), `response_status` (nullable), `response_body` (nullable), `created_at`, `expires_at` (`created_at + 24h`). Composite PK `(branch_id, user_id, key)`.

#### 6.3 Membership state machine

| From | Event | To | Rule |
|---|---|---|---|
| (none) | Enroll or renew (`start_date > today`) | `scheduled` | No overlap with non-cancelled memberships (DB-enforced) |
| (none) | Enroll or renew (`start_date == today`) | `active` | No overlap with non-cancelled memberships (DB-enforced) |
| `scheduled` | Daily job on `start_date` | `active` | Recorded as `activated` event |
| `scheduled` | Freeze | rejected | Cannot freeze a membership that has not started (AC-122) |
| `active` | Schedule freeze (`start_date > today`) | `active` (freeze row `scheduled`) | Within `D-04` limits; plan allows freezing; no later non-cancelled membership exists; no `cancel_effective_date` set |
| `active` | Freeze today (`start_date == today`) or daily job on freeze `start_date` | `frozen` (freeze row `active`) | Stores `remaining_days = end_date - start_date + 1` |
| `frozen` | Manual resume (`R`) or daily job on `planned_resume_date` | `active` (freeze row `resumed`) | Recalculates `end_date = R + remaining_days - 1` (section 6.4) |
| `active` with any later non-cancelled membership | Freeze | rejected | Prevents resume overlap (`FR-FRZ-03`, `AC-072`, `AC-122`) |
| `frozen` or `scheduled` | Renew | rejected | Resume frozen membership first; cannot chain renewals onto future `scheduled` rows (`FR-REN-05`) |
| `active` or `scheduled` | Schedule cancellation (`cancel_effective_date > today`) | unchanged (with `cancel_effective_date`) | Blocks renewal, freeze, and bookings after `cancel_effective_date` (`FR-CAN-02`) |
| `active`, `scheduled`, or `frozen` | Cancel immediately or daily job on `cancel_effective_date` | `cancelled` | Terminal; cancels open scheduled freezes and future class bookings; sets `end_date = LEAST(end_date, effective_date)` so post-cancellation enrollments never overlap |
| `active` | Daily job after `end_date + grace` | `expired` | Terminal |
| `active` (most recent, no `cancel_effective_date`) or `expired` or `cancelled` | Renew | new `scheduled` or `active` row | Linked via `previous_membership_id`; old row never reactivated |

Terminal states (`cancelled`, `expired`) never change. Any exceptional correction is logged as a `correction` event with a written reason.

#### 6.4 Freeze and resume rule (DEFAULT, D-04 & D-05)

- Every freeze request specifies `start_date` (today or later), `planned_resume_date` (`planned_resume_date > start_date`), and `reason`.
- Requested duration = `planned_resume_date - start_date` days. Must not exceed `MIN(plan_version.max_freeze_days, branch_max_freeze_days)` (default 30 days, `D-04`; `AC-008`).
- At most 2 non-cancelled freezes per membership may have `start_date` within any rolling 365-day window (`AC-122`).
- When the freeze activates on gym day `F` (immediately if `F == today`, or via the daily job if `F > today`), the server records:

$$remaining\_days = end\_date - F + 1$$

- When the freeze resumes on gym day `R` (via manual early resume with `F <= R <= planned_resume_date`, or automatically by the daily job on `R = planned_resume_date`), the server sets:

$$end\_date = R + remaining\_days - 1$$

- **Example:** Membership ends 30 June. Frozen on 1 June (`planned_resume_date` 11 June; 10-day freeze, `remaining_days = 30`). Resumed on 11 June -> new `end_date = 11 June + 30 - 1 = 10 July`. No paid days lost or gained (`AC-007`).
- A freeze is never allowed if any later non-cancelled membership exists for the member (`FR-FRZ-03`, `AC-072`, `AC-122`). A `scheduled` freeze may be cancelled before `start_date` without counting toward the `D-04` limit.

#### 6.5 Member access status (derived)

Displayed status is derived in priority order on today's gym day:

1. `anonymized` if `members.status = 'anonymized'` (excluded from operational lists, `AC-065`)
2. `active` if a membership with `status = 'active'` covers today
3. `frozen` if a membership with `status = 'frozen'` covers today
4. `scheduled` if a future membership with `status = 'scheduled'` exists and none is currently active/frozen
5. `expired` if the most recent membership has ended or been cancelled
6. `none` if the member has never had a membership

---

### 7. Functional requirements

Each requirement maps to one or more acceptance tests in Appendix B.

#### 7.1 Setup and workspace

- **FR-SET-01** First-run setup uses the one-time console `setupToken` to create the branch (name, time zone, currency, default country code `D-34`, financial year start month `D-16`), the first Owner account, and default settings. Setup runs once only; subsequent calls are rejected.
- **FR-SET-02** Owner can edit branch name, time zone, currency, and configurable section 5 policies. Changing the time zone does not rewrite historical `gym_day` values; it is audited and applies only to new records.
- **FR-SET-03** Settings displays every integration's honest state (e.g. `Not connected`) and what configuration is missing.

#### 7.2 Accounts and sessions

- **FR-ACC-01** Owner and Manager (within role limits) can create accounts. A temporary password is generated, shown once, and `must_change_password = true` forces a password change before any business endpoint succeeds.
- **FR-ACC-02** Owner can change any user's role except their own. Manager can create, edit, disable, and reset passwords for Reception, Trainer, and Member accounts only (never Owners or other Managers).
- **FR-ACC-03** Disabling an account revokes all its sessions immediately.
- **FR-ACC-04** Sign-in, sign-out, idle expiry, and absolute expiry follow `D-20`–`D-22`.
- **FR-ACC-05** Account creation, edits, role changes, disables, and password resets are audited with actor and target.
- **FR-ACC-06** Password reset is performed by Owner (any account except self via reset) or Manager (Reception, Trainer, Member only). Self-service email reset is M5.
- **FR-ACC-07** Changing a user's role, changing their password, or disabling their account revokes all active sessions (`401` on next request).
- **FR-ACC-08** Owner can list any user's active sessions and revoke any session individually; audited.

#### 7.3 Members

- **FR-MEM-01** Search by partial name, phone fragment, email, or member code. Meets the proposed 300 ms p95 target (Part 1 section A10.2) on the planning dataset (`AC-130`).
- **FR-MEM-02** Create and edit members. Phone numbers are normalized to E.164 using `branches.default_country_code` (`D-34`) when no country code is supplied; unnormalizable numbers are rejected. Phones are unique per branch unless the Owner explicitly sets `allow_duplicate_phone = true` with a recorded `duplicate_phone_reason`.
- **FR-MEM-03** Member profile displays derived status, current membership dates, current trainer and assignment history, outstanding balance, unallocated credit, last 10 check-ins, upcoming bookings, and membership history.
- **FR-MEM-04** Filter members by derived status (`active`, `frozen`, `scheduled`, `expired`, `none`), trainer, and renewal due.
- **FR-MEM-05** Member data export (JSON or CSV) for the member (via `/portal`) or Owner (`D-29`).
- **FR-MEM-06** Member deletion is an Owner-approved anonymization request replacing personal fields (`first_name`/`last_name` neutral placeholder, `phone`/`email`/`notes` set to `NULL`) while preserving linked financial and attendance records; anonymized members cannot check in, enroll, or book.

#### 7.4 Plans and enrollment

- **FR-PLN-01** Owner creates and edits plans. Price/duration/freeze changes create a new immutable `plan_version`; existing memberships keep their snapshot (`D-18`).
- **FR-PLN-02** Plans display name, duration, price, freeze allowance, and status (`active`/`archived`). Archived plans cannot be selected for new enrollments (`422`) but remain on history.
- **FR-ENR-01** Enrollment is one atomic transaction: create member (if new), create membership, create invoice with line, and write membership and audit events.
- **FR-ENR-02** Enrollment requires `Idempotency-Key`; retries return the original result with no duplicates.
- **FR-ENR-03** Enrollment rejects start dates overlapping any non-cancelled membership and reports the conflicting date range.

#### 7.5 Renewals

- **FR-REN-01** Renewal list (M3) shows memberships ending within `D-06` and recently expired memberships without a renewal or scheduled cancellation, with last follow-up outcome and next follow-up date.
- **FR-REN-02** Renewal creates a new membership starting the day after current `end_date` (or today if already expired) plus one invoice; idempotent per `previous_membership_id`.
- **FR-REN-03** Follow-up outcomes (M3) are recorded with date, user, and note; at most one open follow-up exists per membership. Recording `renewed` never creates a payment.
- **FR-REN-04** Renewal never marks an invoice paid; payment status derives strictly from allocations.
- **FR-REN-05** Frozen or `scheduled` memberships cannot be renewed; blocked with a clear message.

#### 7.6 Freeze, resume, cancellation

- **FR-FRZ-01** Freeze requires `start_date` (today or later), `planned_resume_date`, and `reason`; must respect `plan_version.freeze_allowed`, `max_freeze_days`, and `D-04` (30-day length cap and 2 freezes per rolling 365 days).
- **FR-FRZ-02** Manual resume or daily auto-resume recalculates `end_date` via section 6.4 and writes both old and new end dates to `membership_events`.
- **FR-FRZ-03** A membership cannot be frozen if it is `scheduled`, has a scheduled cancellation, or if **any** later non-cancelled membership exists for the member. At most one open/scheduled freeze exists per membership.
- **FR-CAN-01** Immediate or scheduled cancellation records the effective date and a required reason (1–300 characters, kept on the `membership.cancel` audit event; owner decision 2026-12-24); only Owners and Managers may cancel; never issues automatic refunds (`FR-PAY-04`).
- **FR-CAN-02** Scheduled cancellation keeps the membership `active` until `cancel_effective_date`, blocking renewal, freeze, and bookings starting after `cancel_effective_date`. On `cancel_effective_date`, the daily job marks it `cancelled`, trims `end_date`, and cancels future bookings; audited.

#### 7.7 Check-in

- **FR-CHK-01** Single front-desk search and check-in screen displaying derived status and any unpaid balance warning (`D-10`) before confirmation.
- **FR-CHK-02** Check-in records member, UTC time, `gym_day`, branch, source, and operator.
- **FR-CHK-03** Duplicate check-in within `D-08` (60 minutes) is rejected with the existing check-in's timestamp.
- **FR-CHK-04** Check-in without an active membership covering today is blocked (`D-09`); Owner or Manager may override with a required written reason (`source = 'manual_override'`).
- **FR-CHK-05** Attendance list filters by `gym_day` range and source, and labels incomplete/imported history boundaries explicitly.

#### 7.8 Classes and bookings

- **FR-CLS-01** Staff create classes with name, optional trainer, start/end times (entered in gym time zone, stored UTC), and positive capacity. Trainer overlaps are rejected by DB constraint.
- **FR-CLS-02** Responsive weekly schedule displays trainer, capacity, booked count, and waitlist count.
- **FR-BKG-01** Booking requires an active (or scheduled-to-be-active) membership covering the class date, not cut off by a scheduled cancellation, within the `D-11` window. Staff-only through M4 (`D-26`).
- **FR-BKG-02** Full classes place the member on the waitlist with the next `waitlist_seq` under a `classes` row lock.
- **FR-BKG-03** Repeating a booking for the same member and class returns the existing booking without duplicates.
- **FR-BKG-04** Cancellations within `D-12` (2 hours before start) record `late_cancel = true`.
- **FR-BKG-05** On booked cancellation, the transaction walks `waitlisted` entries by `waitlist_seq ASC`, skipping ineligible members (`status = 'skipped'`, `skip_reason` saved, audited) until an eligible member is promoted to `booked` (audited) or the waitlist is exhausted.
- **FR-BKG-06** Cancelling a class cancels all active/waitlisted bookings, audits each, and returns the affected member list.

#### 7.9 Invoices and payments

- **FR-INV-01** Invoices created from enrollment, renewal, or manual entry; totals computed exclusively on the server from lines; sequential per-branch, per-FY number generated from `invoice_sequences` (`D-16`).
- **FR-INV-02** Invoice list and detail display number, member, dates, total, net allocated amount, outstanding amount (`total_minor - net_allocated_minor`), and status, with status/date/member filters.
- **FR-INV-03** Void allowed only when `net_allocated_minor == 0` (`D-15`); requires a void reason.
- **FR-PAY-01** Staff record manual payments with member, amount, method, received timestamp, optional external reference, and invoice allocations (default: oldest due open invoice first).
- **FR-PAY-02** Overpayments remain as `unallocated_minor` credit visible on the member profile.
- **FR-PAY-03** Payment recording requires `Idempotency-Key`; duplicate submissions return the original payment.
- **FR-PAY-04** Refunds are Owner-only (`D-14`), linked to a payment, require a reason, cannot exceed `payment.amount_minor - refunded_minor`, and atomically write negative `payment_allocations` rows whenever refunding allocated funds, restoring invoice outstanding balances and status (`AC-123`).
- **FR-PAY-05** Payment and refund UI clearly states: `"Recorded manually. Not verified by a bank or payment provider."` A payment confirmed by Razorpay (Pay now, 2026-12-23) says `"Confirmed by Razorpay."` instead.
- **FR-PAY-06** Payments, allocations, and refunds are immutable (DB-enforced). Mistakes are corrected by an Owner refund (with allocation reversal) plus a new correct payment.

#### 7.10 Leads (M3)

- **FR-LED-01** Create and edit leads with E.164 phone, contact details, source, owner, notes, and follow-up date.
- **FR-LED-02** Stage transitions enforce section 7.10.1 and append `lead_activities`.
- **FR-LED-03** Converting a lead atomically creates a member (or links to an existing phone-matched member only after explicit staff confirmation), sets `converted_member_id`, and transitions stage to `won`; idempotent under concurrency.
- **FR-LED-04** Filter leads by stage, source, owner, and follow-up due; funnel counts derive from `lead_activities`.

##### 7.10.1 Lead state machine

`new` → `contacted` → `trial_booked` → `won`. Any open stage may move to `lost` with `lost_reason`. `lost` may reopen to `contacted`. `won` is terminal.

#### 7.11 Trainers (M2), workouts, and assessments (M3)

- **FR-TRN-01** *(M2)* Trainer profiles with specialty, contact details, active/inactive status, availability windows, and assigned members. Inactive trainers cannot be assigned.
- **FR-TRN-02** *(M2)* Assigning a trainer creates a `trainer_assignments` row and closes any prior open row; history is retained and shown on the member profile.
- **FR-WRK-01** *(M3)* Versioned workout plans; publishing locks a version permanently; editing creates a new draft version.
- **FR-ASM-01** *(M3)* Assessments require active consent (`consents.withdrawn_at IS NULL`) and record date, assessor, measures, notes, and `consent_id`. Withdrawing consent blocks new assessments and hides existing assessments from operational views.
- **FR-ASM-02** *(M3)* Server-enforced visibility per `D-24` (assigned trainer and member only; `404` for unauthorized roles including non-assigned Owners).
- **FR-ASM-03** *(M3)* Workout and assessment screens display a non-medical, non-nutrition disclaimer.

#### 7.12 Expenses, inventory, assets (M3)

- **FR-EXP-01** Append-only expenses with category, amount, date, supplier, and reference. Voiding inserts a negative reversal row linked via `reverses_expense_id` with `reversal_reason`; original row is untouched (`AC-093`).
- **FR-STK-01** Inventory items derive quantity from append-only movements, display `in_stock` / `low` / `out` against `reorder_threshold`, and reject movements that would drive quantity below zero.
- **FR-AST-01** Assets store unique per-branch `asset_tag`, serial number, warranty, location, and status; `out_of_service` assets are highlighted.
- **FR-MNT-01** Maintenance tasks track due date, assignee, and status; overdue tasks surface on the overview. Assigned trainers can update task status (`in_progress`, `done`).

#### 7.13 Announcements (M3)

- **FR-ANN-01** Create announcements with audience (`all_staff`, `trainers`, `members`), publish time, and optional expiry; enforced server-side.

#### 7.14 Insights, reports, and exports (M3)

- **FR-INS-01** Insights page displays section 4.1 metrics with period selectors (today, 7 days, 30 days, custom).
- **FR-INS-02** Every chart and table displays period, unit, source, and limitations.
- **FR-RPT-01** Reports for membership status, renewals, invoices & balances, payments & refunds, attendance, class bookings, expenses, accounts by month and the day book, each filterable and exportable.
- **FR-RPT-02** Exports strictly match caller permissions, branch scope, and active filters, noting applied filters in filename and header row.
- **FR-RPT-03** Every export containing personal data (member self-export in M2, reports in M3) writes an audit event with actor, filters, row count, and timestamp.

#### 7.15 Member and trainer portals (M3)

- **FR-PRT-01** Member portal (`/portal`) shows only the signed-in member's summary, membership, invoices/balance, bookings, attendance, workouts, assessments, and self-service data export/deletion request (read-only bookings in M3, `D-26`).
- **FR-PRT-02** Trainer portal (`/portal`) shows the signed-in trainer's schedule, assigned members, assigned maintenance tasks, and workouts/assessments per `D-24`.
- **FR-PRT-03** Portal URLs and `/api/v1/portal/*` endpoints never include mutable member/trainer IDs; identity derives strictly from the server session.

#### 7.16 Import (M3)

- **FR-IMP-01** Three-step CSV member import: upload & column map, dry-run validation preview, and Owner-confirmed apply.
- **FR-IMP-02** Row-level validation errors list exact row numbers and reasons; invalid rows are never silently skipped.
- **FR-IMP-03** Imported members store source ID in `members.legacy_reference`.
- **FR-IMP-04** Re-importing the same CSV matches by `legacy_reference` / `Idempotency-Key` and creates zero duplicates.

#### 7.17 Branch scope

- **FR-BRN-01** Every query, command, report, export, and background job is strictly scoped to the authenticated user's branch assignments; client-supplied branch IDs outside the user's assignments are ignored or rejected (`AC-107`–`AC-109`, `AC-118`, `AC-119`).

#### 7.18 Retention (M3)

- **FR-RET-01** Scheduled retention job identifies records past `D-25` retention (health/assessments) and presents them to the Owner at `/retention` for confirmed deletion/anonymization. Never lists or deletes legally retained financial/attendance records. Every confirmed deletion is audited (`AC-116`).

---

### 8. API contract

#### 8.1 General rules

- Base path: `/api/v1`. JSON only (`camelCase`).
- Session cookie authentication + `X-CSRF-TOKEN` header on all state-changing requests (`POST`, `PATCH`, `PUT`, `DELETE`).
- Every protected endpoint enforces auth, RBAC, and `branch_id` scope server-side.
- Cursor pagination: `?limit=` (default `25`, max `100`) and `?cursor=`, returning `{ "items": [...], "nextCursor": "..." | null }`. Unknown query parameters return `400 Bad Request`.
- `Idempotency-Key` header required on enrollment, renewal, payment, refund, booking, lead conversion, and import apply commands. Same `(branch_id, user_id, key)` with same `request_hash` replays the stored response; different `request_hash` returns `409 Conflict` (`AC-124`); concurrent in-flight key returns `409 Conflict`.
- `If-Match` header (ETag) required on `PATCH` updates; version mismatch returns `412 Precondition Failed` (`AC-125`).
- RFC 7807 `application/problem+json` error format: `{ "type", "title", "status", "detail", "errors": { "field": ["msg"] }, "traceId" }`.
- Business dates use `YYYY-MM-DD`; timestamps use UTC ISO 8601 (`Z`). Money uses integer minor units + `currency`.

#### 8.2 Endpoints

**Health, setup, and session**
- `GET /api/v1/health` *(unauthenticated)*
- `POST /api/v1/setup` *(once only; requires `setupToken`)*
- `GET /api/v1/session` *(also issues/refreshes the HttpOnly antiforgery cookie and returns the request token as `csrfToken`; `initialized` says whether setup has run; `mfa` is the signed-in user's MFA status)*
- `POST /api/v1/auth/login`
- `POST /api/v1/auth/logout`
- `POST /api/v1/auth/change-password`

**Overview and settings**
- `GET /api/v1/overview` *(role-scoped dashboard payload)*
- `GET /api/v1/settings`
- `PATCH /api/v1/settings`

**Accounts and sessions**
- `GET /api/v1/users`
- `POST /api/v1/users`
- `PATCH /api/v1/users/{id}` (`displayName`, `role`, `status`: `"active"` or `"disabled"`; disabling revokes the account's sessions; requires `If-Match`; a role change also needs `currentPassword`)
- `POST /api/v1/users/{id}/reset-password` *(needs `currentPassword`)*
- `GET /api/v1/users/{id}/sessions` *(Owner only)*
- `POST /api/v1/users/{id}/sessions/{sessionId}/revoke` *(Owner only)*

**Members**
- `GET /api/v1/members?q=&status=&trainerId=&renewalDue=&cursor=&limit=`
- `POST /api/v1/members`
- `GET /api/v1/members/{id}`
- `PATCH /api/v1/members/{id}` *(`trainerId` assigns the trainer; requires `If-Match`)*
- `PUT /api/v1/members/{id}/suspension` *(Owner or Manager; `suspended: true` with a reason, or `false`)*
- `GET /api/v1/members/{id}/history`
- `GET /api/v1/members/{id}/export` *(Owner only; Members use `/api/v1/portal/member/export`)*
- `GET /api/v1/members/deletion-requests` *(Owner only)*
- `POST /api/v1/members/{id}/anonymize` *(Owner only; requires approval + reason)*

**Trainers (M2)**
- `GET /api/v1/trainers`
- `POST /api/v1/trainers`
- `GET /api/v1/trainers/{id}` *(includes the availability windows)*

**Plans and memberships**
- `GET /api/v1/plans`, `POST /api/v1/plans`, `PATCH /api/v1/plans/{id}` *(`active: false` archives; requires `If-Match`)*
- `POST /api/v1/plans/{id}/versions`
- `POST /api/v1/enrollments` *(atomic; requires `Idempotency-Key`)*
- `POST /api/v1/memberships/{id}/renew` *(requires `Idempotency-Key`)*
- `PATCH /api/v1/memberships/{id}` *(one of `freeze`: `startDate`, `plannedResumeDate`, `reason`, or `null` to resume; or `autoRenew`)*
- `POST /api/v1/memberships/{id}/cancel`
- `GET /api/v1/renewals?window=&cursor=` *(M3)*
- `POST /api/v1/memberships/{id}/follow-ups` *(M3)*

**Invoices and payments**
- `GET /api/v1/invoices?status=&memberId=&from=&to=&cursor=`
- `GET /api/v1/invoices/{id}`
- `POST /api/v1/invoices/{id}/void`
- `GET /api/v1/payments?memberId=&from=&to=&cursor=`
- `POST /api/v1/payments` *(includes allocations; requires `Idempotency-Key`)*
- `POST /api/v1/payments/{id}/refunds` *(Owner only; includes explicit `deallocations` when refunding allocated funds; requires `Idempotency-Key`)*

**Attendance**
- `POST /api/v1/check-ins` *(with `overrideReason`: Owner or Manager only)*
- `GET /api/v1/attendance?from=&to=&source=&memberId=&cursor=`

**Classes and bookings**
- `GET /api/v1/classes?from=&to=&trainerId=&cursor=`
- `POST /api/v1/classes`, `PATCH /api/v1/classes/{id}` *(`status: "cancelled"` cancels; requires `If-Match`)*
- `GET /api/v1/classes/{id}` *(includes the bookings)*
- `POST /api/v1/bookings` *(staff only through M4; requires `Idempotency-Key`)*
- `POST /api/v1/bookings/{id}/cancel`

**Leads (M3)**
- `GET /api/v1/leads?stage=&source=&ownerId=&followUpDue=&cursor=`
- `POST /api/v1/leads`, `PATCH /api/v1/leads/{id}` *(`stage` moves the lead; requires `If-Match`)*
- `POST /api/v1/leads/{id}/activities`
- `POST /api/v1/leads/{id}/convert` *(requires `Idempotency-Key`)*

**Workouts, consent, and assessments (M3)**
- `GET /api/v1/members/{id}/workout-plans`, `POST /api/v1/members/{id}/workout-plans`
- `POST /api/v1/workout-plans/{id}/versions`, `POST /api/v1/workout-plans/{id}/versions/{versionId}/publish`
- `POST /api/v1/members/{id}/consents`, `POST /api/v1/consents/{id}/withdraw`
- `GET /api/v1/members/{id}/assessments` *(includes the consents)*, `POST /api/v1/members/{id}/assessments`

**Expenses, inventory, assets, announcements (M3)**
- `GET /api/v1/expenses`, `POST /api/v1/expenses`, `POST /api/v1/expenses/{id}/void` *(writes reversal row)*
- `GET /api/v1/inventory`, `POST /api/v1/inventory`, `POST /api/v1/inventory/{id}/movements`
- `GET /api/v1/assets`, `POST /api/v1/assets`, `PATCH /api/v1/assets/{id}`
- `GET /api/v1/maintenance`, `POST /api/v1/maintenance`, `PATCH /api/v1/maintenance/{id}`
- `GET /api/v1/announcements`, `POST /api/v1/announcements`

**Insights, reports, import, audit, retention, reconciliation**
- `GET /api/v1/insights/summary?period=` *(M3; includes the attention list)*
- `GET /api/v1/reports/{name}?from=&to=&format=json|csv` *(M3)*
- `POST /api/v1/imports/members/preview`, `POST /api/v1/imports/{id}/apply` *(M3; requires `Idempotency-Key`)*
- `GET /api/v1/audit?from=&to=&actor=&entity=&cursor=` *(Owner only)*
- `GET /api/v1/retention/due`, `POST /api/v1/retention/confirm-delete` *(M3; Owner only)*
- `GET /api/v1/admin/reconciliation-incidents`, `POST /api/v1/admin/reconciliation-incidents/{id}/resolve` *(M3; Owner only)*

**Portals (M3)**
- `GET /api/v1/portal` *(signed-in Member or Trainer; each receives only its own half, `member` or `trainer`)*
- `GET /api/v1/portal/member/export` *(signed-in Member; audited)*
- `POST /api/v1/portal/member/deletion-request` *(signed-in Member; `D-29`)*

#### 8.3 Complete command and response contract

The route inventory in section 8.2 is the canonical endpoint list. This subsection defines the contract that applies to every route and the minimum DTOs for the state-changing commands. The backend DTO is authoritative; frontend TypeScript types must be generated from or contract-tested against the backend schema. No endpoint may be shipped with an undocumented request or response shape.

##### 8.3.1 Common HTTP and JSON rules

- All routes use `/api/v1`; request and response media type is `application/json`, except CSV download and RFC 9457/7807-style problem responses (`application/problem+json`). Use the framework-supported Problem Details implementation and document its exact schema in OpenAPI.
- JSON property names are `camelCase`. IDs are opaque strings (UUIDs or another documented stable identifier); clients must not parse or construct IDs. Dates are ISO `YYYY-MM-DD`; instants are UTC ISO 8601 with `Z`; money is integer `amountMinor` plus ISO currency. Never send floating-point money.
- Every request has a maximum body size. JSON command bodies default to 1 MiB; CSV import is capped at 5 MiB. Larger bodies require a documented endpoint-specific exception and a security review.
- Reject unknown JSON properties on command DTOs unless the DTO explicitly permits extension data. Reject missing required fields, invalid enum values, invalid dates, invalid numeric ranges, and overlong strings with `422 Unprocessable Content`. Malformed JSON returns `400`.
- Use `201 Created` for resource creation, with a `Location` header where a canonical resource URL exists; `200 OK` for successful reads/commands returning a representation; `204 No Content` only when no response body is defined. Never return a success status for a partially completed multi-table command.
- List responses use `{ "items": [], "nextCursor": null }`. A cursor is opaque, tamper-resistant, bound to the query/filter/sort/branch, and uses a stable deterministic ordering with a unique tie-breaker and a first-page high-water mark/snapshot boundary. Rows created after the first page are excluded from that traversal and appear on a refresh. Invalid, expired, or filter-mismatched cursors return `400`.
- Every list endpoint has a documented allowlist of filters and sort fields. Unknown filters/sort keys return `400`; the server applies branch scope before filtering, counting, sorting, pagination, and export.
- `GET` and `HEAD` are side-effect free except security/session telemetry and last-seen session bookkeeping. Business state changes require the documented command method.
- `PATCH` requires `If-Match` with the current strong ETag. A missing precondition returns `428 Precondition Required`; a stale ETag returns `412 Precondition Failed`. A successful update increments the entity version and returns a new ETag. Commands that change state through `POST` still perform server-side concurrency checks and do not rely on ETags alone.
- Idempotency is required for the commands listed in 8.1. The key is scoped to `(branch_id, user_id)`, retained for at least 24 hours, and associated with a canonical hash of the normalized request body and command route. A replay with the same hash returns the original status/body; a different hash returns `409`.
- All authenticated routes return `401` for no valid session. Authenticated but insufficient role/permission returns `403`, except out-of-branch or inaccessible object identifiers return `404`. Business-rule conflicts return `409`; validation errors return `422`; stale ETags return `412`; rate limiting returns `429`.

##### 8.3.2 Standard error contract

Every error response uses `application/problem+json` and contains:

```json
{
  "type": "https://forge.invalid/problems/validation-error",
  "title": "Validation failed",
  "status": 422,
  "detail": "One or more fields are invalid.",
  "instance": "/api/v1/enrollments",
  "errors": { "startDate": ["Must be today or a future gym day."] },
  "traceId": "opaque-correlation-id"
}
```

`type` is a stable machine-readable problem identifier. `detail` must not disclose secrets, SQL, stack traces, internal hostnames, or the existence of out-of-scope records. `errors` is omitted when there are no field-level errors. The server logs the same `traceId` with redacted diagnostic context.

##### 8.3.3 Command DTOs and outcomes

The following fields are required unless marked optional. Server-generated fields (`id`, `branchId`, audit fields, totals, statuses, sequence numbers, and timestamps) are never accepted as authoritative client input.

| Command | Request body contract | Success result |
|---|---|---|
| `POST /auth/login` | `{ "email": string, "password": string }` | `200`: `{ "user": { "id", "displayName", "role", "permissions" }, "csrfToken": string, "expiresAt": instant }`; generic failure message for unknown email/incorrect password/locked account. |
| `POST /setup` | `{ "setupToken": string, "branch": { "name", "timeZone", "currency", "defaultCountryCode", "financialYearStartMonth" }, "owner": { "displayName", "email", "password" } }` | `201`: `{ "branch": { "id", "name" }, "owner": { "id", "email" } }`; token is single-use and never echoed. |
| `POST /members` | `{ "firstName": string, "lastName": string, "phone": string|null, "email": string|null, "notes": string|null, "legacyReference": string|null, "allowDuplicatePhone": boolean, "duplicatePhoneReason": string|null }` | `201`: member projection with `id`, `memberCode`, normalized contact values, derived `accessStatus`, `version`; duplicate override is Owner-only and reason-required. |
| `PATCH /members/{id}` | Only editable member profile fields and `trainerId`; `If-Match` required. `status`, `branchId`, `memberCode`, `version`, and derived status are forbidden. | `200`: updated member projection and new ETag. |
| `POST /plans/{id}/versions` | `{ "durationDays": integer, "priceMinor": integer, "currency": ISO-4217, "freezeAllowed": boolean, "maxFreezeDays": integer, "effectiveFrom": date }` | `201`: immutable plan-version snapshot; server assigns `versionNo`. |
| `POST /enrollments` | `{ "member": { member-create fields }, "planVersionId": string, "startDate": date, "trainerId": string|null }` | `201`: `{ "member": memberProjection, "membership": membershipProjection, "invoice": invoiceProjection }`; all three are created atomically. |
| `POST /memberships/{id}/renew` | `{ "planVersionId": string, "startDate": date|null }`; null/omitted start uses the rule in 10.2. | `201`: `{ "membership": membershipProjection, "invoice": invoiceProjection }`; one renewal per previous membership. |
| `PATCH /memberships/{id}` | Exactly one of `{ "freeze": { "startDate": date, "plannedResumeDate": date, "reason": string } }`, `{ "freeze": null }` (resume; the date is the current branch gym day) or `{ "autoRenew": boolean }`. | `200`: `{ id, status, endDate, autoRenew, freeze }`; a freeze changes the membership's state only from its start date. |
| `POST /payments` | `{ "memberId": string, "amountMinor": positive integer, "currency": ISO-4217, "method": enum, "receivedAt": instant|null, "externalReference": string|null, "allocations": [{ "invoiceId": string, "amountMinor": positive integer }] }`; allocations may be omitted for oldest-due-first allocation. | `201`: payment, allocation summary, `unallocatedMinor`, and affected invoice projections. |
| `POST /payments/{id}/refunds` | `{ "amountMinor": positive integer, "reason": non-empty string, "deallocations": [{ "invoiceId": string, "amountMinor": positive integer }] }`; Owner only. | `201`: refund projection, negative allocation entries, updated affected invoices, remaining refundable amount, and unallocated amount. |
| `POST /check-ins` | `{ "memberId": string, "source": "desk" }` | `201`: attendance projection plus member access/balance warning; no client-supplied `gymDay`, operator, or override. |
| `POST /check-ins` (override) | `{ "memberId": string, "overrideReason": non-empty string }` | `201`: attendance projection with server-set `source="manual_override"`; Owner/Manager only. |
| `POST /bookings` | `{ "classId": string, "memberId": string }` | `201`: booking projection with `booked` or `waitlisted` status decided by server; no client-supplied waitlist sequence. |
| `POST /imports/members/preview` | Multipart CSV file plus mapping configuration; maximum 5 MiB; no writes to member tables. | `200`: import preview ID, detected columns, row counts, row-level errors/warnings, and expiry. |
| `POST /imports/{id}/apply` | `{ "confirm": true, "expectedValidRowCount": integer }`; Owner/Manager per role matrix, explicit confirmation. | `200`: created/updated/skipped counts and row-level result summary; idempotent. |

##### 8.3.4 Read projections

- List endpoints return only fields needed by the corresponding screen. Detail endpoints may return a richer projection but must still apply role, assignment, consent, and branch restrictions field by field.
- Member list projection: `id`, `memberCode`, `displayName`, masked/normalized phone according to role, derived `accessStatus`, current membership dates, trainer display name, `outstandingMinor`, currency, and `version`. Search results must not expose notes or sensitive assessments. Trainers get no phone, email or profile notes in any member read, and their search matches on name and code only (owner decision, 2026-12-23).
- Member detail projection: profile fields, current and historical memberships, invoices/payments summary, last 10 attendance entries, upcoming bookings, trainer assignment history, and permitted activity history. Assessments/workouts are returned only through the dedicated consent/assignment-protected routes.
- Invoice projection: `id`, `number`, `issueDate`, `dueDate`, `status`, `totalMinor`, `allocatedMinor`, `outstandingMinor`, `currency`, immutable line snapshots, and version. Values are computed server-side.
- Payment projection: `id`, `memberId`, `amountMinor`, `refundedMinor`, `netAllocatedMinor`, `unallocatedMinor`, `currency`, `method`, `receivedAt`, and linked allocation/refund history. Never describe manual entries as provider-verified.
- Booking projection: `id`, `classId`, `memberId` (masked for users without permission), `status`, `waitlistPosition` (derived), `lateCancel`, and timestamps.
- Every report/export has a documented column list, filter list, role, branch scope, timezone interpretation, and audit event. CSV values beginning with `=`, `+`, `-`, or `@` must be escaped to prevent spreadsheet formula injection.

##### 8.3.5 OpenAPI and contract verification

Generate an OpenAPI document from the running API and commit a reviewed snapshot. Every route in section 8.2 must appear with operation ID, summary, auth requirement, role/policy, branch-scope behaviour, request schema, success schema, error responses, pagination/filter allowlist, idempotency/ETag requirements, and examples. CI compares the snapshot and fails on unreviewed breaking changes. The frontend client must compile against the contract and integration tests must validate representative request/response payloads.

#### 8.4 Example command: enrollment

```http
POST /api/v1/enrollments
Idempotency-Key: 6f1c2d4e-0b8a-4e2f-9c1d-3a5b7e9f0a12
X-CSRF-TOKEN: <token>
Content-Type: application/json

{
  "member": {
    "firstName": "Example",
    "lastName": "Member",
    "phone": "+919000000001",
    "email": "member@example.com"
  },
  "planVersionId": "pv_existing_id",
  "startDate": "2026-12-01",
  "trainerId": null
}
```

Response `201 Created`:

```json
{
  "member": { "id": "m_123", "memberCode": "M-000123" },
  "membership": { "id": "ms_456", "startDate": "2026-12-01", "endDate": "2027-02-28", "status": "active" },
  "invoice": { "id": "inv_789", "number": "INV-2026-000042", "totalMinor": 250000, "currency": "INR", "status": "open" }
}
```

#### 8.5 Example command: refund with de-allocation

```json
{
  "amountMinor": 250000,
  "reason": "Duplicate manual entry by reception",
  "deallocations": [
    { "invoiceId": "inv_789", "amountMinor": 250000 }
  ]
}
```

The server first calculates the payment's current unallocated amount and remaining refundable amount. It rejects the command if the refund exceeds the remaining refundable amount or if the deallocation sum is not exactly the excess above unallocated credit. It locks the payment and all listed invoices in deterministic order, inserts the `refunds` row and linked negative `payment_allocations` rows, recalculates each invoice, verifies the invariants in sections 6.2 and 10.4, and commits atomically. If any validation or write fails, no refund or deallocation persists.

---

### 9. User interface

#### 9.1 Route map

Every screen has one canonical URL, a matching heading, and survives refresh.

| Route | Purpose | Roles |
|---|---|---|
| `/login` | Sign in | All |
| `/setup` | First-run setup (disabled after completion) | Initial only |
| `/overview` | Staff daily dashboard | Owner, Manager, Reception |
| `/members` | Member list and search | Owner, Manager, Reception, Trainer (assigned) |
| `/members/new` | Enroll and pay: new member, existing member or lead | Owner, Manager, Reception |
| `/leads/new` | New enquiry | Owner, Manager, Reception |
| `/members/:id` | Member profile | Owner, Manager, Reception, Trainer (assigned R) |
| `/members/:id/history` | Membership and event history | Owner, Manager, Reception |
| `/members/import` | CSV import (M3) | Owner, Manager |
| `/enroll` | Enrollment wizard | Owner, Manager, Reception |
| `/attendance` | Check-in and attendance list | Owner, Manager, Reception |
| `/classes` | Weekly schedule | Owner, Manager, Reception, Trainer (own), Member (read-only) |
| `/classes/new` | Create class | Owner, Manager, Reception |
| `/classes/:id` | Class detail, bookings, waitlist, skipped log | Owner, Manager, Reception, Trainer (own R), Member (read-only) |
| `/renewals` | Renewal list and follow-ups (M3) | Owner, Manager, Reception |
| `/billing` | Invoices and payments list | Owner, Manager, Reception |
| `/billing/invoices/:id` | Invoice detail | Owner, Manager, Reception |
| `/billing/payments/:id` | Payment detail and Owner refunds | Owner, Manager (view), Reception (view), Owner (refund) |
| `/plans` | Membership plans and versions | Owner (edit), Manager and Reception (view) |
| `/leads` | Lead list and funnel (M3) | Owner, Manager, Reception |
| `/leads/:id` | Lead detail and conversion (M3) | Owner, Manager, Reception |
| `/trainers` | Trainer directory (M2) | Owner, Manager, Reception (view) |
| `/trainers/:id` | Trainer profile, availability, schedule (M2) | Owner, Manager, Trainer (own) |
| `/workouts` | Workout plans (M3) | Trainer (assigned RW), Member (own R) |
| `/assessments` | Assessments and consent (M3) | Trainer (assigned RW), Member (own R) |
| `/expenses` | Expenses (M3) | Owner, Manager |
| `/inventory` | Inventory items and movements (M3) | Owner, Manager, Reception (view) |
| `/assets` | Assets and maintenance (M3) | Owner, Manager, Reception (view), Trainer (assigned maintenance) |
| `/announcements` | Announcements (M3) | Owner, Manager (RW); Reception, Trainer, Member (R) |
| `/insights` | Metrics and charts (M3) | Owner, Manager |
| `/reports` | Report builder and exports (M3) | Owner, Manager |
| `/accounts` | User accounts and session management | Owner, Manager (limited) |
| `/settings` | Workspace and policy settings | Owner (edit), Manager (view) |
| `/audit` | Metadata audit log | Owner |
| `/retention` | Health data retention review & deletion (M3) | Owner |
| `/admin/reconciliation` | Financial reconciliation incidents (M3) | Owner |
| `/portal` | Member or Trainer self-service home (M3) | Member, Trainer |
| `/offline` | Static offline notice | All |
| `/403`, `/404` | Forbidden and not-found pages | All |

#### 9.2 Navigation groups

Sidebar items appear only for permitted roles (convenience only; never authorization):

- **Pinned:** Overview
- **Operations:** Members, Attendance, Classes, Announcements
- **Revenue:** Billing, Plans, Renewals, Expenses
- **Growth:** Leads
- **Trainers:** Trainers, Workouts, Assessments
- **Assets:** Inventory, Assets
- **Analytics:** Insights, Reports
- **Administration:** Accounts, Settings, Audit, Retention, Reconciliation
- **Footer:** Signed-in name and role, My account (change password), Sign out

#### 9.3 Page requirements

- Page heading matching the route's purpose and predictable Back button on detail pages/drawers.
- Explicit loading, empty, error (with retry), and success states.
- Clear action feedback (`Saving…` -> confirmation or field-specific error).
- Full keyboard operability with visible focus rings; zero horizontal page scroll at 390 px width.

#### 9.4 Overview page

Ordered layout for staff (`/overview`):

1. Title, gym name, current gym day, and primary **Enquiry** action (if permitted).
2. Four summary cards: check-ins today, active members, classes today, outstanding balance (labelled `"As recorded"`).
3. Task list: renewals due, follow-ups due today, unpaid invoices > 7 days overdue, overdue maintenance tasks.
4. Recent activity: latest payments and check-ins filtered by permission.
5. Quick shortcuts: Check-in, Enroll and pay, Record payment, Leads.

Charts belong exclusively on `/insights`.

#### 9.5 Mobile layout

- Compact top bar (Back, title, search, menu drawer trigger).
- Bottom bar for front-desk shortcuts: Overview, Members, Check-in, Classes, More.
- Accessible menu drawer and route-backed drawers restoring the list URL on close (`AC-045`).
- Tables collapse to cards or scroll horizontally within their own container (`AC-047`).

#### 9.6 Forms & status display

- Inline validation on blur and submit; preserve user input on failed save.
- Destructive actions (void, cancel, anonymize, refund, retention delete) require a confirmation dialog stating consequence and exact amount/count.
- Status badges always combine icon + text (never colour alone) at WCAG 2.2 AA contrast.

---


#### 9.7 Screen-level interaction contract

This section supplements the route map and common page rules. It does not add new business capabilities. Every screen must implement the states and behaviours below using the role matrix and API projections.

| Screen family | Required fields/controls | Required states and interactions |
|---|---|---|
| List/search screens (members, trainers, leads, invoices, payments, inventory, assets) | Search box, permitted filters, sort control where relevant, clear-filters action, pagination/load-more | Debounce text search by 250–400 ms; cancel stale in-flight searches; show active filter chips; preserve filters in URL query parameters; show result count only when server returns it; stable sorting; explicit no-results and no-data states. |
| Member profile | Profile summary, derived access status, current membership, balance, trainer, attendance, bookings, history | Separate tabs/sections; never render assessment/workout content in generic profile payload; show incomplete-history notice where applicable; destructive/anonymize actions only to Owner with confirmation and reason. |
| Enrollment/renewal | Member selection/create, plan version, start date, trainer assignment where allowed, invoice preview | Show price/currency and inclusive end date before confirmation; prevent duplicate submission; preserve entered values on validation failure; display final server-calculated dates and invoice number after success. |
| Check-in | Member/member-code search, candidate confirmation, check-in action | Show derived membership status and unpaid-balance warning before submit; distinguish duplicate-window rejection, no-active-membership rejection, and permitted override; show exact prior check-in time; disable repeat submit while pending. |
| Billing | Invoice/payment search, invoice details, manual payment form, Owner refund action | Show all amounts in currency; show payment source as manual; display allocation and refund history; refund confirmation shows requested amount, unallocated credit consumed, invoice deallocations, and resulting invoice balances. |
| Classes/bookings | Calendar/week view, date navigation, class detail, capacity/booked/waitlist counts | Render timezone-local times; show cancelled class distinctly; prevent actions after policy cutoff; show FIFO waitlist result and skip reason to permitted staff; no member self-booking in M3. |
| Reports/exports | Report type, date range, permitted filters, format | Validate date range; show timezone and applied filters; confirm large/exported personal data; show generated/expired state; audit every export; never silently truncate rows. |
| Settings/accounts/audit | Role-limited forms, version-aware updates, filters | Use ETags for edits; show session revocation effect; mask sensitive values; never display secrets after saving; audit policy changes. |

Additional interaction rules:

- Forms identify required fields in text, not colour alone. Validate syntax on blur and all business rules on submit. Server errors map to field-level messages where possible; preserve non-sensitive form input after failure.
- Search, filters, sort, and page cursor are URL-addressable where the screen is a list. Refresh and browser Back/Forward restore the same list state without stale data.
- Use a confirmation dialog for irreversible or financially material actions. It must state the object, exact amount/count, and consequence; the final action button must name the action (for example, `Refund ₹500.00`) rather than generic `OK`.
- Loading controls prevent duplicate submissions but do not replace server idempotency. Success notifications must follow a confirmed server response, never optimistic success for financial or membership state changes.
- Tables provide accessible column headers, row actions with accessible names, empty-state guidance, and responsive card presentation at narrow widths. Keyboard users can reach every action and dismiss dialogs with Escape unless a critical confirmation is in progress.
- Charts include text summaries or accessible data tables; chart colours are not the only way to encode series or status.
- All screens must be tested at 390 px, 768 px, and 1280 px widths, at 200% zoom, and with keyboard-only navigation.

### 10. Business logic details

#### 10.1 Check-in procedure

1. Resolve member by search or member code. Reject immediately if `status = 'anonymized'`.
2. Compute today's `gym_day` in `branches.time_zone`.
3. Lock the `members` row (`SELECT ... FOR UPDATE`).
4. Reject if a check-in exists within the `D-08` window (60 min), returning the earlier timestamp.
5. Reject if no membership with `status = 'active'` covers today, unless Owner/Manager supplies an override reason (`D-09`).
6. Insert `attendance` row (`checked_in_at` UTC, `gym_day`, source, operator, optional override reason).
7. Return member name, derived status, expiry date, and any outstanding balance warning (`D-10`).

#### 10.2 Renewal procedure

1. Verify target membership is the member's most recent non-cancelled membership, has `status IN ('active', 'expired')`, has no `cancel_effective_date`, and is not frozen.
2. Compute `start_date`: `target.end_date + 1 day` if `target.end_date >= today`, else `today`.
3. Set new status: `active` if `start_date == today`, else `scheduled`.
4. Snapshot current `plan_version` price/currency, link `previous_membership_id`, create invoice + line via `invoice_sequences`, write `membership_events` and `audit_events`.
5. Concurrent duplicate requests hit the unique index on `previous_membership_id` and return the original renewal (`AC-068`).

#### 10.3 Attention list (rule-based, M3)

Displays notice: `"Rule-based list. Not a prediction. Based on recorded check-ins, membership end dates, and invoices."`

Default rules:
- **No recent visit:** `active` membership with zero check-ins in the last 14 gym days.
- **Expiring soon:** ends within `D-06` renewal window with no renewal.
- **Overdue balance:** non-void invoice past `due_date` by > 7 days with `outstanding_minor > 0`.

Each row shows matched rule(s) and evaluation date.

#### 10.4 Payment allocation & refund de-allocation

- Default allocation (when staff omit explicit allocations): oldest-due open invoices for that member first; remainder stays as `unallocated_minor`. Never crosses members.
- On Owner refund, compute current `unallocated_minor` and `remaining_refundable_minor = payment.amount_minor - SUM(refunds.amount_minor)` under a payment row lock. Reject a refund above the remaining refundable amount. Consume unallocated credit first.
- If `refund_amount > unallocated_minor`, require explicit deallocations whose sum is **exactly** `refund_amount - unallocated_minor` (not merely at least that amount). Each deallocation must reverse an existing positive net allocation from this same payment to the specified invoice; it may not exceed the remaining net allocation of that payment/invoice pair. A deallocation cannot make any invoice's net allocation negative.
- If `refund_amount <= unallocated_minor`, `deallocations` must be absent or an empty array. Reject extra deallocation rows; they would incorrectly reopen invoices beyond the amount being refunded.
- Insert the refund row and all negative allocation rows atomically. Link each negative row to the new `refund_id`, require a reason, lock the payment and all affected invoices in deterministic ID order, recalculate invoice balances/statuses, and verify payment/invoice invariants before commit. A failed step rolls back every row.
- Example: payment ₹1,000; allocations ₹400 to invoice A and ₹300 to invoice B; unallocated ₹300. A refund of ₹500 consumes ₹300 unallocated and requires exactly ₹200 deallocation from the payment's existing allocation(s). If ₹200 is deallocated from invoice B, B's outstanding increases by ₹200. The payment then has refunded ₹500, net allocated ₹500, unallocated ₹0.
- Example with multiple invoices: payment ₹2,000; allocations ₹800 to A, ₹700 to B, ₹300 to C; unallocated ₹200. Refund ₹1,000 requires deallocations totalling exactly ₹800, split across eligible allocations (for example ₹500 from A and ₹300 from B). The remaining net allocation is ₹1,200 and total refunded is ₹1,000; unallocated remains ₹0.
- Repeated partial refunds recalculate the remaining refundable and unallocated values from the ledger on every command. Never trust client-calculated balances (`AC-123`, `AC-136`–`AC-138`).

#### 10.5 Waitlist promotion

Inside one transaction:

1. Lock the `classes` row (`SELECT ... FOR UPDATE`).
2. Mark the cancelling member's booking `cancelled` (setting `late_cancel` per `D-12`) and write an audit event.
3. If current `booked` count is now below `classes.capacity`, query `bookings` for that class with `status = 'waitlisted'` ordered by `waitlist_seq ASC`:
   - For each candidate, check eligibility: member is not `anonymized`, holds a membership covering the class date with `status IN ('active', 'scheduled')` (and no `cancel_effective_date` before class date), and holds no other active booking for that class.
   - If **ineligible**: update booking to `status = 'skipped'`, set `skip_reason`, write audit event, and continue to the next waitlisted row.
   - If **eligible**: update booking to `status = 'booked'`, write audit event, and exit the loop (`AC-013`, `AC-112`).

#### 10.6 Daily membership lifecycle job

Runs at `00:05` in each branch's `time_zone` protected by a PostgreSQL advisory lock (safe across multiple instances and idempotent on re-run, `AC-121`):

1. **Scheduled cancellations (`FR-CAN-02`):** For memberships with `cancel_effective_date <= today` and `status IN ('active', 'scheduled', 'frozen')`, set `status = 'cancelled'`, trim `end_date = LEAST(end_date, cancel_effective_date)`, cancel open scheduled freezes and future class bookings, write `membership_events` and `audit_events` (`AC-114`).
2. **Scheduled membership activations:** For memberships with `status = 'scheduled'` and `start_date <= today`, set `status = 'active'` and write `activated` event.
3. **Scheduled freeze activations:** For `freezes` with `status = 'scheduled'` and `start_date <= today` on an `active` membership, compute `remaining_days = end_date - start_date + 1`, mark freeze `active` and membership `frozen`, and write `frozen` event.
4. **Planned freeze auto-resumes:** For `freezes` with `status = 'active'` and `planned_resume_date <= today`, compute `new_end_date = planned_resume_date + remaining_days - 1`, mark freeze `resumed` (`resumed_on = planned_resume_date`), mark membership `active` with updated `end_date`, and write `resumed` event.
5. **Membership expiries:** For `active` memberships with `end_date + grace_days < today`, set `status = 'expired'` and write `expired` event.

---


#### 10.7 Lifecycle recovery and delayed execution

The lifecycle job is a reliable processor, not the source of the effective date. Scheduled business dates remain authoritative even if a worker starts late. A missed job must not silently shift a freeze, resume, cancellation, activation, or expiry date to the date the worker eventually runs.

1. **Per-branch run record:** maintain `job_runs` history and one `job_checkpoints` row per branch/job type as defined in section 6.2. Record `started_at`, `completed_at`, effective date range, status, counts, and safe error metadata. Advance `effective_through_gym_day` only after all due transitions for that branch/day commit.
2. **Catch-up range:** when the worker starts, determine the branch's current gym day and process every unprocessed effective date in ascending order from the last completed day through today. The job must be safe to rerun. Use the PostgreSQL advisory lock per branch/job and per-entity row locks.
3. **Event ordering:** for each membership, apply due events in effective-date order. On the same date, apply a scheduled cancellation before any freeze activation or other action that the cancellation makes invalid. A membership with a scheduled cancellation cannot have a new freeze scheduled. Do not process a resume before its matching freeze activation.
4. **Scheduled freeze:** calculate `remaining_days` using the freeze's scheduled `start_date` (`end_date - start_date + 1`), not the worker's actual wall-clock date. Record `occurred_on = start_date`. If both the freeze start and planned resume dates have passed, process activation and resume in chronological order during the same catch-up run; the final end date is calculated from `planned_resume_date + remaining_days - 1`.
5. **Scheduled resume:** use the scheduled `planned_resume_date` as `R` for an automatic resume even when the worker runs later. Record the effective date separately from the actual processing timestamp. Manual early resume uses today's branch gym day and is permitted only within the existing rule in section 6.4.
6. **Scheduled activation, cancellation and expiry:** record the original effective gym date in the membership event. Expiry uses the effective date `end_date + grace_days + 1` (equivalent to the existing condition `end_date + grace_days < today`).
7. **Command-side reconciliation:** before any command makes an access decision for a member or membership (check-in, booking, freeze, resume, renewal, cancellation, or enrollment overlap check), run a bounded, transaction-safe reconciliation for that affected entity through today's branch gym day. A stale job must not permit access or a new transaction that contradicts an already-effective scheduled event. The command must not claim the global job checkpoint has completed.
8. **Idempotency and audit:** enforce a unique event key for each `(entity_id, event_type, effective_gym_day)` so retry cannot duplicate an event. Use a transaction to update state and insert the event. Audit stores the effective date, processing timestamp, job name, and non-sensitive outcome.
9. **Failure handling:** on a row-level failure, roll back that entity's transition, record a redacted failure, continue only if doing so cannot violate event ordering, and mark the branch run incomplete. Alert the Owner/operations channel. Retry with exponential backoff; after the configured retry limit, require operator review. Never mark the day complete while any due transition remains failed.
10. **Clock and timezone:** compute gym day from the IANA time zone in `branches.time_zone`; store processing instants in UTC. Handle daylight-saving transitions using the timezone database, not fixed UTC offsets. The daily job's nominal `00:05` is a target start time, not a guarantee of exact execution.

The rules above preserve the v1.2 scheduled-date policy while defining deterministic recovery. If an Owner wants a missed scheduled freeze/cancellation to be shifted or abandoned rather than applied on its original effective date, that is a business-policy change and requires a new `D-` decision and migration/test impact review.

### 11. Security and privacy

#### 11.1 Authentication and sessions

- Argon2id (or documented Identity default) password hashing.
- Cookies: `HttpOnly`, `Secure` (non-local), `SameSite=Lax`.
- Idle (30 min) and absolute (12 h) timeouts per `D-20` (`AC-058`, `AC-128`).
- Bulk session revocation on password change, account disable, or role change (`AC-027`, `AC-028`, `AC-110`).
- MFA is available to Owners and Managers and optional (owner decision, 2026-12-23; it was planned as required for Owners in M4). Use strong, unique Owner passwords.

#### 11.2 Login protection

- Account lockout per `D-22` (`AC-029`). Wrong passwords or codes at a re-check inside a session count too, and the one that locks the account ends that session.
- Creating accounts, changing roles or branches, resetting a password or MFA, setting up an authenticator, refunds, and connector changes ask for the person's own password again (plus the authenticator code when MFA is on).
- IP rate limit on `/api/v1/auth/login`: max 10 requests per IP per minute (`429 Too Many Requests`, `AC-127`).
- Uniform responses for unknown email vs. wrong password.

#### 11.3 Authorization

- Centralized authorization policies verified by automated test (`AC-034`).
- `branch_id` enforced on every query/command from authenticated session (`FR-BRN-01`).
- Out-of-scope object IDs return `404` (never `403`) to prevent enumeration (`AC-023`, `AC-024`, `AC-031`, `AC-097`, `AC-107`).
- Unknown roles fail closed (`AC-033`).

#### 11.4 Web security baseline

- ASP.NET Core `IAntiforgery` cookie/request-token validation on all state-changing requests; the cookie is HttpOnly and the request token is returned by `GET /api/v1/session` as `csrfToken`, held in memory, and sent in `X-CSRF-TOKEN` (`AC-126`, `AC-131`).
- Output encoding by default; zero `dangerouslySetInnerHTML` on user content.
- Parameterized SQL only; strict CSP blocking inline scripts.
- CSV upload size cap (5 MB), content-type validation, streaming parser.
- CI dependency vulnerability audit blocking critical CVEs.

#### 11.5 Health and body data

- Assessments and workout content are `Sensitive` data.
- Creating an assessment requires active `assessments` consent (`AC-032`).
- Withdrawing consent immediately hides existing assessments from **all operational roles** (trainers, managers, owners) and blocks new assessments; only non-sensitive metadata audit entries (containing zero health measurements or notes) remain in `/audit` (`AC-129`).
- Retention deletion follows `D-25` and `FR-RET-01` (`AC-116`).
- Non-medical disclaimer (`FR-ASM-03`) shown on every workout and assessment page (`AC-098`).

#### 11.6 Deletion and anonymization

- Anonymization replaces `first_name` with `"Anonymized"`, `last_name` with `"Member"`, and sets `phone`, `email`, and `notes` to `NULL` (avoiding unique-index collisions while keeping `member_code` linked to retained financial/attendance rows).
- Requires Owner approval, written reason, and metadata-only audit event (`AC-065`).
- Anonymized members cannot check in, enroll, or book.
- Because `audit_events` and `membership_events` never store unmasked member PII, anonymization leaves no personal identifiers in immutable logs.

#### 11.7 Data classification

| Class | Examples | Handling |
|---|---|---|
| Restricted | Password hashes, session hashes, setup token hashes, provider keys | Never logged, never exported, never shown in UI |
| Sensitive | Assessments, body measures, workout content | Active consent, `D-24` server checks, never placed in `audit_events` |
| Personal | Member names, phone, email, notes | Permitted roles only; masked in logs; never placed unmasked in `audit_events`; scoped exports |
| Business | Invoices, payments, allocations, refunds, expenses | Role- and branch-scoped; append-only; retained per legal basis |
| Public | Plan names, class names | No restriction |

#### 11.8 Logging

Structured JSON logs with `traceId`; passwords, tokens, phone numbers, email addresses, and health data are strictly excluded or masked.

---


#### 11.9 Privacy lifecycle, exports and backup copies

- **Live system:** approved anonymization/deletion acts on the production database and any active derived stores under the retention workflow. It must not delete legally retained financial, invoice, payment, allocation, refund, attendance, or audit evidence that the policy requires to remain.
- **Exports:** personal-data exports are generated only for an authorized requester, branch-scoped, audited, encrypted in transit, and delivered through an authenticated, short-lived download. Default link lifetime is 15 minutes; files are deleted from temporary storage within 24 hours. The export response states its creation time, included categories, and expiry. A repeated request creates a new audited export.
- **Temporary files and caches:** exports, import source files, report files, and generated documents are not stored in public web roots, service-worker caches, browser persistent storage, or unencrypted temporary folders. Use private storage with least-privilege access and automatic expiry.
- **Backups:** encrypted backups are immutable snapshots and may retain data that was later anonymized/deleted in the live system until the backup reaches its approved expiry (default 30 days under section 18.2). Production must maintain continuous encrypted WAL/PITR archives that include the `privacy_action_tombstones` inserts. A restore must replay to a point after the required privacy actions or apply every tombstone created after the snapshot from the separately retained recovery copy. A full-snapshot-only restore is not safe for production if it predates a privacy action. The restored system remains isolated and unavailable to users until this replay and verification completes. Restore rehearsals use isolated networks and synthetic or access-restricted data.
- **Consent withdrawal:** immediately deny application access to the withdrawn health/assessment content. Any replicas, caches, search indexes, exports, or derived datasets under Forge's control must be invalidated or deleted. A backup copy expires under the backup retention schedule; it must not be made available to users and must be reprocessed for deletion state before operational use after restore.
- **Legal hold:** where a legal obligation prevents deletion, record the legal basis, scope, approving Owner, review date, and access restriction. Do not invent statutory retention periods; obtain jurisdiction-specific legal advice before M3 release (especially `D-25`).
- **Data subject request tracking:** record request receipt, identity verification outcome, decision, data categories, completion date, legal hold or refusal reason, and approving actor. Keep this metadata free of the personal data being removed.
- **No secondary use:** production member, financial, health, or assessment data must not be used to train AI models or sent to an external AI provider. This reinforces section 20.

### 12. Data integrity, transactions, and concurrency

- Multi-table commands run inside a single PostgreSQL transaction.
- Row locks (`SELECT ... FOR UPDATE`) protect payments/invoices (deterministic ID order), classes (bookings/waitlist), members (check-in deduplication), inventory items (stock issues), invoice sequences, and last-Owner protection.
- `idempotency_records` (24-hour TTL, scoped to `(branch_id, user_id, key)`) enforces replay on identical payload hash and `409 Conflict` on hash mismatch (`AC-124`) or concurrent in-flight execution.
- `If-Match` ETag concurrency protects `PATCH` edits (`412 Precondition Failed`, `AC-125`).
- PostgreSQL exclusion constraints (`btree_gist`), partial unique indexes, and `forge_app` insert-only privileges act as the final defense layer.
- Totals are always recomputed server-side.
- A nightly reconciliation job verifies ledger invariants (`0 <= invoice.net_allocated <= invoice.total`, `payment.unallocated >= 0`, `inventory_on_hand >= 0`); any violation inserts a `reconciliation_incidents` row surfaced at `/admin/reconciliation` and alerted to the Owner without silent mutation.

---


#### 12.2 Transaction, idempotency and recovery contract

- **Atomic business commands:** enrollment, renewal, payment recording, refund, invoice void, check-in, booking/cancellation with waitlist promotion, lead conversion, import apply, anonymization, and retention deletion are single logical transactions. Every related state row, ledger row, event, idempotency result, and required audit metadata commits or rolls back together.
- **Lock order:** where a command touches more than one row type, acquire locks in a documented global order: branch-scoped parent/aggregate row, member or membership rows ordered by primary key, payment rows ordered by primary key, invoice rows ordered by primary key, then dependent rows. The exact order for a command is documented in its feature contract. Never acquire the same class of locks in inconsistent order across code paths.
- **Isolation:** PostgreSQL `READ COMMITTED` plus explicit `SELECT ... FOR UPDATE`, unique/exclusion constraints, and conditional updates is the baseline. Use `SERIALIZABLE` only where required and implement bounded retry for serialization failures. A retry repeats the entire transaction and must preserve the same idempotency key.
- **Idempotency:** create the idempotency row and perform the command in the same database transaction. A concurrent request using the same key waits on the unique constraint/transaction outcome for a bounded period; if the first transaction completes, return its stored response; if it is still unresolved after the wait, return `409` with `Retry-After`; if it rolls back, one waiting request may execute. Do not commit a permanent `in_progress` record separately from the business transaction. Persist normalized request hash, status, response status, response body, and timestamps. Never replay a response across a different branch or user.
- **External effects:** do not send email, SMS, payment-provider requests, or webhooks inside a database transaction. Use a transactional outbox only when an integration is approved (M5); outbox delivery is at-least-once and every consumer must deduplicate. In MVP all such integrations remain disconnected.
- **Deadlocks and transient errors:** retry only known transient database errors with bounded exponential backoff and jitter. Do not retry validation, authorization, unique business conflicts, or a request with an unknown external side effect. Return a safe `503` when the service cannot safely determine the outcome; client retries use the same idempotency key.
- **Invariant checks before commit:** for financial commands, verify payment and invoice equations; for membership commands, verify non-overlap and allowed transition; for bookings, verify capacity and unique booking; for inventory, verify non-negative quantity; for all commands, verify branch scope and expected row versions.
- **Audit consistency:** write audit metadata in the same transaction as the business change where possible. If an audit sink is external, use an outbox and do not claim the audit was persisted until delivery is confirmed; MVP uses the same PostgreSQL database.
- **Reconciliation:** a periodic reconciliation compares derived totals to ledger sums and records an incident rather than silently editing ledger rows. Fixes are explicit correction/reversal commands with reason and Owner approval where required.

### 13. Non-functional requirements

| Area | Requirement | Verification |
|---|---|---|
| Performance (reads & writes) | Meet proposed p95 targets in Part 1 section A10.2 (pending Owner sign-off) | M4 load test on Part 1 section A10.1 dataset (`AC-130`) |
| Page load | First usable screen < 3 s on throttled 4G mobile profile | Playwright throttled test |
| Pagination | Max 100 items on every list endpoint | Automated API test |
| Availability | Single-node deployment acceptable for single gym; planned maintenance off-hours | `docs/RUNBOOK.md` |
| Backup & recovery | Daily encrypted backup, 30-day retention, RPO 24 h, RTO 4 h (DEFAULT) | Monthly isolated restore rehearsal |
| Accessibility | WCAG 2.2 AA on all screens | Automated axe scan + keyboard test |
| Browsers | Latest two versions of Chrome, Edge, Firefox, Safari; Android Chrome, iOS Safari | Browser test matrix |
| Time zones | All business dates use `branches.time_zone` | Midnight boundary test (`AC-041`) |
| Localization | English UI; configurable currency/date formats; externalized strings | Code review |

---


#### 13.3 Operational resilience and security controls

- **Database recovery:** configure connection pooling with bounded pool size, connection lifetime, command timeout, health checks, and retry only for transient connection failures. When PostgreSQL is unavailable, fail closed for business writes; do not queue financial or membership writes in the browser.
- **Secret rotation:** support rotation of database credentials, session-signing/cryptographic keys, setup token, backup encryption keys, and provider secrets without committing secrets. Document key identifiers, overlap windows, rollback, and revocation. Rotating session-protection keys must either preserve active sessions for a controlled overlap or revoke them intentionally and notify the Owner.
- **Key management:** production backup encryption keys are stored separately from backup objects, access-controlled, versioned, and recoverable by at least two authorized administrators under a documented procedure. A backup that cannot be decrypted is not a valid backup.
- **Disaster recovery:** default targets remain RPO 24 hours and RTO 4 hours pending Owner approval. Measure actual backup age, restore duration, and data-loss window during every rehearsal. Alert when the latest successful backup exceeds 26 hours or restore testing is overdue by more than 35 days.
- **Failure injection:** test database outage during a transaction, process termination during a command, interrupted migration, failed daily job, expired encryption key, full disk, and reverse-proxy/API unavailability. Verify rollback, recovery, and honest UI errors.
- **Capacity:** enforce maximum page size, upload size, export duration/row limits, request rate, and worker concurrency. Large exports use background jobs only if the approved design includes job status, access control, expiry, and audit.
- **Accessibility:** target WCAG 2.2 AA for contrast, keyboard interaction, labels, focus order, error identification, zoom, and screen-reader semantics.
- **Browser support:** document and test the current and previous major stable versions of Chrome, Edge, Firefox, and Safari on supported desktop/mobile platforms before M4. Unsupported browsers receive a clear compatibility notice.
- **Observability:** monitor API availability, p50/p95/p99 latency, 4xx/5xx rates, database pool saturation, lock/deadlock rates, job lag, queue/outbox lag (when introduced), backup age, storage capacity, and reconciliation incidents. Logs must exclude credentials, session tokens, full payment references where sensitive, health content, and unmasked PII.

### 14. Demo mode and PWA

#### 14.1 Demo mode

- Runs completely in the browser (`NEXT_PUBLIC_FORGE_MODE=demo`) via the demo adapter in `client/src/demo/`; zero server write calls (`AC-050`).
- Persistent banner: `"Demo — fictional data. Nothing here is saved to a real system."`
- Realistic fixtures (~12 members across all derived states, 2 trainers, 3 plans, a week of classes with waitlist, paid/partial/overdue invoices, manual payments, check-ins) using clearly fictional names, `@example.com` emails, and test phone fixtures.
- Includes `"Reset demo"` action. Simulated payments are labelled `"Demo payment — not a real transaction"`.

#### 14.2 Server mode

- Requires sign-in (`NEXT_PUBLIC_FORGE_MODE=server`); zero business records exposed unauthenticated (`AC-021`).

#### 14.3 PWA

- Static application shell cached only; **zero** API responses or business records cached offline (`AC-049`).
- Offline writes disabled through M4; offline state clearly displays `"You are offline. This action needs a connection."`
- Service worker updates activate on next navigation after user notification without interrupting active forms.

---

### 15. Technical baseline

#### 15.1 Stack & 15.2 Repository layout

Defined once in **Part 1 section A2.1** and **Part 1 section A26.2**. Do not deviate without an ADR in `docs/DECISIONS.md`.

#### 15.3 Configuration

Standardized environment variable names (matching Part 1 section A26.4):
- Server: `ASPNETCORE_ENVIRONMENT`, `ConnectionStrings__DefaultConnection` (`forge_app`), `ConnectionStrings__MigrationConnection` (`forge_migrator`), `Forge__SessionIdleMinutes`, `Forge__SessionAbsoluteHours`.
- Client: `NEXT_PUBLIC_FORGE_MODE` (`demo` or `server`).
- Server-only Next.js: `FORGE_INTERNAL_API_BASE_URL`; never prefix internal URLs or secrets with `NEXT_PUBLIC_`.
- No production time-zone environment variable exists; `branches.time_zone` is configured at first-run setup (`D-02`).

#### 15.4 Migrations and seed data

- Single reviewed initial EF Core migration applied by `forge_migrator`; subsequent changes are new migrations. Never call `EnsureCreated` in production.
- Generate and review SQL scripts before production deployment.
- Every migration documents rollback or forward-recovery steps.
- Development seed script is separate, idempotent, and never auto-runs in production.
- Destructive schema migrations require verified backup, copy rehearsal, and Owner sign-off in `docs/DECISIONS.md`.

---

### 16. Verification and acceptance criteria

All tests run against isolated synthetic fixtures on disposable PostgreSQL databases.

#### 16.1 Core business behavior

| ID | Scenario | Expected result |
|---|---|---|
| AC-001 | Enroll a new member with a valid plan | One member, one membership, one open invoice created atomically |
| AC-002 | Enrollment fails halfway (simulated DB error) | Zero member, membership, or invoice rows persisted |
| AC-003 | Enroll with start date overlapping an existing non-cancelled membership | Rejected with conflicting date range; nothing written |
| AC-004 | Renew an active membership near its end | New membership starts day after old `end_date` (`scheduled`); one invoice created |
| AC-005 | Send identical enrollment request twice with same `Idempotency-Key` | Single member/membership/invoice; identical responses |
| AC-006 | Send identical payment request twice with same `Idempotency-Key` | Single payment; second response returns original |
| AC-007 | Freeze on 1 June (`planned_resume_date` 11 June), resume on 11 June, original end 30 June | New `end_date` is 10 July (section 6.4) |
| AC-008 | Freeze request whose `planned_resume_date - start_date` exceeds plan or `D-04` max days | Rejected stating the limit; no state change |
| AC-009 | Check in member with active membership | One `attendance` row with UTC time, branch `gym_day`, branch, source |
| AC-010 | Book same class twice for same member | One booking; second request returns existing booking |
| AC-011 | Convert same lead twice concurrently | Exactly one member created; second request returns existing conversion |
| AC-012 | Book a full class | Member placed on waitlist with next `waitlist_seq` |
| AC-013 | Cancel a booked seat when an eligible waitlisted member exists | First eligible waitlisted member promoted in same transaction; both audited |
| AC-014 | Check in same member twice within 60 minutes | Second rejected with first check-in's timestamp (`D-08`) |
| AC-015 | Check in member without active membership | Blocked for Reception; Owner/Manager override requires reason and is audited |
| AC-016 | Refund more than `payment.amount_minor - refunded_minor` | Rejected; no refund row created |
| AC-017 | Two concurrent refunds whose sum exceeds payment amount | Row lock ensures total refunds never exceed payment |
| AC-018 | Void an invoice with positive net allocations | Rejected until allocations are reversed (`net_allocated_minor == 0`) |
| AC-019 | Attempt to edit a payment via API or via `forge_app` SQL `UPDATE` | No API endpoint; direct `UPDATE`/`DELETE` rejected by PostgreSQL role privileges |
| AC-020 | Update a plan's price | New `plan_version` created; existing memberships keep old snapshot; new enrollments use new version |

#### 16.2 Authorization and security

| ID | Scenario | Expected result |
|---|---|---|
| AC-021 | Unauthenticated request to any protected endpoint | `401`; zero data returned |
| AC-022 | Reception attempts to create a refund | `403`; no refund created |
| AC-023 | Trainer requests unassigned member by URL/API ID | `404` |
| AC-024 | Member requests another member's invoice by ID | `404` |
| AC-025 | Manager attempts to disable an Owner (or another Manager) account | `403` |
| AC-026 | Manager attempts to create an Owner (or Manager) account | `403` |
| AC-027 | Disable an account with an active session | Next request from that session returns `401` |
| AC-028 | Change a user's password | All existing sessions for that user are revoked (`401`) |
| AC-029 | 5 failed logins within 15 minutes | Account locked 15 minutes; lockout audited; valid password rejected during lock |
| AC-030 | Two concurrent requests attempting to remove/disable the last active Owner | At least one active Owner remains |
| AC-031 | Non-assigned Owner requests a member's assessments | `404` (`D-24`, section 11.3) |
| AC-032 | Create assessment without active consent | Rejected |
| AC-033 | Unknown role value in DB or session | Access denied (fail closed) |
| AC-034 | Automated inspection of every registered API endpoint | Build/test fails if any non-public endpoint lacks an authorization policy |
| AC-035 | Member export verified against database | Contains only that member's rows |

#### 16.3 Inventory and assets

| ID | Scenario | Expected result |
|---|---|---|
| AC-036 | Issue more stock than on hand | Rejected; quantity unchanged |
| AC-037 | Two concurrent issues of the final unit | Row lock allows exactly one to succeed |
| AC-038 | Mark an asset `out_of_service` | Status updates; linked maintenance tasks remain visible |

#### 16.4 Reporting

| ID | Scenario | Expected result |
|---|---|---|
| AC-039 | Overview/report cash and outstanding totals vs. raw SQL | Totals reconcile identically |
| AC-040 | Filtered report export | Export rows and totals match filtered UI view |
| AC-041 | Check-in at 23:30 local branch time (different UTC date) | Recorded under local `gym_day`, counted in local "today" |
| AC-042 | UI inspection of metric cards and charts | Period, unit, source, and limitations visible |

#### 16.5 Interface, navigation, demo, and PWA

| ID | Scenario | Expected result |
|---|---|---|
| AC-043 | Browser refresh on every implemented route in section 9.1 | Same page reloads cleanly without error |
| AC-044 | Browser Back/Forward across list and detail views | Predictable navigation |
| AC-045 | Close a route-backed drawer | URL restores to parent list URL |
| AC-046 | Navigate to unknown route | `/404` page with link to Overview/Portal |
| AC-047 | Render all main pages at 390 px width | Zero horizontal page overflow |
| AC-048 | Keyboard-only E2E flow: sign in, search member, check in | Completed without mouse |
| AC-049 | Load authenticated page, go offline, navigate to member/invoice | Static shell + offline notice shown; zero business data from cache; write controls disabled |
| AC-050 | Complete core workflows in demo mode with network inspector | Zero write requests sent to server |

#### 16.6 Import

| ID | Scenario | Expected result |
|---|---|---|
| AC-051 | CSV preview with duplicate phone and invalid email | Both rows listed with row numbers and reasons; zero writes |
| AC-052 | Apply the same CSV twice | Zero duplicate members created |

#### 16.7 Detailed requirement and hardening tests

| ID | Scenario | Expected result |
|---|---|---|
| AC-053 | Call `POST /api/v1/setup` after setup completes | Rejected; existing branch and Owner unchanged (`FR-SET-01`) |
| AC-054 | Change branch time zone on populated database | Historical `gym_day` values unchanged; audited (`FR-SET-02`) |
| AC-055 | Open Settings with no external providers configured | Each integration shows `Not connected`; no fake success (`FR-SET-03`) |
| AC-056 | Create staff account and sign in | Temp password shown once; business endpoints return `403` until password changed (`FR-ACC-01`) |
| AC-057 | User attempts to change own role | Rejected `403` (`FR-ACC-02`) |
| AC-058 | Leave session idle past `D-20` timeout | Next request returns `401` (`FR-ACC-04`) |
| AC-059 | Create, change role of, and disable an account | Audit events written with actor and target (`FR-ACC-05`) |
| AC-060 | Manager resets Reception password; Manager resets Owner/Manager password | First succeeds; second returns `403` (`FR-ACC-06`) |
| AC-061 | Search members by partial name, phone fragment, email, and member code | Exact matching members returned (`FR-MEM-01`; latency tested in `AC-130`) |
| AC-062 | Create member with duplicate branch phone (without override vs. Owner override with reason) | Rejected without override showing existing member code; succeeds with Owner override + reason (`FR-MEM-02`) |
| AC-063 | Open member profile | Displays derived status, membership dates, trainer & history, balance, credit, last 10 check-ins, upcoming bookings, history (`FR-MEM-03`) |
| AC-064 | Filter members by derived status, trainer, and renewal due | Each filter returns matching members only (`FR-MEM-04`) |
| AC-065 | Anonymize member as Manager, then as Owner with approval; anonymize a second member | Manager rejected; Owner succeeds for both (`phone`/`email`/`notes` set to `NULL` with no index collision); financial/attendance rows linked; anonymized member blocked from check-in/enroll/book (`FR-MEM-06`) |
| AC-066 | Enroll with archived plan version | Rejected `422`; hidden from picker (`FR-PLN-02`) |
| AC-067 | Open renewal list with mixed memberships | Lists memberships in `D-06` window without renewal/scheduled cancel; excludes renewed (`FR-REN-01`) |
| AC-068 | Two concurrent renewal requests for one membership | Single renewal membership and invoice created (`FR-REN-02`) |
| AC-069 | Create second open follow-up on one membership | Rejected; succeeds after closing first (`FR-REN-03`) |
| AC-070 | Renew membership whose previous invoice is unpaid | Renewal invoice is `open`; no payment created (`FR-REN-04`) |
| AC-071 | Renew a frozen membership, then resume and renew | Blocked while frozen; succeeds after resume (`FR-REN-05`) |
| AC-072 | Freeze membership that already has a renewal | Rejected stating renewal start date (`FR-FRZ-03`) |
| AC-073 | Two concurrent freeze requests on one membership | Partial unique index permits at most one open/scheduled freeze (`FR-FRZ-03`) |
| AC-074 | Cancel membership with paid invoice | Cancellation recorded; no automatic refund (`FR-CAN-01`) |
| AC-075 | Check-in desk lookup for member with unpaid balance | Status and balance warning visible before confirming (`FR-CHK-01`) |
| AC-076 | Filter attendance by gym-day range and source; view incomplete history | Accurate rows returned; incomplete-history label shown (`FR-CHK-05`) |
| AC-077 | Create overlapping class for same trainer; create class with no trainer | Overlap rejected by `btree_gist`; no-trainer class accepted (`FR-CLS-01`) |
| AC-078 | Weekly schedule view | Shows trainer, capacity, booked count, waitlist count (`FR-CLS-02`) |
| AC-079 | Book 15 days ahead; book date without covering membership | Both rejected with reason (`FR-BKG-01`) |
| AC-080 | Cancel booking before vs. after 2-hour cutoff | `late_cancel` false before, true after (`FR-BKG-04`) |
| AC-081 | Cancel class with bookings and waitlist | All bookings cancelled, audited, affected members returned (`FR-BKG-06`) |
| AC-082 | Submit invoice whose client total differs from line sum | Server rejects or computes authoritative line sum (`FR-INV-01`) |
| AC-083 | Compare invoice list `outstanding_minor` with ledger | Equals `invoice.total_minor - SUM(payment_allocations.amount_minor)` for every non-void invoice (`FR-INV-02`) |
| AC-084 | Issue stock to reach or pass `reorder_threshold` | Status transitions to `low` / `out` (`FR-STK-01`) |
| AC-085 | Record payment without explicit allocations across two open invoices | Allocated to oldest due invoice first (`FR-PAY-01`) |
| AC-086 | Record payment exceeding open invoices | Remainder kept as `unallocated_minor` on member profile (`FR-PAY-02`) |
| AC-087 | Open payment and refund screens | Notice reads: `"Recorded manually. Not verified by a bank or payment provider."` (`FR-PAY-05`) |
| AC-088 | Owner refunds mistaken payment (with de-allocation), then records correct payment | Both original and corrective rows retained; net cash and invoice balance reconcile (`FR-PAY-06`) |
| AC-089 | Create/edit lead; submit invalid phone | Valid lead saved; invalid phone rejected (`FR-LED-01`) |
| AC-090 | Transition lead `new` -> `won`; transition `lost` -> `contacted` | First rejected; second allowed (`FR-LED-02`) |
| AC-091 | Convert lead matching existing member phone without confirmation | Blocked until staff confirms link (`FR-LED-03`) |
| AC-092 | Compare lead funnel counts with `lead_activities` | Counts reconcile (`FR-LED-04`) |
| AC-093 | Void an expense | Negative reversal row inserted (`reverses_expense_id`); original row unchanged (`FR-EXP-01`) |
| AC-094 | Reassign member's trainer | Previous assignment closed; both retained; profile shows current trainer (`FR-TRN-02`) |
| AC-095 | Assign inactive trainer; edit trainer profile | Inactive assignment rejected; edit audited (`FR-TRN-01`) |
| AC-096 | Edit published workout plan | Published version immutable; new draft version created (`FR-WRK-01`) |
| AC-097 | Unassigned trainer requests member's assessments | `404` (`FR-ASM-02`) |
| AC-098 | Open workout or assessment page | Non-medical/non-nutrition disclaimer visible (`FR-ASM-03`) |
| AC-099 | Duplicate asset tag in same branch; mark asset out of service | Duplicate rejected; out-of-service highlighted (`FR-AST-01`) |
| AC-100 | Create maintenance task with past due date; assigned trainer updates status | Listed overdue on overview; assigned trainer can mark `in_progress`/`done` (`FR-MNT-01`) |
| AC-101 | Trainer-only announcement with future publish and expiry | Hidden from non-trainers; visible to trainers only during active window (`FR-ANN-01`) |
| AC-102 | Change Insights period selector | Figures and period labels update together (`FR-INS-01`) |
| AC-103 | Member calls `/api/v1/portal` | Returns only signed-in member's records (`FR-PRT-01`) |
| AC-104 | Trainer calls `/api/v1/portal` | Returns only assigned members and own schedule (`FR-PRT-02`) |
| AC-105 | Confirm CSV import containing valid and invalid rows | Invalid rows reported with row numbers and never silently skipped (`FR-IMP-02`) |
| AC-106 | Import CSV with `legacy_reference` and re-import same file | `legacy_reference` stored; second import creates zero duplicates (`FR-IMP-03`) |
| AC-107 | Branch A user requests Branch B member by ID | `404` (`FR-BRN-01`) |
| AC-108 | Branch A user checks in or records payment for Branch B member | Rejected; zero rows created (`FR-BRN-01`) |
| AC-109 | Client injects Branch B ID into query string or request body | Ignored or rejected; authenticated branch scope enforced (`FR-BRN-01`) |
| AC-110 | Owner changes user's role with active session | Next request from that session returns `401` (`FR-ACC-07`) |
| AC-111 | Owner lists user's sessions and revokes one | Revoked session returns `401`; audited (`FR-ACC-08`) |
| AC-112 | Waitlist: 1st waitlisted member expired, 2nd eligible; booked member cancels | 1st marked `skipped` with `skip_reason`; 2nd promoted to `booked` in same transaction; both audited (`FR-BKG-05`) |
| AC-113 | Schedule cancellation in 10 days; attempt renewal, freeze, and booking after effective date | All three rejected with clear reason (`FR-CAN-02`) |
| AC-114 | Run daily job on scheduled cancellation effective date | Marked `cancelled`, `end_date` trimmed, future bookings cancelled, audited (`FR-CAN-02`) |
| AC-115 | Enter phone without country code; enter unnormalizable phone | First normalized using `branches.default_country_code`; second rejected (`FR-MEM-02`, `D-34`) |
| AC-116 | Run retention job with expired assessments and old financial records | Assessments listed for Owner deletion confirmation; financial records excluded; confirmed deletion audited (`FR-RET-01`) |
| AC-117 | Export member data or personal-data report | Audit event logs actor, filters, row count, timestamp (`FR-RPT-03`) |
| AC-118 | Branch A user books or edits a Branch B class | Rejected; zero changes (`FR-BRN-01`) |
| AC-119 | Branch A user exports a report | Export contains zero Branch B rows (`FR-BRN-01`) |
| AC-120 | Freeze without reason; freeze on plan with `freeze_allowed = false` | Both rejected; no state change (`FR-FRZ-01`) |
| AC-121 | Daily lifecycle job runs for normal expiry, `scheduled` activation, scheduled freeze activation, and `planned_resume_date` auto-resume under two concurrent instances | All transitions occur accurately once; advisory lock prevents duplicate events |
| AC-122 | Request 3rd freeze in rolling 365 days; freeze a `scheduled` membership; freeze a membership when a separate future enrollment exists | All three rejected with specific reason (`FR-FRZ-01`, `FR-FRZ-03`) |
| AC-123 | Refund allocated payment with explicit de-allocation, then void the invoice | Negative `payment_allocations` row written; invoice `outstanding_minor` restored and status returns to `open`; subsequent void succeeds; `payment.unallocated_minor >= 0` (`FR-INV-03`, `FR-PAY-04`) |
| AC-124 | Reuse an `Idempotency-Key` with a different request body | Rejected with `409 Conflict` |
| AC-125 | Send `PATCH` with stale `If-Match` ETag | Rejected with `412 Precondition Failed` |
| AC-126 | Send state-changing request without valid `X-CSRF-TOKEN` | Rejected with `403 Forbidden` |
| AC-127 | Exceed 10 login attempts per minute from one IP | Returns `429 Too Many Requests` |
| AC-128 | Logout revokes session server-side; active session exceeds 12-hour absolute timeout | Both return `401` on next request (`FR-ACC-04`) |
| AC-129 | Withdraw assessment consent; inspect `audit_events` after member/assessment operations | Existing assessments hidden from trainer and new assessments blocked; `audit_events` contains metadata only (zero health measures and zero unmasked member PII) (`FR-ASM-01`, `FR-ASM-02`) |
| AC-130 | Load test on section A10.1 planning dataset (5,000 members, 550k attendance rows, 15k invoices) | p95 latencies meet approved section A10.2 targets including ≤ 300 ms member search (`FR-MEM-01`) |

---

### 17. Delivery milestones

Build strictly in order. Do not start the next milestone until all assigned acceptance tests and Part 1 section A28 architecture gates pass.

#### Acceptance-test ownership

Every acceptance test (`AC-001`–`AC-145`) belongs to exactly one milestone (145 total):

| Milestone | Assigned acceptance tests | Count |
|---|---|---|
| M1 Demo | `AC-043`–`AC-047`, `AC-050` | 6 |
| M2 Server core | `AC-001`–`AC-010`, `AC-012`–`AC-030`, `AC-033`–`AC-035`, `AC-041`, `AC-048`, `AC-049`, `AC-053`–`AC-066`, `AC-068`, `AC-070`–`AC-083`, `AC-085`–`AC-088`, `AC-094`, `AC-095`, `AC-107`–`AC-115`, `AC-117`, `AC-118`, `AC-120`–`AC-128`, `AC-131`–`AC-140` | 100 |
| M3 Operations | `AC-011`, `AC-031`, `AC-032`, `AC-036`–`AC-040`, `AC-042`, `AC-051`, `AC-052`, `AC-067`, `AC-069`, `AC-084`, `AC-089`–`AC-093`, `AC-096`–`AC-106`, `AC-116`, `AC-119`, `AC-129`, `AC-141`, `AC-142`, `AC-145` | 36 |
| M4 Production readiness | `AC-130`, `AC-143`–`AC-144` | 3 |

*(Note: `AC-043` and `AC-047` are verified in M1 for M1 routes and re-run as regression checks whenever new routes are added in M2 and M3. `AC-141` is owned by M3 because it covers the complete implemented screen set, including M3 charts and exports.)*

#### M0 — Foundation

Scope: section A26.2 layout, lockfiles, `.nvmrc`, CI pipeline (lint, typecheck, build, unit tests), dual PostgreSQL roles (`forge_migrator`, `forge_app`), initial empty migration with `btree_gist`, configuration, auth/CSRF skeleton, `/api/v1/health`, app shell with routing/403/404/offline pages, starter design tokens, and typed API client interface.

Definition of done: clean clone builds, passes CI, passes health check, and creates `docs/STATUS.md` and `docs/DECISIONS.md`.

#### M1 — Demo

Scope: core operational screens (overview, members, enroll, attendance/check-in, classes, billing, plans, trainers, shell/mobile nav) wired to the in-browser demo adapter (`client/src/demo/`), persistent demo banner, reset demo, empty/loading/error states.

Definition of done: all 6 M1 tests pass (`AC-043`–`AC-047`, `AC-050`); core front-desk scenarios complete in demo with zero server writes; desktop and 390 px layouts recorded.

#### M2 — Server core

Scope: first-run setup, accounts/roles/sessions, CSRF, login rate limit/lockout, owner protection, members & anonymization & export, trainers & assignments, plans & versions, enrollment, membership lifecycle (scheduled/active/freeze/auto-resume/cancel/daily job), invoices & sequential numbering, manual payments & signed allocations, Owner refunds & invoice voids, check-in & overrides, classes & bookings & waitlist eligibility/skipping, metadata-only audit log, and static-shell PWA offline verification.

Definition of done: all 100 M2 tests pass against disposable PostgreSQL running as `forge_app`; migrations apply cleanly from empty DB; Part 1 section A28 M2 gate passes.

#### M3 — Operations and growth

Scope: leads & conversion, renewal list & follow-ups, versioned workouts, consent-gated assessments & consent withdrawal, retention job & `/retention`, append-only expenses, inventory movements, assets & maintenance, announcements, insights & attention list, reconcilable reports & audited exports, nightly reconciliation job & `/admin/reconciliation`, CSV member import, and read-only member/trainer `/portal`.

Definition of done: all 36 M3 tests pass; `D-25` retention policy approved before release; Part 1 section A28 M3 gate passes.

#### M4 — Production readiness

Scope: Owner MFA, encrypted backups & isolated restore rehearsal, HTTPS reverse proxy (Caddy or nginx), observability/alerting, planning-dataset load test (`AC-130`), backup key recovery (`AC-143`), secret rotation/database interruption (`AC-144`), web security review, migration rollback rehearsal, and `docs/RUNBOOK.md`.

Definition of done: `AC-130`, `AC-143`, and `AC-144` pass against approved `A10.2` targets and the restore/rotation runbook, restore rehearsal logged, security review closed/accepted in writing, and go-live checklist (section 18.4) signed by Owner.

#### M5 — Optional extensions (each separately approved)

Member self-booking, credit-based plans/PT packages, payment gateway, automated reminders, email password reset, biometric/door access hardware, public online booking, documents, staff commissions, referrals/loyalty, multi-branch operations, forecasting/AI, native mobile apps, third-party public API.

---

### 18. Operations

#### 18.1 Environments

- **Development:** fictional seed data.
- **Test:** synthetic fixtures on disposable PostgreSQL.
- **Staging (optional):** synthetic or anonymized data.
- **Production:** real data; production secrets never copied to lower environments.

#### 18.2 Backup and restore

Daily full encrypted PostgreSQL backups stored off-host, 30-day retention (DEFAULT), monthly isolated restore rehearsals logged in `docs/RUNBOOK.md` with date, duration, and findings.

#### 18.3 Migrations in production

1. Take fresh verified backup.
2. Review generated migration SQL.
3. Rehearse migration and smoke tests on a restored copy of production.
4. Schedule outside gym opening hours.
5. Apply as `forge_migrator`, run smoke tests, record result; execute runbook rollback on failure.

#### 18.4 Go-live checklist (Owner signs)

- [ ] Section 5 policies and Appendix A signed
- [ ] Gym time zone (`D-02`), currency (`D-01`), default country code (`D-34`), and FY start month (`D-16`) configured
- [ ] Owners have been offered MFA (recommended, optional by owner decision)
- [ ] Encrypted backup configured and isolated restore rehearsed
- [ ] HTTPS active with valid certificate; HTTP redirects to HTTPS
- [ ] Admin access restricted to trusted networks/devices
- [ ] Imported member/financial data reconciled against legacy totals
- [ ] Staff trained on check-in, enrollment, manual payment recording, and Owner refund reversal workflow
- [ ] Production secrets stored outside source control; dual DB roles verified (`forge_migrator` vs. `forge_app`)
- [ ] `docs/RUNBOOK.md` reviewed and incident contact named

#### 18.5 Observability & 18.6 Incident handling

- Health endpoint (`/api/v1/health`), structured logs with `traceId` (zero PII/health data), alerts on error spikes, failed backups, failed daily lifecycle/retention jobs, and nightly reconciliation incidents.
- Financial reconciliation incidents are reported to the Owner the same day. Every incident logs start time, impact, root cause, fix, and follow-up in `docs/RUNBOOK.md`.

---


#### 18.7 Production operations runbook requirements

`docs/RUNBOOK.md` must contain executable, environment-specific procedures for:

1. Deploying a release, checking health, verifying static assets/API compatibility, and rolling back the application.
2. Taking and verifying a pre-migration backup, reviewing migration SQL, applying migrations as `forge_migrator`, and recovering from a failed or partially applied migration.
3. Restoring a backup into an isolated environment, decrypting it with the correct key version, applying post-backup deletion/anonymization records, verifying financial totals, and recording measured RPO/RTO.
4. Rotating database credentials, application secrets, cookie/antiforgery protection keys, backup encryption keys, and any approved provider credentials.
5. Recovering database connectivity, exhausted connection pools, disk pressure, certificate expiry, reverse-proxy failure, and service restart loops.
6. Investigating a failed or delayed lifecycle/retention/reconciliation job, identifying the last completed gym day, safely replaying it, and proving no duplicate event or ledger row was created.
7. Responding to suspected account compromise, session revocation, Owner lockout, lost MFA device/recovery code, unauthorized export, data breach, or leaked secret.
8. Handling reconciliation incidents without editing append-only rows; all corrections use documented reversal/correction commands.
9. Disabling an integration or optional feature through its feature switch without corrupting core data.
10. Recording incident timeline, impact, affected branches/data categories, decisions, root cause, corrective actions, and Owner notification.

Each procedure must list prerequisites, required role, commands, expected outputs, rollback/stop conditions, escalation contact, and a verification checklist. Do not place live secrets in the runbook. Rehearse key procedures at least annually and after material architecture changes; backup restore is rehearsed monthly as section 18.2 states.

### 19. Integrations

All external integrations are **disconnected by default**. Settings displays exact status: `Not connected`, `Configured but not verified`, `Connected and last verified on [date]`, or `Failed on [date]: [reason]`.

| Integration | Default | Activation prerequisites (M5) |
|---|---|---|
| Payment provider | Not connected | Webhook signature verification, idempotent handling, ledger reconciliation, Owner approval |
| SMS / WhatsApp / email | Not connected | Per-purpose/channel consent, opt-out handling, templates, delivery tracking |
| Biometric / door devices | Not connected | Approved design, revocable device credentials, replay protection, outage override |
| Accounting | Removed 2026-12-24 | Not a connector: the Accounts by month and Day book reports replace it; no automatic posting |

---

### 20. AI features policy

- Zero AI or ML features in M0–M4; rule-based lists are explicitly labelled as rules.
- Never transmit member/health data to external AI services without approved privacy/security configuration.
- Any M5 predictive or assistant feature must label outputs as estimates, display history window and validation metrics, respect signed-in user permissions, require human confirmation for consequential actions, and never present automated medical, nutrition, or training advice as professional assessment.

---

### 21. Risks and mitigations

| Risk | Impact | Likelihood | Mitigation |
|---|---|---|---|
| Scope creep from M5 roadmap | Delayed release | High | Strict M0–M4 gates; M5 requires separate proposal |
| Incorrect financial balances | Money disputes | Medium | DB-enforced append-only ledger, signed allocations, row locks, nightly reconciliation (`AC-039`, `AC-123`) |
| Duplicate payments/bookings on retry | Cleanup overhead | High | `Idempotency-Key` + `request_hash` check, unique indexes (`AC-005`, `AC-006`, `AC-124`) |
| Unauthorized health data exposure | Privacy harm | Low–Med | Consent gate, `D-24` server checks, zero-PII/health audit log (`AC-031`, `AC-129`) |
| Data loss | Business outage | Low | Encrypted off-host backups, monthly restore rehearsals |
| Staff confusing manual entry with bank settlement | Accounting errors | Medium | Persistent manual-payment disclaimers (`AC-087`) |
| Midnight timezone bugs | Wrong attendance/expiry | Medium | Branch `gym_day` everywhere + boundary test (`AC-041`) |
| Owner lockout | Operational halt | Medium | Runbook recovery procedure, M4 MFA, recommend two Owner accounts |
| Dependency vulnerabilities | Compromise | Medium | Lockfiles, CI audit, M4 security review |

---

### 22. Status register and reporting

#### 22.1 Status labels

Use exclusively these six labels in `docs/STATUS.md` and reports:

- **implemented:** code exists in the repository
- **verified:** automated test or documented manual check passed in the **current session** with exact command/steps and date recorded
- **unverified:** code exists without a passing current-session check
- **blocked:** awaiting named input/decision/credential with responsible owner listed
- **future:** planned, not started
- **disconnected:** external integration intentionally disconnected

#### 22.2 Feature completion record

```text
Feature ID and name:
Milestone:
Requirements (FR-…) and acceptance tests (AC-…):
User roles:
Entities and migrations touched:
API endpoints:
RBAC & branch scope enforced (where):
Business rules applied (D-…):
Audit events written (metadata-only verified):
Automated tests (command, pass/fail/skip):
Manual checks (desktop, 390 px, keyboard):
Known limitations / Blocked items / Next action:
```

#### 22.3 Session completion report format

```text
Implemented:
- Features and IDs

Verified (this session):
- Exact commands, exit codes, pass/fail/skip counts
- Acceptance tests passed (AC-…)

Unverified:
- Exists without passing check, and why

Blocked:
- Missing input/decision/access and responsible owner

Future:
- Not started

Run locally:
- Exact commands and URLs

Before live use:
- Remaining M4/go-live gates

Defaults recorded in docs/DECISIONS.md:
- D-… and OV-… items

Next priorities:
- Ordered list with milestone
```

#### 22.4 Rules for honest reporting

Never copy past test results, never suppress failing/skipped tests, mark unexecutable DB tests `blocked` with reason, and never describe a demo screen as a verified server feature.

---

### Appendix A — Owner sign-off

| Decision | Default | Approved value | Approved by | Date |
|---|---|---|---|---|
| D-01 Currency | INR (`en-IN`) | | | |
| D-02 Gym time zone | Required at setup | | | |
| D-03 Branch model | One branch, `branch_id` everywhere | | | |
| D-04 Freeze limits | Max 30 days; max 2 per 365 days | | | |
| D-05 Freeze & expiry rule | Clock paused; auto-resume on `planned_resume_date` | | | |
| D-06 Renewal window | 14 days before/after end | | | |
| D-07 Grace period | 0 days | | | |
| D-08 Duplicate check-in window | 60 minutes | | | |
| D-09 Check-in override | Owner/Manager with reason | | | |
| D-10 Unpaid balance at check-in | Warn only, do not block | | | |
| D-11 Class booking window | 14 days ahead, staff only | | | |
| D-12 Class cancellation cutoff | 2 hours before start | | | |
| D-13 Waitlist policy | FIFO, eligibility-checked, ineligible skipped | | | |
| D-14 Refund authority | Owner only | | | |
| D-15 Invoice corrections | Void (when net alloc = 0) or refund reversal | | | |
| D-16 Invoice numbering & FY | Sequential per branch/FY; start month 4 (April) | | | |
| D-17 Tax handling | Not calculated in MVP | | | |
| D-18 Price changes | New version for new/renewals only | | | |
| D-19 Trial memberships | None in MVP | | | |
| D-20 Session timeouts | 30 min idle / 12 h absolute | Default kept; no "remember me" | Owner (in chat) | 2026-12-26 |
| D-21 Password policy | Min 12 chars, breached-list check | | | |
| D-22 Login lockout | 5 fails / 15 min -> 15 min lock | | | |
| D-23 Last-Owner protection | Enforced transactionally | | | |
| D-24 Health data visibility | Member & assigned trainer only | | | |
| D-25 Health data retention | 3 years post last membership | | | |
| D-26 Member portal scope | Read-only in M3; self-booking M5 | | | |
| D-27 Reminders & messages | Disabled until M5 | | | |
| D-28 Member CSV import | Preview + Owner confirm | | | |
| D-29 Member deletion | Owner-approved anonymization | | | |
| D-30 Bookings & credits | Time-based plans only in MVP | | | |
| D-31 Attendance scope | Check-in only | | | |
| D-32 Device hardware | Out of scope until M5 | | | |
| D-33 AI features | None in MVP | | | |
| D-34 Default country code | Required at setup | | | |
| Performance targets (Part 1 A10.2) | 300 ms search / 500 ms writes / 3 s 30-day report | | | |
| Backup retention & RPO/RTO (Part 1 A10.4) | Daily encrypted, 30 days, RPO 24 h, RTO 4 h | | | |

---

### Appendix B — Requirement traceability

Every functional requirement in section 7 (83 total) maps to its proving acceptance tests:

| Requirement | Acceptance tests |
|---|---|
| FR-ACC-01 | AC-056 |
| FR-ACC-02 | AC-057, AC-025, AC-026 |
| FR-ACC-03 | AC-027 |
| FR-ACC-04 | AC-058, AC-128 |
| FR-ACC-05 | AC-059 |
| FR-ACC-06 | AC-060 |
| FR-ACC-07 | AC-110 |
| FR-ACC-08 | AC-111 |
| FR-ANN-01 | AC-101 |
| FR-ASM-01 | AC-032, AC-129 |
| FR-ASM-02 | AC-031, AC-097, AC-129 |
| FR-ASM-03 | AC-098 |
| FR-AST-01 | AC-038, AC-099 |
| FR-BKG-01 | AC-079 |
| FR-BKG-02 | AC-012 |
| FR-BKG-03 | AC-010 |
| FR-BKG-04 | AC-080 |
| FR-BKG-05 | AC-013, AC-112 |
| FR-BKG-06 | AC-081 |
| FR-BRN-01 | AC-107, AC-108, AC-109, AC-118, AC-119 |
| FR-CAN-01 | AC-074 |
| FR-CAN-02 | AC-113, AC-114 |
| FR-CHK-01 | AC-075 |
| FR-CHK-02 | AC-009 |
| FR-CHK-03 | AC-014 |
| FR-CHK-04 | AC-015 |
| FR-CHK-05 | AC-076 |
| FR-CLS-01 | AC-077 |
| FR-CLS-02 | AC-078 |
| FR-ENR-01 | AC-001, AC-002 |
| FR-ENR-02 | AC-005 |
| FR-ENR-03 | AC-003 |
| FR-EXP-01 | AC-093 |
| FR-FRZ-01 | AC-008, AC-120, AC-122 |
| FR-FRZ-02 | AC-007 |
| FR-FRZ-03 | AC-072, AC-073, AC-122 |
| FR-IMP-01 | AC-051 |
| FR-IMP-02 | AC-051, AC-105 |
| FR-IMP-03 | AC-106 |
| FR-IMP-04 | AC-052 |
| FR-INS-01 | AC-102 |
| FR-INS-02 | AC-042 |
| FR-INV-01 | AC-082 |
| FR-INV-02 | AC-083 |
| FR-INV-03 | AC-018, AC-123 |
| FR-LED-01 | AC-089 |
| FR-LED-02 | AC-090 |
| FR-LED-03 | AC-011, AC-091 |
| FR-LED-04 | AC-092 |
| FR-MEM-01 | AC-061, AC-130 |
| FR-MEM-02 | AC-062, AC-115 |
| FR-MEM-03 | AC-063 |
| FR-MEM-04 | AC-064 |
| FR-MEM-05 | AC-035, AC-117 |
| FR-MEM-06 | AC-065 |
| FR-MNT-01 | AC-100 |
| FR-PAY-01 | AC-085 |
| FR-PAY-02 | AC-086 |
| FR-PAY-03 | AC-006 |
| FR-PAY-04 | AC-016, AC-017, AC-022, AC-123 |
| FR-PAY-05 | AC-087 |
| FR-PAY-06 | AC-019, AC-088 |
| FR-PLN-01 | AC-020 |
| FR-PLN-02 | AC-066 |
| FR-PRT-01 | AC-103, AC-024 |
| FR-PRT-02 | AC-104, AC-023 |
| FR-PRT-03 | AC-023, AC-024 |
| FR-REN-01 | AC-067 |
| FR-REN-02 | AC-004, AC-068 |
| FR-REN-03 | AC-069 |
| FR-REN-04 | AC-070 |
| FR-REN-05 | AC-071 |
| FR-RET-01 | AC-116 |
| FR-RPT-01 | AC-039 |
| FR-RPT-02 | AC-040, AC-035 |
| FR-RPT-03 | AC-117 |
| FR-SET-01 | AC-053 |
| FR-SET-02 | AC-054 |
| FR-SET-03 | AC-055 |
| FR-STK-01 | AC-036, AC-084 |
| FR-TRN-01 | AC-095 |
| FR-TRN-02 | AC-094 |
| FR-WRK-01 | AC-096 |

### Appendix C — Acceptance tests not tied to a single requirement

Cross-cutting security, concurrency, lifecycle-job, navigation, and demo-isolation tests:

| ID | Scenario | Expected result |
|---|---|---|
| AC-021 | Unauthenticated request to any protected endpoint | `401`; zero data returned |
| AC-028 | Change a user's password | All existing sessions revoked (`401`) |
| AC-029 | 5 failed logins within 15 minutes | Locked 15 minutes; audited; valid password rejected during lock |
| AC-030 | Two concurrent requests removing the last active Owner | At least one active Owner remains |
| AC-033 | Unknown role value in DB or session | Access denied (fail closed) |
| AC-034 | Automated check of all registered API endpoints | Build/test fails if any non-public endpoint lacks an auth policy |
| AC-037 | Two concurrent issues of the final inventory unit | Exactly one succeeds |
| AC-041 | Check-in at 23:30 local branch time (different UTC date) | Stored under local `gym_day` |
| AC-043 | Browser refresh on every implemented route in section 9.1 | Reloads cleanly without error |
| AC-044 | Browser Back/Forward on record pages | Predictable navigation |
| AC-045 | Close a route-backed drawer | URL returns to parent list URL |
| AC-046 | Open an unknown route | `/404` page with link to Overview/Portal |
| AC-047 | Render all main pages at 390 px width | Zero horizontal page scroll |
| AC-048 | Keyboard-only E2E: sign in, search member, check in | Completed without mouse |
| AC-049 | Go offline on authenticated page, open member/invoice | Static shell + offline notice; zero cached business data; writes disabled |
| AC-050 | Demo mode network check | Zero write requests sent to server |
| AC-121 | Daily lifecycle job (expiry, scheduled activation, freeze start, auto-resume) across two concurrent instances | Exact transitions applied once via advisory lock |
| AC-124 | Reuse `Idempotency-Key` with different payload hash | `409 Conflict` |
| AC-125 | `PATCH` with stale `If-Match` ETag | `412 Precondition Failed` |
| AC-126 | State-changing request without valid `X-CSRF-TOKEN` | `403 Forbidden` |
| AC-127 | Exceed 10 login attempts/minute from one IP | `429 Too Many Requests` |

| AC-131 | CSRF bootstrap and rotation | `GET /session` returns a request token while the antiforgery cookie remains HttpOnly; valid cookie/request-token pair succeeds; missing, stale, or mismatched token fails with `403`; token is refreshed after login/session rotation. |
| AC-132 | Session fixation and privilege rotation | Pre-authentication session identifier is not reused after login; role/password/MFA privilege changes rotate or revoke sessions; revoked token is rejected on the next request. |
| AC-133 | Missed lifecycle worker catch-up | Stop the lifecycle worker across scheduled activation, freeze start, resume, cancellation, and expiry dates; restart it; all effective-date transitions are applied in date order without shifting dates. |
| AC-134 | Lifecycle command-side reconciliation | With the global job delayed, attempt check-in, booking, renewal, and freeze after their relevant scheduled effective dates; each command reconciles the affected entity and cannot use stale state. |
| AC-135 | Freeze start and resume both missed | Run after both scheduled freeze start and planned resume have passed; activation and resume events are recorded once in chronological order and final end date uses the planned resume date. |
| AC-136 | Partial refund with multiple invoice deallocations | Refund greater than unallocated credit across multiple invoices; deallocation sum must equal the excess exactly; invoice balances reconcile; extra or insufficient deallocation is rejected. |
| AC-137 | Repeated partial refunds | Submit sequential partial refunds; cumulative refunds never exceed original payment; each response reports correct remaining refundable and unallocated values. |
| AC-138 | Concurrent refund and allocation | Race a refund against allocation/payment update; row locks and constraints prevent negative unallocated credit, over-refund, negative invoice allocation, or duplicate refund. |
| AC-139 | API DTO and error contract | For every command DTO, test missing required fields, unknown fields, invalid enum, invalid date, excessive length, malformed JSON, and stable problem type/status; no server-generated fields are trusted. |
| AC-140 | Stable cursor pagination | Insert records while paging a filtered/sorted list; no duplicate or missing row within the cursor snapshot semantics; tampered or filter-mismatched cursor returns `400`; branch scope remains applied. |
| AC-141 | UI interaction/accessibility contract | Test list debounce/URL state, preserved form input on failure, accessible validation/focus, exact destructive confirmation, chart text alternative, 390/768/1280 px and 200% zoom. |
| AC-142 | Privacy export and backup lifecycle | Export link expires and file is deleted from temporary storage; anonymized/withdrawn content is unavailable in live system; restore from an older backup reapplies deletion state before operational access. |
| AC-143 | Backup key recovery and restore | Restore a production-like encrypted backup using separately stored versioned keys; measure RPO/RTO; missing/wrong key is detected and backup is marked unusable. |
| AC-144 | Secret rotation and database interruption | Rotate DB credentials and application protection keys using the runbook; interrupt DB during a transaction; no partial business write persists and service recovers safely. |
| AC-145 | CSV and export safety | Reject oversized/malformed CSV, report every invalid row, prevent spreadsheet formula injection in exports, and ensure import preview does not write business records. |

### Appendix D — Change history (informational, not requirements)

This appendix records specification history only. Do not implement requirements from it.

#### 1.4 — Modern frontend and platform baseline (30 November 2026)

- **Frontend upgraded:** replaced React + Vite + React Router SPA baseline with Next.js 16 App Router, React 19.x as required by the selected Next.js release, TypeScript strict mode, and Node.js 24 LTS.
- **Modern UI stack adopted:** Tailwind CSS 4, Forge-owned shadcn/ui components using accessible Radix primitives, React Hook Form and Zod for UX validation, TanStack Table for complex grids, and Recharts for standard dashboards.
- **API contracts strengthened:** added an OpenAPI-generated TypeScript client/type contract so the frontend does not independently redefine ASP.NET Core DTOs.
- **Backend authority preserved:** ASP.NET Core 10 remains the only business API, identity/session authority, CSRF validator, permission enforcer, transaction coordinator, and database writer. Next.js Server Actions are not used for business mutations in the initial release.
- **SSR privacy hardened:** specified request-scoped authenticated server reads, explicit no-store behaviour for personalized data, cookie forwarding constraints, and protection against shared-cache leakage.
- **Database baseline modernized cautiously:** PostgreSQL 18 is the default. PostgreSQL 19 is allowed only after EF Core/Npgsql, extension, migration, and restore compatibility is demonstrated; a newly released major is not adopted without a compatibility gate.
- **Observability standardized:** added OpenTelemetry-compatible traces/metrics, structured logs, correlation IDs, and health/readiness checks.
- **Scope discipline:** Redis, Kafka, Kubernetes, microservices, and SignalR are not mandatory for the first release. Optional adoption requires a documented ADR and measured need.
- **Traceability preserved:** all existing `FR-`, `D-`, `AC-`, and `OV-` identifiers and business rules remain unchanged. Existing v1.3 tests `AC-131`–`AC-145` remain in force; v1.4 adds architecture checks to the M0/M4 gates rather than changing business acceptance-test numbering.


This appendix records specification history only. Do not implement requirements from it.

#### 1.3 — Implementation-readiness hardening (30 November 2026)

- **CSRF clarified:** replaced the ambiguous readable `XSRF-TOKEN` cookie description with the ASP.NET Core `IAntiforgery` cookie/request-token contract. The antiforgery cookie remains HttpOnly; the request token is returned by the session bootstrap and held in memory by the client. Added token rotation and session-fixation controls.
- **Lifecycle recovery defined:** preserved scheduled gym dates but specified catch-up ordering, per-entity reconciliation before access decisions, idempotent event keys, branch checkpoints, and failed-job handling when the worker is delayed or offline.
- **Refund arithmetic tightened:** changed deallocation from “at least the excess” to exactly the excess over unallocated credit; added same-payment/invoice-pair limits, multi-invoice examples, repeated partial refund rules, and concurrent transaction requirements.
- **API contract strengthened:** added common request/response/error rules, DTO validation, critical command schemas, read projection rules, stable cursor requirements, OpenAPI coverage, and contract tests.
- **UI contract expanded:** added screen-family field/state/interaction requirements, URL-preserved filters, debounced search, error preservation, destructive confirmations, accessibility, and responsive test widths.
- **Privacy and operations clarified:** defined export expiry, temporary-file handling, backup retention implications, restore-time deletion replay, key recovery, secret rotation, failure injection, and production runbook content.
- **Agent workflow strengthened:** added feature contract checkpoints, migration/financial/lifecycle review gates, ADR approval, and evidence requirements.
- **Traceability preserved:** all v1.2 `FR-`, `D-`, `AC-`, and `OV-` identifiers retained. Added `AC-131`–`AC-145`; milestone ownership updated from 130 to 145 tests.

#### 1.2 — Build-ready engineering audit (30 November 2026)

- **Financial ledger math fixed:** `payment_allocations` now supports signed append-only entries (positive allocate, negative de-allocate/reversal linked to `refund_id`). Invoice outstanding balance is consistently `total_minor - SUM(payment_allocations.amount_minor)`, `payment.unallocated_minor` can never go negative, and invoice voiding works cleanly once net allocations reach zero (`AC-018`, `AC-083`, `AC-123`).
- **Membership & freeze state machine hardened:** Added `scheduled` membership status; added required `planned_resume_date` and `status` (`scheduled`/`active`/`resumed`/`cancelled`) to `freezes` with daily-job activation and auto-resume (`AC-121`); blocked freezing `scheduled` memberships or memberships with any later non-cancelled enrollment (`AC-122`); trimmed `end_date` on scheduled cancellation execution.
- **Waitlist algorithm & schema aligned:** Added `skipped` status, `skip_reason`, and unique partial index on `(class_id, waitlist_seq)` to `bookings`; updated section 10.5 to lock `classes` and loop through candidates skipping ineligible members (`AC-112`).
- **Privacy & anonymization conflicts resolved:** `audit_events` strictly stores non-sensitive metadata only (no health data, workout content, or unmasked member PII); consent withdrawal hides health data from all operational roles (`AC-129`); phone uniqueness uses a partial unique index supporting Owner override (`allow_duplicate_phone`) and `NULL` phone/email/notes on anonymization (`AC-062`, `AC-065`).
- **Database immutability, CSRF & concurrency specified:** Mandated dual PostgreSQL roles (`forge_migrator` vs. `forge_app` with `SELECT, INSERT`-only privileges on append-only tables); specified ASP.NET Core `IAntiforgery` double-submit CSRF contract (`AC-126`), `btree_gist` raw-SQL migrations, idempotency hash-conflict rules (`AC-124`), and `If-Match` ETag checks (`AC-125`).
- **Schema, endpoints, routes & permissions completed:** Added `branches.default_country_code`, `branches.financial_year_start_month`, `users.must_change_password`, `members.legacy_reference`, `invoice_sequences`, `reconciliation_incidents`, `deletion_requests`, and append-only `expenses.reverses_expense_id`. Added missing endpoints (`/setup/status`, `/overview`, `/trainers/{id}/availability` GET/DELETE, `/retention/*`, `/admin/reconciliation-incidents/*`, `/portal/member/export`, `/portal/member/deletion-request`). Fixed `/classes/:id` roles, removed duplicate Member routes, and clarified Manager-on-Manager and Trainer-maintenance permissions.
- **Self-containment & env vars unified:** Removed all lingering source-image references; defined starter WCAG-AA CSS design tokens in section A24.1; standardized env vars (`ConnectionStrings__*`, `Forge__*`, `NEXT_PUBLIC_FORGE_MODE`) and removed conflicting `FORGE_DEFAULT_TIME_ZONE`.
- **Planning volumes & milestones rebalanced:** Recalibrated attendance volume to realistic single-gym stress scale (1,500/day, ~550k/year); moved Trainers to M2 so classes and member profiles verify cleanly; rebalanced Acceptance-Test Ownership across M1–M4 (130 total tests, zero misassigned dependencies); added `AC-121`–`AC-130`; fixed duplicate `D-26` in Appendix A and ToC heading levels.

#### 1.1 — Audit fixes (30 November 2026)

Added `FR-CAN-02`, `FR-RET-01`, `FR-RPT-03`, `D-34`, and `AC-112`–`AC-120`; aligned waitlist eligibility, scheduled cancellations, phone normalization, and M5 scope.

#### 1.0 — Combined specification (30 November 2026)

Merged product specification (v3.1) and architecture contract (v2.0) into `docs/FORGE_SPEC.md`, introduced `A`-prefixed Part 1 sections, `sessions` entity, `FR-BRN-01`, and `OV-01`–`OV-07`.

---

### Appendix E — Version 1.3 traceability and change classification

| v1.3 change | Classification | Existing traceability retained | New proof / location |
|---|---|---|---|
| ASP.NET Core antiforgery request-token lifecycle | Clarification/correction of technical contract | `AC-126`, Part 1 A6.1 | `AC-131` |
| Session fixation and privilege-triggered rotation | Security hardening | `AC-027`, `AC-028`, `AC-110`, `AC-128` | `AC-132` |
| Delayed lifecycle worker recovery | Clarification of existing scheduled-date rules | `FR-CAN-02`, `FR-FRZ-01`–`03`, `AC-114`, `AC-121`, `AC-122` | `AC-133`–`AC-135` |
| Exact refund deallocation and partial refund arithmetic | Financial invariant clarification | `D-14`, `FR-PAY-04`, `FR-INV-03`, `AC-123` | `AC-136`–`AC-138` |
| Request/response DTOs, validation and pagination | API implementation detail | Section 8.1–8.2 and all existing API-backed FRs | `AC-139`–`AC-140` |
| Screen-level interaction requirements | UI implementation detail | Section 9, `AC-043`–`AC-049` | `AC-141` (M3 full-screen regression) |
| Export/backup deletion propagation | Privacy/operations clarification | `D-25`, `D-29`, `FR-RET-01`, `AC-116`, `AC-117` | `AC-142`; `privacy_action_tombstones` |
| Backup key recovery and secret rotation | Production readiness addition | Sections A4, A10, 18 | `AC-143`–`AC-144` |
| CSV/export hardening | Security/quality addition | `FR-IMP-01`–`04`, `AC-051`, `AC-052`, `AC-105`, `AC-106` | `AC-145` |

All existing requirement and policy identifiers remain unchanged. New controls are cross-cutting acceptance tests and do not create a new product module or change the M0–M5 scope. M1 remains at 6 assigned tests; M3 owns `AC-141` because it covers the full screen set, including charts and exports.

---

### Appendix F — Version 1.4 platform migration and verification

#### F.1 Migration principle

This revision changes the web application framework and supporting frontend tooling. It does not authorize changes to business policies, financial calculations, membership lifecycle semantics, database ownership, roles, permissions, API endpoint meaning, or acceptance-test outcomes. Preserve all Part 2 `FR-`, `D-`, and `AC-` identifiers.

#### F.2 Required architecture verification before M1

1. A clean clone installs from the committed lockfile using Node.js 24 LTS and builds with the pinned Next.js 16.x supported patch.
2. Next.js App Router supports direct navigation, refresh, browser history, not-found, loading, and error states for every implemented route.
3. Demo mode renders entirely from demo adapters and makes zero business API write calls.
4. Server mode uses the same-origin `/api/*` path for browser commands and the server-only internal API URL only for authenticated Server Component reads.
5. A protected Server Component does not render protected data for an unauthenticated session.
6. Two users/branches cannot receive one another's cached Server Component payloads; personalized requests are no-store unless a reviewed, tested alternative is approved.
7. Session and antiforgery cookies are never copied into client-visible props, RSC payloads, logs, or browser storage.
8. Business mutations continue to pass through ASP.NET Core endpoints and retain existing CSRF, RBAC, branch scope, idempotency, ETag, audit, and transaction checks.
9. The production Next.js build is tested behind the same-origin reverse proxy, including CSP, security headers, API routing, and PWA behaviour.
10. OpenAPI-generated frontend types are reproducible from the backend contract; CI fails when generated types are stale.
11. Tailwind/shadcn components pass keyboard, focus, accessible-name, contrast, and responsive checks; custom components remain maintainable in the repository.
12. OpenTelemetry trace/correlation identifiers connect frontend request context, ASP.NET Core logs, and database-operation diagnostics without logging sensitive payloads.

#### F.3 Technology adoption gates

| Technology | Status | Adoption rule |
|---|---|---|
| Next.js 16 App Router | Required | Use a supported patched 16.x release; verify deployment adapter/runtime compatibility |
| React 19.x | Required by selected Next.js release | Use the compatible version selected by Next.js; do not force an unsupported version |
| TypeScript strict mode | Required | CI typecheck must pass |
| Tailwind CSS 4 | Required | Use design tokens and avoid uncontrolled one-off styles |
| shadcn/ui + Radix primitives | Required UI foundation | Copy and review components; do not blindly add every component |
| React Hook Form + Zod | Approved | UX validation only; server validation remains authoritative |
| TanStack Table | Approved | Use for complex tables; do not replace server-side filtering/pagination |
| TanStack Query | Conditional | Use only where interactive client-side server-state management materially helps |
| Recharts | Approved | Standard dashboard charts; API provides permission-scoped aggregates |
| OpenAPI TypeScript generation | Required | Generated types/client are checked in or reproducibly generated in CI |
| Serwist | Conditional | Adopt only after a Next.js-version compatibility and offline-cache security spike |
| OpenTelemetry | Required baseline | Exporter/vendor can vary; do not bind core app to one observability vendor |
| Redis / SignalR | Not required | Introduce only for measured requirements with ADR and operations plan |
| Kafka / Kubernetes / microservices | Not in initial architecture | Require separate scale/operations justification and explicit Owner approval |
| PostgreSQL 19 | Conditional | Keep PostgreSQL 18 baseline until full provider/extension/migration/restore test matrix passes |

#### F.4 Decision record required

Before implementation, record the selected Next.js 16 patch, React patch, Node 24 patch, Tailwind 4 patch, component preset, OpenAPI generator, PostgreSQL 18 patch, .NET 10 SDK/runtime patch, container base images, and deployment adapter in `docs/ARCHITECTURE.md` and `docs/DECISIONS.md`. Pin all package versions through lockfiles and all container images by immutable digest for production.

---

*End of specification.*
