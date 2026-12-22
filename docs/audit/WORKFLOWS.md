# Workflow coverage (Round 6)

This maps the pasted "Enterprise Gym Management System, Business Workflow Specification v1.0" onto Forge. That document is an external checklist, not the product spec. Where the two differ, `docs/product/spec.md` (and its `D-*` defaults) wins.

Classification codes:
- **OK**: implemented correctly.
- **DEF**: implemented, with a defect.
- **PART**: partially implemented.
- **OPT**: optional and not implemented.
- **DEC**: needs a business decision.

Evidence points to BFF feature files (`apps/web/src/server/features/`). Every operation listed is also ported to .NET behind a flag. Round 6 built nothing marked OPT or DEC. Round 8 built the OPT workflows the owner asked for (all except PT, taxes and referrals), on the conservative defaults listed in `FINDINGS.md` question 9. Those rows are now **IMPL** (implemented in round 8, BFF only; .NET enforces suspension and discounts but serves none of the new operations).

| WF | Workflow | Class | Evidence / note |
| --- | --- | --- | --- |
| 01 | Lead conversion | OK | `leads.ts` convert: idempotent, asks for confirmation on a phone match |
| 02 | Member registration | OK | `members.ts` POST: phone normalisation, duplicate-phone check |
| 03 | Profile update | OK | `members.ts` PATCH: ETag and If-Match |
| 04 | Member deactivation | PART | No "inactive" member status. Members with history are anonymised, not deleted (`members.ts:620-634`). Access follows membership status |
| 05 | New membership purchase | OK | `memberships.ts` enrollment: idempotent; the `excl_memberships_no_overlap` constraint blocks overlaps |
| 06 | Renewal | OK | `memberships.ts` renew: idempotent. AC-070 says an unpaid renewal stays an open invoice |
| 07 | Automatic expiration | OK | `reconcile_member` and the daily job expire after `end_date + graceDays` (F-19 fixed, round 7) |
| 08 / 09 | Freeze / unfreeze | OK | `memberships.ts` freeze, resume, freeze cancel; `maxFreezeDays` policy |
| 10 | Cancellation | OK | F-03 and F-06 fixed (rounds 2-3) |
| 11-14 | Upgrade, downgrade, suspension, reactivation | IMPL | `memberships.ts` `POST /memberships/{id}/change-plan` (effective today, no proration); `frontdesk.ts` suspend/reactivate. Suspension blocks check-in (overrides too), booking, devices and auto-renew |
| 15 | Membership branch transfer | DEC | Members and memberships are branch-scoped; there is no transfer policy |
| 16 | Invoice generation | OK | `billing.ts` invoices: idempotent, sequential numbers |
| 17 | Payment collection | OK | `billing.ts` payments: idempotent, manual methods |
| 18 / 19 | Recurring billing, failed-payment recovery | PART | `renewals.ts`: per-membership auto-renew flag and a manual run that raises renewal invoices; overdue-invoice reminders queued per channel. No stored payment methods or auto-debit |
| 20 | Partial payment | OK | Allocations with `partially_paid`; over-allocation returns 409 `insufficient-unallocated` |
| 21 | Refund | OK | `billing.ts:373-390`: refund capped at the refundable amount, deallocation rule, step-up for the owner |
| 22 | Discount | IMPL | Management discount with reason on enrollment, renewal and plan change (`discountInput`). Taxes not built (excluded) |
| 23 | Daily cash reconciliation | PART | `cash_summary` report only. There are no cash sessions and no close-out |
| 24 | Payment reconciliation | OK | HMAC-verified webhooks, replay dedupe `ON CONFLICT (branch_id, provider, external_event_id)`, reconciliation incidents (F-15 fixed) |
| 25 | Check-in | OK | `classes.ts:170-225`: member row lock, `reconcile_member` first |
| 26 | Check-out | IMPL | `frontdesk.ts` `POST /check-ins/{id}/check-out`, `GET /occupancy` |
| 27 | Invalid membership access | OK | 403 `no-active-membership`; no attendance row is written |
| 28 | Manual override | OK | Management only, reason required, audited as `attendance.manual_override` |
| 29 | Offline check-in | DEC | The service worker must never cache `/api/*` (security rule). Biometric devices buffer punches and the server ingests them later |
| 30 | Duplicate check-in prevention | DEF, fixed | The `duplicateCheckInMinutes` window held for desk-vs-desk, but not desk-vs-biometric ingest: **F-18 fixed** |
| 31 | Class creation | OK | `classes.ts`: the `excl_classes_trainer_overlap` constraint blocks trainer double-booking |
| 32 / 33 / 34 | Booking, waitlist, booking cancellation | OK | Class row lock, waitlist promotion (F-01 fixed), late-cancel flag |
| 35 | Class attendance | PART | No per-booking attended or no-show state. Attendance is per member and day |
| 36 | Trainer / class cancellation | OK | Class cancel cancels its bookings and returns the affected members |
| 37, 39-41 | PT packages and sessions | OPT | Only trainer assignments and availability exist |
| 38 | Trainer assignment | OK | `members.ts:449`: inactive trainers are rejected |
| 42 | Employee onboarding | OK | `admin.ts` users: roles, branches |
| 43 / 44 | Shifts, commission | IMPL / OPT | Shifts: `backoffice.ts` (no overlaps, ≤16 h). Commission not built: it depends on PT (excluded) |
| 45 | Employee offboarding | OK | Disabling a user revokes sessions and MFA challenges; last-owner guard |
| 46 | Renewal reminder | OK | `/renewals`, follow-ups, reminder jobs |
| 47 | Inactive member detection | IMPL | `renewals.ts` `GET /members/inactive?days` (default 14) |
| 48 / 49 | Complaints, referrals | IMPL / OPT | Complaints: `complaints.ts` (closing is management only). Referrals not built (excluded) |
| 50 | Product sale | IMPL | `backoffice.ts` `POST /sales`: idempotent invoice at the item sale price plus a stock movement per line |
| 51 | Stock procurement | PART | Expenses with `supplier` plus stock-in movements. No purchase orders |
| 52 | Stock adjustment | OK | Append-only movements, no negative stock, audited |
| 53 | Branch creation | OK | `admin.ts` branches (owners) |
| 54 | Cross-branch access | DEC | Staff can switch branch. Members are single-branch; whether they get multi-branch access is a business decision |
| 55 | Employee branch transfer | OK | `admin.ts:584` moves active sessions off removed branches |
| 56 | Role change | OK | Owner only; revokes sessions and rotates `security_stamp` |
| 57 / 58 | Daily opening / closing | IMPL | `backoffice.ts` cash desk: opening float, expected cash from cash payments less cash refunds, variance needs a note |
| 59 / 60 | Revenue, membership analytics | OK | `reports.ts` named reports, insights (F-16 P4 open) |
| 61 | Audit and exception monitoring | OK | `/audit`, reconciliation incidents, punch review queue |

