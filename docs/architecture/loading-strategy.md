# Loading strategy

What each screen loads, when, and why. Measured and changed on 2026-12-23. The rules at the end apply to new screens.

**Since 2026-12-25 a page opens with one request** ([api-platform.md](api-platform.md), "Page reads"): its main read takes `?include=` with what else the page shows. Starting Forge is one `GET /session?include=…`. Counter sales (3) and Payments & invoices (2) use more, as the owner allowed for payment pages. The request counts below are from before that change and are kept as the record of 2026-12-23.

## Why there was "no lazy loading"

Three separate things were missing, and one already existed.

1. **Code was not split by page.** Every page imports its screen from its module's `index.ts`, and the bundler was not told that unused exports can be dropped. About 27 unrelated pages downloaded the same 311 KB of compressed JavaScript.
2. **Screens waited for everything together.** Several screens read two or three lists in one `Promise.all`. The slowest decided when anything appeared, and one failure left the page empty, or worse, showing "₹0" or "No invoices".
3. **Two lists were not paged properly.** Biometric mappings returned every row. Maintenance tasks stopped at 100 with finished ones included, so in a branch with 100 older tasks a new one never appeared.
4. **Already on demand before this work:** member tabs and the quick-view drawer, device commands and device users, account sessions, report previews, videos (played on click), and "Load more" on invoices, payments, members, leads, renewals, expenses, stock and check-ins. The dashboard and the member profile each use one combined read.

Since 2026-12-24 every list that stopped at a fixed number pages: trainers, plans, announcements, equipment, complaints,
shifts, members not visiting, deletion requests, health records due for erasure, reconciliation incidents, door punches,
messages and payment messages.

## Requests per screen (2026-12-23)

Requests the screen itself sends when it opens, as an owner. The app shell adds its own (`/session`, `/branches`, `/me/preferences`, `/overview`, `/alerts`) once per sign-in, not per page.

| Screen | Before | After | What changed |
|---|---|---|---|
| Payments & invoices | 3, and 3 again on each tab or search | 3, then 1 per tab or search | Totals, invoices and payments load and fail apart. Totals show "Loading…" or "Could not load", never a false ₹0 |
| Members | 3 | 3 (trainer role: 1) | The list no longer waits or fails with trainer names. Filters show that they are loading. Trainers no longer send two refused requests |
| Members → Needs attention | 3, one of them every mapping | 3, failed syncs only, 20 at a time | Each queue has its own error and retry |
| Add member | 3 | 2 | A failure to load trainers no longer hides the plans. Plans have a retry |
| Attendance | 4 | 3 | Date comes from the session. A failed log says so instead of "Loading…" for ever |
| Classes | 4 (trainer role: 4, two refused) | 2 (trainer role: 1), 1 more when the videos come near the screen | The schedule appears first. "No classes" is only shown once that is known |
| Plans | 2 | 1 | Date and currency come from the session |
| Trainer details | 3 | 3 | Profile, members and classes are independent; both lists page |
| Equipment | 3 | 3 | Tasks page on the server, unfinished first. "Show more" for equipment: rows past the page size could not be reached before |
| Counter sales | 2 | 2 | Products still sell when the cash desk fails to load. "Open cash desk" is no longer offered before the desk's state is known |
| Settings → Integrations | 6 | The settings read only | Each connection moved to its own page (`navigation.md` §3.3b), which reads only its own data. Door devices reads linked members only when the gateway is on |
| Dashboard, member profile | 1 | 1 | Left alone: one combined read each |
| Accounts, reports, insights, inactive members, leads, renewals, expenses, stock, shifts, complaints | unchanged | unchanged | Everything they read is visible at once |

## JavaScript per page

Compressed KB for a first visit, from the server build (`next build`). About 180 KB of each is the framework and app shell, shared by all pages and cached after the first.

| Pages | Before | After | Change |
|---|---|---|---|
| Dashboard | 349 | 234 | −33 % |
| Settings (all sections), audit | 336 | 242 | −28 % |
| Attendance, equipment, stock, expenses, shifts, complaints, announcements | 324 | 243 | −25 % |
| Member portal, workouts, assessments | 317 | 235 | −26 % |
| Retention | 313 | 225 | −28 % |
| Leads, plans, trainers, renewals | 311 | 226–230 | −26 % |
| Classes | 311 | 239 | −23 % |
| Billing, invoices, payments, counter, reconciliation | 311 | 249 | −20 % |
| Members, member profile, enroll | 311 | 278 | −11 % |
| Login, accounts, my account, setup, reports, insights, import, offline | 214–223 | 218–227 | +2 % (3–5 KB) |

- **One setting did almost all of this:** `"sideEffects": ["**/*.css"]` in `apps/web/package.json`. It tells the bundler that a source file nobody uses can be dropped. Keep it true: a file imported only for what it does on load must be listed there. Today only CSS files are, plus `server-only`, a separate package.
- **`next/dynamic`** adds 13 KB on settings and audit: the biometric, provider and video panels loaded with the Integrations section. They are now separate pages, so the router splits them and Settings no longer loads them.

## Server cost

Measured on PostgreSQL 17 with 3,000 members, 6,000 mappings and 1,000 open invoices.

