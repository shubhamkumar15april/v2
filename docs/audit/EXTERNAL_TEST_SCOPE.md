# External security test: scope

What an outside tester is asked to test in Forge, how, and what they hand back. Forge's own suites (`tests/security`,
the .NET and database tests) check known rules on every change; they are written by the people who wrote the code, so they
do not replace this test.

**Status:** written 2026-12-24. No outside test has been done yet. The owner still has to choose the tester, agree the
dates and sign the permission in §8.

This repository is public. Addresses, accounts, keys and findings go to the tester privately, never into this file, an
issue or a pull request.

## 1. The system in one page

- Forge runs a gym with several branches: members, memberships, payments, check-ins, classes, leads, health assessments,
  door devices and a member portal. Staff and members use the same web app.
- Production today is a Next.js app with its API under `/api/v1`, on Cloudflare Workers, with PostgreSQL and sign-in at
  Supabase. A .NET port of the API is not deployed and is **out of scope**, unless the owner adds it (§3).
- The whole API is listed in `packages/api-contract/openapi.json`: each operation with who may call it
  (`x-forge-access`). The tester gets the source code: this is a test with full knowledge, which finds more in the same
  time.
- Read first: [security.md](../architecture/security.md) (controls and known findings),
  [role-access.md](../architecture/role-access.md) (who may see what),
  [payments-and-integrations.md](../architecture/payments-and-integrations.md) (how money moves).

## 2. In scope

| Part | What |
| --- | --- |
| Web app and API | Every page and every operation under `/api/v1` of the **test** environment |
| Sign-in | Passwords, temporary passwords, authenticator codes, sessions, lockout, sign-out |
| Member portal | A member's and a trainer's view |
| Callbacks | The Razorpay webhook, with test-mode keys |
| CSV import | Upload, preview and apply, including the storage step |
| Downloads | CSV and Excel exports, receipts |
| Offline app | The service worker and what stays in the browser after sign-out |
| Source code | Review of the parts in §5, and of dependencies and build workflows |

## 3. Out of scope

- **Production**, its database and its members' data. No test request goes there.
- Denial of service, load tests and anything meant to exhaust a quota.
- Phishing or any contact with staff, members or suppliers, and physical access to a gym or a door device.
- The services Forge uses (Cloudflare, Supabase, Razorpay, Bunny, message providers) themselves. How Forge is set up on
  them and calls them is in scope.
- The .NET API, until it is close to going live. It needs its own short test then, because the same rules are written a
  second time there.

## 4. Test environment

Prepared by the owner before day one, separate from production in every part:

- its own Supabase project, Worker and secrets, with all database updates applied, and Razorpay in **test mode**;
- made-up people only: two branches with members, invoices, payments, classes, leads and assessments in each;
- the accounts below, with passwords sent privately. All are deleted afterwards.

| Account | Branch A | Branch B |
| --- | --- | --- |
| Owner (one for both) | ✓ | ✓ |
| Manager | one | one |
| Reception | one | one |
| Trainer | two: one with an assigned member, one without | one |
| Member | two | one |

One manager and the owner have authenticator codes on, the others off. One account has a temporary password that has run
out. One branch is closed during the second half of the test.

The environment keeps production's limits on sign-ins and calls. The tester gives the addresses they work from; if the
limits stop useful work, the owner lifts them for those addresses after the limits themselves have been tested.

## 5. What to try first

In order of the harm a fault would do.

1. **One branch reading or changing another's records.** Every operation with an id in its path or body, lists with
   cursors, exports, the branch switch and the `X-Forge-Branch` header. `packages/api-contract/branch-isolation.json`
   lists the operations Forge checks itself; look for what it leaves out. Only the owner's branch comparison may cross
   branches, and it may return counts and sums only.
2. **A role doing more than it may.** Above all: a trainer seeing a member's phone, email, notes, address or emergency
   contact by any route (lists, search, classes, portal, errors); reception reaching revenue, refunds or accounts; a
   manager raising their own role or changing an owner.
3. **Money.** Refunds, including two at once and repeats with the same or another `Idempotency-Key`; refunding more than
   was paid; a payment recorded twice; voiding a paid invoice; amounts that are negative, huge or in another currency; a
   change of the UPI payee without the owner's password.
4. **Members paying online.** Paying or reading someone else's invoice, choosing the amount, using an old link, and
   making Forge believe a payment that did not happen.
5. **The payment webhook.** False or missing signatures, replays, events in the wrong order, another branch's events,
   very large bodies.
6. **Sign-in and sessions.** Guessing around the lockout, telling whether an account exists, using a temporary password
   after it has run out, skipping the authenticator step, using a session after sign-out, a role change or a reset.
7. **The password re-check** on sensitive actions: which can be done without it, and whether wrong answers count towards
   the lock.
8. **Health data.** Reading an assessment without consent or without being the assigned trainer, finding its values in
   logs, exports, errors or the audit log, and reading one without leaving an `assessment.viewed` entry.
9. **Input.** SQL and script injection in names, notes and search; formulas in CSV and Excel exports; the import file
   (size, encoding, formulas, other branches' ids); requests Forge can be made to send to internal addresses through a
   connector's settings.
10. **The browser.** Cross-site requests, framing, the content policy, and data left behind for the next person on a
    shared desk computer.

## 6. Rules

- Work only on the addresses and accounts given, in the agreed dates.
- Stop and call the owner at once on finding real personal data, a way into production, or signs of someone else's
  attack.
- To prove a fault, one or two records are enough. Do not copy whole tables.
- Automatic scanners are allowed at up to 10 requests a second. Results that only a scanner reports, without a check by
  hand, are not findings.
- Delete everything received from Forge within 30 days of the last report, and confirm it in writing.

## 7. What the tester hands back

- **At once**, by the private channel: anything critical or high.
- **A report** with a one-page summary in plain language and, for each finding: the operation or page, the role used,
  the steps to repeat it, what an attacker gains, a severity (CVSS 3.1 or 4.0) and a suggested fix.
- **A list of what was tried and held**, by the numbers in §5, and what was not reached.
- **One retest** of the fixed findings within 60 days, with the result added to the report.

| Severity | Fixed within | Go-live |
| --- | --- | --- |
| Critical | 2 days | Blocks it |
| High | 7 days | Blocks it |
| Medium | 30 days | Allowed with a date |
| Low | Next planned change | Allowed |

These times are a proposal; the owner confirms them with the tester. Each finding gets a row in
[security.md](../architecture/security.md) §3 once it is fixed, without the steps to repeat it.

## 8. Before it starts

- [ ] Tester chosen: experience with web APIs that serve several customers or branches, and with payment flows; two
      references; signed confidentiality agreement.
- [ ] Written permission with names, dates, addresses in scope and the tester's own addresses. Notice given to Cloudflare
      and Supabase where their rules ask for it.
- [ ] Test environment of §4 ready, and `npm run test:security` passing against it.
- [ ] A person on each side who can be reached during the test, and a private channel for findings.
- [ ] A backup of the test environment, to go back to a clean start.

A guide for the size: 5 to 8 working days for one tester, and one day for the retest. §5 items 1 to 4 come first if time
is short.

## 9. When to repeat it

Once a year, and before any of these goes live: the .NET API, a new way of taking payments, public sign-up, or an app for
phones.
