# Plan: the thirteen improvements

Status: **built 2026-12-24**, except the outside test itself (item 5) and going live (item 13), which need the owner. Checks and
their results: [VERIFICATION.md](../audit/VERIFICATION.md), "Thirteen improvements". Section 1 shows the state before the work.

## 1. What is really left

| # | Item | State today | Left to do |
| --- | --- | --- | --- |
| 1 | Database tests in the checks | .NET: already there (`ci-api.yml`, unit + PostgreSQL 17 integration, also triggered by BFF changes). BFF: only the browser suite touches a real database | BFF database tests. The Python tests run in no workflow either: add them |
| 2 | Page the capped lists | Mappings and maintenance done | Eleven lists, plus the two inside the connections read, section 3.2 |
| 3 | Temporary password expiry | Must be changed at first sign-in, but works for ever until then | Expiry, both backends |
| 4 | Health-view log | Not there. Creating an assessment is audited, reading is not | One audit row per view |
| 5 | Outside security test | Local suite exists | Scope document; run the local suite |
| 6 | Razorpay refunds | Forge records a refund; the money is sent back by hand | Everything |
| 7 | Members pay their own dues | Pay now is desk only | Open it to the invoice's own member |
| 8 | Split three files | 1,570, 1,385 and 1,093 lines | Split |
| 9 | Members status filter | BFF calls a database function for every member. .NET already has the rule as plain SQL, but still works it out per member | Set-based filter in both |
| 10 | Dashboard loads twice | Cause found by reading, section 3.10 | Prove with a count, then fix |
| 11 | Totals across branches | Partly there: Branches › Compare adds up branches that share a currency, in the browser, from the ledgers | Server totals, expenses, rollups as the source |
| 12 | Excel download | The Python service already makes the workbook (`/v1/exports/summary.xlsx`). Nothing in the app calls it | Route, button, .NET client |
| 13 | Analytics in production | Compose profile exists; Cloudflare cannot reach the service | Configuration and runbook only |

**No new API operation is needed for any of them** (163 stay 163). Two migrations: one new column, one new table.

## 2. Order

Small and independent first; money after the database tests exist to check it; the file splits late, because they
collide with everybody else's edits.

| Step | Items | Why here |
| --- | --- | --- |
| A | 1 | Every later step is then checked against a real PostgreSQL |
| B | 10, 9 | Small, measurable |
| C | 3, 4 | One migration, one audit row |
| D | 2 | Many small edits, one pattern |
| E | 6, then 7 | 7 reuses what 6 touches |
| F | 11, 12, 13 | 12 and 13 share configuration |
| G | 8 | After the last edit to those files, copied to main at once |
| H | 5 | Tests the final code |

Each step ends with: both backends, contract, `gen:api`, demo mode, tests, documents, copy to main, type-check in main.

## 3. Findings and design

### 3.1 Database tests for the BFF

- New Vitest project `database` in `apps/web/tests/database/`, run by `npm run test:database`.
- Setup makes a database with a random name on the server in `FORGE_TEST_DATABASE_URL`, applies the support scripts the
  .NET baseline uses (`Forge.Infrastructure/Persistence/Baseline/*.sql`) and then every file in
  `infra/supabase/migrations`, and drops it afterwards. It refuses any host that is not local.
- Tests connect as `forge_runtime`, never as the superuser, so a missing grant shows (S-14).
- Three layers: every `GET` in `registry.ts` for each role that may call it; one journey of writes (member, enroll, pay,
  refund, check in and out, class, lead, shift, complaint); and a list of BFF operations with neither, which must be
  reviewed when it grows. An operation in no list fails the test.
- A second database without the newest migrations proves the "screens keep working on an older database" rule.
- Without the variable the suite is skipped on a developer's machine. In CI a missing variable is a failure, so it cannot
  be skipped by accident.
- CI: a `postgres:17-alpine` service in `ci-web.yml`, and a small Python job (ruff, pytest with the database).

