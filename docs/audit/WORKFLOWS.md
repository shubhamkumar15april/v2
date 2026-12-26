# Workflow coverage (Round 6)

This maps the pasted "Enterprise Gym Management System, Business Workflow Specification v1.0" onto Forge. That document is an external checklist, not the product spec. Where the two differ, `docs/product/spec.md` (and its `D-*` defaults) wins.

Classification codes:
- **OK**: implemented correctly.
- **DEF**: implemented, with a defect.
- **PART**: partially implemented.
- **OPT**: optional and not implemented.
- **DEC**: needs a business decision.

Evidence points to BFF feature files (`apps/web/src/server/features/`). Every operation listed is also ported to .NET behind a flag. Round 6 built nothing marked OPT or DEC. Round 8 built the OPT workflows the owner asked for (all except PT, taxes and referrals), on the conservative defaults listed in `FINDINGS.md` question 9. Those rows are now **IMPL** (implemented in round 8 in the BFF, and in .NET behind flags since 2026-12-23).

On 2026-12-24 the owner asked for the remaining gaps to be built and left the open choices to the implementer. The rows that changed are IMPL too, in both backends; the choices are under "Decisions".

| WF | Workflow | Class | Evidence / note |
| --- | --- | --- | --- |
| 01 | Lead conversion | OK | `leads.ts` convert: idempotent, asks for confirmation on a phone match |
| 02 | Member registration | OK | `members.ts` POST: phone normalisation, duplicate-phone check |
| 03 | Profile update | OK | `members.ts` PATCH: ETag and If-Match |
| 04 | Member deactivation | IMPL | `PATCH /members/{id}` `status`: Owners and Managers mark a member as left ("Left the gym"), not while a plan runs. They leave the everyday list and are still found by search; a new plan brings them back |
| 05 | New membership purchase | OK | `memberships.ts` enrollment: idempotent; the `excl_memberships_no_overlap` constraint blocks overlaps |
| 06 | Renewal | OK | `memberships.ts` renew: idempotent. AC-070 says an unpaid renewal stays an open invoice |
| 07 | Automatic expiration | OK | `reconcile_member` and the daily job expire after `end_date + graceDays` (F-19 fixed, round 7) |
| 08 / 09 | Freeze / unfreeze | OK | `memberships.ts` freeze, resume; `freeze: null` also calls off a freeze planned for later; `maxFreezeDays` policy |
| 10 | Cancellation | OK | F-03 and F-06 fixed (rounds 2-3). Owners and Managers only, with a typed reason (2026-12-24) |
| 11-14 | Upgrade, downgrade, suspension, reactivation | IMPL | `memberships.ts` `POST /memberships/{id}/change-plan` (effective today, no proration); `frontdesk.ts` suspend/reactivate. Suspension blocks check-in (overrides too), booking, devices and auto-renew |
| 15 | Membership branch transfer | IMPL | `member-transfer.ts` `POST /members/{id}/transfer`: Owner only, with a reason. See "Decisions" below |
| 16 | Invoice generation | OK | `billing.ts` invoices: idempotent, sequential numbers |
| 17 | Payment collection | OK | `billing.ts` payments: idempotent, manual methods |
| 18 / 19 | Recurring billing, failed-payment recovery | IMPL | Memberships set to renew by themselves are renewed and invoiced every hour (`scheduled-jobs.ts`, `forge-auto-renew` in the .NET worker); overdue-invoice reminders queued per channel. No stored payment methods or auto-debit |
| 20 | Partial payment | OK | Allocations with `partially_paid`; an allocation above the invoice's balance is refused with 422 |
| 21 | Refund | OK | `billing.ts`, `refunds.ts`: refund capped at the refundable amount, deallocation rule, step-up for the owner; a Razorpay payment can be sent back through Razorpay |
| 22 | Discount | IMPL | Management discount with reason on enrollment, renewal and plan change (`discountInput`). Taxes not built (excluded) |
| 23 | Daily cash reconciliation | IMPL | The cash desk, WF-57/58, next to the `cash_summary` report |
| 24 | Payment reconciliation | OK | HMAC-verified webhooks, replay dedupe `ON CONFLICT (branch_id, provider, external_event_id)`, reconciliation incidents (F-15 fixed) |
| 25 | Check-in | OK | `classes.ts:170-225`: member row lock, `reconcile_member` first |
| 26 | Check-out | IMPL | `frontdesk.ts` `POST /check-ins/{id}/check-out`; who is inside is part of `GET /attendance` |
| 27 | Invalid membership access | OK | 403 `no-active-membership`; no attendance row is written |
| 28 | Manual override | OK | Management only, reason required, audited as `attendance.manual_override` |
| 29 | Offline check-in | Not built | The service worker must never cache `/api/*` (security rule). Biometric devices buffer punches and the server ingests them later |
| 30 | Duplicate check-in prevention | DEF, fixed | The `duplicateCheckInMinutes` window held for desk-vs-desk, but not desk-vs-biometric ingest: **F-18 fixed** |
| 31 | Class creation | OK | `classes.ts`: the `excl_classes_trainer_overlap` constraint blocks trainer double-booking |
| 32 / 33 / 34 | Booking, waitlist, booking cancellation | OK | Class row lock, waitlist promotion (F-01 fixed), late-cancel flag |
| 35 | Class attendance | IMPL | `PATCH /classes/{id}` `attendance`: the desk marks each booking came or no-show once the class has started; a mark can be taken back and the seat stays taken |
| 36 | Trainer / class cancellation | OK | Class cancel cancels its bookings and returns the affected members |
| 37, 39-41 | PT packages and sessions | OPT | Only trainer assignments and availability exist |
| 38 | Trainer assignment | OK | `members.ts` `assignTrainer`: inactive trainers are rejected. Switching a trainer's login off makes them inactive, and on again active |
| 42 | Employee onboarding | OK | `admin.ts` users: roles, branches |
| 43 / 44 | Shifts, commission | IMPL / OPT | Shifts: `backoffice.ts` (no overlaps, ≤16 h). Commission not built: it depends on PT (excluded) |
| 45 | Employee offboarding | OK | Disabling a user revokes sessions and MFA challenges; last-owner guard |
| 46 | Renewal reminder | OK | `/renewals`, follow-ups, reminder jobs |
| 47 | Inactive member detection | IMPL | `renewals.ts` `GET /members/inactive?days` (default 14) |
| 48 / 49 | Complaints, referrals | IMPL / OPT | Complaints: `complaints.ts` (closing is management only). Referrals not built (excluded) |
| 50 | Product sale | IMPL | `backoffice.ts` `POST /sales`: idempotent invoice at the item sale price plus a stock movement per line |
| 51 | Stock procurement | IMPL | A delivery takes its cost in the same step: the stock movement and a "Stock purchase" expense are saved together. No purchase orders |
| 52 | Stock adjustment | OK | Append-only movements, no negative stock, audited |
| 53 | Branch creation | OK | `admin.ts` branches (owners) |
| 54 | Cross-branch access | Not built | Staff can switch branch. A member belongs to one branch and can be moved (WF-15). Training at several branches on one plan would need rules for whose money it is |
| 55 | Employee branch transfer | OK | `admin.ts:584` moves active sessions off removed branches |
| 56 | Role change | OK | Owner only; revokes sessions and rotates `security_stamp` |
| 57 / 58 | Daily opening / closing | IMPL | `backoffice.ts` cash desk: opening float, expected cash from cash payments less cash refunds, variance needs a note |
| 59 / 60 | Revenue, membership analytics | OK | `reports.ts` named reports, insights (F-16 P4 open) |
| 61 | Audit and exception monitoring | OK | `/audit`, reconciliation incidents, punch review queue |

