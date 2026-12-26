# API platform: audit, changes and measurements

December 2026. Covers what the API is, what changed, what was measured, and what still needs the owner. For outside programs see [public-api.md](public-api.md).

## Summary

- **One read per page.** Opening Forge sends 1 request instead of 5, and every page adds 0 or 1. Only Counter sales (3) and Payments & invoices (2) use more, as the owner allowed for payment pages. The dashboard needs one.
- **Internal by default.** Every operation is marked internal or public in the contract, and both backends enforce it. One operation is public: a key asking about itself.
- **API keys, one request-limit policy and quotas** exist in both backends. No member, payment or attendance data is open to keys.
- **Nothing is deployed.** The migration `20261225090000_api_keys.sql` has not been applied online; until it is, the key operations answer `409` "needs the latest database update" and the rest works.
- **Thousands of simultaneous users are not proven.** The largest measurement here is 30 busy sessions on one laptop.

## Inventory

`/api/v1` has 166 operations: 158 in both backends and 8 for media, only in .NET. 165 are internal, 1 is public. It had 179 earlier the same day: the page reads and the check-in override became part of the operations they belong to.

| Area | Operations | | Area | Operations |
|---|---|---|---|---|
| Identity (5 new for keys) | 22 | | Members | 12 |
| Operations | 18 | | Portal | 11 |
| Biometrics | 15 | | Classes | 9 |
| Billing | 14 | | Leads | 9 |
| Organization | 14 | | Catalog, Media | 8 each |
| Workspaces (`GET /enroll/workspace`) | 1 | | Integrations, Memberships | 7 each |
| Privacy | 5 | | Reports 3, Imports 2, Health 1 | 6 |

- **Placeholders:** no unfinished, mock or fabricated handler was found in the BFF, the .NET modules, the web modules or the Worker. Demo mode is chosen only when the app is built (`NEXT_PUBLIC_FORGE_MODE=demo`), and its store is empty in server mode.
- **Supabase:** screens do not use it. ESLint now refuses a Supabase import in UI code.
- **Contract gaps closed:** query parameters missing from 14 operations, and `force` on removing a door mapping.

## What changed

**Page reads.** Twelve reads take `?include=`, so a page needs no operation of its own (only the enrol page keeps one, `GET /enroll/workspace`, because it has no main record to read): `GET /members?include=trainers,overview` answers as `GET /members` does, plus `included` with the parts. The server runs the parts' own handlers on one connection, each with its own access check. A part the caller may not see is `null`; a part that failed is `null` and named in `unavailable`; an unknown name is refused with 400. `GET /session?include=…` starts the app. Without `include` nothing changes, so the same operations serve filters, "load more" and retries. Client side: `shared/api/use-screen-read.ts`.

**Queries.** Three rewrites, with no new index needed (6,000 members, 237,348 check-ins):

| Read | Before | After |
|---|---|---|
| Inactive-member count in alerts | 1,121 ms | 14 ms |
| Renewals | 244 ms | 22 ms |
| Inactive members | 322 ms | 42 ms |

The only new indexes are the two unique ones that find a key by its hash; a database test checks with `EXPLAIN` that both are used.

**Gym desk.** Opening the app there is one request: `GET /session` brings the desk's figures, renewals, classes and audit list with it. Going back to it later is one `GET /overview?include=…`. Letting in a member without an active membership is `POST /check-ins` with `overrideReason`, still for management only and with its own audit entry.

**Background requests.** Pages in a hidden tab no longer ask for anything, and the ones that refresh do it less often. These, not the number of operations, are what the hosting bill counts.

**Both backends stay.** `appsettings.json` lists all 18 module flags: `Health` on, the other 17 off. A unit test fails when a module has no flag.

**Transaction pooler.** A CSV export runs `BEGIN; SET LOCAL statement_timeout; COPY; COMMIT` on its own connection, so it is safe on port 6543, where a plain `SET` can land on someone else's connection. Migrations, the setup script and Hangfire refuse port 6543 and need 5432. Checked with Supabase's own pooler running locally in transaction mode: exports of 300,000 rows, three at once and one cancelled, all complete; 91 health checks meanwhile all answered 200; no connection kept a changed limit. The old plain `SET`, tried as a control, did leave its limit on a connection that another client got.

**Python and Grafana.** The .NET API reads the insights summary and Accounts by month from the Python service, as the BFF already could, and falls back to SQL. Python sends traces and metrics to the same Grafana as the API and worker. Service and rollups are one container instead of two. Details: [analytics.md](analytics.md), [observability](../../infra/observability/README.md).