## Master workflows

| ID | Class | Note |
| --- | --- | --- |
| MASTER-01 / 02 / 03 / 04 / 06 / 07 / 08 | OK | These chain the OK workflows above. Lifecycle reconciliation runs before every access decision (spec §10.7) |
| MASTER-05 | PART | WF-18/19 are partial (no auto-debit) |
| MASTER-09 | OPT | Depends on PT packages |
| MASTER-10 | OK | WF-42, 45, 55, 56 |
| MASTER-11 | DEC | Depends on WF-15 and WF-54 |
| MASTER-12 | DEC | Depends on WF-29 |

## Invariants checked this round

| BR | Result | Evidence |
| --- | --- | --- |
| Refund ≤ refundable | Holds | `billing.ts:384-388` |
| Idempotent money and enrollment writes | Holds | `idempotent()` on invoices, payments, allocate, refunds, enrollments, renewals, bookings, lead convert |
| Webhook authenticity and replay | Holds | Signature checked before any write; unique external event id |
| Capacity | Holds | Class row lock plus booked count |
| A denied check-in writes nothing | Holds | The 403 is returned before the insert |
| Override is privileged and audited | Holds | `management` access plus audit row |
| No duplicate check-in in the window | **Fixed (F-18)** | — |
| No overlapping memberships | Holds | Exclusion constraint |
| Append-only ledgers and stock | Holds | Void, refund and reallocation rows; movement rows |
| Session invalidation on role change or disable | Holds | `revokeUserSessions` |
