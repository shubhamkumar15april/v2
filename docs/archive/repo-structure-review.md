# Repository structure review

Status: **audit done, safe changes applied** (2026-12-22, branch `claude/repo-structure-6a8757`). Section 4 lists
what was changed in this branch; section 5 lists the moves left for a decision. Nothing here changes behaviour, the API
contract, problem codes, migrations or database functions.

## 1. How the audit was run

Every top-level area was walked with tools, not by eye:

| Area | Tools |
| --- | --- |
| `apps/web` (411 files) | `knip@5` (unused files, exports, dependencies; entries = routes, `worker/`, `scripts/`, tests, configs), `rg` reference counts for every reported symbol, `wc -l` for size, `scripts/check-file-names.mjs`, `scripts/check-data-flow.mjs` |
| `apps/api` (510 files) | `dotnet build Forge.slnx` (0 warnings, analyzers on), per-csproj `PackageReference` vs `rg` usage of each package namespace, `Directory.Packages.props` review |
| `apps/analytics` | `ruff check`, `ruff format --check`, `pytest` (incl. database tests on local Supabase) in the `uv` image |
| `tests/e2e` | `knip@5`, `npm run verify` (lint, format, types, Excel data) |
| `tests/security`, `tests/performance` | dependency comparison across all four `package.json` files |
| `docs`, every `*.md` | a case-sensitive relative-link checker over all tracked Markdown (GitHub resolves links case-sensitively; Windows does not) |
| `.github`, root config, `infra` | read in full; duplication and path references checked against the tree |

## 2. Findings by area

### Root

- Clear: one root `package.json` that only forwards to the apps, one `.editorconfig`, one Prettier config, `.nvmrc`,
  `.gitattributes` with LF normalisation.
- **Config sprawl (small):** `tests/security/.gitignore` and `tests/performance/.gitignore` repeat rules the root
  `.gitignore` already has (`node_modules/`), and only add `reports/`. The root ignores `tests/e2e/reports/` but not the
  other two report folders.
- `.gitattributes` marks `apps/web/package-lock.json` as generated but not the three test-suite lockfiles or
  `apps/analytics/uv.lock`, so they show up expanded in diffs.
- `.editorconfig` repeats `indent_size = 2` for `*.sql` and `*.{yml,yaml,json,jsonc}`, which `[*]` already sets.
- `README.md` lists every part except `apps/analytics`.

### `apps/web`

- **Conventions: consistent.** `src/app/` is routes only (every `page.tsx` re-exports a screen), each
  `modules/<domain>/` has `api/`, `screens/`, `components/`, optional `lib/` and an `index.ts`. Kebab-case is enforced
  by `check-file-names.mjs`; module boundaries by ESLint. The data-flow ratchet baseline is empty: every screen reaches
  the API through its module's `api/` files.
- **Dead code (knip, confirmed with `rg`):**
  - `modules/members/components/panels/enroll-receipt-panel.tsx` (1,010 lines) and
    `modules/members/screens/member-enroll-screen.tsx`: no importer. `/enroll` and `MemberEnrollScreen` now point at
    `screens/join/join-member-screen.tsx`. Both were already recorded as unused in `docs/audit/VERIFICATION.md` and
    `docs/architecture/member-onboarding.md`.
  - `shared/ui/stat-card.tsx` (`StatCard`): exported from the `shared/ui` barrel, used nowhere.
  - Functions with no caller: `formatDateRange`, `formatDuration` (`shared/lib/format.ts`), `useSidebarCollapsed`
    (`shared/navigation/collapse-toggle.tsx`, also re-exported from `shared/navigation/index.ts`), `groupLabel`
    (`shared/navigation/nav-model.ts`), `themeDefaultsCss` (`shared/theme/appearance.ts`).
  - knip also lists ~20 value exports that are used only inside their own file and ~60 exported types (mostly request
    and response types in `modules/*/api/*.ts`). Exported API types are a deliberate public surface; leave them.
