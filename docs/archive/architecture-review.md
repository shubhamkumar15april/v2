# Architecture and data-flow review (Round 22, 2026-12-22)

Scope: the request path end to end in both backends (screen → `modules/<m>/api` → `apiFetch` → `/api/v1` → BFF dispatch or .NET pipeline → store → PostgreSQL), plus the cross-cutting pieces: session and branch state, read cache, idempotency, audit, time zones, money, contract and the lint ratchets. Read with [data-flow.md](../architecture/data-flow.md), [../audit/DATAFLOW.md](../audit/DATAFLOW.md), [../audit/FINDINGS.md](../audit/FINDINGS.md) (F-01 to F-31 are not repeated here) and ADRs 0001–0009.

Result: **no P0 or P1.** Seven confirmed flaws (AR-01 to AR-07 = F-32 to F-38), all fixed with tests. The three proposals and the open question first left for a decision were then settled and built in the same round (see "Proposals and open question: settled" at the end).

## What was checked and held

These were traced line by line and found correct, so they are not findings:

- **Dispatch parity.** `server/api/dispatch.ts` and .NET `ForgeEndpointPipelineMiddleware` run the same steps in the same order: route match, session, CSRF on writes, role check (deny by default in .NET `ModuleRegistry`), handler, `problemFor` / `ForgeExceptionHandler` with the same problem `type` codes. YARP `LegacyBffProxy` is the last route (`Order = int.MaxValue`), so an unported operation always reaches the BFF.
- **Idempotency.** BFF `services/idempotency.ts` and .NET `IdempotencyService` share scope (branch, user, key), payload fingerprint and 24 h lifetime. `withWriteAttempt` on the client keeps one key per attempt. Neither side replays `Location`. That matches, so it is not drift.
- **Read cache.** `shared/api/read-cache.ts` clears on every write in every tab (BroadcastChannel `forge.api-read-cache`), checks a generation counter so an in-flight read cannot refill a cleared cache, and coalesces concurrent GETs.
- **Transactions and audit.** Writes run in one `transaction()` (BFF; savepoints for nesting) or `IUnitOfWork` (.NET), with the audit row inside. Branch scoping of `{id}` lookups and ETag/`If-Match` on mutable records were re-checked on frontdesk, renewals, complaints, privacy and biometrics.
- **Races.** The auto-renewal run is safe: member lock plus overlap check. Device and punch writes are under branch advisory locks.
- **Boundaries.** No UI file imports `@/server`. No screen uses a server-only Next API. The only `fetch` calls outside `apiFetch` are documented: setup status, the CSV import preview (signed edge call) and TUS media uploads. .NET `LayeringTests` (NetArchTest) passes. Modules talk through Application abstractions (`IMemberLifecycle`, `IMemberAccessStatusReader`).
- **Analytics.** The rollup writer reads sources by design (ADR 0009). `serve` reads only `forge.branches` and `analytics_*`. No SQL function calls.

## Findings

Severity follows FINDINGS.md: P2 architecture/consistency, P3 reliability, P4 optional.

### AR-01 (F-32, P2): a tab kept writing into the branch another tab had switched away from

- **Evidence.**
  - The active branch is stored on the server session (`server/features/identity/session.ts:262`, `UPDATE forge.sessions SET active_branch_id=$2`), so every tab of the browser shares it through the cookie.
  - Tab A switched branch with `POST /auth/switch-branch` (`shared/auth/session-context.tsx:347`) and reloaded itself only.
  - Tab B learned nothing until its next focus or visibility event (`session-context.tsx:463-518`). Even then `syncSession` only called `setSession(next)`: the header showed the new branch while the screen kept the old branch's members, invoices and forms.
  - A form submitted from tab B was sent with the shared cookie, so the server wrote it into the **new** branch. Example: a payment typed against branch X's member list landed in branch Y. Branch-scoped `{id}` lookups turn most such writes into 404s; creates that carry no foreign id (expenses, leads, announcements, complaints, plans) succeed in the wrong branch.
