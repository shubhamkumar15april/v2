# Verification

Run on 2026-12-21, Windows host, branch `restructure/enterprise` (uncommitted; nothing committed or pushed).

## What changed

| Area | Change |
| --- | --- |
| BFF `apps/web/src/server/features/classes.ts` | `promoteWaitlist(context, branch, classId, startsAt, seats)` extracted from `cancelBooking` (same SQL, order and skip reasons). `PATCH /classes/{id}` now promotes `capacity − booked` waitlisted bookings when capacity rises on an upcoming scheduled class (F-01). |
| .NET Classes module | New `Application/Classes/WaitlistPromotion.cs`; `CancelBooking` uses it with 1 seat; `SaveClass` takes `IBranchDirectory` and promotes on capacity increase; `IClassStore`/`ClassStore` gain `BookedCountAsync`. |
| Tests | `apps/web/tests/integration/server/class-capacity-waitlist.test.ts` (3 cases: fill added seats skipping ineligible; fill only seats added; no-op when unchanged). `ClassesTests.Raising_capacity_promotes_the_waitlist_before_new_bookings` (PostgreSQL 17 via Docker). |
| Docs | `docs/audit/{SYSTEM_AUDIT,FINDINGS,DATAFLOW,VERIFICATION}.md`. |

No contract, schema, migration, demo-store or message change (the demo store cannot edit class capacity).

## Results (actually run)

| Command | Result |
| --- | --- |
| `npm run lint && npm run format:check && npm run typecheck && npm run test && npm run build` (= `npm run verify`; build with `FORGE_NEXT_DIST_DIR=.next-audit` so the k6 server on 127.0.0.1:3005, which serves `apps/web/.next`, kept running) | Pass. Vitest 30 files / 173 tests; build compiled, 51/51 pages. First run failed `format:check` on the new test file; fixed with Prettier and rerun green. |
| `dotnet test --project apps/api/tests/Unit/Forge.UnitTests` | Pass, 373/373. |
| `dotnet test --project tests/Integration/Forge.IntegrationTests --filter-class "*ClassesTests"` | Pass, 8/8 (includes the new test). |
| `dotnet format whitespace Forge.slnx --verify-no-changes` on the changed Classes files | No changes needed. |

Not run: the full `dotnet test --solution` (all integration projects), browser e2e and security suites after this change. The change touches only class capacity updates and booking cancellation, which the Classes integration tests cover.

## Remaining risks

- Superseded by round 2 and 3 below: F-03, F-05, F-06 fixed; F-02 withdrawn; F-04 and policies 1 and 5 run on recorded defaults.
- F-05 fixed in round 2.
- Superseded by round 4: every module is now reviewed.
- Existing data: addressed in round 3. Re-saving any upcoming class now fills its free seats from the waitlist.

## Round 2: open findings implemented (2026-12-21)

| Finding | Change | Tests |
| --- | --- | --- |
| F-05 | Invoice void requires `If-Match` (BFF, .NET, invoice screen). | `invoice-void-if-match.test.ts` (3); `LedgerTests` updated (428, 412, success). |
| F-06 | Backdated cancellation before the membership start → 422 (BFF, .NET). | `membership-cancel-backdate.test.ts` (3); `MembershipsTests` assertion. |
| F-03 | Migration `20261221000100_cancel_membership_scoped_bookings.sql` (CREATE OR REPLACE, same signature) + C# `CancelBookingsSql`: bookings covered by another live membership are kept. | `MembershipParityTests.Cancel_membership_keeps_bookings_covered_by_another_live_membership`; `PlatformComponentTests` count 15→16. |
| F-02 | Withdrawn after re-check (equivalent rules once `reconcile_member` runs). | — |
| F-04 | Default kept (balance stays owed); no code change. | — |

| Command | Result |
| --- | --- |
| lint, format:check, typecheck, Vitest, build (`FORGE_NEXT_DIST_DIR=.next-audit`, k6 server on :3005 untouched) | Pass; Vitest 32 files / 179 tests; build compiled. |
| `dotnet test --solution apps/api/Forge.slnx` (Docker, PostgreSQL 17) | Pass, 569/569 (was 567; +2 new integration tests). |
| `dotnet format whitespace Forge.slnx --verify-no-changes` | Clean. |

Not run: browser e2e, security and performance suites. The new migration has **not** been applied to any Supabase database; production needs the usual `supabase db push --dry-run` first. The F-03, F-04 and F-06 defaults await owner sign-off (FINDINGS, policies 1–4).

## Round 3: remaining items (2026-12-21)

| Item | Change | Tests |
| --- | --- | --- |
| Stale waitlists beside free seats (left by the F-01 bug) | Any save (`PATCH /classes/{id}`) of a scheduled upcoming class now fills free seats from the waitlist, not only a capacity increase (BFF `classes.ts`, .NET `SaveClass.cs`). To repair old data, re-save the class. To find affected classes: `SELECT c.id FROM forge.classes c WHERE c.status='scheduled' AND c.starts_at>now() AND EXISTS (SELECT 1 FROM forge.bookings w WHERE w.class_id=c.id AND w.status='waitlisted') AND (SELECT count(*) FROM forge.bookings b WHERE b.class_id=c.id AND b.status='booked') < c.capacity;` | `class-capacity-waitlist.test.ts` (+1); `ClassesTests.Saving_a_class_fills_free_seats_left_beside_a_waitlist` |
| Policies 1 and 5 | No code change: current behaviour kept as the recorded default (FINDINGS). | — |

| Command | Result |
| --- | --- |
| lint, format:check, typecheck, Vitest, build (`.next-audit`) | Pass; 32 files / 180 tests. |
| `ClassesTests` integration | 9/9. |
| `dotnet format whitespace --verify-no-changes` | Clean. |