- **Not dead, despite knip:** BFF exports such as `delivery` (`server/features/classes.ts`) are imported by
  `apps/api/tests/vectors/generate-vectors.mjs`, which knip does not see. Do not prune `src/server` by knip alone.
  `tailwindcss` (reported unused) is required by `@tailwindcss/postcss` and `@import "tailwindcss"`.
- **Oversized files (> ~800 lines):**

  | File | Lines | Shape | Seam |
  | --- | --- | --- | --- |
  | `src/generated/api-schema.d.ts` | 9,445 | generated | none (generated) |
  | `src/demo/demo-store.tsx` (done 2026-12-24: the provider, with a hook per domain in `demo/demo-store/`) | 1,510 | one provider (~1,300 lines of actions) | per-domain hooks |
  | `src/shared/layout/app-shell.tsx` | 1,454 | `NavLinks` + one 1,230-line `AppShell` | nav links, install prompt, branch switcher, alerts bell |
  | `src/modules/dashboard/components/command-center.tsx` (done 2026-12-24: one file per section in `command-center/`) | 1,384 | types + one 1,200-line view | types file, one component per card |
  | `src/modules/members/screens/member-detail/server-view.tsx` | 1,367 | one component | per-tab sections |
  | `src/server/features/biometrics.ts` | 1,261 | legacy BFF | none (deleted after the .NET port) |
  | `src/modules/organization/components/settings-hub.tsx` (done 2026-12-24: one file per section in `settings-hub/`) | 1,234 | one 1,090-line component | one component per settings section |
  | `src/modules/members/screens/members-screen.tsx` | 1,205 | frame + server view + demo view, top-level functions | **clean seam** (the `screens/<x>/{server-view,demo-view,shared}.tsx` convention used by billing, classes, dashboard) |
  | `src/modules/members/screens/join/add-member-flow.tsx` (done 2026-12-23: now `enroll-pay-flow.tsx` and one file per step) | 1,103 | one 770-line component | per step |
  | `src/modules/biometrics/components/biometric-settings-panel.tsx` | 1,082 | one component | per card |
  | `src/shared/customization/preferences.tsx` | 908 | ~550 lines of types, presets and normalisers + a provider | **clean seam** (pure model vs React provider) |

- **Naming:** consistent (enforced), except that `check-file-names.mjs` does not walk `worker/` (its files already
  comply).
- **Small oddities, left as they are:** `shared/routing/` holds one file (`query-id.tsx`); `modules/members/index.ts`
  exports `join-member-screen` under two names (`MemberEnrollScreen`, `JoinPlanScreen`) because two routes render it.
- **Dependencies:** knip found no unused runtime dependency. Versions are aligned with the test suites (TypeScript
  5.9.3, Prettier 3.10.3, ESLint 9.39.5); `@types/node` is a range in the web app and pinned in the suites.

### `apps/api`

- **Conventions: consistent.** Building blocks, hosts and one project per module, each with `Domain/`, `Application/`,
  `Endpoints/`, `Infrastructure/`; boundaries enforced by `Forge.UnitTests/Architecture`. Central package management
  with transitive pinning.
- Build: 0 warnings, 0 errors with warnings-as-errors.
- **Packages:** every `PackageReference` is used. `Newtonsoft.Json` and `Microsoft.Bcl.Cryptography` have no direct
  reference on purpose: they are security pins for transitive versions (commented in `Directory.Packages.props`).
- No C# file is over 500 lines (largest: `ClassesTests.cs` 485, `BiometricStore.cs` 482).
- **Tidy:** module projects in `Forge.slnx` are in no particular order.
- `Forge.Modules.Health` has no `Application/`/`Endpoints/` folders (three files): fine for a module with one endpoint.

### `apps/analytics`

- `src/` layout, `uv.lock`, ruff and pytest configured in `pyproject.toml`; README present. Ruff lint and format are
  clean, and all 43 tests pass (database tests included). Only note: Starlette warns that its test client over `httpx` is deprecated; revisit when FastAPI moves its `TestClient`.