- **Impact.** Records were created in the wrong branch by staff who work in two tabs, which is common for owners with several branches. The same applies after signing in as another user in a second tab.
- **Fix (built).**
  - `shared/auth/session-identity.ts` holds the rules: `sessionIdentityChanged`, `changesSessionIdentity` (POST `/auth/login`, `/auth/switch-branch`, `/auth/mfa/challenge`), `pathAfterBranchChange` and `reloadForSessionChange`.
  - After a successful identity-changing write, `apiFetch` posts `session-changed` on BroadcastChannel `forge.session`.
  - Every other tab re-reads `/api/v1/session` at once. If the branch or user differs from what it shows, it clears its read cache and reloads; a detail page of the old branch goes back to its list (`/members/view?id=…` → `/members`).
  - A tab that only notices on focus does the same, so a stale screen never shows the new branch's name over the old branch's data.
  - `switchBranch` uses the same helper.
- **Closed on the server too (P-1, built).** A write sent before the broadcast arrives is refused: `apiFetch` sends `X-Forge-Branch` and both backends answer `409 branch-changed` when it is no longer the session's branch (see the end of this page).
- **Tests.** `tests/unit/shared/auth/session-identity.test.ts`, `tests/integration/shared/auth/session-cross-tab.test.tsx` (5). Cases: branch change reloads; detail page goes back to its list; user change reloads; an unchanged session stays put; `switchBranch` broadcasts.

### AR-02 (F-33, P3): "today" defaults used the UTC day, not the branch's day

- **Evidence.** Form defaults were taken from `new Date().toISOString().slice(0, 10)`:
  - `member-detail/server-view.tsx:149-150`: freeze start and resume.
  - `expenses-screen.tsx:32`: expense date.
  - `assets-screen.tsx:45`: maintenance task due date.
  - `reports-screen.tsx:45-47`: report from/to.
  - `biometric-settings-panel.tsx:82-83`: punch pull window.
  - Placeholders and initial values in `plans/server-view.tsx`, `classes/server-view.tsx` and `enroll-receipt-panel.tsx`.

  The server checks dates against the **branch** day (`gymDay(b.timeZone)`). For example, `memberships.ts:268` refuses a freeze whose `startDate < today`.

- **Impact.** In Asia/Kolkata (UTC+5:30), between 00:00 and 05:30 local time:
  - the freeze form's default start was yesterday, and submitting it unchanged answered 422;
  - expenses defaulted to yesterday, so the books were wrong unless someone noticed;
  - reports ended a day early.
    Branches west of UTC had the mirror problem in the evening.
- **Fix (built).** `useBranchToday()` in `shared/lib/use-branch-time-zone.ts` returns `dayInZone(now, branch zone)` (`zoned-time.ts`, Round 19). Every default listed above uses it.
- **Tests.** `tests/unit/shared/lib/branch-today.test.tsx`: 20:15Z on 22 Dec is 23 Dec in Kolkata. A guard fails if any file under `src/modules` uses `new Date().toISOString().slice(0, 10)` again.

### AR-03 (F-34, P3): money conversion was copied about 25 times with a fixed factor of 100

- **Evidence.**
  - `Math.round(Number(x) * 100)` and `(minor / 100).toFixed(2)` were repeated in billing (`billing/*-view.tsx`, `counter-screen.tsx:22`, `invoice-detail/*-view.tsx`, `payment-detail-screen.tsx:74,247`), catalog (`plan-version-editor.tsx:38,94`, `plans/*-view.tsx`), members (`enroll-receipt-panel.tsx:66,287,292,529,539`, `add-member-flow.tsx:689,806`, `join-flow.tsx:232`, `join-payment-screen.tsx:87`, `member-detail/*-view.tsx`, `standing-controls.tsx:125`) and operations (`expenses-screen.tsx:100`, `inventory-screen.tsx:108`).
  - `shared/lib/format.ts:2` `formatMoneyMinor` always divided by 100 and printed two decimals.
  - The contract stores integer ISO 4217 minor units, and a branch's currency accepts any three-letter code.
- **Impact.** For INR (the D-01 default) the numbers were right. For a zero-decimal currency (JPY) or a three-decimal one (KWD), entered amounts were stored 100× or 10× off and displayed wrongly. Each of the 25 copies could also drift on its own: rounding, empty input, trailing zeros.
- **Fix (built).**
  - `shared/lib/money.ts` provides `currencyDigits`, `majorToMinor`, `minorToMajorInput` and `minorToMajor`, with the exponent from `Intl` (2 if the code is unknown).
  - Every call site uses them with the currency it already had in scope (invoice, payment, plan or branch). The demo views changed too, for parity.
  - `formatMoneyMinor` uses the currency's exponent. INR output is unchanged.
