# API review: consolidation, structure and security (2026-12-23)

Scope: every operation under `/api/v1`, in the contract (`packages/api-contract/openapi.json`), the BFF
(`apps/web/src/server`), the .NET port (`apps/api`), and every caller. It builds on
[architecture-review.md](../archive/architecture-review.md), [security.md](security.md), [data-flow.md](data-flow.md) and the
findings register ([FINDINGS.md](../audit/FINDINGS.md)), and does not repeat them. The earlier consolidation (171 to 168
operations) is recorded in [api.md](../migration/api.md).

**Later (2026-12-25):** page reads became `?include=` on the page's own read, and the check-in override became part of
`POST /check-ins`, so the contract has 166 operations with the five new ones for API keys. Rows below keep what this
review decided; [api-platform.md](api-platform.md) has the current list.

Method: a TypeScript syntax-tree script matched each contract operation to its BFF route and handler, its .NET endpoint
and its web callers; every "no caller" result and every merge below was then checked by reading the code. No production
system was queried.

## 1. Result

| | Before | After |
|---|---|---|
| Operations in the contract | 191 | 158 |
| Paths | 155 | 130 |
| Served by the BFF | 183 | 150 |
| Served by .NET (behind flags) | 168 | 158 |
| BFF only | 23 | 0 |
| .NET only (media) | 8 | 8 |

**Added since (2026-12-24):** three operations for the owner's Branches page, in both backends: 161 in the contract, 153
served by the BFF. Why none is a field on an existing one: `GET /branches` is read by every session on every page load,
so the comparison and the history cannot ride on it; and `PATCH /settings` saves the session's own branch, while
`PATCH /branches/{id}` changes any branch. Closing and reopening are a field (`closed`) of that PATCH, not two more. `POST /members/{id}/transfer` (WF-15) makes 162 and 154: it writes in two branches, creates records and needs an
`Idempotency-Key`, so it cannot be a field of `PATCH /members/{id}`.
`PATCH /trainers/{id}` is back, which makes 163 and 155: it was removed because no screen used it, and the owner has since
asked for an Edit mode on records, which gives it one. It changes name, specialty, phone and email, not the status.
The extra member and enquiry details are a `details` field on existing operations, and inactive members are a value of
`GET /members?status=`; neither needed an operation.

The review ran in two rounds. The first removed ten operations and merged four (191 to 177). Two of the ten duplicated
another read; the other eight had no screen and were removed on the owner's decision (section 5, Q-1). The owner then
asked for a deeper pass, because separate addresses remained where a field would do. The second round folded 23
operations into 19 fewer (177 to 158): each now belongs to the record or the screen read it was part of. No feature,
role check, audit action or table was removed. Section 3 lists both rounds, and what was kept and why.

Two later changes cancel out in the count. `GET /integrations/accounting/export` was removed (2026-12-24): two named
reports behind the existing `GET /reports/{name}` do its job better. One operation was added, for the owner's request
for a Pay now button: `POST /invoices/{id}/online-payment` starts, checks and stops an online payment. It could not be a field: starting one
calls Razorpay, which no existing read or `PATCH` may do. Everything else that feature needed is fields on existing
operations ([payments-and-integrations.md](payments-and-integrations.md)).

Both backends now answer the same API. The 23 operations only the BFF had (cash desk, counter sales, shifts, complaints,
suspensions, check-out, plan change, auto-renew, reminders and owner alerts) were ported to .NET on the owner's request,
with the same addresses, roles, rules and messages. `ContractDiffTests` now fails when an operation exists in the
contract but not in .NET, so the two cannot drift apart again. Only the 8 media operations have no BFF version.

### Does the number of APIs cause the reported problems?

| Reported problem | Caused by the API count? | Cause |
|---|---|---|
| Errors (500) on settings, branch list, Counter, Attendance, Complaints, Shifts | No | The database behind the running app appears to lack `20261222100000_branch_invoice_profile.sql` and `20261221000300_operational_workflows.sql`. Read from code and docs; production was not queried. Merging operations would not fix it |
| "API failed" with nothing useful in the log | No | The server log line lost its fields and showed `{}` (section 6, S-11) |
| Screens that feel slow or fire many requests | Partly | A few screens asked for one thing in two calls (section 3). Most screens already use one aggregated read |
| Hard to know which API to use | Yes, in a small way | Pairs such as "change the user" and "change the user's status" did the same kind of work under different rules. Section 3 removes them |

## 2. Structure

Paths are already grouped by resource, with one OpenAPI tag per module and the same tags in both backends. The target
keeps those groups and adds these rules for new work:

| Rule | Example |
|---|---|
| One resource has one read; parts always shown together are fields of it | `GET /classes/{id}` returns `bookings` |
| A field change is `PATCH` on the resource, with `If-Match` | `PATCH /users/{id}` with `status`, `PATCH /leads/{id}` with `stage` |
| A state with two sides is one `PUT`, not a pair of commands. The request names the state it wants | `PUT /members/{id}/suspension`, `PUT /cash-desk` |
| An action that writes a ledger row, needs an idempotency key, or belongs to a different role is its own `POST` | refund, void, enrol, renew |
| A screen needing several resources asks for them with `include` on its main read; it gets no operation of its own | `GET /overview?include=insights,renewals`, `GET /members/{id}?include=plans` |
| Lists page with `limit` and `cursor`; a list with only a fixed cap says so here | section 4 |
| No operation is added without a caller in the same change | the eight in section 5 had none |

| Group (tag) | Before | After |
|---|---|---|
| Identity | 20 | 17 |
| Organization | 14 | 11 |
| Members | 15 | 12 |
| Memberships | 9 | 6 |
| Catalog (plans, trainers) | 13 | 7 |
| Classes, check-ins, attendance | 13 | 10 |
| Billing, sales, cash desk | 18 | 14 |
| Operations (assets, inventory, expenses, complaints, shifts, announcements) | 19 | 18 |
| Leads | 10 | 9 |
| Portal | 13 | 11 |
| Privacy | 5 | 5 |
| Reports | 4 | 3 |
| Integrations | 10 | 7 |
| Biometrics | 15 | 15 |
| Media | 8 | 8 |
| Imports | 2 | 2 |
| Workspaces | 2 | 2 |
| Platform | 1 | 1 |

## 3. Consolidations made

### First round (191 to 177)