### `packages/api-contract`

- One file (`openapi.json`), a README and a sync script. No finding.

### `infra`

- `docker/`, `proxy/`, `observability/`, `supabase/` are clear. **Missing README:** only `observability/` has one;
  there is no `infra/README.md` saying which folder is current (Supabase, coexistence) and which is target (Docker,
  proxies), or the rule that migrations are never renamed or edited.

### `tests/e2e`, `tests/security`, `tests/performance`

- Each has its own `package.json`, lockfile, `tsconfig.json`, README and `verify` script. knip on `tests/e2e` reports
  only three unused exports and two types. No finding worth a change.

### `docs`

- **Broken links (case):** `docs/migration/Api.md`, `Roadmap.md` and `Deployment.md` are PascalCase while every other
  doc file is kebab-case, and every reference (`CLAUDE.md`, `docs/README.md`, `security.md`, `tracker.md`,
  `ModuleRegistry.cs`) uses lowercase. On GitHub those four links are 404s.
- **Index gaps:** `docs/README.md` does not list `docs/audit/`, `architecture/data-flow.md`, `navigation.md`,
  `navigation-review.md`, `role-access.md`, `member-onboarding.md` or `all-branches-view.md`.
- **Stale link text:** `architecture/overview.md` labels its runbook links with the old file names
  (`SUPABASE_CLOUDFLARE.md`, `HTTPS_DEPLOYMENT.md`, `RUNBOOK.md`, `business-domains.md`).
- `docs/audit/*.md` use UPPER_CASE names (audit records, referenced from 29 places and from other sessions' notes).

### `.github`

- Four workflows, CODEOWNERS, issue and PR templates, Dependabot. Actions are pinned by SHA.
- **Duplication:** the SHA-256 checkout block (`git init --object-format=sha256` …) is repeated in 9 jobs. A local
  composite action cannot replace it, because a local action needs the repository checked out first.
- `ci-web.yml` has no `paths` filter, so API-only and docs-only changes run the full web and browser suites.
- `deploy-web.yml`'s `verify` job repeats the CI web checks. That is intended (the deploy gate does not trust an
  earlier run).

## 3. Target layout

The top-level layout is already right (ADR 0001) and stays. The target only changes things inside folders:

```text
apps/web/src/modules/members/screens/
├── members-screen.tsx            dispatcher only (server vs demo), like billing-screen.tsx
└── members/
    ├── shared.tsx                tab ids, titles, MembersHubFrame
    ├── server-view.tsx           ServerMembersContent
    └── demo-view.tsx             DemoMembersContent
apps/web/src/shared/customization/
├── preferences-model.ts          types, defaults, role presets, accent tokens, normalisers (no React)
└── preferences.tsx               CustomizationProvider + hooks; re-exports the model
docs/migration/                   api.md, roadmap.md, deployment.md (kebab-case like the rest)
infra/README.md                   folder map, current vs target, migration rules
```

## 4. Changes made in this branch (ranked by value / risk)

| # | Change | Value | Risk |
| --- | --- | --- | --- |
| 1 | Rename `docs/migration/{Api,Roadmap,Deployment}.md` to kebab-case | Fixes four broken links on GitHub, consistent naming | Low (case-only rename; all references already lowercase) |
| 2 | Delete `enroll-receipt-panel.tsx`, `member-enroll-screen.tsx`, `stat-card.tsx` and five uncalled functions | −1,100 lines of dead UI code that drifted from the live flow | Low (no importer; typecheck, tests and build prove it) |
| 3 | Split `members-screen.tsx` along its existing functions into `screens/members/` | 1,205 → four files under 520 lines, follows the module convention | Low (code moved verbatim; no logic change) |
| 4 | Split `preferences.tsx` into `preferences-model.ts` + provider | 908 → two files; the model is testable without React | Low (re-exported; importers unchanged) |
| 5 | Root config tidy: one `.gitignore` for all test reports, lockfiles marked generated, redundant `.editorconfig` sections removed, `worker/` added to the file-name check, `Forge.slnx` modules sorted | Less sprawl | Very low |
| 6 | Docs: `infra/README.md`, analytics in the root README, complete `docs/README.md` index, stale link text in `overview.md`, `CLAUDE.md` and app READMEs updated to the layout | Discoverability | None |