- **Tests.** `tests/unit/shared/lib/money.test.ts` covers INR, JPY and KWD, the floating-point case `1.15 → 115`, empty input, round trips and display. A guard fails on a new `Number(…) * 100` or `Minor / 100).toFixed` in `src/modules`.

### AR-04 (F-35, P3): BFF device sync ran one upsert per gateway device

- **Evidence.** `server/features/biometrics.ts:193` looped `for (const dev of devices)` with one `INSERT … ON CONFLICT` each. This breaks the CLAUDE.md rule "no queries inside loops over request/device lists" and differs from .NET `BiometricStore.UpsertDevicesAsync`, which sends one `unnest` statement and keeps the last entry per serial.
- **Impact.**
  - One round trip per device, inside a transaction that holds the connection.
  - A gateway that lists the same serial twice updated the row twice (version +2) on the BFF but once on .NET.
- **Fix (built).** One `INSERT … SELECT FROM unnest(…)` with the same columns and casts as .NET, deduplicated by serial (last entry wins), and skipped when no device has a serial. The response's `syncedCount` and the audit `count` still report what the gateway returned, as before.
- **Tests.** `tests/integration/server/biometrics-device-sync-batching.test.ts` (2).

### AR-05 (F-36, P3): retention delete wrote a tombstone and an audit row per member, one at a time

- **Evidence.**
  - BFF `server/features/privacy.ts:40` looped over the wiped members with `insert(…tombstones)` plus `audit(…)`: up to 1,000 members, so 2,000 statements in one transaction holding row locks on every selected member.
  - .NET `ConfirmRetentionDelete.cs:46` did the same for tombstones. Its audit rows go to EF's change tracker and are saved in batches, so they were already cheap.
- **Impact.** A full-size retention run held member locks for 2,000 round trips, blocking check-ins and payments for those members meanwhile. A timeout (`SET LOCAL statement_timeout`) rolled back the whole run.
- **Fix (built).**
  - BFF: one `INSERT … SELECT FROM unnest` for the tombstones, and a new `auditMany()` (`services/audit.ts`) that writes all the audit rows in one statement with the same columns as `audit()`.
  - .NET: `IPrivacyStore.InsertTombstonesAsync` (one `unnest` statement) replaces `InsertTombstoneAsync`.
  - Same rows, ids, reason codes and metadata as before.
- **Tests.** `tests/integration/server/retention-delete-batching.test.ts` (2: 250 members give one statement each; nothing wiped writes nothing). .NET `PrivacyTests.Confirm_delete_writes_one_tombstone_and_one_audit_row_per_wiped_member` (PostgreSQL 17).

### AR-06 (F-37, P4): the data-flow ratchet did not look at shared code

- **Evidence.**
  - `scripts/check-data-flow.mjs:25` scanned only `src/modules/**/(screens|components)`.
  - Shared code named API paths directly: `shared/layout/app-shell.tsx:287` (`/api/v1/overview`, although `shared/api/branch-overview.ts` exists) and `shared/customization/preferences.tsx:614,722,826,843` (`/me/preferences`, `/preferences`, with a hand-written response type duplicating `MyPreferencesDto`).
- **Impact.** The rule "screens reach the API only through api/ files" had a blind spot where the app shell and preferences live, and nothing stopped it from growing.
- **Fix (built).**
  - `shared/api/preferences.ts` covers get, save, reset and branch defaults, typed from the generated contract.
  - The app shell uses `getBranchOverview`.
  - The ratchet now also scans `src/shared` and `src/app`. Only the API layer itself is allowed to name paths: `shared/api`, the session provider that owns `apiFetch`, and the route handlers under `app/api`.
  - The baseline stays `{}` (0 legacy calls).
- **Tests.** `npm run lint` runs the ratchet. A probe file in `src/shared/lib` was rejected, then deleted.

### AR-07 (F-38, P3): money inputs still assumed two decimals after AR-03

- **Evidence.** After AR-03 converted every amount with the currency's own exponent, 29 money fields still had `step="0.01"` / `min="0.01"` (billing, counter, invoice and payment detail, enroll, add member, join payment, member detail, standing controls, expenses, inventory). The plan editor accepted only `^\d+(\.\d{1,2})?# Architecture and data-flow review (Round 22, 2026-12-22)