| Removed operation | Use instead | Why it is safe |
|---|---|---|
| `GET /trainers/{id}/availability` | `GET /trainers/{id}` (`availability`) | Same access, same rows; the trainer screen asked for both at once |
| `GET /preferences` | `GET /me/preferences` (`branchPreferencesJson`) | No caller; same access |
| `GET /insights/attention-list` | `GET /insights/summary` (`attention`) | Same role; the insights screen always asked for both |
| `GET /classes/{id}/bookings` | `GET /classes/{id}` (`bookings`) | Same access and the same rule that a member sees only their own booking; the class screen always asked for both |
| `PUT /users/{id}/status` | `PATCH /users/{id}` (`status`) | Same role and guards (last Owner, managers' limits, session revocation). `user.enabled` and `user.disabled` are still audited. Now needs `If-Match`, so two people cannot overwrite each other |
| `POST /plans/{id}/archive` | `PATCH /plans/{id}` (`active: false`) | Same role; `plan.archived` is still audited. Now needs `If-Match`. Sending `active: true` is refused, because reopening a plan was never possible |

The class, insights and trainer screens each send one request fewer per load.

### Second round (177 to 158)

| Removed operations | Use instead | What stays the same, and what changed |
|---|---|---|
| `GET /setup/status` | `GET /session` (`initialized`) | Still public. The BFF asks the database only until it knows setup has run, then answers signed-out visitors from memory as before. One public address fewer |
| `GET /auth/mfa/status` | `GET /session` (`mfa`) | Own data only; `null` when signed out |
| `GET /members/{id}/suspensions` | `GET /members/{id}` (`suspensions`) | Newest 50. `null` for trainers, who could not read them before either |
| `GET /members/{id}/messaging-consent` | `GET /members/{id}` (`messagingConsent`) | Same roles and the same default |
| `GET /members/{id}/consents` | `GET /members/{id}/assessments` (`consents`) | Same access |
| `POST /members/{id}/suspend`, `POST /members/{id}/reactivate` | `PUT /members/{id}/suspension` | Management only. The request must say `suspended: true` or `false`; anything else is refused with 422. Same conflict codes, audit actions and device update |
| `POST /members/{id}/trainer` | `PATCH /members/{id}` (`trainerId`) | Same roles and audit action. Now needs `If-Match` |
| `POST /leads/{id}/stage` | `PATCH /leads/{id}` (`stage`) | Same funnel rules, activity note and audit action. Now needs `If-Match` |
| `POST /classes/{id}/cancel` | `PATCH /classes/{id}` (`status: "cancelled"`) | Same roles, cancelled bookings and audit action. Now needs `If-Match`. No longer lists the affected member ids; no screen used them |
| `POST /memberships/{id}/freeze`, `POST …/resume`, `PUT …/auto-renew` | `PATCH /memberships/{id}` | One change per request: `freeze` with dates starts a freeze, `freeze: null` ends it, `autoRenew` sets the flag. Naming both or neither is refused with 422 |
| `POST /cash-desk/open`, `POST /cash-desk/close` | `PUT /cash-desk` (`status`) | Same roles, rules and audit actions |
| `GET /sales/catalog` | `GET /inventory` (`salePriceMinor`) | Same roles. The catalogue stopped at 500 items; the list pages past that |
| `GET /occupancy` | `GET /attendance` (`occupancy`) | Same roles. Sent with the first page only |
| `PUT /preferences` | `PATCH /settings` (`preferencesJson`) | Owner only. `If-Match`; audited as `settings.updated` with the changed fields |
| `DELETE /me/preferences` | `PUT /me/preferences` (`null`) | Same audit action |
| `GET /integrations/reminders`, `GET /integrations/payments/webhooks` | `GET /integrations/providers` (`reminders`, `paymentEvents`) | Management only. Reception could call the reminder list, but no reception screen did. The unused status and channel filters are gone |
| `GET /portal/member`, `GET /portal/trainer` | `GET /portal` (`member`, `trainer`) | Each role gets its own half and `null` for the other |

The attendance, member, account security, integrations, workout and assessment screens also send fewer requests.

### Looked at again and kept

| Operations | Why they are not one |
|---|---|
| Check-in; check-in override | Different roles, and the override records a reason |
| Void, refund, anonymize, delete, and the delete check | Different ledger effect, roles, password step-up; the check is a live safety read before a permanent delete |
| `PUT /users/{id}/branches`; `PATCH /users/{id}` | Owner only, while other user changes are Owner and Manager |
| `POST /members/{id}/privacy-export`; `GET /privacy-exports/{token}` | The specification requires a link that expires (AC-142) |
| `GET /overview`, `GET /alerts`, `GET /overview/workspace` | The first two load on many pages for different roles; only the dashboard needs the third |
| `GET /branches`; `GET /me/preferences` | Refreshed at different moments |
| `GET /assets`; `GET /maintenance` | Two lists that page separately |
| Biometric mappings | One row per member per device: adding it to the devices read would slow the attendance page |
| Resync one member; reconcile all | Different limits and audit actions |
| Payment, media and punch intake; device commands | External callers and connector contracts |
| Media library, videos, playback | Different roles for setup, publishing and watching |
| Enrol, renew, change plan, pay, sell, book, convert a lead | Each has its own idempotency key and creates different records |

## 4. Reads without paging

All reads are scoped to the branch and none returns another branch's rows. How the long ones are bounded:

| Read | Limit today | Note |
|---|---|---|
| `GET /trainers`, `/plans`, `/announcements`, `/assets`, `/complaints`, `/shifts`, `/members/inactive`, `/members/deletion-requests`, `/retention/due`, `/admin/reconciliation-incidents`, `/integrations/biometrics/punches` | paged (default 100, complaints 50) | Signed `cursor` in, `nextCursor` out, since 2026-12-24 |
| `GET /integrations/providers` | paged (25), two lists | `remindersCursor` and `eventsCursor` each continue one list; the parts not asked for come back empty. One read instead of two new operations |
| `GET /integrations/biometrics/mappings` | paged (50, max 100) | One row per enrolled member per device. Signed cursor, `status` and `q` filters since 2026-12-23 ([loading-strategy.md](loading-strategy.md)) |
| `GET /leads/{id}` activities, a member's memberships, portal invoices and bookings, assessments, `/branches`, `/users/{id}/sessions` | none | Bounded in practice by one person or by the number of branches |
| Punch ingest and `reconcile-all` | up to 250 per run | Work per punch or mapping is one query or one device call at a time, by design of the gateway |

## 5. Proposals and open questions

### Proposals (safe in design, but not yet)

P-1 and P-2 (fold the sale catalogue and the suspensions into other reads) are done in the second round, and so is
P-4 (`If-Match` on the lead stage, class cancel and, in the third pass, the sale price).

- **P-3. Page the capped lists** in section 4. Done (2026-12-24) in both backends, without a new operation. `/assets`, deletion requests,
  retention, incidents and punches had the same fault and were not in the list. Paged two rows at a time on a real PostgreSQL, every
  list gives each row once and in order (`tests/database/list-paging.test.ts`, `ListPagingTests`).
- **P-5. Run the BFF's statements against PostgreSQL in CI.** Done (2026-12-24): `apps/web/tests/database`, run by the
  `database` job of `ci-web.yml`. All operations but ten, which need the device server or the Supabase file reader and
  are listed with their reason. A misspelled table and a revoked right, planted on purpose, both failed the suite. The
  .NET integration tests already ran on PostgreSQL 17 (`ci-api.yml`); the Python tests now run too (`ci-analytics.yml`).

### Decided by the owner (2026-12-23)

**Q-1. Remove the eight operations no screen used.** Done in both backends. Each was searched for again first, in the
web app, portal, demo mode, analytics, device and webhook code, and the tests: only tests called them. No table, column
or row changed.

| Removed | What staff can no longer do | What they can do instead |
|---|---|---|
| `POST /invoices` | Raise an invoice by hand, for example after voiding one by mistake | Sell at the counter, enrol or renew; those raise the invoice |
| `POST /payments/{id}/allocate` | Put a payment's leftover credit against a later invoice. Nothing does this automatically: money is matched to invoices only when the payment is recorded | An Owner refunds the credit and the payment is recorded again |
| `POST /memberships/{id}/freezes/{freezeId}/cancel` | Call off a freeze planned for a later day. The member screen can still plan one | Let it start, then resume it. It counts toward the freeze limit (D-04), and no other freeze can be planned until then |
| `PATCH /trainers/{id}` (returned 2026-12-24, without the status) | Correct a trainer's details, or mark a trainer inactive when they leave. The trainer can still be assigned to members | Disable the trainer's login on the Accounts screen |
| `POST /trainers/{id}/availability`, `DELETE /trainers/{id}/availability/{availabilityId}` | Add or remove availability. Windows already stored are still shown | None |
| `PATCH /announcements/{id}` | Correct a published announcement, or end one early | Publish a new one; the old one shows until its expiry, or always if it has none |
| `GET /plans/{id}` | Nothing | `GET /plans` returns each plan with all its price versions |

None of these had a screen, so no daily task changes. An earlier version of this section called the eighth one "record
or read a single plan outside its list". That was wrong: it is one operation, `GET /plans/{id}`, and it only reads.

**Q-2. Trainers do not see a member's phone, email or notes.** Done in both backends (section 6, S-13).

These free-text fields are not the profile notes and were left as they are. A trainer can still read them:

| Field | Where | Written by |
|---|---|---|
| Reason a phone number may be shared by two members (`duplicatePhoneReason`) | `GET /members/{id}`; no trainer screen shows it | Owner |
| Assessment notes and health answers | Assessments of assigned members | Trainer |
| Workout plan text and version notes | Workout plans of assigned members | Trainer |
| Evidence note on a consent | Consents of assigned members | Trainer or member |

**Q-4. Authenticator codes stay optional** for Owners and Managers. Anyone who has turned them on is still asked for the code
at sign-in and before the sensitive actions in section 6 (changing one's own password asks only for the current one).

### Still open

- **Q-3.** The policy questions already open in [FINDINGS.md](../audit/FINDINGS.md) still stand.

## 6. Security

### Threats and controls

| Threat | Control in place | Gap found | Now |
|---|---|---|---|
| Reading or changing another branch's record by id | Every `{id}` lookup filters by the session's branch; browser test `70-branch-isolation` | None found | Unchanged |
| Acting above one's role | Access declared on every route in both backends and compared with the contract by test | None found | Unchanged |
| Seeing fields above one's role | Trainers do not get balances | S-03, S-04, S-13 | Fixed |
| Guessing the MFA code | 5 tries per challenge, 10 a minute per address | S-01 | Fixed |
| Flooding the API | In-memory burst limit, database throttles on costly routes | S-02, S-07 | Fixed; S-07 in part |
| Forged browser requests | Signed CSRF token, origin and fetch-site checks, no CORS headers | None found | Unchanged |
| Oversized or odd bodies | 256 KB, depth and node limits, unsafe keys refused | S-09 | Fixed |
| Forged or replayed webhooks | HMAC in constant time, unique event id, throttle on failures | None found | Unchanged |
| Calling internal hosts through a configured address | SSRF guard, redirects refused, bounded responses | None found | Unchanged |
| Charging or refunding twice | `Idempotency-Key` on money and enrolment writes, append-only ledgers | None found | Unchanged |
| Sending a reminder twice | Unique key per job | S-06 | Fixed |
| Changes without a trace | Audit row in the same transaction | S-05, S-08 | Fixed |
| Failures nobody can diagnose, or that leak data | Generic message to the client | S-11 | Fixed |
| Private responses kept in caches | `no-store` on every API response; service worker never caches `/api/*` | None found | Unchanged |

### Gaps

| Id | Severity | Gap | Fix |
|---|---|---|---|
| S-01 | High | A wrong MFA code never counted toward the account lock. The step that closed a challenge after five wrong codes was rolled back with the failed request, and signing in with the password reset the counter. Someone holding the password could keep guessing | Wrong codes are recorded outside the failed transaction, count toward the same 15-minute lock as wrong passwords, and the counter resets only after MFA succeeds |
| S-02 | Medium | The burst limit was counted per session cookie, whatever its value. A client sending a new made-up cookie each time was never limited and still opened a database connection | Malformed cookies count against the address. Failed sessions are counted per address, and past 120 a minute that address's unknown sessions are refused before the database. Sessions already seen working are not affected, and nothing is refused when the server cannot tell addresses apart. The counts are per server process, like the burst limit, so an edge rule is still advised (security.md, S-03) |
| S-03 | Medium | Trainers do not see balances, but the member record still gave them each membership's price | Price left out for trainers |
| S-04 | Low | `GET /branches` gave members and trainers each branch's member and staff counts | Counts left out for those roles, and for everyone else unless `counts=true` asks for them (2026-12-24). Address and UPI stay, because invoices print them |
| S-05 | Low | In the BFF, messaging consent and new reminders were saved without a transaction, so a failure could leave no audit row | One transaction, as .NET already did |
| S-06 | Medium | Two dispatch runs at once could send the same reminder twice | A run claims its reminders for 10 minutes before sending |
| S-07 | Low | No limit on the member's own export, a reconciliation run, automatic renewals, overdue reminders, and device sync | Ten a minute each. Device commands and enrolments keep only the burst limit, because a front desk may enrol many people in a row |
| S-08 | Low | No audit row for editing a plan or running reconciliation | Added |
| S-09 | Low | A body without a content type, or with one merely containing `application/json`, was accepted. Punch ingest treated an invalid or oversized body as empty and carried on | The type must be `application/json`; a body without one is refused (415). Punch ingest accepts only a missing body as empty |
| S-10 | Low | User status, plan archive, lead stage, class cancel, trainer assignment and the branch's workspace preferences could overwrite a newer change | `If-Match`, through the merges |
| S-11 | Medium | The server log showed `Forge API request failed {}`; refusals before sign-in were not logged at all | One line of JSON per failure and refusal: problem code, error class, SQLSTATE, method, route template, status and request id. No message text, ids, addresses or bodies. The client already receives the id as `traceId` and `X-Correlation-ID`; the app now shows it on server errors |
| S-12 | Medium | In the BFF, `PATCH /users/{id}` always failed: PostgreSQL refused the statement ("inconsistent types deduced for parameter $3"). No screen called it, so a role could not be changed at all and nobody noticed. .NET was not affected | Types stated in the statement; the merged status change depends on it |
| S-13 | Medium | Trainers received the phone, email and profile notes of their assigned members, and could find a member by phone or email | The three fields are `null` for trainers in `GET /members` (phone), `GET /members/{id}` and its workspace read, and a trainer's search matches on name and member code only. Screens and demo mode leave the lines out. Other roles and the member's own portal are unchanged |
| S-14 | Medium | In the BFF, check-out (`POST /check-ins/{id}/check-out`) and deleting a shift (`DELETE /shifts/{id}`) lock the row first, and the application's database role has no right to do so on those two tables. PostgreSQL refuses it ("permission denied"), so both should always fail with a 500. Reproduced with that role on PostgreSQL 17; production was not queried | The lock is gone in both backends. The check-out table's primary key still allows one check-out per visit, and the delete itself shows whether another request was first. No database change |

Every operation a trainer can call was checked for S-13. Member history, attendance, renewals, leads, alerts, inactive
members and exports are for the desk or management only; class bookings and the trainer's portal return a member's name and
code. `GET /trainers/{id}` returns the trainer's own contact details, not a member's.

### Third pass (2026-12-23): the same list of protections on every operation

The owner asked for high security on every API. All 158 operations were compared with one list of protections in both
backends: who may call it, sign-in, the request token, request limits, branch, size and shape of the input, stale edits,
repeated submissions, re-entering the password, audit, and what the answer gives away. No operation was added.

| Id | Severity | Gap | Fix |
|---|---|---|---|
| S-15 | High | The places that ask for the password again (refunds, change password and so on) did not count wrong answers. Someone with an open or stolen session could keep guessing the password there, which the sign-in page no longer allows | A wrong password or code counts toward the same 15-minute lock as sign-in. The fifth ends that session and is audited (`auth.step_up_failed`). While locked, the answer is 429 even for the right password. An unreachable sign-in service is not counted |
| S-16 | High | Creating an account, changing a role or branches, and resetting a password needed only an open session. An unattended computer was enough to make a new Owner | The person's own password, plus the authenticator code when they have one, on `POST /users`, `PATCH /users/{id}` when an Owner changes the role, `PUT /users/{id}/branches` and `POST /users/{id}/reset-password`. Disabling an account stays quick on purpose |
| S-17 | High | Setting up an authenticator needed only an open session, so a stranger could enrol their own and lock the account's owner out | `POST /auth/mfa/setup` asks for the password first |
| S-18 | Medium | The door-device connection (address and key) could be changed without the password, unlike the payment connection | `PUT /integrations/biometrics` asks for the Owner's password |
| S-19 | Medium | Request limits are counted in each server process, so on Cloudflare a flood spread over many of them was barely limited | The Worker also uses Cloudflare's own counters per client address: 30 sign-in attempts and 1,200 API calls a minute, for both backends. They are approximate and per Cloudflare location, and take effect with the next deploy |
| S-20 | Low | Two people could overwrite each other's sale price; signing out left no audit row; CSV previews and applies had no limit of their own; the BFF ignored unknown filters on `GET /assets` and `GET /maintenance` where .NET refused them | `If-Match` on the sale price; `auth.logout`; ten a minute per person; refused in both |

Tests now sweep the contract, so they cover an operation added later without being edited: every role outside its group
(403), no session or a made-up one (401), a write without the token (403), and another branch's record on every operation
that takes an id (404, the same answer as a missing one; list in `packages/api-contract/branch-isolation.json`, run by
both backends). An operation with an id that is not in that list fails the build.

Left as it is, with the reason: import previews and lead activities are not audited twice, because their own rows record who
and when; unknown URL filters elsewhere are ignored, which is harmless.

How the first two rounds were checked: every changed BFF operation was run once against a throwaway PostgreSQL 17 with the real
migrations, and the black-box security suite was run against a local server on that database. The member
search was also run there for the desk and for trainers with 200,000 members: about 2 to 8 ms, on the same index as
before. In the second round every merged BFF operation was run the same way, as the application's restricted role, and
26 reads were then sent through the full request path as an owner, reception, a trainer and a member, and compared with
the contract at every depth. The only differences are money fields left out for trainers on purpose, which the contract
lists as required (true of both backends before this review). A live check also found one fault of this change, since fixed: the shortcut that answers signed-out visitors
without the database did not yet send `initialized`, so the login page would have asked for setup.
Tests with a fake database had not caught S-12 or S-14, so BFF statements deserve a real-database test in CI (proposal P-5).

## 7. Compatibility

- **Migration first.** After the second round, `GET /inventory`, `GET /attendance` and `GET /members/{id}` read columns and
  tables from `20261221000300_operational_workflows.sql`. On a database without it, the inventory, attendance and member
  screens would fail, not only Counter and Shifts. The deploy workflow applies migrations before the new version; do not
  deploy the app on its own.
- The web app and the BFF deploy together as one Worker, so no released client needs the removed operations.
- A tab left open across the deploy still runs the old code. Pages and buttons there that use
  a merged operation show an error until the tab is reloaded. Nothing is written wrongly: the removed paths
  answer 404. Deploy outside opening hours, or ask staff to reload.
- No webhook, device, CI check, load test or analytics job calls a removed operation.
- The .NET endpoints change in the same way, so switching a module's flag keeps the same contract.
- `PATCH /users/{id}` and `PATCH /plans/{id}` accept what they accepted before; `status` and `active` are optional.
- Four `Location` headers changed to the read that now carries the data: `POST /bookings` gives `/classes/{id}`;
  `POST /plans` and `POST /plans/{id}/versions` give `/plans`; a portal deletion request gives `/portal`. No caller reads
  them.
- For trainers, a member's `phone`, `email` and `notes` are now `null`. The contract already allowed `null`, so the types
  do not change.
- The third pass makes requests stricter: `currentPassword` on the operations in S-16 to S-18, a JSON body on
  `POST /auth/mfa/setup` and `POST /users/{id}/reset-password`, and `If-Match` on the sale price. A screen left open
  across the deploy gets a clear refusal there until it is reloaded.
- The problem codes `insufficient-unallocated` and `over-allocation` are gone with the allocate operation.
- The contract now lists `traceId` in error bodies. Both backends already sent it.
- Rolling back is one deploy of the previous build. No database change is involved.

## 8. Every operation

`Controls` lists what the BFF did before this review; section 6 lists what was added. "None" under web callers means no
screen used it. Rows marked "merge, round 2" were folded into another operation in the second round; the four operations
that replaced them are marked "new".

### Billing (18 before, 14 now)

| Operation | Access | Served by | Web callers | Controls before this change (BFF) | Decision | Reason |
|---|---|---|---|---|---|---|
| `GET /admin/reconciliation-incidents` | owners | BFF + .NET | billing | - | keep | resource read |
| `POST /admin/reconciliation-incidents/{id}/resolve` | owners | BFF + .NET | billing | audit | keep | own audit action |
| `POST /admin/reconciliation-incidents/run` | owners | BFF + .NET | billing | - | keep | own state change |
| `GET /invoices` | desk | BFF + .NET | billing, members | cursor | keep | resource read |
| `POST /invoices` | desk | BFF + .NET | none | idempotent, audit | remove (owner decision) | Q-1: no caller. Enrolment, renewal and counter sales still raise invoices |
| `GET /invoices/{id}` | session | BFF + .NET | billing, members | - | keep | resource read |
| `POST /invoices/{id}/void` | management | BFF + .NET | billing | audit, If-Match | keep | own ledger, audit or step-up meaning |
| `GET /payments` | desk | BFF + .NET | billing, members | cursor | keep | resource read |
| `POST /payments` | desk | BFF + .NET | billing, members | idempotent, audit | keep | own idempotency scope |
| `GET /payments/{id}` | desk | BFF + .NET | billing, members | - | keep | resource read |
| `POST /payments/{id}/allocate` | desk | BFF + .NET | none | idempotent | remove (owner decision) | Q-1: no caller. Recording a payment still allocates it |
| `POST /payments/{id}/refunds` | owners | BFF + .NET | billing | idempotent, audit, step-up; `throughProvider` sends it back through Razorpay (202) | keep | own ledger, audit or step-up meaning |
| `GET /cash-desk` | desk | BFF + .NET | billing | - | keep | resource read |
| `POST /cash-desk/open` | desk | BFF + .NET | billing | audit | merge, round 2 | into `PUT /cash-desk` |
| `POST /cash-desk/close` | desk | BFF + .NET | billing | audit | merge, round 2 | into `PUT /cash-desk` |
| `PUT /cash-desk` | desk | BFF + .NET | billing | audit | new, round 2 | replaces open and close |
| `GET /sales/catalog` | desk | BFF + .NET | billing | - | merge, round 2 | into `GET /inventory` (`salePriceMinor`) |
| `POST /sales` | desk | BFF + .NET | billing | idempotent, audit | keep | own idempotency scope |
| `POST /billing/overdue-reminders` | management | BFF + .NET | memberships | audit | keep | own audit action |

### Biometrics (15 before, 15 now)

| Operation | Access | Served by | Web callers | Controls before this change (BFF) | Decision | Reason |
|---|---|---|---|---|---|---|
| `GET /integrations/biometrics` | management | BFF + .NET | biometrics panel, attendance | - | keep | device operation; its own audit action |
| `PUT /integrations/biometrics` | owners | BFF + .NET | biometrics panel | limit (bio-connector-write), audit | keep | device operation; its own audit action |
| `GET /integrations/biometrics/commands` | management | BFF + .NET | biometrics | cursor | keep | device operation; its own audit action |
| `POST /integrations/biometrics/device-users` | management | BFF + .NET | biometrics | audit | keep | device operation; its own audit action |
| `POST /integrations/biometrics/devices/{serial}/commands` | management | BFF + .NET | biometrics | audit | keep | device operation; its own audit action |
| `PUT /integrations/biometrics/devices/{serial}/status` | owners | BFF + .NET | biometrics | audit | keep | device operation; its own audit action |
| `POST /integrations/biometrics/devices/sync` | management | BFF + .NET | biometrics | audit, If-Match | keep | device operation; its own audit action |
| `GET /integrations/biometrics/mappings` | management | BFF + .NET | biometrics, members | cursor | keep | device operation; its own audit action |
| `POST /integrations/biometrics/mappings` | management | BFF + .NET | biometrics, members | audit | keep | device operation; its own audit action |
| `DELETE /integrations/biometrics/mappings/{id}` | management | BFF + .NET | biometrics, members | audit | keep | device operation; its own audit action |
| `POST /integrations/biometrics/mappings/{id}/resync` | management | BFF + .NET | biometrics, members | audit | keep | device operation; its own audit action |
| `GET /integrations/biometrics/punches` | desk | BFF + .NET | biometrics | row limit | keep | device operation; its own audit action |
| `POST /integrations/biometrics/punches/{id}/resolve` | desk | BFF + .NET | biometrics | audit | keep | device operation; its own audit action |
| `POST /integrations/biometrics/punches/ingest` | management | BFF + .NET | biometrics | limit (bio-punches-ingest), audit | keep | device operation; its own audit action |
| `POST /integrations/biometrics/reconcile-all` | management | BFF + .NET | biometrics | limit (bio-reconcile-all), audit | keep | device operation; its own audit action |

### Catalog (13 before, 8 now)

| Operation | Access | Served by | Web callers | Controls before this change (BFF) | Decision | Reason |
|---|---|---|---|---|---|---|
| `GET /plans` | desk | BFF + .NET | catalog, members | cursor | keep | resource read |
| `POST /plans` | owners | BFF + .NET | catalog | audit | keep | own audit action |
| `GET /plans/{id}` | desk | BFF + .NET | none | - | remove (owner decision) | Q-1: no caller; `GET /plans` returns the same data |
| `PATCH /plans/{id}` | owners | BFF + .NET | none | If-Match | keep, extended | gains `active: false` and an audit row |
| `POST /plans/{id}/archive` | owners | BFF + .NET | catalog | audit | merge | into `PATCH /plans/{id}` (`active: false`); same role; gains `If-Match` |
| `POST /plans/{id}/versions` | owners | BFF + .NET | catalog | audit | keep | own audit action |
| `GET /trainers` | desk | BFF + .NET | catalog, classes, members | cursor | keep | resource read |
| `POST /trainers` | management | BFF + .NET | catalog | audit, If-Match | keep | own audit action |
| `GET /trainers/{id}` | staff | BFF + .NET | catalog | cursor | keep | resource read |
| `PATCH /trainers/{id}` | management | BFF + .NET | catalog | audit, If-Match | removed, then restored | Q-1: no caller then; the trainer page's Edit mode uses it since 2026-12-24 |
| `GET /trainers/{id}/availability` | staff | BFF + .NET | catalog | cursor | remove | `GET /trainers/{id}` returns the same rows; the trainer screen called both |
| `POST /trainers/{id}/availability` | management | BFF + .NET | none | - | remove (owner decision) | Q-1: no caller |
| `DELETE /trainers/{id}/availability/{availabilityId}` | management | BFF + .NET | none | - | remove (owner decision) | Q-1: no caller |

### Classes (13 before, 10 now)

| Operation | Access | Served by | Web callers | Controls before this change (BFF) | Decision | Reason |
|---|---|---|---|---|---|---|
| `GET /attendance` | desk | BFF + .NET | operations | cursor | keep, extended | gains `occupancy` |
| `POST /bookings` | desk | BFF + .NET | classes | idempotent, audit | keep | own idempotency scope |
| `POST /bookings/{id}/cancel` | desk | BFF + .NET | classes | audit | keep | own audit action |
| `POST /check-ins` | desk | BFF + .NET | dashboard, operations | audit | keep | own audit action |
| `POST /check-ins/overrides` | management | BFF + .NET | operations | audit | keep; merged 2026-12-25 | now `POST /check-ins` with `overrideReason`, still management only and with its own audit action |
| `GET /classes` | session | BFF + .NET | catalog, classes | cursor | keep | resource read |
| `POST /classes` | desk | BFF + .NET | classes | audit, If-Match | keep | own audit action |
| `GET /classes/{id}` | session | BFF + .NET | classes | - | keep, extended | gains `bookings` |
| `PATCH /classes/{id}` | desk | BFF + .NET | classes | audit, If-Match | keep, extended | gains `status: "cancelled"` |
| `GET /classes/{id}/bookings` | session | BFF + .NET | classes | - | merge | into `GET /classes/{id}` as `bookings`; always requested together, same access and row filter |
| `POST /classes/{id}/cancel` | desk | BFF + .NET | classes | audit | merge, round 2 | into `PATCH /classes/{id}` (`status`) |
| `POST /check-ins/{id}/check-out` | desk | BFF + .NET | operations | audit | keep | own audit action |
| `GET /occupancy` | desk | BFF + .NET | operations | - | merge, round 2 | into `GET /attendance` (`occupancy`) |

### Identity (20 before, 17 now)

| Operation | Access | Served by | Web callers | Controls before this change (BFF) | Decision | Reason |
|---|---|---|---|---|---|---|
| `POST /auth/change-password` | session | BFF + .NET | identity | limit (change-password), audit | keep | own audit action |
| `POST /auth/login` | public | BFF + .NET | identity, shared | limit (auth-ip, auth), audit | keep | own audit action |
| `POST /auth/logout` | session | BFF + .NET | shared | - | keep | own state change |
| `POST /auth/mfa/challenge` | public | BFF + .NET | identity, shared | limit (mfa-challenge, auth), audit | keep | own audit action |
| `POST /auth/mfa/setup` | management | BFF + .NET | identity | - | keep | own state change |
| `GET /auth/mfa/status` | session | BFF + .NET | identity | - | merge, round 2 | into `GET /session` (`mfa`) |
| `POST /auth/mfa/verify` | management | BFF + .NET | identity | limit (mfa-verify), audit | keep | own audit action |
| `POST /auth/switch-branch` | session | BFF + .NET | shared | audit | keep | own audit action |
| `GET /session` | public | BFF + .NET | shared | - | keep, extended | gains `initialized` and `mfa` |
| `POST /setup` | public | BFF + .NET | identity | limit (setup), audit | keep | own audit action |
| `GET /setup/status` | public | BFF + .NET | identity | - | merge, round 2 | into `GET /session` (`initialized`) |
| `GET /users` | management | BFF + .NET | accounts, operations | cursor | keep | resource read |
| `POST /users` | management | BFF + .NET | accounts | limit (admin-account-create), audit | keep | own audit action |
| `PATCH /users/{id}` | management | BFF + .NET | none (accounts, after this change) | audit, If-Match, step-up | keep, extended | gains `status` |
| `PUT /users/{id}/branches` | owners | BFF + .NET | accounts | audit, If-Match, step-up | keep | own audit action |
| `POST /users/{id}/mfa-reset` | owners | BFF + .NET | accounts | audit, step-up | keep | own audit action |
| `POST /users/{id}/reset-password` | management | BFF + .NET | accounts | limit (admin-password-reset), audit | keep | own audit action |
| `GET /users/{id}/sessions` | owners | BFF + .NET | accounts | - | keep | resource read |
| `POST /users/{id}/sessions/{sessionId}/revoke` | owners | BFF + .NET | accounts | audit | keep | own audit action |
| `PUT /users/{id}/status` | management | BFF + .NET | accounts | audit, step-up | merge | into `PATCH /users/{id}` (`status`); same role; gains `If-Match` |

### Imports (2 before, 2 now)

| Operation | Access | Served by | Web callers | Controls before this change (BFF) | Decision | Reason |
|---|---|---|---|---|---|---|
| `POST /imports/{id}/apply` | owners | BFF + .NET | imports | idempotent, audit | keep | own idempotency scope |
| `POST /imports/members/preview` | management | BFF + .NET | imports | - | keep | own state change |

### Integrations (10 before, 7 now)

| Operation | Access | Served by | Web callers | Controls before this change (BFF) | Decision | Reason |
|---|---|---|---|---|---|---|
| `GET /integrations/accounting/export` | owners | BFF + .NET | integrations (download link) | limit (accounting-export), audit, CSV | removed 2026-12-24 | replaced by the reports `monthly_accounts` and `day_book` |
| `GET /integrations/payments/webhooks` | management | BFF + .NET | integrations | row limit | merge, round 2 | into `GET /integrations/providers` |
| `GET /integrations/providers` | management | BFF + .NET | integrations | - | keep, extended | gains `reminders` and `paymentEvents` |
| `PUT /integrations/providers/{category}` | owners | BFF + .NET | integrations | limit (provider-config-write), audit, step-up | keep | own audit action |
| `GET /integrations/reminders` | desk | BFF + .NET | integrations | row limit | merge, round 2 | into `GET /integrations/providers` |
| `POST /integrations/reminders` | desk | BFF + .NET | members | audit | keep | own audit action |
| `POST /integrations/reminders/dispatch` | management | BFF + .NET | integrations | limit (reminder-dispatch), audit | keep | own audit action |
| `GET /members/{id}/messaging-consent` | staff | BFF + .NET | members | - | merge, round 2 | into `GET /members/{id}` |
| `POST /invoices/{id}/online-payment` | payers (desk; a member for their own invoices) | BFF + .NET | billing (every payment form), portal | new: limit (online-payment-start), audit | added after the review | Pay now: start, check, stop |
| `PUT /members/{id}/messaging-consent` | desk | BFF + .NET | members | audit | keep | own audit action |
| `POST /webhooks/payments/{branchId}` | public | BFF + .NET | external: payment provider | limit (webhook_fail), audit | keep | external caller |

### Leads (10 before, 9 now)

| Operation | Access | Served by | Web callers | Controls before this change (BFF) | Decision | Reason |
|---|---|---|---|---|---|---|
| `GET /leads` | desk | BFF + .NET | leads | cursor | keep | resource read |
| `POST /leads` | desk | BFF + .NET | members | audit, If-Match | keep | own audit action |
| `GET /leads/{id}` | desk | BFF + .NET | leads | cursor | keep | resource read |
| `PATCH /leads/{id}` | desk | BFF + .NET | leads | audit, If-Match | keep, extended | gains `stage` |
| `POST /leads/{id}/activities` | desk | BFF + .NET | leads | - | keep | own state change |
| `POST /leads/{id}/convert` | desk | BFF + .NET | leads | idempotent, audit | keep | own idempotency scope |
| `POST /leads/{id}/stage` | desk | BFF + .NET | leads | audit | merge, round 2 | into `PATCH /leads/{id}` (`stage`) |
| `POST /memberships/{id}/follow-ups` | desk | BFF + .NET | memberships | audit | keep | own audit action |
| `POST /memberships/{id}/follow-ups/{followUpId}/close` | desk | BFF + .NET | memberships | audit | keep | own audit action |
| `GET /renewals` | desk | BFF + .NET | memberships | cursor | keep | resource read |

### Media (8 before, 8 now)

| Operation | Access | Served by | Web callers | Controls before this change (BFF) | Decision | Reason |
|---|---|---|---|---|---|---|
| `GET /media/library` | owners | .NET | media | - | keep | resource read |
| `PUT /media/library` | owners | .NET | media | - | keep | own state change |
| `GET /media/videos` | session | .NET | media | - | keep | resource read |
| `POST /media/videos` | mediaAuthors | .NET | media | - | keep | own state change |
| `DELETE /media/videos/{id}` | management | .NET | media | - | keep | own state change |
| `GET /media/videos/{id}/playback` | session | .NET | media | - | keep | resource read |
| `POST /media/videos/{id}/refresh` | mediaAuthors | .NET | media | - | keep | own state change |
| `POST /webhooks/media/{token}` | public | .NET | external: Bunny Stream | - | keep | external caller |

### Members (15 before, 12 now)

| Operation | Access | Served by | Web callers | Controls before this change (BFF) | Decision | Reason |
|---|---|---|---|---|---|---|
| `GET /members` | staff | BFF + .NET | catalog, dashboard, members, operations | cursor | keep | resource read |
| `POST /members` | desk | BFF + .NET | members | idempotent, audit | keep | own idempotency scope |
| `GET /members/{id}` | staff | BFF + .NET | members (edit, join) | cursor | keep, extended | gains `suspensions` and `messagingConsent` |
| `PATCH /members/{id}` | desk | BFF + .NET | members (edit) | audit, If-Match | keep, extended | gains `trainerId` |
| `DELETE /members/{id}` | owners | BFF + .NET | members (danger zone) | audit, If-Match, step-up | keep | own ledger, audit or step-up meaning |
| `POST /members/{id}/anonymize` | owners | BFF + .NET | members | audit, step-up | keep | own ledger, audit or step-up meaning |
| `GET /members/{id}/delete-check` | owners | BFF + .NET | members | - | keep | resource read |
| `GET /members/{id}/export` | owners | BFF + .NET | members | limit (member-export), audit, cursor, CSV | keep | own audit action and limit |
| `GET /members/{id}/history` | desk | BFF + .NET | members | - | keep | resource read |
| `POST /members/{id}/trainer` | desk | BFF + .NET | members | audit | merge, round 2 | into `PATCH /members/{id}` (`trainerId`) |
| `GET /members/deletion-requests` | owners | BFF + .NET | members | row limit | keep | resource read |
| `GET /members/{id}/suspensions` | desk | BFF + .NET | members | - | merge, round 2 | into `GET /members/{id}` |
| `POST /members/{id}/suspend` | management | BFF + .NET | members | audit | merge, round 2 | into `PUT /members/{id}/suspension` |
| `POST /members/{id}/reactivate` | management | BFF + .NET | members | audit | merge, round 2 | into `PUT /members/{id}/suspension` |
| `PUT /members/{id}/suspension` | management | BFF + .NET | members | audit | new, round 2 | replaces suspend and reactivate |
| `GET /members/inactive` | desk | BFF + .NET | members, memberships | - | keep | resource read |

### Memberships (9 before, 6 now)

| Operation | Access | Served by | Web callers | Controls before this change (BFF) | Decision | Reason |
|---|---|---|---|---|---|---|
| `POST /enrollments` | desk | BFF + .NET | members (join, enrol) | idempotent, audit | keep | own idempotency scope |
| `POST /memberships/{id}/cancel` | management | BFF + .NET | members | audit | keep | own audit action |
| `POST /memberships/{id}/freeze` | desk | BFF + .NET | members | audit | merge, round 2 | into `PATCH /memberships/{id}` (`freeze`) |
| `POST /memberships/{id}/freezes/{freezeId}/cancel` | desk | BFF + .NET | none | audit | remove (owner decision) | Q-1: no caller. Freezes still start and resume automatically |
| `POST /memberships/{id}/renew` | desk | BFF + .NET | members, memberships | idempotent, audit | keep | own idempotency scope |
| `POST /memberships/{id}/resume` | desk | BFF + .NET | members | audit | merge, round 2 | into `PATCH /memberships/{id}` (`freeze: null`) |
| `POST /memberships/{id}/change-plan` | management | BFF + .NET | members, memberships | idempotent, audit | keep | own idempotency scope |
| `PUT /memberships/{id}/auto-renew` | desk | BFF + .NET | members | audit | merge, round 2 | into `PATCH /memberships/{id}` (`autoRenew`) |
| `PATCH /memberships/{id}` | desk | BFF + .NET | members | audit | new, round 2 | replaces freeze, resume and auto-renew |
| `POST /renewals/auto-run` | management | BFF + .NET | memberships | audit | keep | own audit action |

### Operations (19 before, 18 now)

| Operation | Access | Served by | Web callers | Controls before this change (BFF) | Decision | Reason |
|---|---|---|---|---|---|---|
| `GET /announcements` | session | BFF + .NET | operations | cursor | keep | resource read |
| `POST /announcements` | management | BFF + .NET | operations | audit, If-Match | keep | own audit action |
| `PATCH /announcements/{id}` | management | BFF + .NET | none | audit, If-Match | remove (owner decision) | Q-1: no caller |
| `GET /assets` | maintenanceAccess | BFF + .NET | operations | cursor | keep | resource read |
| `POST /assets` | management | BFF + .NET | operations | audit, If-Match | keep | own audit action |
| `PATCH /assets/{id}` | management | BFF + .NET | operations | audit, If-Match | keep | own audit action |
| `GET /expenses` | management | BFF + .NET | operations | cursor | keep | resource read |
| `POST /expenses` | management | BFF + .NET | operations | idempotent, audit | keep | own idempotency scope |
| `POST /expenses/{id}/void` | management | BFF + .NET | operations | audit | keep | own ledger, audit or step-up meaning |
| `GET /inventory` | desk | BFF + .NET | operations | cursor | keep, extended | gains `salePriceMinor` |
| `POST /inventory` | management | BFF + .NET | operations | audit | keep | own audit action |
| `POST /inventory/{id}/movements` | management | BFF + .NET | operations | idempotent, audit | keep | own idempotency scope |
| `GET /maintenance` | maintenanceAccess | BFF + .NET | operations | cursor | keep | resource read |
| `POST /maintenance` | management | BFF + .NET | operations | audit | keep | own audit action |
| `PATCH /maintenance/{id}` | maintenanceAccess | BFF + .NET | operations | audit, If-Match | keep | own audit action |
| `GET /complaints` | desk | BFF + .NET | operations | row limit | keep | resource read |
| `POST /complaints` | desk | BFF + .NET | operations | audit | keep | own audit action |
| `PATCH /complaints/{id}` | desk | BFF + .NET | operations | audit, If-Match | keep | own audit action |
| `PUT /inventory/{id}/sale-price` | management | BFF + .NET | billing | audit | keep | own audit action |

### Organization (14 before, 11 after the review, 14 now)

| Operation | Access | Served by | Web callers | Controls before this change (BFF) | Decision | Reason |
|---|---|---|---|---|---|---|
| `GET /audit` | owners | BFF + .NET | organization | cursor | keep | resource read |
| `GET /branches` | session | BFF + .NET | shared | - | keep | resource read |
| `POST /branches` | owners | BFF + .NET | shared | audit | keep | own audit action |
| `PATCH /branches/{id}` | owners | BFF + .NET | organization | audit, If-Match, step-up | added 2026-12-24 | any branch, not only the session's |
| `GET /branches/{id}/history` | owners | BFF + .NET | organization | cursor | added 2026-12-24 | resource read |
| `GET /branches/overview` | owners | BFF + .NET | organization | - | added 2026-12-24 | the one cross-branch read; since 2026-12-24 with expenses and a total for each currency |
| `GET /me/preferences` | session | BFF + .NET | shared | - | keep | resource read |
| `PUT /me/preferences` | session | BFF + .NET | shared | audit | keep, extended | `null` resets |
| `DELETE /me/preferences` | session | BFF + .NET | shared | audit | merge, round 2 | into `PUT /me/preferences` (`null`) |
| `GET /overview` | desk | BFF + .NET | billing, catalog, classes, members, operations, shared | - | keep | screen read |
| `GET /preferences` | session | BFF + .NET | none | - | remove | no caller; `GET /me/preferences` returns the branch defaults too |
| `PUT /preferences` | owners | BFF + .NET | shared | audit | merge, round 2 | into `PATCH /settings` (`preferencesJson`) |
| `GET /settings` | management | BFF + .NET | organization | - | keep | resource read |
| `PATCH /settings` | owners | BFF + .NET | organization | audit, If-Match | keep, extended | takes over the branch preferences |
| `GET /shifts` | staff | BFF + .NET | operations | - | keep | resource read |
| `POST /shifts` | management | BFF + .NET | operations | audit | keep | own audit action |
| `DELETE /shifts/{id}` | management | BFF + .NET | operations | audit | keep | own audit action |

### Platform (1 before, 1 now)

| Operation | Access | Served by | Web callers | Controls before this change (BFF) | Decision | Reason |
|---|---|---|---|---|---|---|
| `GET /health` | public | BFF + .NET | session context; deploy and CI checks | - | keep | resource read |

### Portal (13 before, 11 now)

| Operation | Access | Served by | Web callers | Controls before this change (BFF) | Decision | Reason |
|---|---|---|---|---|---|---|
| `POST /consents/{id}/withdraw` | session | BFF + .NET | portal | audit | keep | own audit action |
| `GET /members/{id}/assessments` | session | BFF + .NET | portal | - | keep, extended | gains `consents` |
| `POST /members/{id}/assessments` | session | BFF + .NET | portal | audit | keep | own audit action |
| `GET /members/{id}/consents` | session | BFF + .NET | portal | - | merge, round 2 | into `GET /members/{id}/assessments` |
| `POST /members/{id}/consents` | session | BFF + .NET | portal | audit | keep | own audit action |
| `GET /members/{id}/workout-plans` | session | BFF + .NET | portal | - | keep | resource read |
| `POST /members/{id}/workout-plans` | session | BFF + .NET | portal | audit | keep | own audit action |
| `GET /portal/member` | portalRoles | BFF + .NET | portal | cursor | merge, round 2 | into `GET /portal` |
| `POST /portal/member/deletion-request` | portalRoles | BFF + .NET | portal | audit | keep | own audit action |
| `GET /portal/member/export` | portalRoles | BFF + .NET | portal (download link) | audit, CSV | keep | own audit action and limit |
| `GET /portal/trainer` | portalRoles | BFF + .NET | portal | - | merge, round 2 | into `GET /portal` |
| `GET /portal` | portalRoles | BFF + .NET | portal | - | new, round 2 | replaces the member and trainer portals |
| `POST /workout-plans/{id}/versions` | session | BFF + .NET | portal | audit | keep | own audit action |
| `POST /workout-plans/{id}/versions/{versionId}/publish` | session | BFF + .NET | portal | audit | keep | own audit action |

### Privacy (5 before, 5 now)

| Operation | Access | Served by | Web callers | Controls before this change (BFF) | Decision | Reason |
|---|---|---|---|---|---|---|
| `POST /members/{id}/privacy-export` | owners | BFF + .NET | privacy | limit (privacy-export-create), audit | keep | own audit action and limit |
| `GET /privacy-exports/{token}` | owners | BFF + .NET | privacy | limit (privacy-export-read), CSV | keep | own audit action and limit |
| `POST /retention/confirm-delete` | owners | BFF + .NET | privacy | audit, step-up | keep | own ledger, audit or step-up meaning |
| `GET /retention/due` | owners | BFF + .NET | privacy | - | keep | resource read |
| `POST /retention/legal-holds` | owners | BFF + .NET | privacy | audit | keep | own audit action |

### Reports (4 before, 3 now)

| Operation | Access | Served by | Web callers | Controls before this change (BFF) | Decision | Reason |
|---|---|---|---|---|---|---|
| `GET /alerts` | management | BFF + .NET | shared | row limit | keep | resource read |
| `GET /insights/attention-list` | management | BFF + .NET | reports (insights) | - | merge | into `GET /insights/summary` as `attention`; always requested together, same role |
| `GET /insights/summary` | management | BFF + .NET | reports (insights) | cursor | keep, extended | gains `attention` |
| `GET /reports/{name}` | management | BFF + .NET | reports | limit (reports-read), audit, cursor, CSV, Excel for `monthly_accounts` | keep | resource read |

### Workspaces (2 before, 2 now)

| Operation | Access | Served by | Web callers | Controls before this change (BFF) | Decision | Reason |
|---|---|---|---|---|---|---|
| `GET /members/{id}/workspace` | staff | BFF + .NET | members | - | keep; merged 2026-12-25 | now `include` on `GET /members/{id}` |
| `GET /overview/workspace` | desk | BFF + .NET | dashboard | - | keep; merged 2026-12-25 | now `include` on `GET /overview` |