## 5. Proposals left for a decision

| # | Proposal | Why not done here |
| --- | --- | --- |
| P1 | Break the monolithic components (`app-shell.tsx`, `member-detail/server-view.tsx`, `biometric-settings-panel.tsx`) into sub-components along the seams in §2 (`command-center.tsx` and `settings-hub.tsx` done 2026-12-24) | Each is one function of 800–1,200 lines sharing local state; splitting means designing props and moving state, which needs browser checks (e2e server suite) as well as Vitest, one file per PR |
| P2 | Split `demo-store.tsx` into per-domain action modules | Done 2026-12-24 (§2) |
| P3 | Rename `docs/audit/*.md` to kebab-case | Dated audit records referenced from 29 places and from other sessions' working notes; other sessions may have uncommitted edits to them. Do it when no audit round is in progress |
| P4 | Add a `paths` filter to `ci-web.yml` (skip on `apps/api/**`, `apps/analytics/**`, `docs/**`) | If `CI (web)` becomes a required status check in the `main` ruleset, a path-filtered workflow leaves PRs waiting forever; needs a "skipped = success" job pattern decided together with the ruleset |
| P5 | Replace the 9 copies of the SHA-256 checkout block with one shared step | A local composite action needs a checkout first; the options are a reusable workflow per job type or a published action. Decide once `actions/checkout` supports SHA-256 repositories, which would remove the block entirely |
| P6 | Drop `export` from the ~20 values used only in their own file (knip list) | Cosmetic churn across many files for no behaviour gain; do it opportunistically when editing those files |
| P7 | Move `shared/routing/query-id.tsx` into `shared/navigation/` | One import path changes in many screens for little gain |
| P8 | Stop tracking `apps/web/next-env.d.ts` (Next.js regenerates it) | Every build with another `FORGE_NEXT_DIST_DIR` rewrites it (this review's `.next-audit` build did; it was restored by hand). But `npm run typecheck` runs before the build in `verify` and CI, so it would need `next typegen` first, or typecheck fails on a clean checkout |
| P9 | Split `server/features/biometrics.ts` (1,261 lines) and other large BFF files | The BFF is deleted when the .NET port completes, and the parity vector generator imports these files directly |

## 6. Checks run for this branch

All on the Windows host, 2026-12-22, after the last change unless noted.

| Check | Result |
| --- | --- |
| `FORGE_NEXT_DIST_DIR=.next-audit npm run verify` (repo root): ESLint + file-name + data-flow + headers, Prettier, `tsc`, Vitest, production build | Passed. Vitest 61 files / 348 tests (includes `api-contract.test.ts`). The run reported one ESLint warning from the members split (an unused type import); fixed in a follow-up commit and `npm run lint` re-run clean |
| `npm run e2e:verify` | Passed (lint, format, types, workbook: 3/3) |
| `dotnet build Forge.slnx` | 0 warnings, 0 errors (before and after sorting `Forge.slnx`) |
| `dotnet test --project tests/Unit/Forge.UnitTests` | 377/377 passed |
| `dotnet format Forge.slnx --verify-no-changes` | Passed |
| `ContractDiffTests` (integration project, PostgreSQL 17 via Testcontainers) | 1/1 passed |
| Analytics `ruff check`, `ruff format --check`, `pytest` (uv image, local Supabase) | Passed, 43 tests (run at the start; no file in `apps/analytics` changed) |
| Case-sensitive Markdown link scan | 0 broken (4 before) |

Not run: the Playwright browser suites (`test:e2e`, `test:e2e:server`), the security and performance suites, and the
full .NET integration suites. One cold Vitest run during the work had 2 failures that did not reproduce on any of the
following runs (all 348 passed each time); they were not identified.