Scope: the request path end to end in both backends (screen → `modules/<m>/api` → `apiFetch` → `/api/v1` → BFF dispatch or .NET pipeline → store → PostgreSQL), plus the cross-cutting pieces: session and branch state, read cache, idempotency, audit, time zones, money, contract and the lint ratchets. Read with [data-flow.md](../architecture/data-flow.md), [../audit/DATAFLOW.md](../audit/DATAFLOW.md), [../audit/FINDINGS.md](../audit/FINDINGS.md) (F-01 to F-31 are not repeated here) and ADRs 0001–0009.

Result: **no P0 or P1.** Seven confirmed flaws (AR-01 to AR-07 = F-32 to F-38), all fixed with tests. The three proposals and the open question first left for a decision were then settled and built in the same round (see "Proposals and open question: settled" at the end).

## What was checked and held

These were traced line by line and found correct, so they are not findings:

- **Dispatch parity.** `server/api/dispatch.ts` and .NET `ForgeEndpointPipelineMiddleware` run the same steps in the same order: route match, session, CSRF on writes, role check (deny by default in .NET `ModuleRegistry`), handler, `problemFor` / `ForgeExceptionHandler` with the same problem `type` codes. YARP `LegacyBffProxy` is the last route (`Order = int.MaxValue`), so an unported operation always reaches the BFF.
- **Idempotency.** BFF `services/idempotency.ts` and .NET `IdempotencyService` share scope (branch, user, key), payload fingerprint and 24 h lifetime. `withWriteAttempt` on the client keeps one key per attempt. Neither side replays `Location`. That matches, so it is not drift.
- **Read cache.** `shared/api/read-cache.ts` clears on every write in every tab (BroadcastChannel `forge.api-read-cache`), checks a generation counter so an in-flight read cannot refill a cleared cache, and coalesces concurrent GETs.
- **Transactions and audit.** Writes run in one `transaction()` (BFF; savepoints for nesting) or `IUnitOfWork` (.NET), with the audit row inside. Branch scoping of `{id}` lookups and ETag/`If-Match` on mutable records were re-checked on frontdesk, renewals, complaints, privacy and biometrics.
- **Races.** The auto-renewal run is safe: member lock plus overlap check. Device and punch writes are under branch advisory locks.
- **Boundaries.** No UI file imports `@/server`. No screen uses a server-only Next API. The only `fetch` calls outside `apiFetch` are documented: setup status, the CSV import preview (signed edge call) and TUS media uploads. .NET `LayeringTests` (NetArchTest) passes. Modules talk through Application abstractions (`IMemberLifecycle`, `IMemberAccessStatusReader`).
- **Analytics.** The rollup writer reads sources by design (ADR 0009). `serve` reads only `forge.branches` and `analytics_*`. No SQL function calls.

## Findings

Severity follows FINDINGS.md: P2 architecture/consistency, P3 reliability, P4 optional.

### AR-01 (F-32, P2): a tab kept writing into the branch another tab had switched away from

- **Evidence.**
  - The active branch is stored on the server session (`server/features/identity/session.ts:262`, `UPDATE forge.sessions SET active_branch_id=$2`), so every tab of the browser shares it through the cookie.
  - Tab A switched branch with `POST /auth/switch-branch` (`shared/auth/session-context.tsx:347`) and reloaded itself only.
  - Tab B learned nothing until its next focus or visibility event (`session-context.tsx:463-518`). Even then `syncSession` only called `setSession(next)`: the header showed the new branch while the screen kept the old branch's members, invoices and forms.
  - A form submitted from tab B was sent with the shared cookie, so the server wrote it into the **new** branch. Example: a payment typed against branch X's member list landed in branch Y. Branch-scoped `{id}` lookups turn most such writes into 404s; creates that carry no foreign id (expenses, leads, announcements, complaints, plans) succeed in the wrong branch.
- **Impact.** Records were created in the wrong branch by staff who work in two tabs, which is common for owners with several branches. The same applies after signing in as another user in a second tab.
- **Fix (built).**
  - `shared/auth/session-identity.ts` holds the rules: `sessionIdentityChanged`, `changesSessionIdentity` (POST `/auth/login`, `/auth/switch-branch`, `/auth/mfa/challenge`), `pathAfterBranchChange` and `reloadForSessionChange`.
  - After a successful identity-changing write, `apiFetch` posts `session-changed` on BroadcastChannel `forge.session`.
  - Every other tab re-reads `/api/v1/session` at once. If the branch or user differs from what it shows, it clears its read cache and reloads; a detail page of the old branch goes back to its list (`/members/view?id=…` → `/members`).
  - A tab that only notices on focus does the same, so a stale screen never shows the new branch's name over the old branch's data.
  - `switchBranch` uses the same helper.
