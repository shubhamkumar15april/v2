# Branches page: managing and comparing branches

Status: **built 2026-12-24**, in the BFF (what runs today) and in .NET (behind its flag). It replaces the design proposal of
2026-12-22; the owner asked for branch management to be the owner's alone, with every load checked against its branch.

## 1. What it is

`/branches`, owners only, in the sidebar under Administration. Two tabs:

- **Branches.** Add a branch; edit its name, time zone, currency, invoice address and UPI payee; choose its staff; read
  its change history; close or reopen it. This works on any branch without switching to it.
- **Compare** (`?tab=compare`). Every branch side by side for this month, last month or the last 30 days: active members,
  check-ins, payments less refunds, new members, renewals, memberships expiring in the branch's renewal window, class
  places filled and open reconciliation incidents, and expenses. A branch's name opens its gym desk. With more than one
  branch, a card above the table adds them all together, once for each currency.

Nothing is read before it is needed: a branch's staff and history when their panel opens, the comparison when its tab
opens. Settings › Branches stays for owners and managers who only want to switch.

The demo has one branch, so its page edits the invoice details and shows a one-row comparison from the demo store.

## 2. Closing a branch

A closed branch keeps its records, its staff and its place in the switcher, and refuses **new business**: members, leads,
sales, enrollments, renewals and plan changes, classes, bookings, imports and check-ins, door devices included.
Everything that winds it down goes on: payments on existing invoices, refunds, voids, freezes, cancellations, the cash
desk, privacy requests and settings. Memberships are not cancelled; they run until they end or someone changes them.

- **Stored** as the branch's `closure` setting (`{"closedAt","reason"}` in `forge.settings`), which exists only while it
  is closed. No migration.
- **Refused in one place**, before the handler: `server/api/closed-branch.ts` and `ClosedBranchGuard` (.NET) answer
  `409 branch-closed`. The contract marks each operation `x-forge-closed-branch: refused`, and a test in each backend
  compares its list with the marks. **An operation that starts new business must be added to both lists and marked.**
  Reviewing a device punch depends on the request body, so that handler decides: dismissing is still allowed.
- Closing needs a reason and the owner's password (`branch.close`); reopening needs the password (`branch.reopen`). The
  last open branch cannot close (`409 last-open-branch`).
- A session with no chosen branch starts in an open one. The shell shows a banner on every page of a closed branch.
- A door device keeps its own access list. Forge stops recording its check-ins, but does not lock the door; the closing
  form says so.
- The check runs when a request starts, so a sale already being saved in that instant completes.

## 3. The one read that crosses branches

`GET /branches/overview` is a deliberate exception to "every query filters by the session's branch":

- Owners only. The branches come from the database, never from the request.
- Only counts and sums leave it: no member, invoice or health record.
- Money is never added up across currencies. The server adds up each currency by itself (`totals`), and the card shows
  one block for each; the table repeats a total only where two or more branches share a currency.
- Days are each branch's own, in its time zone.

`GET /branches/{id}/history` reads another branch's audit rows, but only those that changed the branch or its set-up.

## 4. Where the figures come from

- **The period's figures** (check-ins, payments, refunds, expenses, new members, renewals, class places) come from
  `analytics_daily` when every branch's summaries were made in the last 90 minutes, which allows for an hourly run. If one
  branch has none or older ones, all of them are read from the tables themselves, so one page never mixes the two.
- **Active members, memberships expiring soon and open incidents** are always live: they say how things are now.
- The answer says which it was (`source`: `rollup` or `live`) and until when (`asOf`), and the page shows it under the table.
- This needs the summaries, not the Python service's address or its flag. A database without the tables works as before.

Tests in both backends change a summary row to prove which source was read.

Measured with `EXPLAIN ANALYZE` on PostgreSQL 17 (Docker, 2026-12-24, median of 5): 10 branches, each with 2,000 members,
8,000 memberships, 54,000 check-ins and 14,600 payments, summarised by the real rollup. Both sources gave the same figures
for all three periods.

| Comparison   | Live                | Summaries           |
| ------------ | ------------------- | ------------------- |
| This month   | 65 ms, 35,928 pages | 57 ms, 34,241 pages |
| Last month   | 66 ms, 36,340 pages | 56 ms, 34,300 pages |
| Last 30 days | 64 ms, 36,325 pages | 56 ms, 34,259 pages |

The saving is small, about an eighth: nearly all the work is the live membership counts, which read every active
membership. The summaries are used because reports should not read the ledgers, not because the page was slow. (An earlier
measurement of the live version, 310 to 399 ms, was made on another copy of the data and is not comparable.)

With many more branches, take the two membership counts from the summaries as well. That needs a decision first: the
summaries count a member as active through the grace days, and this page does not.

## 5. Out of scope

Cross-branch member search, moving members between branches, consolidated billing, currency conversion, and deleting a
branch. Each would need its own decision.