### 3.2 Capped lists

The signed keyset cursor of `api/pagination.ts` and `KeysetCursorCodec`, `limit` 50, "Load more" with `useApiPages`.

| Read | Cap | Sort key for the cursor |
| --- | --- | --- |
| `GET /trainers`, `GET /plans` | 100 | name, id |
| `GET /announcements` | 100 | publish time, id |
| `GET /assets` | 200 | tag, id |
| `GET /complaints` | 50 | status group, created, id |
| `GET /shifts` | 500 | start, id |
| `GET /members/inactive` | 500 | last visit (none first), id |
| `GET /members/deletion-requests` | 200 | created, id |
| `GET /retention/due` | 500 | member code, id |
| `GET /admin/reconciliation-incidents` | 500 | detected, id |
| `GET /integrations/biometrics/punches` | 100 | punch time, created, id |

- `/assets` and the last four are not in the list of `api-review.md` §4; they have the same fault.
- **Trainers and plans feed pickers** (enroll, new class, member page). A picker that silently shows only page one would
  be worse than the cap, so the shared reader follows the cursor to the end, with a limit of 20 pages.
- **Reminders and payment events** share one read (`GET /integrations/providers`). One cursor for each, as
  `remindersCursor` and `eventsCursor` in and `nextRemindersCursor` and `nextEventsCursor` out.
- Timestamps in a cursor keep the precision the existing cursors use, and a test pages through rows with equal times.
- Left alone: one person's history (200), a class's bookings (500, bounded by its capacity), people inside now (200),
  suspensions (50).

### 3.3 Temporary password expiry

- Migration adds `users.temporary_password_expires_at` (nullable). It also gives accounts that still have an unused
  temporary password 72 hours from the day it is applied, otherwise the oldest ones would stay valid for ever.
- **72 hours**, a constant in both backends. Set by create account and reset password, cleared when the password changes.
- Checked at sign-in only after the password proved right, so it tells a stranger nothing: `403
  temporary-password-expired`, "This temporary password has expired. Ask your gym to reset it." It is also checked when
  the password is changed from a session opened earlier.
- Old database without the column: read through `to_jsonb`, written only when the column exists. No expiry there yet.
- Accounts shows until when a temporary password works, and marks an expired one.

### 3.4 Who viewed health data

- Only the member and their assigned trainer can read assessments; not even an owner can. So the log answers "which
  trainer looked, and when".
- `GET /members/{id}/assessments` writes `assessment.viewed` (entity `member`) in the existing append-only audit log when
  at least one assessment is returned to somebody other than the member. No values, no dates of assessments, no count.
- If the row cannot be written, the data is not shown. Reports already behave this way.
- Read on the existing Audit log screen, owners only, with one more filter choice. No new operation.
- The dashboard's activity feed shows the six newest audit rows; views are left out of it, or they would push out the rest.

### 3.5 Outside security test

Not done: it needs someone from outside. `docs/audit/EXTERNAL_TEST_SCOPE.md` is ready for them. The local suite ran on a
production build with a throwaway database: 189 of 190, the last one needs HTTPS. A small local program stood in for
Supabase's password check and tokens, so Supabase itself was not tested; Forge's sessions, CSRF, limits and access checks were
the real ones.

### 3.6 Refunds through Razorpay

**Rule:** the ledger row is written only when Razorpay says the money went back. Until then it is a request.

- New table `payment_refund_requests`: amount, reason, invoice split, status, Razorpay refund id, `refund_id` once
  recorded. Statuses: `pending`, `processed`, `failed`. At most one pending per payment (unique index).
- `POST /payments/{id}/refunds` gains `throughProvider: true`. Same owner, password and `Idempotency-Key`. Without it, it
  still only records a refund already made by hand, and the screen says so.