Still not done: browser e2e (local Supabase isn't running) and the security and performance suites (other sessions own them). The line-level audit of the remaining modules is round 4 below.

## Round 4: line-level audit of the remaining modules (2026-12-21)

Scope: `operations.ts`, `portal.ts`, `privacy.ts`, `reports.ts`, `imports.ts`, `biometrics.ts`, `api/workspaces.ts` and their .NET ports (`Forge.Modules.{Operations,Portal,Privacy,Reports,CsvImport,Biometrics,Workspaces}`; reconciliation incidents in `Forge.Modules.Billing`). Checked for branch-scoping gaps, missing access checks, money/ledger errors, idempotency/ETag and BFF ↔ .NET drift.

Result: **no P0/P1 defect confirmed, so no code changed.** F-07 to F-17 recorded in FINDINGS (F-11 P2; the rest P3/P4), each with a proposed fix and the same behaviour in both stacks. Every SYSTEM_AUDIT row now has a status other than "Not reviewed". New policy question 6 (deletion requests).

| Command | Result |
| --- | --- |
| `npm run lint && npm run format:check && npm run typecheck && npm run test && FORGE_NEXT_DIST_DIR=.next-audit npm run build` (k6 server on :3005 untouched) | Pass; Vitest 32 files / 180 tests; build compiled, 51/51 pages. |
| `dotnet test --project tests/Integration/Forge.IntegrationTests` filtered to `AnnouncementsTests`, `OperationsTests`, `PortalTests`, `PrivacyTests`, `InsightsTests`, `ReportExportTests`, `ImportsTests`, `BiometricsTests`, `WorkspacesTests` (Docker, PostgreSQL 17) | Pass, 52/52. |

Not run: browser e2e, security and performance suites (unchanged code). The open findings F-07 to F-17 are not fixed; F-09, F-11, F-12 and F-15 are small two-stack changes, and F-07 needs a contract change.

## Round 5: F-09, F-11, F-12, F-15 fixed (2026-12-21)

| Finding | Change | Tests |
| --- | --- | --- |
| F-09 | Announcement edit rejects an expiry at or before `publish_at` (BFF, .NET). | Vitest (2); `AnnouncementsTests`. |
| F-11 | Re-pointing a device user on punch resolve resets the mapping to `pending`, clears the old door window and resyncs after commit (BFF, .NET). | Vitest (1); `BiometricsTests` against PostgreSQL. |
| F-12 | Punch ingest holds a per-branch transaction advisory lock (BFF, .NET). | Vitest (lock order). No concurrency test. |
| F-15 | Resolving a resolved incident → 409 "Incident is already resolved."; note and resolver kept (BFF, .NET). | Vitest (2); `ReconciliationIncidentsTests`. |

| Command | Result |
| --- | --- |
| lint, format:check, typecheck, Vitest, build (`.next-audit`, port 3005 untouched) | Pass; 33 files / 186 tests. |
| `dotnet test --solution Forge.slnx` | Pass, 570/570. |
| `dotnet format whitespace --verify-no-changes` | Clean. |

No contract change: the contract lists no 4xx responses for any operation. Not run: browser e2e, security, performance.

## Round 6: workflow specification audit (2026-12-21)

- **Coverage.** The pasted 61-workflow specification is classified in `WORKFLOWS.md`: 32 OK, 1 defect fixed (WF-30 → F-18), 4 PART, 4 DEC, 20 OPT (61 in all). No optional features were built.
- **F-18 fixed** in both stacks, with tests. **F-19** (inert `graceDays` setting) is recorded as policy 7 with no code change.
- **Results (run):** web verify passed (lint, format, typecheck, 33 files and 187 tests, build to `.next-audit`); `dotnet format whitespace` clean; `dotnet test --solution` 571/571. Not run: browser e2e, security and performance suites, a real concurrent ingest-vs-desk test. Also not applied: the round-2 migration, to any Supabase database.

## Round 7: F-19 grace period wired in (2026-12-21)

- New migration `20261221000200_membership_grace_days.sql` replaces `member_access_status` and `reconcile_member`, with the same signatures and grants. The C# ports change with it. The baseline migration count is now 17.
- Not changed: `run_membership_lifecycle` and its C# port still select members whose `end_date < today`. That set includes everyone in grace, so they get a no-op reconcile. Class booking and the dashboard `activeMembers` count ignore grace.
- **Results (run):** web verify passed (33 files, 187 tests, build to `.next-audit`); `dotnet format whitespace` clean; `dotnet test --solution` 576/576, including the new grace parity test. Not applied to any Supabase database; browser e2e not run.

## Round 8: optional workflows built (2026-12-21)

- Built per the owner's request: plan change, suspension and reactivation, auto-renew run, overdue reminders, discounts, check-out and occupancy, shifts, inactive members, complaints, product sale and cash desk. PT, taxes, referrals and trainer commission (PT-dependent) were excluded. Defaults are in `FINDINGS.md` question 9.
- New migration `20261221000300_operational_workflows.sql` (tables only, no functions; baseline count now 18). 22 new BFF operations in the contract, BFF only. .NET enforces suspension at check-in, booking and device admission, and accepts discounts on enrollment and renewal.
- UI: Complaints, Shifts and Counter pages; occupancy and check-out on Attendance; automation and inactive members on Renewals; suspend, auto-renew and plan change on member detail; discounts on enrollment and quick renew (demo store covers the enrollment discount; the new pages are server-only in demo).
- Known gap: the member page cannot show whether auto-renew is on, because the workspace read does not return it.
- **Results (run):** `dotnet test --solution` 577/577 (new suspension and discount integration tests); `dotnet format whitespace` clean; 22 new Vitest tests pass. Web verify passed (lint, Prettier, typecheck, 34 files / 209 Vitest tests, build to `.next-audit`). Not applied to any Supabase database; browser e2e not run.


## Round 9 (2026-12-21): F-20 duplicate writes, required-field asterisks

- **Changed:**
  - `POST /members` and `POST /expenses` accept an optional `Idempotency-Key` in the BFF and .NET.
  - The UI keeps one key per write attempt (`shared/api/write-attempt.ts`).
  - "(required)" labels became an asterisk (`shared/ui/required-mark.tsx`).
- **Results (run):**
  - Web verify passed: lint, Prettier, typecheck, 36 files / 216 Vitest tests, build to `.next-audit`.
  - `dotnet format whitespace` clean.
  - `dotnet test --solution`: 576/579. The 3 failures were database connection timeouts in unrelated tests (worker jobs, baseline adoption, dropped functions), seen while the local Supabase stack shared Docker.
  - Rerun on their own, `DroppedFunctionsTests` + `DatabaseIntegrationTests` passed 20/20 and `Forge.Worker.IntegrationTests` passed 7/7.
  - The new `A_retried_*` tests passed.
- **Not run:** browser e2e. Not applied to any hosted database.

## Round 10 (2026-12-21): Members workspace uses the full screens, new tabs, member codes

- **Changed:**
  - The Members workspace tabs Payments & invoices, Attendance, Renewals, Plans and Complaints render the full screens.
  - Account shows the full member profile.
  - The reduced attendance and renewals panels were removed.
  - Class rosters and complaints return `memberCode`, shown beside names.
- **Results (run):**
  - Web verify passed: lint, Prettier, typecheck, 36 files / 216 Vitest tests, build to `.next-audit`.
  - .NET build and `dotnet format whitespace` clean.
  - `ClassesTests`, `ContractDiffTests`, `MembersTests` and `OperationsTests`: 26/26.
- **Not run:** the full .NET suite and browser e2e. Not seen in a browser.

## Round 11 (2026-12-21): add-member form, login marks, member codes across branches

- **Changed:**
  - Add member: no page subtitle or helper text; the duplicate panel shows only when something matches; the owner phone override shows only after a phone match; mobile number and email are required (browser `required` plus the message "Mobile number and email are required.").
  - The server still accepts members without phone or email (CSV import, enrollment, older records); a server-side rule would be a separate change.
  - Login: no asterisks.
  - Member codes: one counter for all branches (F-22, migration `20261221000400_global_member_codes.sql`).
- **Results (run):**
  - Migration applied to local Supabase (`migration up --local`, with 20261221000100–300), exit 0.
  - Web verify passed: lint, Prettier, typecheck, 36 files / 217 Vitest tests, build to `.next-audit`.
  - .NET build and `dotnet format whitespace` clean.
  - Unit tests 377/377, after updating the baseline count to 18 migrations plus the preamble.
  - `MembersTests` (new cross-branch ascending test), `MembershipsTests`, `OperationsParityTests` (import parity on the global counter), `ClassesTests` and `ContractDiffTests`: 26/26.
- **Not run:** the full .NET integration suite, browser e2e, and any production migration.

## Round 12 (2026-12-21): mobile number and email required everywhere

- **Rule:** every new member needs a valid mobile number and email. Edits cannot clear either one.
  - Messages: "Mobile number is required." and "Email is required."; problem type `validation-error` (unchanged).
  - CSV rows give "Provide a mobile number." and "Provide an email.".
- **Where it is enforced:**
  - Create: BFF `createMemberRecord`, used by add member, enrollment and lead conversion; .NET `MemberRecords.CreateAsync` (same three paths).
  - Edit: BFF PATCH and .NET `MemberEditing`, only when the field is sent, so existing members without contact details can still be edited otherwise.
  - CSV import: row parsing in the edge function `forge-csv-preview` and `MemberCsv.cs`; no database function changed.
  - UI: Add member, both Enroll forms (`/enroll` and the Members tab) and member edit mark both fields with `*` and `required`.
- **Behaviour change:** converting a lead that has no email now fails with "Email is required." Add the email to the lead first.
- **Results (run):**
  - Web verify passed: lint, Prettier, typecheck, 36 files / 217 Vitest tests, build to `.next-audit`.
  - .NET build and format clean; unit tests 377/377.
  - `MembersTests`, `MembershipsTests`, `LeadsTests`, `LedgerTests` and `CoexistenceTests`: 24/24.
  - Test bodies now send phone and email, and e2e `enroll()` always fills them.
- **Not run:** the full .NET integration suite, browser e2e (tests/e2e has no node_modules here), and the edge function under Deno.

## Round 13 (2026-12-22): role visibility, one enrollment flow, leads in Add member

- **Access by role (F-24):**
  - `shared/auth/route-access.ts` maps each screen to its roles; the app shell shows "You don't have access to this page" for other roles.
  - Revenue and forecast cards show to Owner and Manager only. Trainers no longer get the Trainers link. Settings loads branch data only for Owner and Manager.
  - Server access is unchanged. The full matrix is in `docs/architecture/role-access.md`.
- **Enrollment (F-23, F-21):**
  - Enrollment takes existing members only.
  - Add member offers Create & enroll.
  - One submit enrolls, takes the payment and shows the receipt.
  - `/enroll` and the Members tab are now one implementation. The legacy `memberships/screens/enroll-screen.tsx` is deleted.
  - The Members workspace links Payments, Attendance, Renewals, Plans, Complaints and Leads to their own pages.
- **Leads (F-25):**
  - Add member has a Member / Lead (enquiry) switch.
  - `/leads` keeps the pipeline, with an Add lead button that opens that form.
  - The Leads sidebar link moved into the Members rail.
- **Results (run):**
  - Round 13 verify, before the leads merge, passed: lint, Prettier, typecheck, 38 files / 232 Vitest tests, and the build to `.next-audit`.
  - After the leads merge, typecheck is clean and `tests/integration/modules/members` passes 11/11.
  - Full web verify after the leads merge passed: lint, Prettier, typecheck, 38 files / 234 Vitest tests and the build. It left one unused-variable warning in `leads-screen.tsx`, since removed; eslint, Prettier and the typecheck on that file are clean afterwards.
- **Not run:** browser e2e (tests/e2e has no node_modules here; `enroll.page.ts` and `leads.page.ts` were updated for the new flows) and the .NET suites (no .NET code changed).

## Round 14 (2026-12-22): business flow in order, inactive members, owner alerts, hands-on review

- **Business flow (F-26):** Lead → Add member (or Convert & enroll from the lead) → Plan → Payment → Invoice (Paid / Partly paid / Due) → Message ("plan is now active", queued through `POST /integrations/reminders`) → Account history. Each step is its own page under `/enroll/*` with `?memberId=…` and the ids made so far, a stepper, Back and Save & continue. Static export is unaffected: there are no server-only Next APIs.
- **Inactive members and alerts:** `/members/inactive` (Expired, Frozen, No plan, Not visiting) with Renew / Re-enroll. `GET /alerts` (management, branch-scoped, four counts) feeds the bell and the Gym desk card. Per-user switches are in Gym desk settings › Owner alerts. Reception gets neither, and its browser makes no `/alerts` call.
- **Look and feel:** shared `Breadcrumbs`, `EmptyState`, `SummaryCard` and `FlowStepper`, plus `PageHeader` breadcrumbs and status, on member, lead, billing, invoice and payment pages. One invoice status vocabulary (F-29).
- **Bugs found on the walk and fixed:** BFF reminder enqueue answered 200 with a wrapper body (F-27); demo consent and queue in one click (F-28); inactive groups showed "—" until opened.
- **Hands-on review:** done against local Supabase only (dev server on 127.0.0.1:3010 with its own dist dir, no `.env` file loaded), as the local e2e Owner and as a Reception account created on the local stack. Findings and ranked improvements: [UX_REVIEW.md](UX_REVIEW.md) (F-30). Fixed afterwards: the lead detail shows the formatted source; the Gym desk tip describes the step-by-step enrollment.
- **Tests added:**
  - `tests/integration/modules/members/join-flow.test.tsx`: demo walk of every step, pay later → Due, no member, inactive tabs.
  - `tests/unit/shared/api/alerts.test.tsx`: alert lines, preferences, demo counts, demo reminder consent and dedup.
  - `tests/integration/server/owner-alerts.test.ts`: access, branch scoping, unknown query parameter.
  - `tests/integration/server/reminder-enqueue.test.ts`: 201 + `Location`, 200 dedup.
  - E2E page objects: `enroll.page.ts` (rewritten for the steps), `inactive-members.page.ts` (new), `leads.page.ts` (Convert & enroll), `forge-app.ts`.
- **Results (run):**
  - `FORGE_NEXT_DIST_DIR=.next-audit npm run verify` from the repo root passed. That covers lint (naming, file names, data flow with 0 legacy direct calls, headers), Prettier, typecheck, 42 files / 247 Vitest tests, and the build. The first run failed on one naming-convention error in `inactive-members-screen.tsx`, fixed before the second run.
  - After that run, the unused `InvoiceTone` was removed from `billing/screens/billing/shared.tsx`. ESLint, Prettier and `tsc --noEmit` are clean after that change.
  - `npm run e2e:verify` passed: framework lint and the 3 workbook checks.
  - In the browser against local Supabase, walked as Owner and Reception: lead → Convert & enroll → plan → part payment (Partly paid) → message queued (and deduplicated on repeat) → account history; inactive groups; bell and desk alerts; turning an alert off and on.
- **Not run:** the browser e2e suites (`test:e2e`, `test:e2e:server`); demo mode in a browser (covered by Vitest only); the .NET suites (no .NET code changed, and `ContractDiffTests` checks only .NET operations against the contract, so the BFF-only `GET /alerts` does not affect it); security and performance suites.
- **Left for the owner:** the policy questions under "Unknown business policies" item 10 in FINDINGS.md. Two old files are no longer used and can be deleted: `modules/members/components/panels/enroll-receipt-panel.tsx` and `modules/members/screens/member-enroll-screen.tsx`. `GET /alerts` still needs a .NET port (tracker).

### Round 14 follow-up (2026-12-22): review findings fixed (F-30)

- **Changed (web only; no API, contract, migration or .NET change):**
  - The members list uses a container query (`@2xl`) instead of the window width to choose table or cards, in both the server and demo lists.
  - The sidebar shows a Leads entry under Members on `/leads*` (Members is marked `aria-current="true"`, Leads `"page"`). Leads, Add lead and lead detail have Members › Leads breadcrumbs.
  - `createLead` returns the new id. Save lead goes to `/leads?created=<id>`, which shows "Lead saved. Open lead".
  - The enrollment breadcrumb reads "Lead: <name>". The plan picker has a full-width row.
  - `useOwnerAlerts` reads `/alerts` once, then when the bell opens, when the window regains focus, and every 5 minutes, not on every navigation.
  - Billing: the collection rate shows "<received> received of <billed> billed". On the server view, when more payments exist than were loaded, Payments received no longer says "All recorded payments".
  - Lead detail: when the lead has no email, Convert asks for it, saves it with `PATCH /leads/{id}` (`If-Match`), reloads the lead, then converts. Found on the browser re-check. Demo mode is unaffected because lead conversion runs only in server mode there.
- **Tests added:** `tests/integration/modules/leads/lead-review-fixes.test.tsx` (5 tests: the Save lead redirect, the created notice and breadcrumb, no notice on a plain visit, the alert re-read timing, and email-then-convert order with `If-Match`); `join-flow.test.tsx` gained the breadcrumb and plan-row test, and its two walk tests now have a 20 s timeout. They took more than 5 s when run in parallel.
- **Results (run):** `FORGE_NEXT_DIST_DIR=.next-audit npm run verify` from the repo root passed: lint (data flow: 0 legacy calls), Prettier, typecheck, 43 files / 253 Vitest tests, build. In the browser against local Supabase only (127.0.0.1:3010, no `.env` loaded), as Reception, with the viewport set to 1,211×908: members list as cards with every action visible; Add lead → "Lead saved", the sidebar Leads entry and breadcrumbs; a lead with no email → email asked for → converted → Plan step with "Lead: <name>" and the full plan price; the collection-rate line. Local test data: lead and member M-000005, not enrolled.
- **Not run:** the browser e2e suites, the .NET, security and performance suites, and demo mode in a browser.
- **Not changed:** the Reception bell count (re-checked: the count is real); re-sign-in after a forced password change, and whether Add lead should require an email (both owner questions, FINDINGS item 10).

### Round 15 (2026-12-22): remaining findings fixed (F-07, F-08, F-10, F-14, F-16, F-17) and owner decisions applied

- **Owner decisions (2026-12-22):** F-10: return the existing pending deletion request. F-16: the lead funnel filters by From–To. Forced password change: stay signed in. Add lead: email stays optional.
- **Changed (BFF and .NET together):**
  - F-07: `POST /inventory/{id}/movements` accepts `Idempotency-Key` (replays the first 201); the inventory screen sends one per attempt.
  - F-08: `GET /expenses` `netTotalMinor` is the sum over the whole filter (one extra `sum()` when there is more than one page).
  - F-10: a repeat `POST /portal/member/deletion-request` while one is pending answers 200 with that request and writes nothing. `openapi.json` gains the 200 response; API types regenerated.
  - F-14: mapping delete + audit in one transaction; device sync keeps `Revoked` while `revoked_at` is set.
  - F-16: `GET /reports/lead_funnel` counts leads created and activities logged in the window (branch time zone). The reports screen no longer marks it as a snapshot.
  - F-17: new migration `20261222000100_import_codes_without_gaps.sql` (replaces `apply_import_preview`, no new function) and its C# port reserve codes only for rows really inserted. Parity test checks the counter grows by exactly the rows created.
  - Password change: every existing session is still revoked (AC-028) and other provider sessions are signed out (`scope: "others"`), then the browser that made the change gets a fresh session (`issue()` / `SessionIssuer`). The account page no longer sends you to sign in. .NET also drops the cached session and its `forge_access` cookie.
  - UX item 12: the lead timeline formats the stored activity text on screen; stored data is unchanged.
- **Tests added or changed:** Vitest `idempotent-creates` (F-07 block), `expense-net-total`, `biometric-mapping-remove`, `portal-deletion-request`, `lead-funnel-window`, `password-change-keeps-session`, `activity-text`. xUnit: `OperationsTests` (retried movement, net total), `BiometricsTests` (revoked device), `OperationsParityTests` (import counter), `PortalTests` (repeat request), `ReportExportTests` (funnel window), `IdentityTests` (old sessions revoked, fresh session signed in, `mustChangePassword` false). `PlatformComponentTests` now expects 21 baseline scripts; it expected 19 and was already failing (20) before this round.
- **Results (run):**
  - `FORGE_NEXT_DIST_DIR=.next-audit npm run verify` from the repo root passed: lint, Prettier, typecheck, 49 files / 264 Vitest tests, build.
  - `dotnet build Forge.slnx` with no warnings; `dotnet format --verify-no-changes` clean.
  - `Forge.UnitTests`: 377 passed.
  - `Forge.IntegrationTests` (Docker, PostgreSQL 17) for Operations, Biometrics, OperationsParity, Portal, ReportExport and Identity: 36 passed. The first run failed one test because the test itself created its item without `unitCostMinor`; fixed, and the Operations class re-ran green (11/11). `ContractDiffTests` passed.
- **Not run:** the full `Forge.IntegrationTests` and `Forge.Worker.IntegrationTests` suites, the browser e2e, security and performance suites. The new migration was not applied to local Supabase: it ran only inside the .NET baseline in the test container. Nothing touched production.

### Round 16 (2026-12-22): one navigation configuration, primary and secondary sidebars kept

- **Approved structure:** `docs/architecture/navigation.md` (audit, ownership, structure, open items). Owner choices: the structure as proposed; the Members rail loses its links into other modules; Import members only in the Members menu; Attendance gets a rail of in-page sections.
- **Changed (web only; no API, contract, migration or BFF change):**
  - New `src/shared/navigation/` (`nav-config.ts`, `nav-model.ts`, `secondary-nav.tsx`, `secondary-layout.tsx`, `collapse-toggle.tsx`). The primary sidebar, command palette, mobile bar, account menu and Settings › Appearance & menu pin list are all built from it; seven hand-kept lists are gone. Visibility comes only from `ROUTE_ROLES` (an entry can narrow it, never widen it).
  - Members: one shared rail (destinations, then quick actions) on `/members`, `/members/inactive`, `/members/import` and `/leads`. Payments, Attendance, Renewals, Plans and Complaints left the rail (they are primary items; old `?tab=` links still redirect). Import members left the primary sidebar and the Members header.
  - Settings: the hub's rail is the shared component (filter, collapse and labels kept).
  - Attendance: rail "On this page" (Occupancy, Check-in, Activity log). The header's saved "Default view / filter" stays and gains Biometric.
  - Active state: one rule (`ownerOf`, `activeSecondaryId`); Leads and Import special cases removed. Back: `PageHeader` names the owning module from the config and no longer falls back to `router.back()`. Collapse: one button and hook, `aria-expanded` + `aria-controls`, folded secondary rails remembered in `nav.collapsedRails`.
- **Tests added or changed:** Vitest `tests/unit/shared/navigation/nav-model.test.ts` (every page has one owner, every href exists, no duplicates, no cross-module rail entries, visibility equals `canAccessRoute` per role, demo hides server-only, active entry per tab/hash, palette, mobile bar, Back labels), `tests/integration/shared/navigation/secondary-nav.test.tsx`, `app-shell-nav.test.tsx`; `members-workspace.test.tsx` updated for the new rail. e2e `customization.spec.ts`: account-menu labels.
- **Results (run):**
  - `FORGE_NEXT_DIST_DIR=.next-audit npm run verify` from the repo root passed: lint, Prettier, typecheck, 52 files / 301 Vitest tests, build. After the browser check fixed one bug (below), lint, Prettier, typecheck and Vitest were re-run: 52 files / 302 tests passed (the build was not re-run for that one-line change).
  - `npm run e2e:verify` (framework lint and workbook): 3 passed.
  - Browser, demo build on 127.0.0.1:3011 (owner role): Members rail on the directory and on `?tab=issues` (one current entry, Back "Back to Members"); Attendance anchors (Activity log current, sticky rail); Settings rail on `/settings/appearance` (gear lit, Account & security hidden in demo); phone (375 px) and tablet (768 px) strips without page overflow, bottom bar marking Members; keyboard: Tab to "Collapse members menu", Enter folds it (`aria-expanded` false), focus ring on the next link. No console or server errors.
  - Bug found in the browser and fixed: in demo the Attendance rail had no current entry with no hash, because the fallback was the hidden Occupancy entry. The current entry is now chosen among visible entries only; a test covers it.
- **Not run:** the Playwright demo and server suites (`customization.spec.ts` and the settings page object depend on the labels changed here), the security and performance suites, and a server-mode browser check (Leads, Import and the Occupancy entry are server only). Nothing touched production.

### Round 17 (2026-12-22): navigation review applied (all six decisions)

- **Decisions:** `docs/architecture/navigation-review.md` §7, all six taken as proposed; §8 records what changed. `docs/architecture/navigation.md` describes the result.
- **Changed (web only; no API, contract, migration, BFF or permission change; every route kept):**
  - `nav-config.ts`: group key/label split (`NAV_GROUP_LABELS`; saved keys Operations, Revenue, Insights, Training & Floor, Administration kept, `Training` added). Sidebar: Front desk (Gym desk, Attendance, Members, Renewals, Classes, Complaints), Finance (Payments & invoices, Counter sales, Inventory, Membership plans, Expenses), Team & floor (Trainers, Shifts, Announcements, Equipment), Training (Portal, Workouts, Assessments), Insights (Analytics, Reports & exports), Administration (Staff accounts, Audit log, Health data & privacy, Reconciliation). Members menu: Member balance, Needs attention, Add member → `/members/new`. Settings menu: Overview (All settings), This branch, All branches (Branches), Personal; Team & compliance removed.
  - `nav-model.ts`: labels in the sidebar and palette; members (role `member`) get one list without headings; `addButtonLabel`. `app-shell.tsx`: headings show labels and fold by key; header button "Enroll member" / "Add member" after its target.
  - Members: `?tab=add` forwards to `/members/new` (keeps `kind=lead`); `/members/new` shows the Members menu. Settings: `/settings/team` forwards to `/accounts`; the Team card is gone; section titles match the menu; the add-button setting names its choices the same way.
  - Page headings: Counter sales, Staff accounts, Health data & privacy; Gym desk "Staff accounts" quick link. Old names stay as palette keywords.
- **Tests added or changed:** `nav-model.test.ts` (new "hierarchy" block: group order and labels for owner and trainer, saved keys, renamed labels, members' flat list, Settings sections with no duplicate of a sidebar page and `/settings/team` still guarded, Add member's address and button label, palette categories); new `tests/integration/modules/organization/settings-navigation.test.tsx` (hub groups, `/settings/team` forwards); `app-shell-nav.test.tsx` (Finance toggle, labels not keys, Team & floor folded by its saved key, header button name); `secondary-nav.test.tsx` and `members-workspace.test.tsx` for the renames. e2e: `customization.spec.ts` (Branches), `admin.page.ts` (retention heading), `settings.page.ts` (`expectHub` checks the Settings menu, since section headings no longer contain "Settings").
- **Results (run):**
  - `FORGE_NEXT_DIST_DIR=.next-audit npm run verify` from the repo root passed: lint, Prettier, typecheck, 53 files / 314 Vitest tests, build. (The first run stopped at Prettier on `nav-config.ts`; formatted and re-run.) The later Branches card title change was checked with Prettier, ESLint, typecheck and its Vitest file only.
  - `npm run e2e:verify`: 3 passed.
  - Browser, demo build on 127.0.0.1:3011: owner sidebar Front desk / Finance / Team & floor (folded) / Insights in the new order; reception sees Front desk, Finance, Team & floor; header "Enroll member" → `/enroll`, and "Add member" → `/members/new` after switching the setting (switched back); Settings menu with the four sections and no Team & compliance; `/settings/team` lands on Staff accounts; `/members?tab=add` lands on `/members/new` with the Members menu (Add member current, Members lit in the sidebar); phone (375 px) `/settings/locations` titled Branches, no overflow. No console errors.
- **Not run:** the Playwright demo and server suites, security and performance suites, and a server-mode browser check (the members' flat sidebar, the Training group, Counter sales, Staff accounts and Health data & privacy are server only; the demo role switcher has no Trainer or Member, so those are covered by unit tests only). Nothing touched production.


### Round 18 (2026-12-22): related pages, and one Add member flow

- **Decisions (owner, 2026-12-22):** health data stays as it is (Health data & privacy under Administration); the all-branches view is designed, not built (`docs/architecture/all-branches-view.md`, five decisions open); Add member is one flow that saves at Review, Pay later stays open to owner, manager and reception, and existing members use the same steps (`docs/architecture/member-onboarding.md` §4).
- **Changed (web only; no API, contract, migration, BFF or permission change):**
  - Related pages (`navigation-review.md` §9): `RELATED_SETS` in `nav-config.ts`, `relatedPages` in `nav-model.ts`, a "Related pages" row in `PageHeader` (`relatedTo` override; filtered by role and demo).
  - Add member (`member-onboarding.md`): `/members/new` is one five-step flow (Member details → Membership → Payment → Review → Complete); nothing is saved before Review. `/enroll` and `/enroll/plan` redirect to it, keeping `memberId` and `leadId`. The header button is always "Add member". The Members menu's "Enroll & collect" entry, the "Top bar add button opens" preference and the "New profile only" desk shortcut are gone; saved `/enroll` shortcuts read as Add member. Profile, directory preview, Inactive members and lead conversion links open the flow at Membership. The invoice, message and account pages lost their step bar and name where they go instead of "Next". The demo store's `enrollMember` takes the payment so the invoice is paid or partly paid in the same update. `FlowStepper` gained skipped steps and clickable done steps.
  - Controls table (primary item, secondary item, chevron, Back, Next, Breadcrumb, Cancel) in `navigation.md` §3.4.
- **Tests added or changed:** `join-flow.test.tsx` rewritten for the flow (full walk with a partial payment and the follow-up pages, profile only with Payment skipped, existing member with a lead breadcrumb and Pay later, Back keeps details, Cancel confirmation, `/enroll` redirects); new `tests/unit/modules/members/add-member-model.test.ts`; `nav-model.test.ts` (one Add member entry; related pages), new `related-pages.test.tsx`; `app-shell-nav`, `secondary-nav`, `members-workspace`, `lead-review-fixes` updated. e2e: `enroll.page.ts` walks the new flow; `leads.page.ts` and `inactive-members.page.ts` expect `/members/new?memberId=`.
- **Results (run):**
  - `FORGE_NEXT_DIST_DIR=.next-audit npm run verify` from the repo root passed: lint, Prettier, typecheck, 55 files / 327 Vitest tests, build. Afterwards the profile and directory-preview Enroll links were pointed straight at `/members/new` (they had relied on the redirect); for that change Prettier, ESLint, typecheck and the members Vitest files (5 files / 24 tests) were re-run and passed, the build was not.
  - `npm run e2e:verify`: 3 passed.
  - Browser, demo build on 127.0.0.1:3011, Reception: header "Add member" → `/members/new`; details → Membership (plan, end date, charges; no discount field for reception) → Payment (partial ₹1,000) → Review ("₹1,000.00 now by UPI; ₹1,800.00 stays due") → Complete (member code, invoice, paid ₹1,000, due ₹1,800, next actions); Invoice and receipt showed Partly paid with the payment allocated. `/enroll/plan?memberId=m_08` landed on "Enroll member"; Cancel with nothing entered returned to the profile. No document overflow at a 441 px viewport; no console errors.
- **Not run:** the Playwright demo and server suites (the onboarding and AC-050 specs now walk the new flow through `enroll.page.ts`), the security and performance suites, and the server-mode path (enroll call followed by a separate payment call; a payment failure after a saved enrollment is shown on Complete with Collect payment) in a browser. Nothing touched production.

### Round 19 (2026-12-22): live server-mode test of every module, fixes from it

- **Setup:** a server-mode build on 127.0.0.1:3012 against the **local** Supabase stack only (no inherited `FORGE_*`/`SUPABASE_*`/`NEXT_PUBLIC_*`, no `.env.local`), signed in as a local test owner created on that stack. The "Failed to compile … join-plan-screen.tsx … os error 2" overlay on a developer's `npm run dev` (port 3000) is a stale webpack watcher entry for the file Round 18 deleted; nothing imports it and builds pass. Restarting that dev server clears it; no code change.
- **Bugs found and fixed:**
  - `POST /billing/overdue-reminders` (Renewals › Queue overdue reminders) answered 500 on every call: PostgreSQL 42P08, because `$2` (gym day) and `$3` (channel) were each used both as text and as a typed column. `server/features/renewals.ts` now casts them (`$3::text`, `$2::text`, `$2::text::date`); the idempotency key text is unchanged. This affects production (the BFF serves it); not ported to .NET yet.
  - New class: the start and end typed at the desk were sent as UTC (`…T07:00:00Z`), so a 07:00 class showed as 12:30 in Asia/Kolkata. `class-new-screen.tsx` converts with the branch zone (`shared/lib/zoned-time.ts`), and its default date is the branch's day.
  - Times shown in UTC instead of the branch zone: announcements list, audit log, lead activity timeline, staff sessions' last seen, reconciliation incidents, and the paid-invoice receipt. All now use the branch zone (`formatDateTime`, or the new second-precise `zonedTimestamp` where seconds matter). The announcement form reads its publish/expiry fields as branch time (was the browser's zone).
  - Settings › Branch & policies: the "saved" message never appeared, because `refreshSession()` set `loading` and the app shell unmounted the page. A refresh of a signed-in session now keeps the page mounted (`shared/auth/session-context.tsx`); first load and sign-out still show the loading screen.
  - Add member for an existing member: the done "Member: …" step looked clickable but did nothing; `FlowStepper` steps can now be `locked` and render as text.
- **Small improvements:** Counter sales' success notice links straight to the new invoice ("Take payment"); Equipment maintenance tasks show the asset, a formatted due date and the assignee instead of only a raw date.
- **Checked live and working (2xx and the screen updated):** Add member (new member with discount and full payment; existing member with partial payment; lead → Convert & enroll with Pay later; welcome message skipped without consent), check-in and owner override, Pay now, plan create, class create, announcement publish, shift create, complaint log and resolve, expense, inventory receive (issue beyond stock gives 409 "Inventory movement would make stock negative."), counter open / sale / close with variance, equipment register and task, auto-renewals run, staff account create (one-time password shown, must change on sign-in), branch settings save (version v1 → v3), all 8 report CSV exports, audit log entries for those actions, lead stage change and activity.
- **Findings, not changed (need a decision):** a plan's "+100 INR new version" is a fixed price bump, not a price editor; the attendance override sends an empty reason and shows the server's message (no client-side check); `GET /api/v1/media/library` is 404 on Settings › Integrations (Media is .NET-only by design); the member portal shows class times in UTC, labelled, because member sessions cannot read the branch's zone (needs a contract field); the server log warns "Calling client.query() when the client is already executing a query" (pg deprecation).
- **Tests added or changed:** `tests/unit/shared/lib/zoned-time.test.ts` (new: wall time → UTC across zones and DST, branch day, second-precise stamps, `datetime-local` values); `session-auth.test.tsx` (a signed-in refresh never sets `loading`); `join-flow.test.tsx` (existing member's first step is not a button); `operational-workflows.test.ts` (overdue-reminder SQL with the casts); `lead-review-fixes.test.tsx` (session mock gained `branches`).
- **Results (run):** `npm run lint` (incl. names, data flow, headers) passed; `npm run format:check` passed; `npm --prefix apps/web run typecheck` passed; Vitest 56 files / 335 tests passed; a server-mode `next build` (into `.next-live`, the build that served the live test) passed. The fixed overdue-reminder statement was also prepared against the local PostgreSQL 17 schema (parameters typed `text,text,text,text`). After the rebuild, each fix was re-checked live: Queue overdue reminders 200 ("0 overdue-invoice reminders queued."); branch settings shows its saved message; audit log, lead timeline and announcements show IST; a 07:00 class on 24 Dec is stored as 01:30Z and shown as 07:00; the counter sale's "Take payment" opens INV-2026-000007; the equipment task reads "AST-LIVE-01 — Treadmill 3 · Due 22 Dec 2026 · Desk Review"; the existing member's step bar has no buttons.
- **Not run:** `npm run verify` as one command (its parts were run separately), the Playwright demo and server suites, the security and performance suites, the .NET tests (no .NET code changed), a reminder actually queued (the local data has no overdue invoice with an SMS-consenting member), the reception-role walk-through and the staff first sign-in password change. Nothing touched production; the developer's dev server on port 3000 was not used or stopped. The local test owner, the reception account `desk.live@example.com` and the test records stay on the local stack.

### Round 20 (2026-12-22): the five Round 19 leftovers, read-only live check of the developer's server

- **Fixed (F-31):** plan "New version" editor (price, duration, max freeze days, effective-from; creates the next version, never edits one; refuses an unchanged draft; demo store accepts `effectiveFrom`); attendance override reason checked on screen with the server's rule and wording ("Reason is required and must be at most 300 characters."), so the raw server message no longer appears; member and trainer portals show class times in the branch zone through a new required `timeZone` on `MemberPortalDto` and `TrainerPortalDto` (BFF, .NET `Forge.Modules.Portal`, `openapi.json`, regenerated `api-schema.d.ts`); Settings › Integrations waits for `GET /media/library` and on the BFF's 404 shows "Not available" and "The video library is not available on this server yet." (same notice in the video lists); `withDatabase` chains every statement on its connection, which removes pg's "Calling client.query() when the client is already executing a query" warning (`Promise.all` in `admin.ts` and `alerts.ts`).
- **Live check (read-only):** the developer's `npm run dev` on port 3000, which uses the **production** Supabase project, opened in the in-app browser; the developer signed in themselves (owner). Pages opened, nothing created, edited, paid or saved: overview, attendance, members, add member, import, leads, renewals, classes, new class, complaints, payments, counter, inventory, plans, expenses, trainers, shifts, announcements, equipment, analytics, reports, staff accounts, audit, retention, reconciliation, and settings (all, branch, integrations, branches, desk layout, account). Clean: no script errors, no horizontal overflow at 984 px or 1,440 px, times in IST (audit log, announcement default 17:52 at 12:22Z, class date = branch day). After hot reload Settings › Integrations and Classes › On-demand showed the new media notice.
- **Found live, not a code defect (owner action):** `GET /occupancy` (Attendance), `/complaints`, `/cash-desk` and `/sales/catalog` (Counter) and `/shifts` answer 500 "An unexpected error occurred.". They read `attendance_checkouts`, `complaints`, `cash_sessions`, `inventory_items.sale_price_minor` and `staff_shifts`, which `infra/supabase/migrations/20261221000300_operational_workflows.sql` creates. That file, like every migration from `20261215000100` to `20261222000100` (8 files), is untracked: never committed or pushed, so production does not have them while this checkout's BFF already uses them. Fix: commit them and run `npx supabase --workdir infra db push --remote --dry-run`, then the push. Not inferred from server logs (the dev server's output was not visible); the schema was not queried.
- **Side effect of reading:** opening Reports loads a JSON preview, which the server audits as `report.exported` (format json, 0 rows); one such row was written to the production audit log by this check. Existing behaviour, recorded for the owner.
- **Tests added or changed:** `catalog/plan-version-editor.test.tsx` (5), `operations/override-reason.test.ts` (1), `server/portal-time-zone.test.ts` (2), `media/media-library-panel.test.tsx` (2), `platform/postgres-serial-queries.test.ts` (3), .NET `PortalTests` (asserts `timeZone` for both portals).
- **Results (run):** `FORGE_NEXT_DIST_DIR=.next-audit npm run verify` from the repo root passed (lint incl. data flow 0 legacy calls, Prettier, typecheck, 61 files / 348 Vitest tests, build). `dotnet build Forge.slnx` passed with 0 warnings; `PortalTests` (3) and `ContractDiffTests` (1) passed against PostgreSQL 17. `next-env.d.ts` restored to its committed content after the build.
- **Not run:** the Playwright, security and performance suites; the full .NET test run; the new editor and the override check on production data (no plans or members there; both need writes). The portal screens were not opened live (an owner cannot open them).

### Round 21 (2026-12-23): F-07 to F-17 closed, F-13 withdrawn

- **Re-check:** F-07 to F-12 and F-14 to F-17 were already fixed in both stacks (rounds 5, 9 and 15); each fix was confirmed in the current code. No product code changed in this round.
- **F-13 withdrawn:** the finding was wrong. The BFF resolves the gateway name before every call (`assertSafeOutboundTarget` in `callIdms`) and refuses internal addresses with 422 `ssrf-blocked`. Not covered: DNS rebinding between that lookup and `fetch`'s own, and a lookup slower than 1.5 s, on a self-hosted Node BFF only (.NET checks the address it connects to).
- **Tests added:** `biometric-idms-client.test.ts` (+7: names resolving to loopback, LAN, metadata, mixed and IPv6 addresses are refused before the API key is sent; LAN allowed with the override); `SecurityHardeningTests.Connect_time_rule_judges_the_resolved_address` (7 cases).
- **Docs:** the SYSTEM_AUDIT statuses of operations, portal, privacy, reports, imports and biometrics still listed fixed findings as gaps; updated.
- **Results (run):**
  - Web: lint, `format:check`, typecheck and build (`FORGE_NEXT_DIST_DIR=.next-audit`, 60/60 pages) passed; Vitest 61 files / 355 tests passed. Two earlier Vitest runs did not pass: one ran beside the build and the .NET tests and could not start 11 files (worker start timeouts); the next had one 5 s timeout in `lead-review-fixes.test.tsx` ("Save lead goes to the pipeline…"), which passed alone (2.5 s) and in the final full run.
  - .NET: `Forge.UnitTests` 384/384; integration classes for operations, announcements, portal, reports, insights, privacy, biometrics, imports, operations parity, reconciliation incidents, contract diff and workspaces 65/65 (PostgreSQL 17); whitespace format clean.
- **Not run:** the other .NET integration classes, and the Playwright, security and performance suites.


### Round 22 (2026-12-22): architecture and data-flow review

- **Scope:** the request path in both backends (screen → `modules/<m>/api` / `shared/api` → `apiFetch` → BFF dispatch or .NET pipeline → store → PostgreSQL) and the cross-cutting pieces: session and branch state, read cache, idempotency, audit, time zones, money, contract, lint ratchets. Write-up: [../archive/architecture-review.md](../archive/architecture-review.md). Checked and held (no finding): dispatch/pipeline parity and problem codes, idempotency parity, read-cache invalidation, transactions with audit inside, branch-scoped `{id}` lookups and ETags, the auto-renewal race, UI/server boundaries, analytics reading only rollups.
- **Fixed (F-32 to F-37 = AR-01 to AR-06):**
  - F-32 (P2): cross-tab branch/user changes. BroadcastChannel `forge.session`; other tabs re-read the session and reload instead of writing into the new branch.
  - F-33 (P3): "today" defaults now use the branch day (`useBranchToday()`), not the UTC day.
  - F-34 (P3): money conversion goes through `shared/lib/money.ts` with the currency's ISO 4217 exponent; `formatMoneyMinor` likewise (INR output unchanged).
  - F-35 (P3): BFF device sync is one `unnest` upsert, as in .NET.
  - F-36 (P3): retention tombstones and audit rows are batched (BFF `auditMany`, .NET `InsertTombstonesAsync`).
  - F-37 (P4): the data-flow ratchet covers `src/shared` and `src/app`; preferences calls moved to `shared/api/preferences.ts`.
- **No change to:** the contract, migrations, database functions, permissions or problem codes. Demo views changed with the server views (money helper).
- **Proposals and open question:** at first left for the owner, then decided and built in the follow-up below.
- **Tests added:** `session-identity.test.ts`, `session-cross-tab.test.tsx` (5), `branch-today.test.tsx` (2), `money.test.ts` (5), `biometrics-device-sync-batching.test.ts` (2), `retention-delete-batching.test.ts` (2), .NET `PrivacyTests.Confirm_delete_writes_one_tombstone_and_one_audit_row_per_wiped_member`.
- **Results (run):**
  - `FORGE_NEXT_DIST_DIR=.next-audit npm run verify` from the repo root, twice. Lint (incl. names, data flow "0 legacy direct calls", headers), Prettier and typecheck passed both times.
  - Vitest stopped verify both times with timeouts only: 13, then 7, of 367 tests, all in heavy UI files (`lead-review-fixes`, `join-flow`, `members-workspace`, `app-shell-nav`, `secondary-nav`, `settings-navigation`). Other sessions were running `npm ci`, Docker integration tests and a Playwright server on the same machine at the time.
  - Those five files re-run alone: 42/42 passed. `secondary-nav` alone: 9/9.
  - The build step was then run alone (`FORGE_NEXT_DIST_DIR=.next-audit npm run build`): passed.
  - `dotnet build Forge.slnx -c Release`: 0 warnings, 0 errors. `dotnet format Forge.slnx --verify-no-changes`: passed. Unit tests: 377/377. `PrivacyTests` against PostgreSQL 17 (Docker): 6/6.
- **Not run:** a clean full Vitest pass in one run (load); the Playwright, security and performance suites; the other .NET integration test classes (only Privacy changed in .NET); the cross-tab reload in a real browser. Nothing touched production; the developer's dev server on port 3000 was not used.

#### Round 22 follow-up (2026-12-22): proposals P-1 to P-3 and the open question, decided and built

- **P-1:** `X-Forge-Branch` on every write except `/auth/*`; BFF `server/api/branch-guard.ts` and .NET `Pipeline/BranchGuard.cs` answer `409 branch-changed` when it is stale. The header is optional, and `openapi.json` lists no cross-cutting headers or problem responses, so the contract is unchanged.
- **Open question:** a tab with typed input (`shared/auth/unsaved-input.ts`) shows `SessionMovedBanner` instead of reloading; its writes are refused by P-1 until it reloads.
- **P-2 / F-38 (AR-07):** every ISO currency stays allowed (D-01 unchanged); money inputs and the plan editor take their decimals from the currency. INR is unchanged.
- **P-3:** `route-access-parity.test.ts` checks that every screen's roles may call the operations it needs and that the role groups match the server. No mismatch was found.
- **Tests added:** `branch-guard.test.ts` (4), `session-cross-tab.test.tsx` (now 9), `unsaved-input.test.ts` (3), `route-access-parity.test.ts` (3), `money.test.ts` (+2), `plan-version-editor.test.tsx` (+1), .NET `PipelineParityTests` (+2).
- **Results (run):**
  - `FORGE_NEXT_DIST_DIR=.next-audit npm run verify`: lint (data flow 0), Prettier and typecheck passed. Vitest: 383/384; the one failure was the 5 s timeout of the first, cold-start case in `app-shell-nav.test.tsx` (the same case timed out before these changes). That file alone passed 13/13.
  - Build alone (`FORGE_NEXT_DIST_DIR=.next-audit npm run build`): passed.
  - .NET: `dotnet format --verify-no-changes` passed; Release build 0 warnings; unit tests 377/377; `ContractDiffTests` + `PrivacyTests` + `PipelineParityTests` against PostgreSQL 17: 35/35.
  - Not run: Playwright, security and performance suites; a real two-tab browser check. Nothing touched production; nothing committed or pushed.

#### Round 22 remaining checks (2026-12-23)

- **All .NET tests** (`dotnet test --solution Forge.slnx -c Release`): 577/586 in the first run, with the machine out of memory. Seven failures (`DroppedFunctions`, `DataProtection`, `Media`, `PipelinePerformance`, `Catalog`, `Classes`) were database timeouts or load and passed on rerun. Two in `ImportsTests` were stale on `main`: CSV rows need a mobile number and email since the member-lifecycle work, and the test CSV had neither. The test data was updated (test-only); `ImportsTests` passes.
- **Playwright demo suite** against a demo build of these changes (port 3125): 9/9 passed.
- **Not run:** the Playwright server suite, a real two-tab check, and the security and performance suites. They need a fresh local stack; the local database is shared with other sessions (resetting it or changing its app password would break their work), and the machine had about 0.2 GB of memory free.

#### Round 22 combined with the UPI, invoice and workflow work (2026-12-24)

- **Base:** `main` at `40b9b1a` (PR #22), with the Round 22 changes and the UPI/invoice/workflow changes merged, all uncommitted.
- **Conflicts:** the invoice and member-detail screens take the new shared payment form, which now takes its decimals from the currency (AR-03/AR-07); the renewal discount does too. `enroll-receipt-panel.tsx` stays deleted. `ImportsTests` uses `main`'s test data.
- **Found while combining:** in demo mode, Settings › Branch & policies compared the signed-in user's role (there is none) instead of the demo role, so the demo Owner could not set a UPI ID and the QR never appeared. Fixed, with `settings-demo-upi.test.tsx` (fails without the fix).
- **Checks:** `npm run verify` passed (431/431, build included). .NET: format clean, Release build 0 warnings, 597/598; `CatalogTests.Plan_create_defaults_currency_and_effective_day_from_the_branch` counts "Monthly" plans across the whole shared test database, so it fails when other tests run first (5/5 alone; pre-existing). Playwright demo suite 9/9 (run before the demo-role fix). Browser check in the demo: invoice with QR, rebuilt member profile and its payment form.
- **Not run:** Playwright server suite, two-tab check, security and performance suites. The migration `20261222100000_branch_invoice_profile.sql` has not been applied anywhere; apply it before deploying this code.

### API review, second round (2026-12-23): 177 → 158 operations

- **Scope:** 23 operations folded into the record or screen read they belong to, in the BFF, .NET, the screens and the contract. Table, reasons and what was kept: [../architecture/api-review.md](../architecture/api-review.md) section 3. No feature, migration or table changed.
- **Fault found by a live check and fixed:** the BFF shortcut that answers a signed-out `GET /session` without the database did not send the new `initialized` field, so the login page would have asked for setup. `identity/setup-state.ts`; `session-signed-out.test.ts` (3) goes through the real request path.
- **Results (run):**
  - .NET: build 0 warnings, format clean; unit 394/394; worker 7/7; integration 261/263 in the full run. One failure was a database timeout, the other a test that counted plans of every branch and so depended on test order (now scoped to its branch). Both classes pass on rerun.
  - Web: lint, Prettier and typecheck clean; server, demo and static builds pass; Vitest 534/534 in one run. Runs sharing the machine with other work had 1 to 6 timeouts in heavy screen tests; no assertion failed.
  - Demo browser suite 9/9 (before the session fix, which demo mode does not use); `e2e:verify` passes; security suite 180 passed, 1 skipped, signed out, against a local server.
  - Every merged BFF operation ran on a throwaway PostgreSQL 17 as `forge_runtime`.
- **Not run:** the server browser suite, the signed-in half of the security suite, ZAP, load and analytics tests. Production was not touched; nothing was committed or pushed.

### Security on every API, third pass (2026-12-23)

- **Scope:** all 158 operations compared with one list of protections in both backends; gaps and fixes are S-15 to S-20 in [../architecture/api-review.md](../architecture/api-review.md) section 6. No operation, table or migration was added.
- **Tests added:** contract-wide sweeps for roles, sign-in, request token and other-branch records in both backends (`OperationAccessTests`, `BranchIsolationTests`, `access-sweep.test.ts`, `branch-isolation.test.ts`, shared list `packages/api-contract/branch-isolation.json`); password re-check, lock and provider outage (`IdentityTests`, `step-up.test.ts`); Cloudflare limits (`worker/rate-limit.test.ts`); password panel (`step-up-panel.test.tsx`); sale price `If-Match`.
- **Results (run):**
  - .NET: build 0 warnings, format clean; unit 394/394; worker 7/7; integration 247/249 in the full run. The two failures were database timeouts in `DatabaseIntegrationTests`; that class passes alone (18/18).
  - Web: lint, Prettier and typecheck clean; server, demo and static builds pass; Vitest 622 tests: 616 passed in the full run, and the 6 others were time limits in heavy screen tests (the computer had about 0.3 GB of memory free; a second run timed out in 8, partly different, tests). All eight affected files pass alone (67/67); demo browser suite 9/9; `e2e:verify` 3/3.
  - Security suite against a production build, for the first time also **signed in**: 184 passed, 1 skipped (HSTS needs HTTPS).
  - The new rules were driven through the running server on a throwaway PostgreSQL 17 as `forge_runtime`: setup, accounts, roles, branches, resets, authenticator, device connection, sale price, sign-out audit, and the lock after five wrong passwords. The sign-in service was a local stand-in.
  - `wrangler types` accepts the new rate limit settings in both Worker configurations.
- **Not run:** the Cloudflare limits on Cloudflare itself (they start with the next deploy), a real Supabase sign-in, the server browser suite, ZAP, load and analytics tests. Production was not touched; nothing was committed or pushed.

### Integrations moved out of Settings (2026-12-23), Round 23

- **Scope:** each outside connection was traced from its screen to the database in both backends, moved to the page where it is used ([../architecture/navigation.md](../architecture/navigation.md) §3.3b), and faults F-39 to F-43 fixed. The contract gained one field (`ReminderDispatchDto.skipped`); no migration.
- **Results (run):**
  - Web: lint, Prettier and typecheck clean; static build passes; Vitest 667/667.
  - .NET: build 0 warnings, format clean; unit 394/394; integration 254/254; worker 7/7 after its test data was given messaging consent, which sending now requires.
  - `e2e:verify` 3/3. The onboarding browser spec now opens Settings → Integrations; it was not run.
  - The static build was opened in a browser with made-up API answers: the six pages and the status list as Owner, three pages as Manager and two as Reception, and five pages at 375 px without sideways scrolling.
- **Not run:** a real Razorpay, messaging relay, TimeWatch or Bunny account; the browser suites (demo and server); the security and load tests. Production was not touched; nothing was committed or pushed.

### Messages and door punches run by themselves (2026-12-24), Round 24

- **Scope:** a five-minute Cloudflare Cron Trigger sends due messages and fetches door punches through the BFF (`worker/scheduled.ts`, `/api/internal/jobs`, `server/features/scheduled-jobs.ts`). `Forge.Worker` has the same jobs, off by default. No migration, database function, contract change or new secret.
- **Rules:** messages queued more than 24 hours ago wait for a person; punches are fetched for yesterday and today; one branch's failure is shown on its connection and does not stop the others; nothing runs while writes are paused.
- **Cost (PostgreSQL 17, local):** a run with no connection switched on is one query (0.3 ms). Checking 1,000 punches against 200,000 stored ones takes about 10 ms through `IX_biometric_punches_dedup`; a fetch with nothing new writes nothing.
- **Results (run):**
  - Web: Vitest 679/679; lint, Prettier and typecheck clean; server and static builds pass.
  - .NET: build 0 warnings, format clean; unit 394/394; integration 254/254; worker 9/9.
  - The BFF job was run twice against a throwaway PostgreSQL as `forge_runtime`, with made-up gateways: one message sent once, the older one left, one check-in, one unknown person for review, one failing branch isolated.
  - The server build answers 404 to the job's address without a valid signature. `e2e:verify` 3/3.
- **Not run:** the timer on Cloudflare itself (it needs a deployment); a real relay or TimeWatch gateway; the browser suites. Production was not touched; nothing was committed or pushed.

### Enquiry, Directory and Enroll and pay (2026-12-23)

- **Changed (web only; no API, contract or database change):** header button Enquiry (`/leads/new`), Inactive members as a Directory view, Member accounts, Issues, and Enroll and pay for a new member, an existing member or a lead. Design: `docs/architecture/member-onboarding.md`.
- **Results (run):**
  - Lint, Prettier and typecheck clean; server, demo and static builds pass; `e2e:verify` 3/3.
  - Vitest 628 tests: 627 passed in the full run; the other was a wrong assumption in a new test, corrected, and its file passes (11/11).
  - Demo browser suite 9/9 on the final version.
  - Final server build walked in Chromium on a throwaway PostgreSQL 17 with a stand-in sign-in service: enquiry, inactive view and old link, new member with part payment, existing member paying later, lead without email, lead linked to an existing member, Cancel, phone width. Row counts matched and there were no page errors.
- **Not run:** the server browser suite (`test:e2e:server`; its page objects were updated), a real Supabase sign-in, other browsers. Nothing was committed or pushed.

### Pay now through Razorpay (2026-12-23)

- **Changed (both backends, contract, one new migration):** `POST /invoices/{id}/online-payment`, Razorpay keys in Settings › Integrations or in the payment form, Pay now on every payment screen, plain wording for the message and accounting connections. Design and open decisions: `docs/architecture/payments-and-integrations.md`.
- **Results (run):**
  - Lint, Prettier and typecheck clean; server, demo and static builds pass; `e2e:verify` 3/3.
  - Vitest 643 tests: 642 passed in the full run. The other timed out while the computer was out of memory; its file passes alone (6/6).
  - Demo browser suite 10/10, with a new Pay now test.
  - .NET: build 0 warnings, format clean; unit 394/394; worker 7/7; integration 254/255 in the full run. The failure was the review gate for secret-like response fields: `ProviderConnectorDto.keySecretMask` (last four characters, the same mask as `secretMask`) was reviewed and added to the list. That class and the payment tests then pass (14/14).
  - Final server build walked in Chromium on a throwaway PostgreSQL 17 with a pretend Razorpay: connect in the payment form, wrong key refused, Pay now confirmed by itself, part payment switched to cash, leaving and resuming, member profile, phone width. Each online payment was recorded once. Webhook: forged signature refused, a real one recorded, a repeat ignored.
- **Not run:** a real Razorpay account (test or live), the server browser suite (`test:e2e:server`; its page objects were updated), the security suite, Cloudflare. The migration has not been applied to the shared local database or to production. Nothing was committed or pushed.

### Accounts reports and no Integrations page (2026-12-24)

- **Accounts (both backends, contract, analytics):** `GET /integrations/accounting/export` and the `accounting` connector are removed (159 → 158 operations); the reports `monthly_accounts` and `day_book` replace them. Design: `docs/architecture/payments-and-integrations.md` section 4.
- **No Integrations page (web only):** devices under Attendance, Razorpay under Payments & invoices, messages on Renewals, the video account on Classes. Map: `docs/architecture/navigation-review.md` section 12.
- **Results (run):**
  - Lint, Prettier and typecheck clean; server, demo and static builds pass; `e2e:verify` passes; demo browser suite 10/10.
  - Vitest 658 tests: 654 passed in the full run. The other 4 were 5-second timeouts on a busy computer; their three files pass alone.
  - .NET: build 0 warnings, format clean; unit 394/394; integration 257/257; worker 6/7 in the first run (the computer dropped a database connection), 7/7 on rerun.
  - Analytics: 43 tests pass, with the database ones on a throwaway PostgreSQL 17; ruff clean.
  - 21 months of made-up payments, refunds, expenses and reversals on that database: monthly accounts from SQL, monthly accounts from the analytics service, the day book and an independent sum of the raw rows all agree, and so does the day book CSV in rupees.
  - Server build walked in Chromium: both reports, periods, download, the new places, the old address, phone width.
- **Not run:** the server browser suite (`test:e2e:server`; its page objects were updated), the security suite, a real Razorpay account, a real biometric device, a real message relay, Cloudflare. Nothing was committed or pushed.

### Custom sending hours, and one combined copy (2026-12-24), Round 25

- **Sending hours:** Messages › "When messages go out" is any time (default) or custom hours per branch, in the branch's time, also past midnight. Stored in the connection's `config_json`; no migration.
- **Combined:** the member, Pay now, accounts and API work above was merged with Rounds 23 and 24. Messages stays a page of its own, and Door punches stays beside Biometric devices.
- **Then every other session's work was added:** the Branches page and lazy branch details, the app shell split into `shared/layout/shell/`, the demo UPI test and currency-aware discount message, and the `deps/dependabot-pins` and `fix/ci-health-notice` branches. Every line each session added was looked for in the result; the ones missing are lines rewritten in this merge, or belong to screens the owner asked to remove.
- **Clashes no merge tool reports, fixed with tests:**
  - A new UPI ID now takes the owner's password, but the payment screen saved it without one, so it would always have been refused. It asks for the password now.
  - The automatic punch fetch would have gone on checking members in at a closed branch. It skips closed branches, in both backends.
  - Branch details load after the page, so payment screens could ask a connected gym to connect Razorpay again. They say they are checking, or offer a retry.
  - The Branches page saves work before the invoice profile migration is applied, like Settings; only the address and UPI fields wait for it.
- **Fixed while merging:** the two versions of the connection save each set `last_verified_at`, which PostgreSQL refuses; now one rule, in both backends.
- **Database still behind:** the branch list, settings, invoices, messages and connections were called through their BFF handlers on a throwaway PostgreSQL 17, without and with the two newest migrations. Both work; see `payments-and-integrations.md` section 3.
- **Results (run), on the whole combination:**
  - Web: lint, Prettier and typecheck clean; Vitest 761/761; `e2e:verify` passes; static and server builds pass.
  - .NET: build 0 warnings, format clean; unit 394/394; integration 277/277; worker 14/14.
  - The Branches operations and the due-branch query of the five-minute job ran on a throwaway PostgreSQL 17, without and with the two newest migrations.
  - Browser, on the static build with made-up answers: Branches (both tabs), Member accounts, Pay now setup, an invoice with the UPI password box, and the menus at desktop width and 375 px, where the pages do not scroll sideways.
- **Not run:** a real Razorpay, relay or TimeWatch account; the timer on Cloudflare; the server browser suite; the security and load tests. Production was not touched; nothing was committed or pushed.

### Cancellation rule (owner decisions, 2026-12-24)

- Only Owners and Managers cancel a membership (already enforced; a screen test was added).
- A typed reason (1–300 characters) is now required: BFF and .NET refuse a missing one with the same message and store it in the `membership.cancel` audit metadata (no schema change); the profile confirmation asks for it; the demo records it. `CancelMembershipRequest.reason` is a string in the contract.
- Checks: `npm run verify` passed (440/440, build included); `dotnet format` clean, build 0 warnings, unit 387/387, `MembershipsTests` + `ContractDiffTests` 5/5.

### Workflow gaps closed (2026-12-24)

- **Built in both backends, with screens and tests:** class attendance (WF-35), marking a member as left (WF-04), moving a member to another branch (WF-15), hourly automatic renewal (WF-18), a delivery's cost saved as an expense (WF-51), trainers following their login (WF-38/45), calling off a planned freeze, and the "Proposed" items of `../architecture/workflow-simplification.md`. Decisions: [WORKFLOWS.md](WORKFLOWS.md). One new operation, `POST /members/{id}/transfer`. No migration.
- **Results (run):**
  - Web: lint, typecheck and formatting clean; Vitest 803 of 805 in the full run. The other two expected the old invoice link after enrolling; updated, and they pass with the two new tests for the branch dialog. `e2e:verify` passes; the server-mode production build passes.
  - .NET: build 0 warnings, format clean; unit 394/394; integration 283 of 284 in the full run, the last one passing on rerun after its test data was given a real branch to move to; worker 15/15.
  - Analytics: 43 of 43, the five database ones on a throwaway PostgreSQL 17; ruff clean.
  - Demo browser suite 11/11. Demo also walked by hand: member profile (edit, freeze presets, automatic renewal, mark as left), class attendance, counter, inactive members; the class and counter pages also at 375 px without sideways scrolling.
- **Not run:** "Move to another branch" in a browser (the demo has one branch; it has screen, BFF and PostgreSQL tests); the server browser suite; the security and load tests; the hourly timer on Cloudflare. Production was not touched; nothing was committed or pushed.

### Thirteen improvements (2026-12-24)

- **Built:** the items of [agent-suggestions-plan.md](../archive/agent-suggestions-plan.md), in both backends where they touch the API. No new operation. Two migrations, neither applied online: `20261224160000_temporary_password_expiry.sql` and `20261224180000_payment_refund_requests.sql`. Until they are applied existing screens keep working, temporary passwords do not expire and sending a refund through Razorpay is refused (recording one made by hand works).
- **Measured:**
  - Members status filter: 5 ms instead of 335 ms for "No plan" with 20,000 members (`EXPLAIN ANALYZE`). No index was needed.
  - Dashboard: one overview read when it opens instead of two.
  - All-branches totals: 56 ms from the daily summaries, 64 ms live, for ten branches of 2,000 members, with the same figures.
- **Results (run), on the whole combination:**
  - Web: lint, Prettier and typecheck clean; Vitest 854 passed, with the 57 database tests run apart on PostgreSQL 17 (57/57); server-mode and demo builds pass.
  - .NET: build 0 warnings, format clean; unit 394/394; worker 16/16; integration 297/297.
  - Demo browser suite 11/11, after the three file splits.
  - Security suite 189 of 190 on a production build with a throwaway database; the HSTS check needs HTTPS. A local program stood in for Supabase's password check and tokens. Dependency audit: no known vulnerable packages.
- **Not run:** a real Razorpay account (a pretend gateway only); Supabase itself; the server browser suite; the ZAP scan and load tests; the new GitHub workflow jobs; the analytics service in production, whose configuration was checked but not started. Production was not touched; nothing was committed or pushed.