**Boundary and keys.** `publicApi` on a BFF route and `.WithPublicApi` in .NET mark an operation public. A key acts for one branch as reception, so an owner's or manager's operation stays closed even if marked by mistake. Only a SHA-256 hash is stored. Creating and replacing a key need the owner's password; every change is audited.

## Request limits

One policy per backend, `server/api/rate-policy.ts` and `RatePolicy.cs`, with each operation's class in the contract (`x-forge-rate-limit`). Requests a minute:

| Class | Limit | Counted per | Units of the branch's share |
|---|---|---|---|
| Sign-in | 30 | address | 0 |
| Read | 180 | session | 1 |
| Search | 120 | session | 3 |
| Write | 60 | session | 2 |
| Payment | 30 | session | 2 |
| Export and other heavy work | 20 | session | 20 |
| Webhook | 300 | address | 0 |
| Branch share | 6,000 units | branch | |
| API key | 60, at most 600, and 10,000 a day | key | as above |

- Change a limit with `FORGE_RATE_LIMITS="read=240,tenant=12000"` (BFF) or `Forge__RateLimits__Read` (.NET).
- When a branch uses up its share, reads, searches and exports wait. Writes and payments never do.
- Refusals are `429` with `Retry-After`; for keys it has a few random seconds added, so refused clients do not return together.
- Session limits are counted **per server process**, so several instances allow several times as much. API keys, sign-in attempts and the existing costly operations (reports, exports, resets) are counted in PostgreSQL and hold across instances.
- `api_key_usage` keeps requests and refusals per key and day, shown in `GET /api-keys`.

## Measurements

Local only: production build and PostgreSQL 17 on one Windows laptop (12 threads, 7.3 GB). 30 signed-in owner sessions open pages; each page sends its real set of requests.

### Requests

| | Before | After |
|---|---|---|
| Opening the app | 5 | 1 |
| Attendance, Equipment, Trainer details | 3 | 1 |
| Members, Renewals, Shifts, New member, Door punches | 2 | 1 |
| Classes | 4 (2 answered 404) | 1, plus videos when that section is near |
| Counter sales | 3 | 3 |
| Payments & invoices | 2 | 2 |

46 pages were recorded in a browser; none sent the same request twice.

### Page load

| Run (45 s) | | Before | After |
|---|---|---|---|
| Laptop quiet | All pages, p50 / p95 / p99 | 24 / 447 / 1,341 ms | 10 / 49 / 403 ms |
| | App start, p50 / p95 | 1,328 / 1,566 ms | 60 / 85 ms |
| | Dashboard, p50 / p95 | 394 / 561 ms | 47 / 60 ms |
| | Requests, for pages opened | 1,987 for 1,234 | 1,444 for 1,319 |

**These are not firm figures.** The two runs were made at different times. Repeating the new build later gave p95 144 ms for all pages and 284 ms for app start. A last comparison ran both builds in turn (old, new, new, old; 40 s each) while the laptop was on battery with under 1 GB of memory free:

| | Old, two runs | New, two runs |
|---|---|---|
| App start, p50 | 1,740 and 2,110 ms | 361 and 258 ms |
| All pages, p50 | 32 and 47 ms | 93 and 55 ms |
| All pages, p95 | 902 and 1,382 ms | 1,773 and 577 ms |

App start was 5 to 8 times faster even then. For all pages together that comparison is inconclusive, and in it the typical page was slower. Repeat it on a quiet machine before quoting a figure.

Refusals in these runs (11 to 23 of about 1,000 to 2,000 requests) come from the reports limit of 10 a minute per user, because all 30 sessions share one owner.

### Mixed work and a flooding client

`npm run perf:mixed` (45 s): desk staff adding members, enrolling, taking payments and checking in across 2 branches; readers; API-key clients; and optionally one key sending 40 requests a second.

| p95 | No flood | With flood |
|---|---|---|
| API key request | 9 ms | 8 ms |
| Check-in | 26 ms | 57 ms |
| Payment | 34 ms | 65 ms |
| Enrollment | 60 ms | 76 ms |
| Member list | 96 ms | 121 ms |
| Add member | 169 ms | 187 ms |
| Requests | 2,243 | 4,048 |
| Failed or refused, other clients | 0 | 0 |

The flooding key got its 60 requests and 1,741 refusals. All thresholds passed in both runs.

### Resources

During one 30-session run, sampled 11 times: database 13 to 61% of one CPU and 189 to 233 MB; 5 to 15 connections, at most 1 active; web server 103 to 248 MB. The sampling itself slowed that run, so its timings are not used.