- Steps: check and store the request in one transaction; call Razorpay outside it; record the result in a second.
- Razorpay gets our request id as `X-Refund-Idempotency` (documented: 10 or more letters, digits, `-`, `_`; the same body
  on a retry). An answer lost on the way is looked up before anything is sent again.
- **While one is pending**, any other refund of that payment is refused (`409 refund-in-progress`), so the invoice split
  that was checked cannot go stale.
- `processed` writes the refund and the negative allocations as today, once, under the existing payment lock. `failed`
  writes nothing to the ledger, keeps Razorpay's words, and is not retried by itself; the owner presses again.
- Confirmation: the answer, the webhooks `refund.processed` and `refund.failed`, and the five-minute job for requests nobody
  looks at (Hangfire task `forge-refund-check` in .NET). Opening the payment does not call Razorpay: a read stays a read.
- A fourth status was added while building: `review`, for money that went back but no longer fits the ledger.
- `GET /payments/{id}` gains `refundRequests`; the screen shows "On its way" and "Failed".

Two faults in today's webhook reader that this would hit, both to be fixed and tested:

1. The event id is built from the *payment* id, so a second partial refund of one payment would be dropped as a
   duplicate. Refund events must use the refund id.
2. Owner alerts hide an event whose payment is in the ledger, which would hide every failed refund. The event must carry
   the refund id as its reference.

A refund made directly in the Razorpay account cannot say which invoice it belongs to. It goes to the owner's alerts and
is not recorded by itself.

### 3.7 Members paying their own dues

- `POST /invoices/{id}/online-payment` also accepts the `member` role. New access group in both backends and the contract:
  `payers` = desk + member. Trainers stay refused.
- A member reaches only an invoice of their own member record in the session's branch; anything else is the same 404.
- **The server sets the amount** to what is still due. An `amountMinor` sent by a member is ignored.
- A waiting link for the full amount is shared with the desk; one for another amount is replaced. A member can stop only a
  link they started.
- Same limits, lock and settlement as the desk. A closed branch still takes payments for old invoices, as now.
- Portal: Pay now on each unpaid invoice, only when Razorpay is connected. Demo simulates it.

### 3.8 File splits

No behaviour change; public imports keep working.

