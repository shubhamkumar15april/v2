# All-branches view: design proposal

Status: **proposal, awaiting approval** (2026-12-22). Nothing here is built. It answers the open question from
`navigation-review.md` §7 ("Do owners with several branches need an all-branches view?"). The owner asked for a design
before any code.

## 1. What exists today

- **Branches and access.** A deployment is one organization. `branches` holds each gym (own time zone and **own
  currency**). Staff logins are organization-wide (`users`), and `user_branches` lists the branches each one may use.
  Owners can use every branch (`listBranches` in `server/features/admin.ts`).
- **One branch at a time.** The session carries one `branchId`. `POST /auth/switch-branch` changes it, and every
  query filters by it (CLAUDE.md, Database). The header branch switcher and Settings › All branches › Branches
  (`/settings/locations`) both switch it.
- **What is already cross-branch.** Settings › Branches lists the branches you can use, with active members and staff
  count per branch. That is the only cross-branch read.
- **Per-branch numbers.** `analytics_daily` (and the method and hourly tables) hold one row per branch and day:
  payments, refunds, expenses, check-ins, new members, renewals, active members, expiring memberships and class
  fill. Analytics (`/insights`) reads them for the current branch only.

## 2. Proposal

A read-only **All branches** page that compares the branches you can use, side by side, for a period. It adds no
writes and no new kind of data: it reuses the rollups and a few live counts that the Gym desk already shows per branch.

### 2.1 What it shows

One row per branch you can use (owners: all; others: their `user_branches`), for a chosen period (default: this
month to date, in each branch's own time zone):

| Column                          | Source                                                        |
| ------------------------------- | ------------------------------------------------------------- |
| Branch (name, currency)         | `branches`                                                    |
| Active members                  | `analytics_daily.active_members` (latest day)                 |
| Check-ins                       | sum of `analytics_daily.check_ins`                            |
| Payments, net of refunds        | `gross_payments_minor − refunds_minor`, in the branch currency |
| New members / renewals          | sums of `new_members`, `renewals`                             |
| Expiring in the renewal window  | `expiring_memberships` (latest day)                           |
| Class fill                      | `class_booked / class_capacity`                               |
| Open reconciliation incidents   | live count (`reconciliation_incidents`, status `open`)        |

- **No mixed-currency totals.** Branches can have different currencies, so money is never summed across them. A
  totals row appears per currency ("INR total", "AED total"); counts (members, check-ins) may be summed.
- **Freshness** is stated on the page ("from rollups refreshed at …"), as Analytics already does.
- **Drill-down.** Each branch name switches to that branch (the existing `switch-branch`) and opens its Gym desk. No
  cross-branch detail pages.

### 2.2 Who sees it, and where

- Route `/branches/overview` (name to confirm), guarded by `management` in `ROUTE_ROLES`.
- The sidebar shows it under **Insights** as "All branches" only when the viewer can use **two or more branches**. That
  is a data rule, unlike the role-only rules today, so `nav-model.ts` needs a branch count in the audience. A single-
  branch gym sees no change.
- Settings › All branches › Branches stays the place to add or switch branches. It links to this page as a related
  page, and the page links back.

### 2.3 Keeping it branch-safe

This page is a deliberate exception to "every query filters by the session's branch". To keep the exception narrow:

- The branch list is computed **on the server from the session** (`owner` → all branches; otherwise `user_branches` for
  the session's user), never taken from the request. The query filters with `branch_id = ANY($ids)` over that list.
- The endpoint reads rollups and counts only: no member, invoice or health data crosses branches.
- Tests: a unit test for the branch list per role; the e2e branch-isolation suite
  (`tests/e2e/tests/server/70-branch-isolation.spec.ts`) gains a case where a manager with one assigned branch sees
  only that row; the anonymous-access security test covers the new operation.
- Record the exception in CLAUDE.md (Database) and `docs/architecture/security.md` when built.

### 2.4 Where the code goes

- Contract: `GET /api/v1/branches/overview?from=&to=` in `packages/api-contract/openapi.json`, with a real schema.
- Backend: the Organization module is ported to .NET but not switched on, and new features go in the BFF until their
  module flips (CLAUDE.md). So: the BFF first (`server/features/admin.ts`, next to `listBranches`), and the .NET
  `Forge.Modules.Organization` port in the same change so parity and `ContractDiffTests` stay green.
- Reads go through the rollup tables. The Python analytics service (ADR 0009) could serve it later, behind
  `FORGE_ANALYTICS_INSIGHTS`, like Insights; the SQL path is the fallback either way.
- Web: a screen in `modules/organization/screens/`, reached through `apiFetch`; demo-store parity with the demo's
  single branch (one row, so the page shows what it does without inventing branches).
- No migration: the rollup tables already have `(branch_id, day)` primary keys, which serve `branch_id = ANY(...)` with a
  day range. Confirm with `EXPLAIN ANALYZE` on a seeded multi-branch database before shipping.

### 2.5 Cost

One query over `analytics_daily` for N branches × D days (31 rows per branch per month), plus one grouped count over
`reconciliation_incidents`. Per the measurements in `analytics.md`, this is in the same range as one Insights summary
per branch. No new background work.

## 3. Out of scope

Cross-branch member search, moving members between branches, consolidated billing or invoices, currency conversion,
and any write. Each would need its own decision.

## 4. Decisions needed

1. Build it as described (read-only comparison from rollups)?
2. Who sees it: owners only, or owners and managers (managers see only their assigned branches)?
3. Columns: the eight above, or fewer?
4. Sidebar entry only for viewers with two or more branches (recommended), or always for management?
5. Default period: this month to date (recommended), or the last 30 days?