## Checks

Run on 25 December 2026 on local servers and throwaway databases. Nothing here touched the hosted database.

| Check | Result |
|---|---|
| .NET build, `dotnet format --verify-no-changes` | 0 warnings, clean |
| .NET unit / API integration / Worker integration | 397 / 329 / 16 passed (one integration test timed out while other suites ran, and passed alone) |
| Web lint, server-mode build | clean, on a snapshot of the source |
| Web unit and integration | 918 passed, 8 failed: all 8 are tests of the menus, which another session was redesigning at the time |
| Python: tests with a database, lint, format | 48 passed, clean |
| Every BFF operation on PostgreSQL 17 (`test:database`) | 69 passed |
| Security suite, signed in, through the transaction pooler | 198 passed, 1 skipped, 0 failed (fewer than before because there are fewer operations) |
| Local Grafana with the API, worker and Python service | every panel and all 12 alerts load; a report is one trace through .NET and Python |
| Browser, server mode on a fresh database, through the transaction pooler | 8 passed (one re-run with the redesign's new name for the Enquiry link) |
| Browser, demo; request recorder, 46 pages | 11 passed; no duplicate requests. Run before the page reads were merged and the redesign began, and not repeated |

- **Two-factor setup** first failed because the test machine set `FORGE_MFA_KEY_ID` to an empty string, which the BFF refuses. It passed with the default, `app`. Leave the variable unset instead of blank.
- **Not run:** ZAP scan, soak and stress load, anything against production.
- **Slow machine:** two web tests timed out at 5 s in earlier runs with about 0.5 GB of memory free. The final run had none.

## Risks and limits

- The BFF is what production runs. .NET has the same behaviour in tests but is not deployed.
- Session limits are per process (above). That is acceptable for one instance; on Cloudflare Workers each isolate counts separately.
- A page's single answer waits for its slowest part.
- There is no screen for API keys yet; an owner can use only the API.
- No queue, Redis or other service was added; nothing measured called for one.
- A CSV file from .NET quotes empty cells and ends lines with CRLF; the BFF's (from PostgreSQL) does neither. A spreadsheet reads both the same. Every CSV from either starts with a UTF-8 byte order mark: without it Excel garbles "₹" and Indian names.

## Operations suggested for approval

None of these is open. Reception can already do all of them; all but `POST /leads` only read. Each needs a check of its fields first, because some hold personal data.

| Scope | Operations | Use | Personal data |
|---|---|---|---|
| `plans:read` | `GET /plans` | Prices on the gym's website | No |
| `classes:read` | `GET /classes` | Timetable on the website | Trainer names |
| `leads:write` | `POST /leads` | Enquiry form on the website | Yes, sent in |
| `members:read` | `GET /members`, `GET /members/{id}` | Another member system | Yes |
| `attendance:read` | `GET /attendance` | Attendance reports | Yes |
| `billing:read` | `GET /invoices`, `GET /payments` | Accounting | Yes |

Suggested start: the first three. Taking payments, refunds, accounts, settings, exports and health data should stay internal.

## Questions for the owner

1. Which of the operations above may be opened?
2. Are the limits right: 60 requests a minute, 10,000 a day, 20 keys in a branch?
3. Should keys expire after at most 365 days, or may one last longer?
4. Is reception the right role for a key, or should a key be able to do less?
5. How long should an opened operation keep working after it is withdrawn?

## Files

- **BFF:** `server/api/{rate-policy,public-api,workspaces,dispatch,context,registry}.ts`, `server/features/{api-keys,alerts,admin,renewals,reports}.ts`, `worker/api-gate.ts`.
- **Web:** `shared/api/use-screen-read.ts` and the screens that use it; `eslint.config.mjs`; `gen:api:check`.
- **.NET:** `Forge.Modules.Workspaces`; in Identity `ApiKeys.cs`, `ApiKeyContracts.cs`, `ApiKeyStore.cs`; `ApiKeyAuthenticator.cs`, `PublicApi.cs`, `RatePolicy.cs`; the query rewrites in Organization and Members.
- **Contract and database:** `openapi.json`, `branch-isolation.json`, `20261225090000_api_keys.sql`.
- **Tests:** `api-boundary`, `rate-policy`, `api-keys`, `one-request-per-page`, `use-screen-read`, `member-status` (web); `ApiKeyTests`, `WorkspacesTests` (.NET); `55-api-keys` (security); `mixed` (performance).