| Read | Before | After |
|---|---|---|
| Biometric mappings | 1.1 s, 2.9 MB | 21 ms for the first page (80 ms cold), 57 ms for a search |
| `GET /overview` | 110 ms | Same, but plans, classes, attendance and Add member no longer call it |
| Members, first page | 16 ms | Same |
| Members filtered by a status few people have ("No plan") | 1.3–1.5 s | 5 ms, see [Members status filter](#members-status-filter) |

No index was needed.

### Members status filter

Changed on 2026-12-24. `GET /members` worked out the status of every member in the branch before it could pick a page. Now
each filter is a condition on the memberships themselves, the page is picked first, and only its members get their status
worked out. The rule itself did not change: `tests/database/member-status.test.ts` compares the filters with
`forge.member_access_status` for 268 combinations of memberships, member state and grace setting, and `MembersTests` does it
for .NET. The conditions live in `server/features/member-status.ts` and `MemberStatusSql.cs`; change them together.

Measured with `EXPLAIN ANALYZE` on PostgreSQL 17, 20,000 members, a page of 50:

| Filter | Usual mix, before | After | Almost nobody has the status, before | After |
|---|---|---|---|---|
| No filter | 14 ms | 0.7 ms | | |
| Active | 47 ms | 1.2 ms | | |
| Frozen | 426 ms | 6 ms | 4.7 s | 7.5 ms |
| Scheduled | 243 ms | 69 ms | 5.4 s | 7 ms |
| Expired | 62 ms | 2.6 ms | | 42 ms |
| No plan | 335 ms | 5 ms | | |

"Scheduled" stays the slowest in the usual mix because PostgreSQL misjudges how many members match. Another way to write it
took 49 ms instead of 103 ms in the same run, too little to keep a second version of the rule. No index was added: none was used.

## Left alone on purpose

- **Payment QR code.** The package is small, and the desk needs it at the moment of payment. A failed download there costs more than it saves.
- **Balances, alerts and check-in warnings.** Always read with the screen, never behind a scroll or a tab.
- **Add member plans and trainers.** Read when the flow opens, so step 2 appears at once.
- **Reports.** Each view writes an audit row, so nothing reads one in advance.
- **Prefetch on hover.** Page code is already prefetched by Next.js links. Prefetching data would add database reads for pages nobody opens, and the 10-second cache rarely lives long enough to use them.
- **BFF feature modules (`server/api/registry.ts`).** Loading all of them takes 2–8 ms of a 220–330 ms start, measured in Node on the built server. Cloudflare ships one bundle either way, so splitting saves almost nothing and delays the first request to each module. Not measured inside the Workers runtime.
- **Lists about one thing:** one person's change history (200) and suspensions (50), one class's bookings (500, bounded by its size), who is inside now (200).
- **A data-fetching library.** `apiFetch`, its cache and one small hook cover what the screens need.

## Rules for new screens

1. **One request opens the page:** `useScreenRead` (`shared/api/use-screen-read.ts`) with the page's main read and its `include` list. A part that fails is named in `unavailable` and never fails the page. Read what comes later with `useApiRead` or `useApiPages` (`shared/api/use-api-read.ts`). Show each section with `ReadSection` and `LoadMore` (`shared/ui/read-section.tsx`).
2. **Not visible yet, not requested yet:** pass `null` as the key until the tab, dialog or section opens. The answer is kept when it closes. Call `reload()` after a write that changes it.
3. **The key names everything the answer depends on**, filters included. Late answers to an old key are ignored.
4. **Never show "none" or zero before the answer is in.** `data === null` means not known.
5. **Below the fold and optional:** `WhenVisible`. Never for payments, balances, alerts or access warnings.
6. **`next/dynamic`** only for large components most visitors never open, with a sized placeholder, and only if the build shows a gain.
7. **A list that can grow without limit pages on the server** with the signed keyset cursor, and searches there too. A cursor holds milliseconds, so sort by `date_trunc('milliseconds', …)` when the time comes from the database clock; otherwise rows saved in the same millisecond are skipped.
   A picker (trainers, plans, equipment, sale items) follows the cursor to the end with `readAllPages`, up to 20 pages: one that shows only the first page would hide a choice without saying so.
8. **Branch name, currency, time zone and today** come from `useBranchProfile()` and `useBranchToday()`, not from `GET /overview`. They arrive with the session. The address and UPI payee arrive later: check `details` before saying they are not set.

Tests: `apps/web/tests/unit/shared/api/use-api-read.test.tsx`, `apps/web/tests/integration/modules/loading/deferred-reads.test.tsx`, `apps/web/tests/integration/server/list-paging.test.ts`, and on a real database `apps/web/tests/database/list-paging.test.ts` with its .NET twin `ListPagingTests`.

## Open points

- **Members pages stay the largest** (278 KB), because the list, profile and enrollment screens share code. Splitting them would save bytes only on a first visit.
- ~~Dashboard opens `/overview` twice~~ Fixed (2026-12-24), without a contract change: when the app opens on the dashboard, the header takes its counters from the page's own read. Since 2026-12-25 the dashboard's data arrives with `GET /session?include=…`. Counted by `dashboard-requests.test.tsx` for owner, manager and reception.