- **Closed on the server too (P-1, built).** A write sent before the broadcast arrives is refused: `apiFetch` sends `X-Forge-Branch` and both backends answer `409 branch-changed` when it is no longer the session's branch (see the end of this page).
- **Tests.** `tests/unit/shared/auth/session-identity.test.ts`, `tests/integration/shared/auth/session-cross-tab.test.tsx` (5). Cases: branch change reloads; detail page goes back to its list; user change reloads; an unchanged session stays put; `switchBranch` broadcasts.

### AR-02 (F-33, P3): "today" defaults used the UTC day, not the branch's day

- **Evidence.** Form defaults were taken from `new Date().toISOString().slice(0, 10)`:
  - `member-detail/server-view.tsx:149-150`: freeze start and resume.
  - `expenses-screen.tsx:32`: expense date.
  - `assets-screen.tsx:45`: maintenance task due date.
  - `reports-screen.tsx:45-47`: report from/to.
  - `biometric-settings-panel.tsx:82-83`: punch pull window.
  - Placeholders and initial values in `plans/server-view.tsx`, `classes/server-view.tsx` and `enroll-receipt-panel.tsx`.

  The server checks dates against the **branch** day (`gymDay(b.timeZone)`). For example, `memberships.ts:268` refuses a freeze whose `startDate < today`.

- **Impact.** In Asia/Kolkata (UTC+5:30), between 00:00 and 05:30 local time:
  - the freeze form's default start was yesterday, and submitting it unchanged answered 422;
  - expenses defaulted to yesterday, so the books were wrong unless someone noticed;
  - reports ended a day early.
    Branches west of UTC had the mirror problem in the evening.
- **Fix (built).** `useBranchToday()` in `shared/lib/use-branch-time-zone.ts` returns `dayInZone(now, branch zone)` (`zoned-time.ts`, Round 19). Every default listed above uses it.
- **Tests.** `tests/unit/shared/lib/branch-today.test.tsx`: 20:15Z on 22 Dec is 23 Dec in Kolkata. A guard fails if any file under `src/modules` uses `new Date().toISOString().slice(0, 10)` again.

### AR-03 (F-34, P3): money conversion was copied about 25 times with a fixed factor of 100

- **Evidence.**
  - `Math.round(Number(x) * 100)` and `(minor / 100).toFixed(2)` were repeated in billing (`billing/*-view.tsx`, `counter-screen.tsx:22`, `invoice-detail/*-view.tsx`, `payment-detail-screen.tsx:74,247`), catalog (`plan-version-editor.tsx:38,94`, `plans/*-view.tsx`), members (`enroll-receipt-panel.tsx:66,287,292,529,539`, `add-member-flow.tsx:689,806`, `join-flow.tsx:232`, `join-payment-screen.tsx:87`, `member-detail/*-view.tsx`, `standing-controls.tsx:125`) and operations (`expenses-screen.tsx:100`, `inventory-screen.tsx:108`).
  - `shared/lib/format.ts:2` `formatMoneyMinor` always divided by 100 and printed two decimals.
  - The contract stores integer ISO 4217 minor units, and a branch's currency accepts any three-letter code.
- **Impact.** For INR (the D-01 default) the numbers were right. For a zero-decimal currency (JPY) or a three-decimal one (KWD), entered amounts were stored 100× or 10× off and displayed wrongly. Each of the 25 copies could also drift on its own: rounding, empty input, trailing zeros.
- **Fix (built).**
  - `shared/lib/money.ts` provides `currencyDigits`, `majorToMinor`, `minorToMajorInput` and `minorToMajor`, with the exponent from `Intl` (2 if the code is unknown).
  - Every call site uses them with the currency it already had in scope (invoice, payment, plan or branch). The demo views changed too, for parity.
  - `formatMoneyMinor` uses the currency's exponent. INR output is unchanged.
- **Tests.** `tests/unit/shared/lib/money.test.ts` covers INR, JPY and KWD, the floating-point case `1.15 → 115`, empty input, round trips and display. A guard fails on a new `Number(…) * 100` or `Minor / 100).toFixed` in `src/modules`.

### AR-04 (F-35, P3): BFF device sync ran one upsert per gateway device

