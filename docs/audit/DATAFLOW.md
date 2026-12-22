# Critical data flows

BFF paths (production today). Every write below runs in one transaction with its audit row. Findings: [FINDINGS.md](FINDINGS.md).

## Payment collection (`POST /payments`)

```mermaid
sequenceDiagram
  participant Desk
  participant BFF as billing.ts createPayment
  participant DB as Postgres
  Desk->>BFF: amountMinor, currency, method, allocations? + Idempotency-Key
  BFF->>BFF: validate integers, currency = branch currency, receivedAt not future
  BFF->>DB: idempotency_records insert / FOR UPDATE (replay or 409 on payload change)
  BFF->>DB: lock member; lock invoices FOR UPDATE (id order)
  BFF->>BFF: explicit: checkAllocation (same member+currency, not void, ≤ outstanding, ≤ amount)<br/>else auto-allocate oldest due first
  BFF->>DB: INSERT payments; INSERT payment_allocations (append-only)
  BFF->>DB: UPDATE invoices.status from net allocations
  BFF->>DB: audit payment.recorded; store response in idempotency record
  BFF-->>Desk: 201 payment + allocations (unallocated credit kept)
```

Refund (`POST /payments/{id}/refunds`, Owner + step-up): advisory lock on payment → ledger totals → refund ≤ amount − refunded → deallocations = refund − unallocated credit → INSERT refunds + negative allocations → invoice status recomputed.

## Membership activation / renewal

```mermaid
flowchart TD
  A[POST /enrollments or /memberships/id/renew + Idempotency-Key] --> B[lock member; reconcile_member]
  B --> C{renew?}
  C -- yes --> D{latest, active/expired,<br/>no scheduled cancel?}
  D -- no --> X[409 renewal-not-allowed]
  D -- yes --> E[start = max today, previous end + 1]
  C -- no --> E2[start = input startDate]
  E --> F{overlap with live membership<br/>or pending freeze?}
  E2 --> F
  F -- yes --> Y[409 membership-overlap]
  F -- no --> G[INSERT membership: scheduled if start > today else active]
  G --> H[recordInvoice: sequence per branch+FY, lines, status open]
  H --> I[append_membership_event + audit]
  I --> J[after commit: biometric sync, best effort]
  K[run_membership_lifecycle every 15 min] --> B2[reconcile_member per member:<br/>scheduled→active, active→expired,<br/>freeze start/resume, scheduled cancel]
```

## Check-in (`POST /check-ins`)

```mermaid
flowchart TD
  A[Desk: memberId] --> B[lock member]
  B --> C{anonymized?} -- yes --> X[409]
  C -- no --> D[reconcile_member for today]
  D --> E[member_access_status = active?]
  E --> F{prior check-in within duplicateCheckInMinutes?}
  F -- yes --> Y[409 duplicate-checkin]
  F -- no --> G{active or override?}
  G -- no --> Z[403 no-active-membership]
  G -- yes --> H[INSERT attendance; audit if override]
  H --> I[201 with outstandingMinor, informational only]
```

## Class booking → capacity → waitlist

```mermaid
flowchart TD
  A[POST /bookings + Idempotency-Key] --> B[lock member; reconcile; lock class row]
  B --> C{scheduled, inside booking window,<br/>membership covers class day?}
  C -- no --> X[409 / 400]
  C -- yes --> D{open booking exists?} -- yes --> R[200 replay existing]
  D -- no --> E{booked count ≥ capacity?}
  E -- yes --> W[INSERT waitlisted, seq = max + 1]
  E -- no --> K[INSERT booked]
  L[POST /bookings/id/cancel] --> M[lock class + booking; mark cancelled, late if < 2 h]
  M --> P[promoteWaitlist seats = 1]
  N[PATCH /classes/id capacity up, upcoming] --> P2[promoteWaitlist seats = capacity − booked]
  P --> Q[in waitlist order: eligible → booked; ineligible → skipped]
  P2 --> Q
```