| File | Split |
| --- | --- |
| `demo-store.tsx` (1,570 lines, now 201) | The provider stays. `demo/demo-store/` holds `context.ts` (types and hooks), `persistence.ts`, `use-demo-reads.ts` (balances and statuses) and one hook each for members, memberships, billing, plans, classes and messaging |
| `command-center.tsx` (1,385 lines, now 228) | `dashboard/components/command-center/`: `model.ts` (types and helpers), one component for each desk section, and the Customize dialog |
| `settings-hub.tsx` (1,093 lines, now 253) | `organization/components/settings-hub/`: `model.ts`, `use-branch-settings-form.ts` (the branch form's state) and one component for each section |

The code was moved by script, not retyped, and compared statement by statement with the original: apart from imports, props and
line breaks, the only difference is `setState` in the demo store's dependency lists (React never changes it). State that has to
outlive a hidden section (the chart's range, a typed branch form, the messages) stays in the parent, as before.

### 3.9 Members status filter

- Cause: `forge.member_access_status` has its own `search_path`, so PostgreSQL cannot fold it into the query and calls it
  for each member. Existing measurement: 1.3–1.5 s for a rare status with 3,000 members.
- Change: with a status chosen, filter by set (members with a running plan, frozen, scheduled, any, none) and work out the
  status itself only for the rows of the page. Without a status the query stays as it is.
- The two queries become the same in both backends. A test compares every status with the function, on members built to sit
  on each boundary (grace days, frozen, scheduled, cancelled, inactive).
- Measured with `EXPLAIN ANALYZE` before and after, as `forge_runtime`. An index only if a plan uses it.

### 3.10 Dashboard loading twice

Found by reading, still to be proved with a request count:

1. The app shell asks `GET /overview` for its header; the dashboard asks `GET /overview/workspace`, which runs the same
   overview again. Different addresses, so the shared cache does not help.
2. The workspace also reads all plans, only to count them, although `overview.plansCount` has the number.
3. On the first load the session provider clears the cache *after* the screens have started reading, so none of the first
   answers is kept and the next page asks again.

Fix: on the dashboard the shell uses the same address as the dashboard, so `apiFetch` joins the two into one request; the
cache is cleared before children start (layout effect). Dropping the `plans` part is a contract change in both backends,
done only if the measurement shows it is worth it. In development React runs effects twice on purpose, so the count is
taken from a production build.

### 3.11 Totals across branches

- `GET /branches/overview` gains `expensesMinor` on each branch and `totals`: one entry for each currency, with its number
  of branches. The server adds up; currencies are never mixed. Compare shows these totals first.
- Source: `analytics_daily` when every branch's rollup ran in the last 90 minutes (an hourly run and some slack), else the live queries as today. `source` and
  `asOf` say which, and the screen shows it. The app role already has the right to read the rollups, so both backends use
  the same SQL and no call to Python is needed.
- "Active now", "expiring soon" and open incidents stay live, because the rollups keep only a daily picture.
- Consequence: with rollups on, a sale can take until the next run to appear there (15 minutes by default, an hour in the
  production set-up). The screen says so.
- Measured when built: 56 ms instead of 64 for ten branches, because the live membership counts are nearly all the work.

### 3.12 Excel download

- `GET /reports/monthly_accounts?format=xlsx` passes on the workbook of `/v1/exports/summary.xlsx`. Owner and Manager,
  audited as `report.exported`, size limit, 10-second limit. Available when the service's address and token are set.
- The JSON answer says `excelAvailable`, so the button is shown only where it works. Without the service the CSV stays.
- .NET gets a small client for this one call.
- **Only this report.** The others hold names and single payments, which the analytics role may not see (ADR 0009). Their
  CSV opens in Excel.

### 3.13 Analytics in production

`docs/runbooks/analytics-production.md` and configuration only: small host, no published port, Cloudflare Tunnel with an
access policy in front, the two role passwords, first backfill, hourly schedule to keep cost down, health check, turning it
on and off, cost to watch. The BFF needs two optional settings for the tunnel's access headers. Nothing is deployed.

## 4. Decisions made here

| Decision | Reason |
| --- | --- |
| Temporary passwords last 72 hours, including unused ones that exist when the update is applied | Covers a weekend; closes the old ones |
| A member's own reading of their health data is not logged | The log is about other people looking |
| Health data is not shown if the view cannot be logged | A log with holes proves nothing |
| A Razorpay refund reaches the ledger only when it went through | Append-only: a failed one would need an invented correction |
| Failed refunds are never retried automatically | Razorpay's own advice; an owner decides |
| Members always pay the full amount due | Simplest rule a browser cannot bend |
| Excel only for the account summary | Privacy rule of ADR 0009 |

## 5. Risks

- **Memory.** About 1 GB free. One heavy job at a time; a plain `postgres:17-alpine` container instead of the Supabase stack.
- **Razorpay is tested against a pretend gateway only.** The first real refund should be a small one with a test key.
- **Webhooks.** An owner must also tick `refund.processed` and `refund.failed` in Razorpay. Without them a pending refund is
  confirmed by the five-minute job or when the payment is opened.
- **Two migrations** must be applied before the features work. Until then existing screens keep working, refunds stay
  record-only and temporary passwords do not expire.
- **Main moves while this is built.** Every copy compares hashes first and merges instead of overwriting.

Razorpay facts from its documentation:
[idempotent refunds](https://razorpay.com/docs/my/api/refunds/normal-refunds-idempotent),
[refund webhooks](https://razorpay.com/docs/webhooks/refunds),
[recovering after a timeout](https://razorpay.com/docs/payments/payment-gateway/payment-status-recovery).