- **Evidence.** `server/features/biometrics.ts:193` looped `for (const dev of devices)` with one `INSERT … ON CONFLICT` each. This breaks the CLAUDE.md rule "no queries inside loops over request/device lists" and differs from .NET `BiometricStore.UpsertDevicesAsync`, which sends one `unnest` statement and keeps the last entry per serial.
- **Impact.**
  - One round trip per device, inside a transaction that holds the connection.
  - A gateway that lists the same serial twice updated the row twice (version +2) on the BFF but once on .NET.
- **Fix (built).** One `INSERT … SELECT FROM unnest(…)` with the same columns and casts as .NET, deduplicated by serial (last entry wins), and skipped when no device has a serial. The response's `syncedCount` and the audit `count` still report what the gateway returned, as before.
- **Tests.** `tests/integration/server/biometrics-device-sync-batching.test.ts` (2).

### AR-05 (F-36, P3): retention delete wrote a tombstone and an audit row per member, one at a time

- **Evidence.**
  - BFF `server/features/privacy.ts:40` looped over the wiped members with `insert(…tombstones)` plus `audit(…)`: up to 1,000 members, so 2,000 statements in one transaction holding row locks on every selected member.
  - .NET `ConfirmRetentionDelete.cs:46` did the same for tombstones. Its audit rows go to EF's change tracker and are saved in batches, so they were already cheap.
- **Impact.** A full-size retention run held member locks for 2,000 round trips, blocking check-ins and payments for those members meanwhile. A timeout (`SET LOCAL statement_timeout`) rolled back the whole run.
- **Fix (built).**
  - BFF: one `INSERT … SELECT FROM unnest` for the tombstones, and a new `auditMany()` (`services/audit.ts`) that writes all the audit rows in one statement with the same columns as `audit()`.
  - .NET: `IPrivacyStore.InsertTombstonesAsync` (one `unnest` statement) replaces `InsertTombstoneAsync`.
  - Same rows, ids, reason codes and metadata as before.
- **Tests.** `tests/integration/server/retention-delete-batching.test.ts` (2: 250 members give one statement each; nothing wiped writes nothing). .NET `PrivacyTests.Confirm_delete_writes_one_tombstone_and_one_audit_row_per_wiped_member` (PostgreSQL 17).

### AR-06 (F-37, P4): the data-flow ratchet did not look at shared code

- **Evidence.**
  - `scripts/check-data-flow.mjs:25` scanned only `src/modules/**/(screens|components)`.
  - Shared code named API paths directly: `shared/layout/app-shell.tsx:287` (`/api/v1/overview`, although `shared/api/branch-overview.ts` exists) and `shared/customization/preferences.tsx:614,722,826,843` (`/me/preferences`, `/preferences`, with a hand-written response type duplicating `MyPreferencesDto`).
- **Impact.** The rule "screens reach the API only through api/ files" had a blind spot where the app shell and preferences live, and nothing stopped it from growing.
- **Fix (built).**
  - `shared/api/preferences.ts` covers get, save, reset and branch defaults, typed from the generated contract.
  - The app shell uses `getBranchOverview`.
  - The ratchet now also scans `src/shared` and `src/app`. Only the API layer itself is allowed to name paths: `shared/api`, the session provider that owns `apiFetch`, and the route handlers under `app/api`.
  - The baseline stays `{}` (0 legacy calls).
- **Tests.** `npm run lint` runs the ratchet. A probe file in `src/shared/lib` was rejected, then deleted.

("at most two decimals"). A branch may use any 3-letter currency code (`server/features/admin.ts:35`, D-01 only sets the INR default). For KWD, the browser refused "1.125". For JPY it allowed "1500.50", which then rounded silently.

- **Fix (built).** `shared/lib/money.ts` adds `minorUnitStep` ("0.01" INR, "1" JPY, "0.001" KWD), `isMajorAmount` and `majorAmountRule`. Every money field takes its `step`/`min` from its currency, and the plan editor's rule and message follow the plan's currency. INR is unchanged ("0.01", "at most two decimals"). The server stores integers and has no decimal rule, so nothing changed there.
- **Tests.** `money.test.ts` (helpers, and a guard against `step="0.01"` in screens), `plan-version-editor.test.tsx` (INR, JPY, KWD).

## Corrected data flow

