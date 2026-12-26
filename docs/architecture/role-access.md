# Who sees what: roles, screens and branches

Sources:

- Spec §A role matrix and §9.1 route table (`docs/product/spec.md`).
- The server access groups (`apps/web/src/server/domain/access.ts`; `ForgeAccess` in .NET).

The browser follows the server. It never widens access.

## Layers

| Layer | Where | Purpose |
|---|---|---|
| API (authoritative) | every route's `access` (BFF) / `.WithForgeAccess` (.NET); `x-forge-access` in the contract | Refuses the call with 403, and scopes every query to the session's branch |
| Screen | `apps/web/src/shared/auth/route-access.ts`, checked in `app-shell.tsx` | A role that may not open a page sees "You don't have access to this page" instead of a form that would fail |
| Navigation | `roles` on sidebar items and command-palette entries in `app-shell.tsx` | Hides links the role can't use |
| Controls | role checks inside screens (refund, void, plan edit, override…) | Hides buttons the role can't use |

## Screens by role

Key:

- ✓ = full access.
- R = read only.
- Own = the user's own records.
- — = no access, and the screen is refused.

| Screen | Owner | Manager | Reception | Trainer | Member |
|---|---|---|---|---|---|
| Gym desk `/overview` | ✓ | ✓ | operational cards (no revenue) | — (portal) | — (portal) |
| Members `/members`, profile | ✓ | ✓ | ✓ | R | — |
| Enroll and pay, New enquiry, history | ✓ | ✓ | ✓ | — | — |
| Import members | ✓ (apply) | preview | — | — | — |
| Attendance, check-in | ✓ | ✓ | ✓ (no override) | — | — |
| Classes | ✓ | ✓ | ✓ | R | R |
| Payments & invoices, Counter | ✓ (+ refund) | ✓ (+ void) | ✓ | — | — |
| Plans | ✓ edit | R | R | — | — |
| Renewals, Leads, Complaints | ✓ | ✓ | ✓ | — | — |
| Enrollment steps `/enroll/plan` … `/enroll/done`, Inactive members (`/members?status=not_active`) | ✓ | ✓ | ✓ | — | — |
| Owner alerts (bell and "Needs attention" on the Gym desk, `GET /alerts`, alert switches in desk settings) | ✓ | ✓ | — | — | — |
| Expenses | ✓ | ✓ | — | — | — |
| Inventory | ✓ | ✓ | R | — | — |
| Equipment `/assets` | ✓ | ✓ | — ¹ | assigned maintenance | — |
| Trainers directory | ✓ | ✓ | R | — (own profile via `/trainers/view`) | — |
| Shifts | ✓ | ✓ | R | R | — |
| Workouts, Assessments | — ² | — ² | — | assigned | Own R |
| Announcements | ✓ | ✓ | R | R | R |
| Analytics `/insights`, Reports | ✓ | ✓ | — | — | — |
| Staff `/accounts` | ✓ | Reception/Trainer/Member only | — | — | — |
| Settings: branch, locations, team; Pay now setup; Biometric devices | ✓ edit | R | — | — | — |
| Messages `/messages` | ✓ edit, send | R, send | — | — | — |
| Door punches `/attendance/punches` | ✓ | ✓ | review (no fetching, no linking) | — | — |
| Settings: desk layout | ✓ | ✓ | ✓ | — | — |
| Settings: appearance, account & security | ✓ | ✓ | ✓ | ✓ | ✓ |
| Audit log, Retention, Reconciliation | ✓ | — | — | — | — |
| Portal | — | — | — | ✓ | ✓ (+ Pay now on their own invoices) |

Notes:

1. The spec gives Reception read access to assets. The server's `GET /assets` allows Owner, Manager and Trainer only (`maintenanceAccess`), so the screen follows the server. This is recorded as an open question in `docs/audit/FINDINGS.md`.
2. D-24 (OPEN): owners and managers see health data only if they are the member's assigned trainer.
3. Extra details of a member or an enquiry (date of birth, address, relative, emergency contact) follow the rule for phone and notes: Trainers do not receive them.
4. Edit mode is a guard against slips, not a permission (`navigation.md`).
5. A member may start and check an online payment (`POST /invoices/{id}/online-payment`, group `payers`) for their own invoices only. The server sets the amount to all that is due, and only the desk can stop a payment link.

## Branches

- **Every query is filtered by the session's branch** (`branch_id`). Changing branch changes the session. One read crosses branches: the owner's comparison (`GET /branches/overview`), which returns counts and sums only.
- **Owners see every branch.**
  - They can switch to any branch, and only they add, edit, close or reopen one (`POST /branches`, `PATCH /branches/{id}`), on the Branches page.
  - Closing and reopening take their own password. A closed branch keeps its records and refuses new business (`409 branch-closed`): `all-branches-view.md`.
  - Only an owner renames a branch, and no two branches may have the same name (upper and lower case count as the same).
  - Only an owner changes the UPI ID or payee name, with their own password.
  - `GET /branches` and the gym desk's "total branches" count include all branches for an owner.
- **Other roles see only branches assigned to them** (`user_branches`). An owner sets that list on Staff or on the Branches page (`PUT /users/{id}/branches`).
- **Owners compare branches side by side** on the Branches page (where the figures come from: `all-branches-view.md` §4). Money is totalled per currency, never across currencies.
- **Member codes come from one counter for all branches** (`M-000001` …), so a code never repeats in another branch.

## Changing access

1. Change the server's route `access`, and the contract's `x-forge-access`.
2. Update `ROUTE_ROLES` in `route-access.ts` and its test (`tests/unit/shared/auth/route-access.test.ts`).
3. Update the nav `roles` in `app-shell.tsx` and this table.