## Decisions (2026-12-24)

Chosen on the owner's instruction to "decide what will be best". Each can be changed.

| WF | Decision |
| --- | --- |
| 04 | "Left the gym" is a member status, not a deletion. Records stay; reminders and the everyday list skip them |
| 15 | The member gets a new record and member ID at the new branch, with the rest of each running or upcoming plan at no charge. The plan is matched by name there; without one the move is refused. Invoices, payments, visits, health details and message choices stay with the old branch, whose record is marked as left. Unpaid invoices, unallocated credit, a suspension, a freeze or a pending deletion request must be settled first. A closed branch may send members but not receive them. The portal login moves and signs in again. Automatic renewal starts switched off, because the price may differ. Someone who comes back gets their old record and ID. **Privacy:** personal details are then held at both branches, so a deletion request must be carried out at each |
| 18 | Automatic renewal raises an invoice before the plan ends. It never takes money. An archived plan or a suspended member is skipped |
| 35 | Only the desk marks attendance. It is a record: a no-show carries no fee or block |
| 38 / 45 | A trainer is active while their login is |
| 51 | One step for a delivery instead of purchase orders |
| 29 / 54 | Not built, for the reasons in the table |
| 37, 39-41, 44, 49 | Left out by the owner: personal training, commission (it depends on it) and referrals. Taxes too |

These policy questions keep today's behaviour: renewal and counter sale without payment are allowed, a freeze needs a reason and the desk may do it, a UPI reference is optional, dues warn but do not block check-in, and invoices carry no extra legal text.

## Master workflows

| ID | Class | Note |
| --- | --- | --- |
| MASTER-01 / 02 / 03 / 04 / 06 / 07 / 08 | OK | These chain the OK workflows above. Lifecycle reconciliation runs before every access decision (spec §10.7) |
| MASTER-05 | IMPL | WF-18/19 without auto-debit |
| MASTER-09 | OPT | Depends on PT packages |
| MASTER-10 | OK | WF-42, 45, 55, 56 |
| MASTER-11 | IMPL | WF-15. WF-54 is not built |
| MASTER-12 | Not built | Depends on WF-29 |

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