```mermaid
flowchart LR
  subgraph TabA[Tab A]
    SA[Screen] --> MA[modules/m/api] --> FA[apiFetch]
  end
  subgraph TabB[Tab B]
    SB[Screen] --> MB[modules/m/api or shared/api] --> FB[apiFetch]
  end
  FA -- "write (Idempotency-Key, If-Match)" --> API["/api/v1"]
  FB --> API
  API --> D{"Forge.Api pipeline<br/>flag on?"}
  D -- yes --> NET[".NET use case → store<br/>(batched SQL, IUnitOfWork + audit)"]
  D -- "no (YARP)" --> BFF["BFF dispatch → feature<br/>(batched SQL, transaction + audit/auditMany)"]
  NET --> PG[(PostgreSQL<br/>branch_id on every row)]
  BFF --> PG
  FA -. "any write: clear read cache" .-> RC[["BroadcastChannel<br/>forge.api-read-cache"]]
  FA -. "login / switch-branch / MFA: session-changed" .-> SC[["BroadcastChannel<br/>forge.session"]]
  RC -.-> FB
  SC -. "re-read /session; branch or user differs → reload or back to list" .-> SB
  SB -. "defaults: useBranchToday(); money: shared/lib/money" .- MB
```

## Proposals and open question: settled

The owner asked for these to be decided and built rather than left open. Each decision follows the code; none sets a gym business policy.

- **P-1. Server-side branch guard: built, for writes first and for reads since 2026-12-24.**
  - On every read and write except `/auth/*` and `/session`, `apiFetch` sends `X-Forge-Branch: <the branch this tab shows>`.
  - BFF `server/api/branch-guard.ts` (called from `authorize()` after authentication and the password-change gate) and .NET `Pipeline/BranchGuard.cs` (called at the same point of `ForgeEndpointPipelineMiddleware`) answer `409` with problem type `branch-changed` and the detail "Your active branch was changed in another tab. Reload this page before saving." (for a read: "Your active branch has changed. Reload this page.") when the header is no longer the session's active branch.
  - Reads are checked because an Owner can also move an account to other branches while its screens are open. A screen would then fill with the new branch's records under the old branch's name.
  - The header only refuses. The branch a request uses always comes from the session.
  - The header is optional. A request without it (scripts, older clients) behaves as before, so this is not a breaking change.
  - `openapi.json` lists only success responses and no cross-cutting headers (`Idempotency-Key` and `If-Match` are not in it either), so the contract is unchanged. The header and code are documented in [data-flow.md](../architecture/data-flow.md) and `ProblemCodes.BranchChanged`.
  - Tests: `tests/integration/server/branch-guard.test.ts` (through `dispatch()`) and .NET `PipelineParityTests` (three cases).
- **P-2. Currencies without two decimals: all ISO codes stay allowed.**
  - D-01 makes INR the default; it does not forbid other codes, and branches can already be created with any code. Restricting codes would be a policy change, so instead the UI is now correct for every code: display and conversion since AR-03, input step and validation since AR-07.
  - A non-ISO three-letter code still falls back to two decimals.
  - Existing INR data and screens are unchanged. A branch already created with JPY or KWD would show its stored integers correctly by ISO 4217, where before it showed them divided by 100.
- **P-3. One check for client and server access: built as a test.**
  - `tests/unit/shared/auth/route-access-parity.test.ts` maps every screen in `ROUTE_ROLES` to the operations it needs and fails if any role admitted to a screen is refused one of them by the BFF route. It also checks that the client's role groups equal `server/domain/access.ts`.
  - Together with `api-contract.test.ts` (BFF access = contract `x-forge-access`) and `ContractDiffTests` (.NET `ForgeAccess` = contract), the chain screen → BFF → contract → .NET is now checked end to end.
  - No mismatch exists today. The owner-only import apply is intentional and shown as such on the screen.
- **Open question (a cross-tab reload discarding a half-filled form): resolved without a per-screen flag.**
  - `shared/auth/unsaved-input.ts` notes when the user types into a form field on the current page (shell controls and search boxes excluded). A successful save or leaving the page clears it.
  - When another tab changes the branch or user, or a request comes back `409 branch-changed`, a tab with nothing typed reloads as before. A tab holding typed input stays as it is under a banner (`shared/layout/session-moved-banner.tsx`): "Saving on this page is blocked… Copy anything you typed, then reload."
  - That tab keeps sending its old branch, so the server refuses its requests. Nothing is lost and nothing lands in the wrong branch.
  - Tests: `session-cross-tab.test.tsx` (11), `unsaved-input.test.ts` (3).
