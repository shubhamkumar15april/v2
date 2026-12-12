# Migration roadmap

Strategy: **strangler fig** with a .NET front door (YARP fallback to the Next BFF), migrating module by module behind flags on the **same database**. Supabase is left last, then the legacy BFF is removed. Estimates assume 2–3 experienced .NET engineers + 1 QA/DevOps (part-time) and are **indicative** (± 30%).

| Phase | Name | Duration | Exit criteria |
| --- | --- | --- | --- |
| P0 | Decision and safety net | 2–3 wks | ADR for R-00 approved. Parity suite + golden snapshots green against the Next BFF. Crypto test vectors committed. Phase-0 confirmations closed (see §2) |
| P1 | Foundation and infrastructure | 2–3 wks | Solution skeleton, Compose stack (nginx, web, api, worker, postgres, migrator), CI/CD, Serilog/OTel, vanilla PG 17 baseline test, .NET deployed in front with **100% YARP passthrough** (zero behavior change) in staging and prod |
| P2 | Cross-cutting platform | 2–3 wks | Pipeline (§2 of ApiMigrationPlan), session validation (read-only, Supabase JWT binding), CSRF, rate limits, problem details, idempotency, ETag, cursor signer, audit, crypto services. All verified by tests against vectors |
| P3-A | Wave A: read-only modules | 1–2 wks | Health, reports, insights, overview, announcements and audit read served by .NET in prod ≥ 1 week |
| P3-B | Wave B: CRUD modules | 3–4 wks | Plans, trainers, renewals, classes, operations, leads |
| P3-C | Wave C: core lifecycle | 3 wks | Members, memberships (enrollment), portal |
| P3-D | Wave D: billing | 2–3 wks | Gate G2. Zero reconciliation incidents for 2 weeks |
| P3-E | Wave E: privacy and imports | 2 wks | Edge function retired. Importer role used by the API |
| P3-F | Wave F: biometrics and integrations | 3 wks | Connectors decrypt existing secrets. Webhooks verified with provider samples. Reminders dispatch via Hangfire |
| P4 | Hangfire cutover | 1 wk (overlaps P3) | `forge-maintenance` on Hangfire. pg_cron unscheduled. 24 h of clean runs |
| P5 | Wave G: identity, accounts, MFA | 3 wks | Gate G3. .NET issues sessions and the cookie JWT. Local password verification with bcrypt fallback (hashes copied from `auth.users` via a sync job while still on Supabase). Supabase Auth no longer called |
| P6 | Supabase exit | 1–2 wks | Gate G4. Data on PG 17 (managed or container). FK to `auth.users` dropped. Supabase read-only for 30 days |
| P7 | Hardening | 2 wks | Performance budgets met on A10.1. Pen-test of the new stack. DR rehearsal with `Forge.Tools` (including restoring a Node-made backup). Runbook rewritten |
| P8 | Decommission | 1 wk | Remove `client/src/server`, `app/api/v1`, Supabase/OpenNext deps, YARP fallback, `supabase/` (archived). Docs and CLAUDE.md updated |

Total: **about 26–34 weeks** calendar (some phases overlap).

## 1. Work breakdown per module wave (repeat for each)

1. Freeze features for the module, and record any open bugs as "preserve" or "fix" decisions.
2. Port domain rules + unit tests (from the TS code and SQL; consult `FORGE_SPEC.md` IDs).
3. Port the application use cases + FluentValidation (message parity).
4. EF configurations / raw SQL ported verbatim; integration tests on Testcontainers.
5. Endpoints + OpenAPI annotations; contract diff clean.
6. Parity suite green against .NET; Playwright green on the Compose stack.
7. Staging flag ON for ≥ 1 week (shadow diff clean), then prod flag ON. Monitor error codes and latency.
8. Delete nothing from the Next BFF until P8 (rollback path).

## 2. Phase-0 confirmations (open questions to close with evidence)

1. List of response fields whose JSON type is string versus number (golden snapshots).
2. Exact Supabase JWT verification method available for the project (JWKS asymmetric keys vs legacy JWT secret) for coexistence session validation.
3. Whether any client other than the Next UI calls `/api/v1` (scripts, integrations). The webhook URL is known.
4. Production data volume and backup inventory (to size the P6 window).
5. The deployment target (single on-prem gym PC vs cloud VM vs container platform) → decides the LAN biometrics design and the managed-PG choice.
6. Test-library licensing decision (FluentAssertions 7.x vs licensed 8.x vs AwesomeAssertions).
7. Whether reminder dispatch should become scheduled (a behavior change, so it is off by default).

## 3. Definition of done (program)

- 161/161 operations served by .NET with parity. The Next app contains no server code. Playwright server + demo suites green.
- No Supabase dependency. PG 17 + Hangfire in production for ≥ 30 days with no Sev-1/2 incidents.
- Performance budgets met. DR restore rehearsed. Runbook, CLAUDE.md and docs updated.

## 4. Team guidance

- One module per PR series. Each PR carries its parity tests.
- Do not "improve" behavior during porting. Log improvement ideas as follow-up ADRs.
- The pre-`f5c50ed` .NET code is a **reference**, not a source: check every reused piece against current behavior.
