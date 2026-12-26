# Project size: generated files, documents and tokens

Measured 2026-12-25. Source, tests and docs together are about 10 MB and git history 50 MB. The rest is generated and ignored by git: about 3.8 GB before the clean-up on 2026-12-25, which freed 1.8 GB (two old review builds, the .NET `bin` and `obj` folders and the Python caches).

## 1. Generated files

"Safe" means a command recreates it. Stop a server before deleting the build folder it runs from.

| Path | Made by | Size | Ignored | Safe to delete | Recreate with |
|---|---|---|---|---|---|
| `apps/web/.next-audit/`, `apps/web/.next-nav/` | earlier review builds (`FORGE_NEXT_DIST_DIR`) | deleted (were 950 MB + 366 MB) | yes | yes | not needed again |
| `apps/web/.next/` | `npm run dev`, `npm run build` | 924 MB | yes | yes, when no dev server runs | `npm run build` |
| `apps/web/.next-<name>/` | any other build with `FORGE_NEXT_DIST_DIR` | up to 1 GB each | yes | yes, when its server has stopped | the same build |
| `apps/web/node_modules/` | `npm ci` | 938 MB | yes | yes | `npm ci --prefix apps/web` |
| `tests/{e2e,security,performance}/node_modules/` | `npm ci` | 87 + 37 + 35 MB | yes | yes | `npm ci --prefix tests/<suite>` |
| `apps/api/**/bin/`, `apps/api/**/obj/` | `dotnet build` | none now; 527 MB after a full build | yes | yes | `dotnet build apps/api/Forge.slnx` |
| `apps/api/TestResults/` | `dotnet test` | under 1 MB | yes | yes | `dotnet test` |
| `apps/web/out/`, `.open-next/`, `.wrangler/` | static export, Cloudflare build | none now | yes | yes | `npm run build:static`, `npm run cf:build` |
| `*.tsbuildinfo`, `.eslintcache`, `coverage/` | typecheck, lint, tests | under 1 MB | yes | yes | made again by the next run |
| `tests/e2e/reports/`, `tests/security/reports/` | Playwright, security tests, ZAP | under 1 MB each | yes | yes | run the suite again |
| `tests/performance/reports/` | k6 | under 1 MB | yes | keep: the last measured results | `npm run perf:<scenario>` |
| `__pycache__/`, `.pytest_cache/`, `.ruff_cache/`, `*.egg-info/`, `.venv/` in `apps/analytics` | Python, pytest, ruff, uv | under 1 MB | yes | yes | made again by the next run |
| `apps/analytics/reports/` | monthly Excel exports | none now | yes | only copies nobody needs | `forge-analytics export --month YYYY-MM` |
| `infra/supabase/.temp/`, `infra/supabase/.branches/` | Supabase CLI | under 1 MB | yes | keep: local CLI state | `npx supabase --workdir infra start` |
| `.claude/worktrees/` | Claude Code | empty | yes | yes, when no session uses it | not needed |

**Never delete** these ignored files; no command recreates them: `.env`, `apps/web/.env.local`, `apps/web/.env.supabase-ca.crt`, `apps/web/.dev.vars`, `infra/docker/.env`, `infra/supabase/functions/.env`. Never use `git clean -x` here: it removes them too. No generated file is tracked by git except `apps/web/src/generated/` and `apps/web/next-env.d.ts`, on purpose.

## 2. Documents

Documents are 1.6 MB, so archiving them saves tokens, not disk. They stay in git: an ignored document would be missing from every other copy of the project.

| State | Documents |
|---|---|
| **Implemented, archived** in [`docs/archive/`](../archive/README.md) | `agent-suggestions-plan.md`, `architecture-review.md`, `repo-structure-review.md` |
| **Implemented, still in place** because code comments, tests or a rule point to them | `navigation-review.md` (guide: `navigation.md`), `workflow-simplification.md` (some policy questions open), `api-review.md` (§2 is a live rule; proposals open), `audit/WORKFLOWS.md` |
| **Finished audit records**, kept whole as evidence | `audit/SYSTEM_AUDIT.md`, `DATAFLOW.md`, `UX_REVIEW.md`, `FINDINGS.md`, `VERIFICATION.md` |
| **Implemented designs that are also the current guide** | `member-onboarding.md`, `all-branches-view.md`, `payments-and-integrations.md`, `analytics.md`, `api-platform.md`, `public-api.md`, `loading-strategy.md`, `navigation.md`, `role-access.md` |
| **Not required once .NET is live** (cutover not done, so still needed) | `migration/api.md`, `current-architecture.md`, `data-and-jobs.md`, `cost-and-performance.md`, `risk-assessment.md` |
| **Not implemented yet** | `migration/online-database-plan.md` (waits for the owner), `audit/EXTERNAL_TEST_SCOPE.md` (test not done), `runbooks/analytics-production.md` (not deployed), the cutover phases in `migration/roadmap.md`, `migration/deployment.md` and `target-architecture.md` |
| **Always live** | `product/spec.md`, `adr/`, `overview.md`, `domains.md`, `security.md`, `data-flow.md`, `ai-context.md`, `migration/tracker.md`, the other runbooks |

No document is both unneeded and free of unique content, so none is proposed for deletion.

## 3. Tokens

`CLAUDE.md` is loaded into every session: 21 KB before, 12 KB now. Detail moved to the README of the app or suite it is about. The largest files, and how to read only the part you need, are in [ai-context.md](ai-context.md) §4 and §5.

Hand-written source files over 800 lines, which could be split later: `apps/web/src/server/features/biometrics.ts` (1,387; goes away with the BFF), `server/features/members.ts` (943; the same), `modules/accounts/screens/accounts-screen.tsx` (862), `demo/demo-fixtures.ts` (821).

## 4. Why there are so many files

Counted 2026-12-25: 77,995 files, of which **1,555 (2%) are the project**, in 523 folders.

| Group | Files | Size |
|---|---|---|
| `apps/web/node_modules` | 64,856 | 895 MB |
| `node_modules` of the three test suites | 4,210 | 149 MB |
| `.git` | 3,827 | 42 MB |
| `apps/web/.next` (over 700 MB of it is build cache) | 1,516 | 892 MB |
| The project itself | 1,555 | about 10 MB |

- **Cloudflare tools** (`@opennextjs/cloudflare`, `wrangler` and what only they need) are 27,250 files and 266 MB, about a third of everything. The BFF imports the first one (`server/platform/postgres.ts`), so it can go only when the BFF does. `wrangler` still deploys the site after that.
- **Lint** packages are about 9,800 files; the icon package 5,000, of which a page ships only the icons it uses.
- **Every direct dependency in `apps/web/package.json` is used**, by an import, a script or the type check.

**Merging source files: not recommended.** It would remove a few dozen files out of 78,000, and larger files cost more tokens, because one change means reading more. What looks like clutter has a reason:

- 57 of the 64 files in `src/app` are 15 lines or less, and most are a two-line `page.tsx`: Next.js needs one folder and file for each address.
- 18 .NET module projects keep modules from referencing each other.
- One-file folders such as `Endpoints/` are the same in every module, so a file is found without searching.

**Worth doing later:** one npm workspace for the three test suites would share their duplicate TypeScript, Prettier and Node types. It saves under 5% of the files and changes four lock files, CI and the install commands, so do it as its own change.
